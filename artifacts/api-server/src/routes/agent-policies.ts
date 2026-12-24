/** 2.35 (ITH-233) — NIYTRI Agent: device policies (create, edit, submit, approve, publish, unpublish, push now),
 *  push status per device, website categories, agent audit trail. Permission "agent": read = view, write = create /
 *  edit / submit / push, admin = approve and settings. Super Admin: everything. */
import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";
import { SETTINGS, WEB_CATEGORIES, cleanSettings, cleanAudience, reach, makerChecker, merge, rankFor } from "../lib/agent-policies";

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
const uid = (req: Request) => (req.session as any)?.userId as number | undefined;
async function lv(req: Request) { const a = await getAccess(req); return { read: !!a && (a.isAdmin || can(a, "agent", "read")), write: !!a && (a.isAdmin || can(a, "agent", "write")), admin: !!a && (a.isAdmin || a.perms?.agent === "admin"), superAdmin: !!a?.isAdmin }; }
const NO = "NIYTRI Agent: Super Admin or Agent Admin only";
const audit = (id: number, action: string, by: string, summary: string, newValues?: any) => logAudit({ entityType: "agent_policy", entityId: id, action, performedBy: by, summary: summary.slice(0, 2000), newValues }).catch(() => {});
const parse = (v: any) => typeof v === "string" ? JSON.parse(v) : v;
function describe(c: any) {
  if (!c) return "—"; const s = c.settings || {}; const out: string[] = [];
  for (const d of SETTINGS) { const v = s[d.key]; if (v === undefined) continue;
    if (d.key === "web") out.push(`Websites: ${[(v.categories || []).length ? `${v.categories.length} categories` : "", (v.block || []).length ? `${v.block.length} blocked` : "", (v.allow || []).length ? `${v.allow.length} always allowed` : ""].filter(Boolean).join(", ")}`);
    else out.push(`${d.label}: ${(d as any).options ? ((d as any).options.find((o: any) => o[0] === v)?.[1] || v) : v}`); }
  return out.join("; ") || "no settings";
}

/** 2.38: what changed between two versions of a policy, in words ("USB storage: Blocked → Read only") */
const valText = (k: string, v: any) => {
  if (v === undefined || v === null) return "not managed";
  if (k === "web") { const cat = (v.categories || []).map((c: string) => WEB_CATEGORIES.find(x => x.key === c)?.label || c); return [cat.length ? `block ${cat.join(", ")}` : "", (v.block || []).length ? `also block ${v.block.join(", ")}` : "", (v.allow || []).length ? `always allow ${v.allow.join(", ")}` : ""].filter(Boolean).join("; ") || "none"; }
  const d: any = SETTINGS.find(x => x.key === k); return d?.options ? (d.options.find((o: any) => o[0] === v)?.[1] || v) : (k === "screenLockMins" ? `${v} min` : String(v));
};
const audText = (a: any) => !a || a.all ? "everyone" : [a.departments?.length && `departments ${a.departments.join(", ")}`, a.roles?.length && `roles #${a.roles.join(", #")}`, a.users?.length && `${a.users.length} employee(s)`, a.agents?.length && `${a.agents.length} device(s)`].filter(Boolean).join("; ") || "nobody chosen";
export function diffPolicy(a: any, b: any, nameA?: string, nameB?: string): string[] {
  a = a || {}; b = b || {}; const out: string[] = [];
  if (nameA !== undefined && nameB !== undefined && nameA !== nameB) out.push(`Name: "${nameA}" → "${nameB}"`);
  for (const d of SETTINGS) { const x = a.settings?.[d.key], y = b.settings?.[d.key]; if (JSON.stringify(x ?? null) !== JSON.stringify(y ?? null)) out.push(`${d.label}: ${valText(d.key, x)} → ${valText(d.key, y)}`); }
  if (JSON.stringify(a.audience || { all: true }) !== JSON.stringify(b.audience || { all: true })) out.push(`Applies to: ${audText(a.audience)} → ${audText(b.audience)}`);
  if ((a.priority ?? 100) !== (b.priority ?? 100)) out.push(`Priority: ${a.priority ?? 100} → ${b.priority ?? 100}`);
  if ((a.validUntil || null) !== (b.validUntil || null)) out.push(`Valid until: ${a.validUntil || "no end"} → ${b.validUntil || "no end"}`);
  return out;
}

router.get("/agent-policies", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const pols = rowsOf(await db.execute(sql`SELECT id, code, name, description, draft, published, status, version, submitted_by AS "submittedBy", submitted_at AS "submittedAt", approved_by AS "approvedBy", approved_at AS "approvedAt",
      review_note AS "reviewNote", updated_by AS "updatedBy", updated_at AS "updatedAt", seed_key AS "seedKey", created_by AS "createdBy", created_at AS "createdAt" FROM agent_policies ORDER BY status = 'Awaiting approval' DESC, greatest(updated_at, approved_at, submitted_at, created_at) DESC NULLS LAST, id DESC`)).map(p => ({ ...p, draft: parse(p.draft), published: parse(p.published) }));
  const st = rowsOf(await db.execute(sql`SELECT s.agent_id, s.state, s.sources FROM agent_policy_state s JOIN asset_agents g ON g.id = s.agent_id AND g.status = 'Active'`));
  const out = [];
  for (const p of pols) {
    const ids = p.published ? await reach(p.published) : [];
    const mine = st.filter(x => ids.includes(x.agent_id));
    out.push({ ...p, summary: describe(p.published || p.draft), deviceIds: ids, pendingChanges: p.published ? diffPolicy(p.published, p.draft) : [], devices: ids.length, applied: mine.filter(x => x.state === "Applied").length, failed: mine.filter(x => x.state === "Failed").length, pending: ids.length - mine.filter(x => x.state === "Applied" || x.state === "Failed").length });
  }
  res.json({ policies: out, settings: SETTINGS, categories: WEB_CATEGORIES.map(c => ({ key: c.key, label: c.label, count: c.domains.length, domains: c.domains })), canEdit: l.write, canApprove: l.admin, makerChecker: await makerChecker(), canSettings: l.superAdmin });
}));

router.post("/agent-policies", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.write) return fail(res, 403, NO);
  const name = String(req.body?.name || "").trim().slice(0, 120); if (name.length < 3) return fail(res, 400, "Name the policy");
  const draft = { settings: cleanSettings(req.body?.settings), audience: cleanAudience(req.body?.audience), priority: Math.max(1, Math.min(999, Math.round(Number(req.body?.priority) || 100))), validUntil: req.body?.validUntil || null };
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const [r] = rowsOf(await db.execute(sql`INSERT INTO agent_policies (name, description, draft, created_by, updated_by) VALUES (${name}, ${String(req.body?.description || "").slice(0, 500) || null}, ${JSON.stringify(draft)}::jsonb, ${by}, ${by}) RETURNING id`));
  await db.execute(sql`UPDATE agent_policies SET code = 'AGP-' || lpad(id::text, 4, '0') WHERE id = ${r.id}`);
  await audit(r.id, "create", by, `Device policy draft "${name}": ${describe(draft)}`, draft);
  res.status(201).json({ id: r.id });
}));

router.patch("/agent-policies/:id", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.write) return fail(res, 403, NO);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM agent_policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  if (p.status === "Awaiting approval") return fail(res, 400, "It is waiting for approval — approve or send it back first");
  const cur = parse(p.draft) || {};
  const draft = { settings: req.body?.settings !== undefined ? cleanSettings(req.body.settings) : cur.settings || {}, audience: req.body?.audience !== undefined ? cleanAudience(req.body.audience) : cur.audience || { all: true },
    priority: req.body?.priority !== undefined ? Math.max(1, Math.min(999, Math.round(Number(req.body.priority) || 100))) : cur.priority || 100, validUntil: req.body?.validUntil !== undefined ? (req.body.validUntil || null) : cur.validUntil || null };
  const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 120) : p.name; if (name.length < 3) return fail(res, 400, "Name the policy");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  await db.execute(sql`UPDATE agent_policies SET name = ${name}, description = ${req.body?.description !== undefined ? String(req.body.description).slice(0, 500) : p.description}, draft = ${JSON.stringify(draft)}::jsonb,
    status = CASE WHEN status = 'Published' THEN 'Published' ELSE 'Draft' END, updated_by = ${by}, updated_at = now() WHERE id = ${p.id}`);
  const ch = diffPolicy(cur, draft, p.name, name);
  await audit(p.id, "edit", by, `${p.code} "${name}" edited (not live until approved)${ch.length ? ` — ${ch.join("; ")}` : " — no change"}`, { before: cur, after: draft, changes: ch });
  res.json({ ok: true, note: p.status === "Published" ? "Saved as changes — submit for approval; devices keep the published version until then" : undefined });
}));

/** 2.38 — history of one policy: every create / edit / submit / approve / send back / push / unpublish / clone, with what changed */
router.get("/agent-policies/:id/history", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const id = Number(req.params.id);
  const rows = rowsOf(await db.execute(sql`SELECT id, performed_at AS at, action, performed_by AS "by", summary, new_values AS "values" FROM audit_logs WHERE entity_type = 'agent_policy' AND entity_id = ${id} ORDER BY performed_at DESC, id DESC LIMIT 1000`));
  const versions = rowsOf(await db.execute(sql`SELECT version, content, submitted_by AS "submittedBy", approved_by AS "approvedBy", published_at AS "publishedAt", note FROM agent_policy_versions WHERE policy_id = ${id} ORDER BY version`));
  const vs = versions.map((v, i) => ({ version: v.version, publishedAt: v.publishedAt, submittedBy: v.submittedBy, approvedBy: v.approvedBy, note: v.note, summary: describe(parse(v.content)), changes: i ? diffPolicy(parse(versions[i - 1].content), parse(v.content)) : ["First version"] })).reverse();
  res.json({ rows: rows.map(r => { const v = parse(r.values) || {}; return { id: r.id, at: r.at, action: r.action, by: r.by, summary: r.summary, changes: Array.isArray(v.changes) ? v.changes : null }; }), versions: vs });
}));

/** 2.38 — compliance report: for every computer, who uses it (roles, department), which policies apply, and per setting what is required,
 *  from which policy, and whether the device has applied it (Compliant / Failed / Pending / Not reported). Summary by role. */
router.get("/agent-policy-report", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const { reportRows } = await import("../lib/agent-policies");
  const rows = await reportRows();
  const byRole = new Map<string, any>();
  for (const r of rows) for (const role of (r.roles.length ? r.roles : ["(no role)"])) {
    const g = byRole.get(role) || { role, devices: 0, employees: new Set<number>(), compliant: 0, partial: 0, notReported: 0, noPolicy: 0, missing: {} as Record<string, number>, policies: {} as Record<string, number> };
    g.devices++; if (r.employeeId) g.employees.add(r.employeeId);
    if (!r.settings.length) g.noPolicy++; else if (r.status === "Compliant") g.compliant++; else if (r.status === "Not reported") g.notReported++; else g.partial++;
    for (const s of r.settings) if (s.status !== "Compliant") g.missing[s.label] = (g.missing[s.label] || 0) + 1;
    for (const p of r.policies) g.policies[`${p.code} ${p.name}`] = (g.policies[`${p.code} ${p.name}`] || 0) + 1;
    byRole.set(role, g);
  }
  const summary = [...byRole.values()].map(g => ({ ...g, employees: g.employees.size, pct: g.devices ? Math.round(g.compliant * 100 / g.devices) : 0,
    missing: Object.entries(g.missing).sort((a: any, b: any) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`), policies: Object.entries(g.policies).sort((a: any, b: any) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`) }))
    .sort((a, b) => a.role.localeCompare(b.role));
  void audit(0, "report_view", await getPerformedBy(uid(req)).catch(() => "Admin"), `Device policy compliance report opened (${rows.length} computers)`);
  res.json({ rows, summary, at: new Date().toISOString() });
}));

/** 2.36 (ITH-237) — clone: a new Draft with the same settings and audience (from the published version if there is one) */
router.post("/agent-policies/:id/clone", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.write) return fail(res, 403, NO);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM agent_policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  const src = parse(p.published) || parse(p.draft) || {};
  const draft = { settings: cleanSettings(src.settings || {}), audience: cleanAudience(src.audience || { all: true }), priority: src.priority || 100, validUntil: src.validUntil || null };
  let name = String(req.body?.name || "").trim().slice(0, 120) || `Copy of ${p.name}`.slice(0, 120);
  if (name.length < 3) return fail(res, 400, "Name the policy");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const [r] = rowsOf(await db.execute(sql`INSERT INTO agent_policies (name, description, draft, created_by, updated_by) VALUES (${name}, ${p.description}, ${JSON.stringify(draft)}::jsonb, ${by}, ${by}) RETURNING id`));
  await db.execute(sql`UPDATE agent_policies SET code = 'AGP-' || lpad(id::text, 4, '0') WHERE id = ${r.id}`);
  const [n] = rowsOf(await db.execute(sql`SELECT code FROM agent_policies WHERE id = ${r.id}`));
  await audit(r.id, "clone", by, `${n.code} "${name}" cloned from ${p.code} "${p.name}"${p.published ? ` v${p.version}` : " (draft)"} — Draft, needs approval: ${describe(draft)}`, draft);
  res.status(201).json({ id: r.id, code: n.code, name });
}));

router.post("/agent-policies/:id/:action", requireAuth, (req, _res, next) => ["submit", "approve", "reject", "unpublish", "push"].includes(String(req.params.action)) ? next() : next("route"), wrap(async (req, res) => {
  const l = await lv(req); const action = String(req.params.action); const note = String(req.body?.note || "").trim().slice(0, 1000);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM agent_policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin"); const draft = parse(p.draft);
  if (action === "submit") {
    if (!l.write) return fail(res, 403, NO);
    if (p.status === "Awaiting approval") return fail(res, 400, "Already waiting for approval");
    if (!Object.keys(draft?.settings || {}).length) return fail(res, 400, "Choose at least one setting");
    try { cleanAudience(draft?.audience); } catch (e: any) { return fail(res, 400, e.message); }   // 2.38: default drafts come without an audience
    await db.execute(sql`UPDATE agent_policies SET status = 'Awaiting approval', submitted_by = ${by}, submitted_by_id = ${uid(req) ?? null}, submitted_at = now(), review_note = ${note || null} WHERE id = ${p.id}`);
    await audit(p.id, "submit", by, `${p.code} "${p.name}" submitted for approval${note ? ` — ${note}` : ""}`);
    if (!(await makerChecker()) && l.admin) return approve();
    return res.json({ ok: true, status: "Awaiting approval" });
  }
  if (action === "approve") return approve();
  if (action === "reject") {
    if (!l.admin) return fail(res, 403, "Only the Super Admin or Agent Admin can approve or send back");
    if (p.status !== "Awaiting approval") return fail(res, 400, "Nothing waiting for approval");
    if (note.length < 5) return fail(res, 400, "Say why it is sent back");
    await db.execute(sql`UPDATE agent_policies SET status = CASE WHEN published IS NOT NULL THEN 'Published' ELSE 'Draft' END, review_note = ${note} WHERE id = ${p.id}`);
    await audit(p.id, "reject", by, `${p.code} "${p.name}" sent back — ${note}`);
    return res.json({ ok: true });
  }
  if (action === "unpublish") {
    if (!l.admin) return fail(res, 403, "Only the Super Admin or Agent Admin can unpublish");
    if (!p.published) return fail(res, 400, "Not published");
    if (note.length < 5) return fail(res, 400, "Say why it is taken off");
    await db.execute(sql`UPDATE agent_policies SET status = 'Unpublished', published = NULL, review_note = ${note} WHERE id = ${p.id}`);
    await audit(p.id, "unpublish", by, `${p.code} "${p.name}" unpublished — devices go back to their other policies at the next report. ${note}`);
    const n = await pushAll(by); return res.json({ ok: true, pushed: n });
  }
  if (action === "push") {
    if (!l.write) return fail(res, 403, NO);
    if (!p.published) return fail(res, 400, "Publish it first");
    const ids = await reach(parse(p.published)); if (!ids.length) return res.json({ ok: true, pushed: 0 });
    await db.execute(sql`UPDATE asset_agents SET refresh_requested_at = now(), refresh_requested_by = ${by} WHERE id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)})`);
    await audit(p.id, "push", by, `${p.code} "${p.name}" pushed now to ${ids.length} device(s)`);
    return res.json({ ok: true, pushed: ids.length });
  }
  async function approve() {
    if (!l.admin) return fail(res, 403, "Only the Super Admin or Agent Admin can approve");
    const [q] = rowsOf(await db.execute(sql`SELECT * FROM agent_policies WHERE id = ${p.id}`));
    if (q.status !== "Awaiting approval") return fail(res, 400, "Nothing waiting for approval");
    if ((await makerChecker()) && q.submitted_by_id && q.submitted_by_id === uid(req)) return fail(res, 400, "Maker-checker: someone else must approve what you submitted (or switch off maker-checker in Agent settings)");
    const content = parse(q.draft); const ver = q.version + 1;
    await db.execute(sql`INSERT INTO agent_policy_versions (policy_id, version, content, submitted_by, approved_by, note) VALUES (${q.id}, ${ver}, ${JSON.stringify(content)}::jsonb, ${q.submitted_by}, ${by}, ${note || null})`);
    await db.execute(sql`UPDATE agent_policies SET status = 'Published', published = ${JSON.stringify(content)}::jsonb, version = ${ver}, approved_by = ${by}, approved_at = now() WHERE id = ${q.id}`);
    const ch = diffPolicy(parse(q.published), content);
    await audit(q.id, "publish", by, `${q.code} "${q.name}" v${ver} approved and published (submitted by ${String(q.submitted_by || "").replace(/ <.*>$/, "")})${q.published ? ` — changes: ${ch.join("; ") || "none"}` : `: ${describe(content)}`}`, { content, changes: ch });
    const n = await pushAll(by);
    return res.json({ ok: true, status: "Published", version: ver, pushed: n });
  }
}));
/** ask every Active device to report now so the new settings reach them within a minute */
async function pushAll(by: string) {
  const r = rowsOf(await db.execute(sql`UPDATE asset_agents SET refresh_requested_at = now(), refresh_requested_by = ${by} WHERE status = 'Active' RETURNING id`)); return r.length;
}

router.get("/agent-policies/:id/devices", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM agent_policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  const content = parse(p.published) || parse(p.draft); const ids = await reach(content);
  const rows = ids.length ? rowsOf(await db.execute(sql`SELECT g.id, g.hostname, g.last_seen_at AS "lastSeenAt", g.agent_version AS "agentVersion", e.name AS employee, e.employee_code AS "employeeCode",
      s.state, s.sources, s.results, s.applied_at AS "appliedAt", s.sent_at AS "sentAt"
    FROM asset_agents g LEFT JOIN assets a ON a.id = g.asset_id LEFT JOIN users e ON e.id = coalesce(CASE WHEN a.status = 'Allocated' THEN a.owner_id END, g.user_id)
    LEFT JOIN agent_policy_state s ON s.agent_id = g.id WHERE g.id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) ORDER BY g.hostname`)) : [];
  const versions = rowsOf(await db.execute(sql`SELECT version, content, submitted_by AS "submittedBy", approved_by AS "approvedBy", published_at AS "publishedAt", note FROM agent_policy_versions WHERE policy_id = ${p.id} ORDER BY version DESC`)).map(v => ({ ...v, summary: describe(parse(v.content)) }));
  // which settings this policy actually wins on each device
  res.json({ devices: rows.map(r => { const src = parse(r.sources) || {}; const wins = Object.entries(src).filter(([, v]: any) => v?.id === p.id).map(([k]) => k);
    return { ...r, sources: undefined, wins, overridden: Object.keys((content || {}).settings || {}).filter(k => !wins.includes(k) && src[k]).map(k => ({ key: k, by: src[k].code })),
      oldAgent: r.agentVersion && r.agentVersion.split(".").map(Number).reduce((a: number, n: number, i: number) => a + n * [10000, 100, 1][i], 0) < 10500 }; }), versions });
}));

/** lists for the "applies to" picker */
router.get("/agent-policy-options", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const departments = rowsOf(await db.execute(sql`SELECT key AS value, label FROM masters WHERE category = 'department' AND coalesce(is_active, true) ORDER BY label`).catch(() => ({ rows: [] })));
  const roles = rowsOf(await db.execute(sql`SELECT id::text AS value, name AS label FROM roles ORDER BY name`));
  const people = rowsOf(await db.execute(sql`SELECT id::text AS value, name || coalesce(' · ' || employee_code, '') AS label FROM users WHERE is_active ORDER BY name`));
  const devices = rowsOf(await db.execute(sql`SELECT g.id::text AS value, g.hostname || coalesce(' · ' || s.asset_tag, '') || coalesce(' · ' || e.name, '') AS label FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id
    LEFT JOIN users e ON e.id = coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id) WHERE g.status = 'Active' ORDER BY g.hostname`));
  res.json({ departments, roles, people, devices });
}));

/** status of every device: what it should have, where each setting comes from, what it reported */
router.get("/agent-policy-status", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const rows = rowsOf(await db.execute(sql`SELECT g.id, g.hostname, g.agent_version AS "agentVersion", g.last_seen_at AS "lastSeenAt", e.id AS "employeeId", e.name AS employee, e.employee_code AS "employeeCode",
      s.state, s.desired, s.sources, s.results, s.applied_at AS "appliedAt" FROM asset_agents g LEFT JOIN assets a ON a.id = g.asset_id
      LEFT JOIN users e ON e.id = coalesce(CASE WHEN a.status = 'Allocated' THEN a.owner_id END, g.user_id) LEFT JOIN agent_policy_state s ON s.agent_id = g.id
    WHERE g.status = 'Active' ORDER BY s.state = 'Failed' DESC, g.hostname`));
  res.json({ rows });
}));

router.put("/agent-policy-settings", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.superAdmin) return fail(res, 403, "Only the Super Admin can switch maker-checker");
  const on = req.body?.makerChecker !== false; const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('agentPolicies.makerChecker', ${JSON.stringify(on)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  await audit(0, "settings", by, `Device policies: maker-checker ${on ? "on (a second person approves)" : "off (Agent Admin / Super Admin publish directly)"}`);
  res.json({ ok: true, makerChecker: on });
}));

/** NIYTRI Agent audit trail */
router.get("/agent-audit", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
  const from = day(req.query.from) || new Date(Date.now() + 330 * 60e3 - 29 * 86400e3).toISOString().slice(0, 10), to = day(req.query.to) || new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  const q = String(req.query.q || "").trim().toLowerCase();
  const rows = rowsOf(await db.execute(sql`SELECT id, performed_at AS at, entity_type AS area, entity_id AS "entityId", action, performed_by AS "by", summary FROM audit_logs
    WHERE (entity_type IN ('agent_policy', 'usb_request', 'agent_push', 'device', 'asset_agent', 'asset_agent_code', 'asset_agent_alert', 'agent_tracking', 'device_chat', 'usb_file_alert') OR (entity_type = 'setting' AND action LIKE 'agent_%'))
      AND (performed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date AND (${q} = '' OR lower(concat_ws(' ', action, performed_by, summary)) LIKE ${"%" + q + "%"})
    ORDER BY performed_at DESC LIMIT 5000`));
  res.json({ from, to, rows });
}));

export default router;
export { merge, rankFor };

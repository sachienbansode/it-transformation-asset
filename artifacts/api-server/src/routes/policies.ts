import { Router, type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";

/*
 * Policies & notices with recorded acceptance.
 *  - Admin: draft → publish (immutable version snapshot + SHA-256 of the text) → users are notified (in-app, email, push).
 *    Editing a published policy and publishing again creates a new version that everyone must accept again.
 *  - Requirement: Mandatory (accept only; after the grace days the app is locked until accepted), Optional (accept / decline,
 *    can be withdrawn), Information (acknowledge).
 *  - Every decision is kept (append-only): who, which version, text hash, time, IP, browser, method.
 *  - Audience: everyone, or roles / departments / internal-external; built-in notices can target their own group (device agent).
 */

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const sha = (t: string) => crypto.createHash("sha256").update(t, "utf8").digest("hex");
const s = (v: unknown, max = 20000) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim().slice(0, max));
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
const uid = (req: Request) => (req.session as any)?.userId as number | undefined;
/** ITH-124 — Policy Register is its own module: role permission "policies" (read = see register / reports, write = create, edit, publish). Super Admin always. */
async function admin(req: Request, level: "read" | "write" = "write") { const a = await getAccess(req); return !!a && can(a, "policies", level); }
/** 2.27 (ITH-219) — only the Super Admin and the Policy Owner role (full rights on the Policy Register) may download policy PDFs */
async function canDownloadPdf(req: Request) {
  const a = await getAccess(req); if (!a) return false; if (a.isAdmin) return true;
  const r = rowsOf(await db.execute(sql`SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ${uid(req)!} AND r.name = 'Policy Owner' LIMIT 1`));
  return r.length > 0;
}
async function superAdmin(req: Request) { const a = await getAccess(req); return !!a?.isAdmin; }
const NO_ACCESS = "Your role does not include the Policy Register (ask an administrator: Roles & Permissions › Policy Register)";

/* ── who a policy applies to ───────────────────────────────────────────── */
type Aud = { all?: boolean; roles?: number[]; departments?: string[]; userTypes?: string[]; agentUsers?: boolean; users?: number[] };
function audSql(a: Aud) {
  if (a.all) return sql`u.is_active`;
  const parts = [];
  if (a.roles?.length) parts.push(sql`u.id IN (SELECT user_id FROM user_roles WHERE role_id IN (${sql.join(a.roles.map(Number).filter(Boolean).map(x => sql`${x}`), sql`, `)}))`);
  if (a.departments?.length) { const ds = () => sql.join(a.departments!.map(d => sql`${String(d).toLowerCase()}`), sql`, `);   // department key or its label
    parts.push(sql`(lower(coalesce(u.department, '')) IN (${ds()}) OR lower(coalesce(u.department, '')) IN (SELECT lower(key) FROM masters WHERE category = 'department' AND lower(label) IN (${ds()})))`); }
  if (a.users?.length) parts.push(sql`u.id IN (${sql.join(a.users.map(Number).filter(Boolean).map(x => sql`${x}`), sql`, `)})`);
  if (a.userTypes?.length) parts.push(sql`coalesce(u.user_type, 'internal') IN (${sql.join(a.userTypes.map(t => sql`${t}`), sql`, `)})`);
  if (a.agentUsers) parts.push(sql`(u.id IN (SELECT user_id FROM asset_agent_codes WHERE user_id IS NOT NULL) OR u.id IN (SELECT user_id FROM asset_agents WHERE user_id IS NOT NULL))`);
  if (!parts.length) return sql`false`;
  return sql`u.is_active AND (${sql.join(parts, sql` OR `)})`;
}
/* 2.30 (ITH-224): p.audience = who must ACCEPT; p.read_audience = who can READ (null = same people). Readers = both groups. */
const readAudOf = (p: any): Aud | null => { let r = p.read_audience; if (typeof r === "string") { try { r = JSON.parse(r); } catch { r = null; } } return r && typeof r === "object" ? r : null; };
const readerSql = (p: any) => { const r = readAudOf(p); return r ? sql`((${audSql(r)}) OR (${audSql(p.audience || {})}))` : audSql(p.audience || {}); };
function cleanAud(a: any, what: string): Aud {
  const x = a || { all: true };
  const out: Aud = x.all ? { all: true } : { roles: (x.roles || []).map(Number).filter(Boolean), departments: (x.departments || []).map(String).filter(Boolean), userTypes: (x.userTypes || []).filter((t: string) => ["internal", "external"].includes(t)), users: (x.users || []).map(Number).filter(Boolean), ...(x.agentUsers ? { agentUsers: true } : {}) };
  if (!out.all && !out.roles?.length && !out.departments?.length && !out.userTypes?.length && !out.users?.length && !out.agentUsers) throw Object.assign(new Error(`Choose who ${what} (everyone, or roles / departments / user type / selected employees)`), { status: 400 });
  return out;
}
/** Everyone who can read the policy, with: must they accept, their decision (this version), when they first opened it, acknowledged. */
async function readerRows(p: any, version = p.version) {
  return rowsOf(await db.execute(sql`
    SELECT u.id AS "userId", u.name, u.email, u.employee_code AS "employeeCode", coalesce(m.label, u.department) AS department, coalesce(u.user_type, 'internal') AS "userType",
           (${audSql(p.audience || {})}) AS "mustAccept",
           d.decision, d.at AS "decidedAt", d.method,
           r.first_opened_at AS "openedAt", r.last_opened_at AS "lastOpenedAt", r.open_count AS "opens", r.acknowledged_at AS "acknowledgedAt"
    FROM users u
    LEFT JOIN masters m ON m.category = 'department' AND lower(m.key) = lower(coalesce(u.department, ''))
    LEFT JOIN LATERAL (SELECT decision, at, method FROM policy_acceptances a WHERE a.policy_id = ${p.id} AND a.user_id = u.id AND a.version = ${version} ORDER BY a.at DESC, a.id DESC LIMIT 1) d ON true
    LEFT JOIN policy_reads r ON r.policy_id = ${p.id} AND r.version = ${version} AND r.user_id = u.id
    WHERE ${readerSql(p)} ORDER BY u.name`));
}

/** Latest decision per user for the current version of one policy. */
async function statusRows(p: any) {
  return rowsOf(await db.execute(sql`
    SELECT u.id AS "userId", u.name, u.email, u.employee_code AS "employeeCode", u.department, coalesce(u.user_type, 'internal') AS "userType",
           d.decision, d.at, d.method, d.user_agent AS "userAgent", d.version AS "decidedVersion",
           (SELECT max(version) FROM policy_acceptances x WHERE x.policy_id = ${p.id} AND x.user_id = u.id AND x.decision = 'Accepted') AS "lastAcceptedVersion"
    FROM users u
    LEFT JOIN LATERAL (SELECT decision, at, method, user_agent, version FROM policy_acceptances a WHERE a.policy_id = ${p.id} AND a.user_id = u.id AND a.version = ${p.version} ORDER BY a.at DESC, a.id DESC LIMIT 1) d ON true
    WHERE ${audSql(p.audience || {})} ORDER BY u.name`));
}
/** Deadline = days after publishing, or after a resend / reactivation that restarted the clock. */
const overdueAt = (p: any) => {
  if (!p.published_at) return null;
  const base = Math.max(new Date(p.published_at).getTime(), p.due_from ? new Date(p.due_from).getTime() : 0);
  return new Date(base + (Number(p.due_days) || 0) * 86_400_000);
};

/** Policies that apply to a user, with that user's state. */
export async function policiesFor(userId: number) {
  const pol = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE status = 'Published' AND version > 0 ORDER BY published_at DESC`));
  const out: any[] = [];
  for (const p of pol) {
    const [hit] = rowsOf(await db.execute(sql`SELECT (${audSql(p.audience || {})}) AS must FROM users u WHERE u.id = ${userId} AND ${readerSql(p)}`));
    if (!hit) continue;
    const must = hit.must === true;
    const [rd] = rowsOf(await db.execute(sql`SELECT first_opened_at, acknowledged_at FROM policy_reads WHERE policy_id = ${p.id} AND version = ${p.version} AND user_id = ${userId}`));
    const [d] = rowsOf(await db.execute(sql`SELECT decision, at, version FROM policy_acceptances WHERE policy_id = ${p.id} AND user_id = ${userId} AND version = ${p.version} ORDER BY at DESC, id DESC LIMIT 1`));
    const [v] = rowsOf(await db.execute(sql`SELECT title, body, body_sha256, change_note, published_at, document_id, (SELECT file_name FROM policy_documents d WHERE d.id = policy_versions.document_id) AS document_name, (SELECT pages FROM policy_documents d WHERE d.id = policy_versions.document_id) AS document_pages FROM policy_versions WHERE policy_id = ${p.id} AND version = ${p.version}`));
    const accepted = d?.decision === "Accepted";
    const decided = !!d && d.decision !== "Withdrawn";
    const due = overdueAt(p);
    out.push({ documentId: v?.document_id || null, documentName: v?.document_name || null, documentPages: v?.document_pages || null, id: p.id, code: p.code, title: v?.title || p.title, category: p.category, requirement: p.requirement, version: p.version, body: v?.body || p.body, changeNote: v?.change_note,
      publishedAt: p.published_at, dueAt: must && p.requirement === "Mandatory" ? due : null, allowWithdraw: must && p.allow_withdraw && p.requirement === "Optional",
      decision: d?.decision || null, decidedAt: d?.at || null,
      // 2.30: readers who need not accept are never pending, overdue or halted
      mustAccept: must, openedAt: rd?.first_opened_at || null, acknowledgedAt: rd?.acknowledged_at || null,
      pending: must && (p.requirement === "Mandatory" || p.requirement === "Information" ? !accepted : !decided),
      blockAccess: must && p.requirement === "Mandatory" && p.block_access !== false,
      overdue: must && p.requirement === "Mandatory" && !accepted && !!due && due < new Date(),
      // access is halted only when the policy says so
      halts: must && p.requirement === "Mandatory" && p.block_access !== false && !accepted && !!due && due < new Date() });
  }
  return out;
}

/** Record one decision (used by the app and by the device-agent download page). */
export async function recordDecision(p: any, userId: number, decision: string, meta: { method: string; ip?: string | null; userAgent?: string | null; note?: string | null }) {
  const [v] = rowsOf(await db.execute(sql`SELECT body_sha256 FROM policy_versions WHERE policy_id = ${p.id} AND version = ${p.version}`));
  await db.execute(sql`INSERT INTO policy_acceptances (policy_id, version, user_id, decision, body_sha256, method, ip, user_agent, note)
    VALUES (${p.id}, ${p.version}, ${userId}, ${decision}, ${v?.body_sha256 || sha(p.body || "")}, ${meta.method}, ${meta.ip || null}, ${String(meta.userAgent || "").slice(0, 300) || null}, ${meta.note || null})`);
  gateCache.delete(userId);
}

/* ── lock the app while a mandatory policy is overdue ─────────────────── */
const gateCache = new Map<number, { at: number; blocked: string | null }>();
const OPEN = [/^\/auth(\/|$)/, /^\/my-policies(\/|$)/, /^\/policies(\/|$)/, /^\/policies-people$/, /^\/notifications(\/|$)/, /^\/push(\/|$)/, /^\/config$/, /^\/masters$/, /^\/healthz$/, /^\/agent\//, /^\/central(\/|$)/, /^\/auditor(\/|$)/];
export async function policyGate(req: Request, res: Response, next: NextFunction) {
  try { const { moduleOn } = await import("../lib/modules"); if (!(await moduleOn("policies"))) return next(); } catch { /* keep the gate */ }
  const id = uid(req); if (!id || OPEN.some(r => r.test(req.path))) return next();
  let c = gateCache.get(id);
  if (!c || Date.now() - c.at > 60_000) {
    try { const l = await policiesFor(id); const o = l.find(x => x.halts); c = { at: Date.now(), blocked: o ? o.title : null }; gateCache.set(id, c); }
    catch { return next(); }
  }
  if (c.blocked) { res.status(428).json({ error: `Please read and accept "${c.blocked}" to continue (My Policies).`, policyRequired: true }); return; }
  next();
}


/* ── ITH-124 policy PDF: uploaded through the normal storage step, then moved into the database (immutable, per version,
   access-controlled — there is no public file URL). Only real PDFs are accepted. ── */
const MAX_PDF = 20 * 1024 * 1024;
async function attachDocument(policyId: number, objectPath: string, by: string) {
  const { readObject, deleteObject } = await import("./storage");
  let f: { buffer: Buffer; name: string | null };
  try { f = await readObject(String(objectPath)); } catch { throw Object.assign(new Error("The uploaded file was not found — upload it again"), { status: 400 }); }
  const buf = f.buffer; const name = String(f.name || "policy.pdf").slice(0, 200);
  const reject = async (msg: string) => { await deleteObject(String(objectPath)).catch(() => false); return Object.assign(new Error(msg), { status: 400 }); };   // never keep a refused file
  if (!/\.pdf$/i.test(name) || buf.subarray(0, 5).toString("latin1") !== "%PDF-") throw await reject("Only PDF documents can be attached");
  if (buf.length > MAX_PDF) throw await reject("The PDF is larger than 20 MB");
  if (/\/Encrypt\b/.test(buf.subarray(0, Math.min(buf.length, 4_000_000)).toString("latin1"))) throw await reject("The PDF is password-protected — upload an unprotected copy");
  const pages = (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length || null;
  // 2.14: with cloud storage the PDF goes to policies/<code>/<code>_<date>_<name>.pdf; otherwise it stays in the database
  const { fileStore, keyOf, FOLDERS, safeName, stamp, putObject } = await import("../lib/file-store");
  const cloud = await fileStore().catch(() => null); let objectKey: string | null = null;
  if (cloud) {
    const [pc] = rowsOf(await db.execute(sql`SELECT code FROM policies WHERE id = ${policyId}`)); const code = String(pc?.code || `policy-${policyId}`);
    objectKey = keyOf(cloud, FOLDERS.policies, code, `${code}_${stamp()}_${safeName(name)}`);
    try { await putObject(cloud, objectKey, buf); } catch (e: any) { throw Object.assign(new Error(`Could not save the PDF to cloud storage: ${e.message}`), { status: 502 }); }
  }
  const [d] = rowsOf(await db.execute(sql`INSERT INTO policy_documents (policy_id, file_name, size_bytes, pages, sha256, data, uploaded_by, object_key, store_cfg)
    VALUES (${policyId}, ${name}, ${buf.length}, ${pages}, ${crypto.createHash("sha256").update(buf).digest("hex")}, ${cloud ? null : buf}, ${by}, ${objectKey}, ${cloud ? JSON.stringify(cloud) : null}::jsonb) RETURNING id, file_name, size_bytes, pages, sha256`));
  await deleteObject(String(objectPath)).catch(() => false);
  return d;
}
const docInfo = async (id: number | null) => id ? rowsOf(await db.execute(sql`SELECT id, file_name AS "name", size_bytes AS "size", pages, sha256, uploaded_by AS "by", uploaded_at AS "at" FROM policy_documents WHERE id = ${id}`))[0] || null : null;

/* ═══ user ═══════════════════════════════════════════════════════════════ */
router.get("/my-policies", requireAuth, wrap(async (req, res) => {
  const list = await policiesFor(uid(req)!);
  const history = rowsOf(await db.execute(sql`SELECT a.id, a.policy_id AS "policyId", p.title, p.code, p.category AS type, p.requirement, a.version, a.decision, a.method, a.at
    FROM policy_acceptances a JOIN policies p ON p.id = a.policy_id WHERE a.user_id = ${uid(req)!} ORDER BY a.at DESC LIMIT 200`));
  res.json({ policies: list, pending: list.filter(x => x.pending).length, blocking: list.filter(x => x.halts).length, history });
}));

router.post("/my-policies/:id/decision", requireAuth, wrap(async (req, res) => {
  const me = uid(req)!; const id = Number(req.params.id);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${id} AND status = 'Published'`));
  if (!p) return fail(res, 404, "Policy not found");
  const mine = (await policiesFor(me)).find(x => x.id === id);
  if (!mine) return fail(res, 403, "This policy does not apply to you");
  if (!mine.mustAccept) return fail(res, 400, "You do not need to accept this policy — it is shared for your information (use Mark as read)");
  const decision = String(req.body?.decision || "");
  if (Number(req.body?.version) !== Number(p.version)) return fail(res, 409, "A newer version has been published — read it again before accepting");
  if (!["Accepted", "Declined", "Withdrawn"].includes(decision)) return fail(res, 400, "Decision must be Accepted, Declined or Withdrawn");
  if (decision !== "Accepted" && p.requirement !== "Optional") return fail(res, 400, `${p.requirement === "Mandatory" ? "A mandatory policy" : "A notice"} can only be accepted`);
  if (decision === "Withdrawn") {
    if (!p.allow_withdraw) return fail(res, 400, "This consent cannot be withdrawn here — contact IT");
    const [d] = rowsOf(await db.execute(sql`SELECT decision FROM policy_acceptances WHERE policy_id = ${id} AND user_id = ${me} AND version = ${p.version} ORDER BY at DESC, id DESC LIMIT 1`));
    if (d?.decision !== "Accepted") return fail(res, 400, "Nothing to withdraw");
  }
  if (req.body?.confirm !== true && decision === "Accepted") return fail(res, 400, "Tick “I have read and understood” to accept");
  await recordDecision(p, me, decision, { method: "web", ip: req.ip, userAgent: req.get("user-agent"), note: s(req.body?.note, 500) });
  const by = await getPerformedBy(me).catch(() => "User");
  void logAudit({ entityType: "policy", entityId: id, action: decision.toLowerCase(), performedBy: by, summary: `${decision} ${p.code} v${p.version}: ${p.title}` }).catch(() => {});
  res.json({ ok: true });
}));

/** 2.30: record that the person opened the policy (and, optionally, "Mark as read"). */
router.post("/my-policies/:id/read", requireAuth, wrap(async (req, res) => {
  const me = uid(req)!; const id = Number(req.params.id);
  const mine = (await policiesFor(me)).find(x => x.id === id); if (!mine) return fail(res, 403, "This policy is not available to you");
  const ack = req.body?.acknowledge === true;
  await db.execute(sql`INSERT INTO policy_reads (policy_id, version, user_id, acknowledged_at) VALUES (${id}, ${mine.version}, ${me}, ${ack ? sql`now()` : sql`NULL`})
    ON CONFLICT (policy_id, version, user_id) DO UPDATE SET last_opened_at = now(), open_count = policy_reads.open_count + 1, acknowledged_at = coalesce(policy_reads.acknowledged_at, EXCLUDED.acknowledged_at)`);
  if (ack && !mine.acknowledgedAt) { const by = await getPerformedBy(me).catch(() => "User"); void logAudit({ entityType: "policy", entityId: id, action: "mark_read", performedBy: by, summary: `Marked as read ${mine.code} v${mine.version}: ${mine.title}` }).catch(() => {}); }
  res.json({ ok: true });
}));

/* ═══ admin ══════════════════════════════════════════════════════════════ */
router.get("/policies", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  const pol = rowsOf(await db.execute(sql`SELECT p.*, (SELECT body FROM policy_versions v WHERE v.policy_id = p.id AND v.version = p.version) AS published_body,
      (SELECT title FROM policy_versions v WHERE v.policy_id = p.id AND v.version = p.version) AS published_title,
      (SELECT requirement FROM policy_versions v WHERE v.policy_id = p.id AND v.version = p.version) AS published_requirement,
      (SELECT document_id FROM policy_versions v WHERE v.policy_id = p.id AND v.version = p.version) AS published_document_id FROM policies p ORDER BY p.updated_at DESC, p.id DESC`));
  const out = [];
  for (const p of pol) {
    let stats = null;
    if ((p.status === "Published" || p.status === "Inactive") && p.version > 0) {
      const r = await statusRows(p); const due = overdueAt(p);
      const acc = r.filter(x => x.decision === "Accepted").length, dec = r.filter(x => x.decision === "Declined").length;
      const pend = r.length - acc - dec;
      const rr = await readerRows(p);
      stats = { audience: r.length, accepted: acc, declined: dec, pending: pend, overdue: p.status === "Published" && p.requirement === "Mandatory" && p.block_access !== false && due && due < new Date() ? r.length - acc : 0,
        readers: rr.length, opened: rr.filter(x => x.openedAt).length, readOnly: rr.filter(x => !x.mustAccept).length, acknowledged: rr.filter(x => !x.mustAccept && x.acknowledgedAt).length };
    }
    out.push({ id: p.id, code: p.code, title: p.title, category: p.category, body: p.body, requirement: p.requirement, audience: p.audience, readAudience: readAudOf(p), dueDays: p.due_days, allowWithdraw: p.allow_withdraw,
      push: p.push, blockAccess: p.block_access !== false, status: p.status, version: p.version, publishedAt: p.published_at, publishedBy: p.published_by, systemKey: p.system_key, updatedAt: p.updated_at, statusNote: p.status_note, dueAt: p.version > 0 ? overdueAt(p) : null,
      unpublishedChanges: p.version > 0 && (p.body !== p.published_body || p.title !== p.published_title || p.requirement !== p.published_requirement || (p.document_id ?? null) !== (p.published_document_id ?? null)),
      document: await docInfo(p.document_id), publishedDocumentId: p.published_document_id ?? null, stats });
  }
  res.json(out);
}));

function readPolicy(b: any) {
  const title = s(b.title, 200); if (!title || title.length < 3) throw Object.assign(new Error("Title is required"), { status: 400 });
  const body = s(b.body) || ""; if (body.length < 20 && !b.__hasDocument) throw Object.assign(new Error("Write the policy text (at least 20 characters) or upload the policy PDF"), { status: 400 });
  const category = ["Policy", "Notice", "Consent"].includes(b.category) ? b.category : "Policy";
  const requirement = ["Mandatory", "Optional", "Information"].includes(b.requirement) ? b.requirement : "Mandatory";
  const due = Math.round(Number(b.dueDays ?? 7)); if (!(due >= 0 && due <= 90)) throw Object.assign(new Error("Days to accept must be 0–90"), { status: 400 });
  const readAudience: Aud | null = b.readAudience === undefined || b.readAudience === null || b.readAudience?.same ? null : cleanAud(b.readAudience, "can read it");
  const a = b.audience || { all: true };
  const audience: Aud = a.all ? { all: true } : { roles: (a.roles || []).map(Number).filter(Boolean), departments: (a.departments || []).map(String).filter(Boolean), userTypes: (a.userTypes || []).filter((t: string) => ["internal", "external"].includes(t)), users: [...new Set<number>((a.users || []).map(Number).filter(Boolean))].slice(0, 2000), ...(a.agentUsers ? { agentUsers: true } : {}) };
  if (!audience.all && !audience.roles?.length && !audience.departments?.length && !audience.userTypes?.length && !audience.users?.length && !audience.agentUsers) throw Object.assign(new Error("Choose who must accept it (everyone, or roles / departments / user type / selected employees)"), { status: 400 });
  return { title, body, category, requirement, dueDays: due, audience, readAudience, allowWithdraw: b.allowWithdraw !== false, push: b.push !== false, blockAccess: requirement === "Mandatory" && b.blockAccess !== false };
}

router.post("/policies", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const v = readPolicy({ ...(req.body || {}), __hasDocument: !!req.body?.documentPath });
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const [n] = rowsOf(await db.execute(sql`SELECT coalesce(max(substring(code from 5)::int), 0) + 1 AS n FROM policies WHERE code ~ '^POL-[0-9]+$'`));
  const code = `POL-${String(n.n).padStart(4, "0")}`;
  const [r] = rowsOf(await db.execute(sql`INSERT INTO policies (code, title, category, body, requirement, audience, due_days, allow_withdraw, push, block_access, created_by, read_audience)
    VALUES (${code}, ${v.title}, ${v.category}, ${v.body}, ${v.requirement}, ${JSON.stringify(v.audience)}::jsonb, ${v.dueDays}, ${v.allowWithdraw}, ${v.push}, ${v.blockAccess}, ${by}, ${v.readAudience ? JSON.stringify(v.readAudience) : null}::jsonb) RETURNING id, code`));
  let doc: any = null;
  if (req.body?.documentPath) {
    try { doc = await attachDocument(r.id, req.body.documentPath, by); await db.execute(sql`UPDATE policies SET document_id = ${doc.id} WHERE id = ${r.id}`); }
    catch (e) { await db.execute(sql`DELETE FROM policies WHERE id = ${r.id}`); throw e; }
  }
  void logAudit({ entityType: "policy", entityId: r.id, action: "create", performedBy: by, summary: `Policy draft ${r.code}: ${v.title}${doc ? ` — PDF ${doc.file_name} (${Math.round(doc.size_bytes / 1024)} KB, #${String(doc.sha256).slice(0, 10)})` : ""}`, newValues: { title: v.title, requirement: v.requirement, audience: v.audience, document: doc?.file_name } }).catch(() => {});
  res.status(201).json(r);
}));

router.patch("/policies/:id", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const id = Number(req.params.id);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${id}`)); if (!p) return fail(res, 404, "Policy not found");
  if (p.status === "Retired") return fail(res, 400, "A retired policy cannot be edited — restore it first");
  const removeDoc = req.body?.removeDocument === true;
  const v = readPolicy({ ...{ title: p.title, body: p.body, category: p.category, requirement: p.requirement, dueDays: p.due_days, audience: p.audience, readAudience: readAudOf(p), allowWithdraw: p.allow_withdraw, push: p.push, blockAccess: p.block_access }, ...req.body,
    __hasDocument: !!req.body?.documentPath || (!!p.document_id && !removeDoc) });
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  let docId: number | null = removeDoc ? null : p.document_id; let doc: any = null;
  if (req.body?.documentPath) { doc = await attachDocument(id, req.body.documentPath, by); docId = doc.id; }
  await db.execute(sql`UPDATE policies SET title = ${v.title}, body = ${v.body}, category = ${v.category}, requirement = ${v.requirement}, audience = ${JSON.stringify(v.audience)}::jsonb, read_audience = ${v.readAudience ? JSON.stringify(v.readAudience) : null}::jsonb, due_days = ${v.dueDays},
    allow_withdraw = ${v.allowWithdraw}, push = ${v.push}, block_access = ${v.blockAccess}, document_id = ${docId}, updated_at = now() WHERE id = ${id}`);
  gateCache.clear();
  const ch = [v.title !== p.title && "title", v.body !== p.body && "text", doc && `PDF ${doc.file_name} (#${String(doc.sha256).slice(0, 10)})`, removeDoc && p.document_id && "PDF removed", v.requirement !== p.requirement && "acceptance type", JSON.stringify(v.audience) !== JSON.stringify(p.audience) && "who must accept", JSON.stringify(v.readAudience) !== JSON.stringify(readAudOf(p)) && "who can read", v.dueDays !== p.due_days && "days", v.blockAccess !== (p.block_access !== false) && "halt access"].filter(Boolean);
  audit(id, "edit", by, `Edited ${p.code}${ch.length ? `: ${ch.join(", ")}` : ""}${p.version > 0 ? " (unpublished)" : ""}`);
  res.json({ ok: true, note: p.version > 0 ? "Saved as changes — publish a new version for users to accept" : undefined });
}));

/** Publish: new immutable version; users in the audience are notified (in-app + email; push follows in-app). */
router.post("/policies/:id/publish", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const id = Number(req.params.id);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${id}`)); if (!p) return fail(res, 404, "Policy not found");
  if (p.status === "Retired") return fail(res, 400, "A retired policy cannot be published");
  const note = s(req.body?.changeNote, 500);
  if (p.version > 0 && !note) return fail(res, 400, "Say what changed in this version (shown to users)");
  if (String(p.body || "").length < 20 && !p.document_id) return fail(res, 400, "Add the policy text or a PDF before publishing");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const ver = p.version + 1;
  await db.transaction(async tx => {
    await tx.execute(sql`INSERT INTO policy_versions (policy_id, version, title, body, body_sha256, requirement, change_note, published_by, category, settings, document_id) VALUES (${id}, ${ver}, ${p.title}, ${p.body}, ${sha(p.body)}, ${p.requirement}, ${note || "First version"}, ${by}, ${p.category}, ${JSON.stringify(settingsOf(p))}::jsonb, ${p.document_id})`);
    await tx.execute(sql`UPDATE policies SET version = ${ver}, status = 'Published', published_at = now(), published_by = ${by}, due_from = NULL, status_note = NULL, updated_at = now() WHERE id = ${id}`);
  });
  gateCache.clear();
  const [np] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${id}`));
  let notified = 0;
  if (np.push) notified = await notifyAudience(np, ver === 1 ? "New" : "Updated");
  if (np.push) notified += await notifyReaders(np, ver === 1 ? "New" : "Updated");
  void logAudit({ entityType: "policy", entityId: id, action: "publish", performedBy: by, summary: `Published ${p.code} v${ver} (${p.requirement}): ${p.title}${note ? ` — ${note}` : ""}` }).catch(() => {});
  res.json({ ok: true, version: ver, notified });
}));

/* ── 2.08 (ITH-189): policy emails from editable templates; each person gets their own email ── */
const PE_KEY: Record<string, string> = { New: "policy_new", Updated: "policy_updated", Reminder: "policy_reminder", Resent: "policy_resent" };
export const PE_FIELDS = ["name", "policyTitle", "code", "version", "type", "requirement", "action", "message", "dueDate", "changeNote", "link", "company"];
async function peTemplate(key: string) { const [t] = rowsOf(await db.execute(sql`SELECT * FROM policy_email_templates WHERE event_key = ${key}`).catch(() => ({ rows: [] }))); return t || null; }
async function peValues(p: any, person: { name?: string } | null, msg: string) {
  const [v] = rowsOf(await db.execute(sql`SELECT change_note FROM policy_versions WHERE policy_id = ${p.id} AND version = ${p.version}`));
  const due = overdueAt(p); const { getBrand } = await import("../lib/brand"); const b: any = await getBrand().catch(() => ({}));
  const base = (process.env.APP_URL || "").replace(/\/$/, "");
  return { name: person?.name || "colleague", policyTitle: p.title, code: p.code, version: String(p.version || 1), type: String(p.category || "Policy").toLowerCase(), requirement: p.requirement,
    action: p.requirement === "Mandatory" ? "Please accept" : p.requirement === "Optional" ? "Your consent is requested" : "Please read",
    message: msg, dueDate: due ? due.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).replace(/ /g, "-") : "—",
    changeNote: v?.change_note || "—", link: `${base}/my-policies`, company: b.company || b.companyName || b.appName || "IT Team" } as Record<string, string>;
}
const peRender = (tpl: string, v: Record<string, string>, html = true) => tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => k in v ? (html ? escH(v[k]) : v[k]) : "");
const escH = (x: string) => String(x ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
async function policyEmails(p: any, what: string, rows: any[], msg: string) {
  try {
    const t = await peTemplate(PE_KEY[what]); if (!t || !t.enabled) return;
    const { sendDirect } = await import("../lib/mailer");
    for (const r of rows.filter(r => r.email)) {
      const v = await peValues(p, r, msg);
      await sendDirect(PE_KEY[what], [r.email], peRender(t.subject, v, false), peRender(t.body, v), "You received this because this policy applies to you.");
    }
  } catch (e) { console.error("policy email failed", e); }
}

router.get("/policy-email-templates", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  res.json({ fields: PE_FIELDS, templates: rowsOf(await db.execute(sql`SELECT event_key AS key, label, description, enabled, subject, body, updated_by AS "updatedBy", updated_at AS "updatedAt" FROM policy_email_templates ORDER BY sort_order`)) });
}));
router.put("/policy-email-templates/:key", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const t = await peTemplate(String(req.params.key)); if (!t) return fail(res, 404, "Unknown template");
  const subject = s(req.body?.subject, 300), body = String(req.body?.body ?? "").slice(0, 20000); const enabled = req.body?.enabled !== false;
  if (!subject || subject.length < 3) return fail(res, 400, "Subject is required");
  if (body.replace(/<[^>]*>/g, "").trim().length < 10) return fail(res, 400, "Write the email text (at least 10 characters)");
  if (/<script|javascript:|on\w+\s*=/i.test(body)) return fail(res, 400, "Scripts and event handlers are not allowed in the email HTML");
  await db.execute(sql`UPDATE policy_email_templates SET subject = ${subject}, body = ${body}, enabled = ${enabled}, updated_by = ${by}, updated_at = now() WHERE event_key = ${t.event_key}`);
  const ch = [t.enabled !== enabled && (enabled ? "switched on" : "switched off"), t.subject !== subject && "subject", t.body !== body && "text"].filter(Boolean);
  void logAudit({ entityType: "policy_email_template", entityId: 0, action: "update", performedBy: by, summary: `Policy email “${t.label}”: ${ch.join(", ") || "no change"}` }).catch(() => {});
  res.json({ ok: true, changes: ch });
}));
router.post("/policy-email-templates/:key/preview", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  const t = await peTemplate(String(req.params.key)); if (!t) return fail(res, 404, "Unknown template");
  const d = { ...t, ...(req.body?.draft || {}) };
  const [p] = rowsOf(await db.execute(req.body?.policyId ? sql`SELECT * FROM policies WHERE id = ${Number(req.body.policyId)}` : sql`SELECT * FROM policies WHERE status = 'Published' ORDER BY updated_at DESC LIMIT 1`));
  const sample = p || { id: 0, title: "Information Security Policy", code: "POL-0001", version: 1, category: "Policy", requirement: "Mandatory", due_days: 7 };
  const [me] = rowsOf(await db.execute(sql`SELECT name FROM users WHERE id = ${uid(req)}`));
  const v = await peValues(sample, me, "Read and accept by the due date. If not accepted by then, your access to IT Hub will be halted until you accept.");
  res.json({ policy: sample.code, subject: peRender(d.subject, v, false), html: peRender(d.body, v) });
}));
router.post("/policy-email-templates/:key/test", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const t = await peTemplate(String(req.params.key)); if (!t) return fail(res, 404, "Unknown template");
  const d = { ...t, ...(req.body?.draft || {}) };
  const [me] = rowsOf(await db.execute(sql`SELECT name, email FROM users WHERE id = ${uid(req)}`));
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE status = 'Published' ORDER BY updated_at DESC LIMIT 1`));
  const v = await peValues(p || { id: 0, title: "Information Security Policy", code: "POL-0001", version: 1, category: "Policy", requirement: "Mandatory", due_days: 7 }, me, "Read and accept by the due date.");
  const { sendDirect } = await import("../lib/mailer");
  const r = await sendDirect(`${t.event_key}_test`, [me.email], `[TEST] ${peRender(d.subject, v, false)}`, peRender(d.body, v), "This is a test sent from Policy Register › Email templates.");
  res.json({ ok: r.status === "Sent", to: me.email, ...r });
}));

async function notifyAudience(p: any, what: "New" | "Updated" | "Reminder" | "Resent", scope: "pending" | "all" = "pending", extra?: string | null) {
  const rows = (await statusRows(p)).filter(r => scope === "all" || (r.decision !== "Accepted" && !(p.requirement === "Optional" && r.decision === "Declined")));
  const due = overdueAt(p); const dueTxt = due ? due.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).replace(/ /g, "-") : "";
  const title = `${what === "Reminder" ? "Reminder: " : what === "Updated" ? "Updated: " : what === "Resent" ? "Please read again: " : ""}${p.requirement === "Mandatory" ? "Please accept" : p.requirement === "Optional" ? "Your consent is requested" : "Please read"} — ${p.title}`;
  let msg = p.requirement === "Mandatory" ? (p.block_access !== false ? `Read and accept by ${dueTxt}. If not accepted by then, your access to IT Hub will be halted until you accept.` : `Please read and accept by ${dueTxt}.`) : p.requirement === "Optional" ? "You can accept or decline; you can change your choice later." : "Please read and acknowledge.";
  if (extra) msg = `${extra} ${msg}`;
  for (const r of rows) await db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${r.userId}, ${title.slice(0, 200)}, ${msg}, ${p.requirement === "Mandatory" ? "warning" : "info"}, '/my-policies')`);
  void policyEmails(p, what, rows, msg);   // 2.08: one email per person from the editable template (Policy Register › Email templates)
  return rows.length;
}

/** 2.30: people who can read but need not accept — told once when a version is published (no deadline, no reminders). */
async function notifyReaders(p: any, what: "New" | "Updated") {
  const rows = (await readerRows(p)).filter(r => !r.mustAccept);
  if (!rows.length) return 0;
  const title = `${what === "Updated" ? "Updated" : "New"} ${String(p.category || "policy").toLowerCase()} for your information: ${p.title}`;
  const msg = "Shared with you for information — please read it in My Policies. Acceptance is not required.";
  for (const r of rows) await db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${r.userId}, ${title.slice(0, 200)}, ${msg}, 'info', '/my-policies')`);
  void policyEmails({ ...p, requirement: "Information", due_days: 0 }, what, rows, msg);
  return rows.length;
}

router.post("/policies/:id/remind", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${Number(req.params.id)} AND status = 'Published'`)); if (!p) return fail(res, 404, "Published policy not found");
  res.json({ notified: await notifyAudience(p, "Reminder") });
}));

router.post("/policies/:id/retire", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  if (p.system_key) return fail(res, 400, "Built-in notices cannot be retired — edit and publish a new version instead");
  await db.execute(sql`UPDATE policies SET status = 'Retired', status_note = ${s(req.body?.reason, 300) || null}, updated_at = now() WHERE id = ${p.id}`); gateCache.clear();
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  void logAudit({ entityType: "policy", entityId: p.id, action: "retire", performedBy: by, summary: `Retired ${p.code}: ${p.title} (acceptance records kept)${req.body?.reason ? ` — ${s(req.body.reason, 300)}` : ""}` }).catch(() => {});
  res.json({ ok: true });
}));

const settingsOf = (p: any) => ({ audience: p.audience, dueDays: p.due_days, blockAccess: p.block_access !== false, allowWithdraw: p.allow_withdraw, push: p.push });
async function getPolicy(id: any) { const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${Number(id)}`)); return p; }
async function adminGuard(req: Request, res: Response) { if (!await admin(req)) { fail(res, 403, NO_ACCESS); return null; } return getPerformedBy(uid(req)).catch(() => "Admin"); }
const audit = (id: number, action: string, by: string, summary: string, newValues?: unknown) => void logAudit({ entityType: "policy", entityId: id, action, performedBy: by, summary, newValues }).catch(() => {});

/** Deactivate: pause a published policy — nobody is asked to accept it, nobody is halted. Records and versions are kept; activate any time. */
router.post("/policies/:id/deactivate", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status !== "Published") return fail(res, 400, "Only a published policy can be deactivated");
  const reason = s(req.body?.reason, 300) || null;
  await db.execute(sql`UPDATE policies SET status = 'Inactive', status_note = ${reason}, updated_at = now() WHERE id = ${p.id}`); gateCache.clear();
  audit(p.id, "deactivate", by, `Deactivated ${p.code} v${p.version}: ${p.title}${reason ? ` — ${reason}` : ""}`);
  res.json({ ok: true });
}));

/** Activate again. restartDays: give people that many days from now before access is halted (default: the policy's own days). */
router.post("/policies/:id/activate", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status !== "Inactive") return fail(res, 400, "Only an inactive policy can be activated");
  const restart = req.body?.restartClock !== false;
  await db.execute(sql`UPDATE policies SET status = 'Published', status_note = NULL, due_from = ${restart ? sql`now()` : sql`due_from`}, updated_at = now() WHERE id = ${p.id}`); gateCache.clear();
  const np = await getPolicy(p.id);
  const notified = req.body?.notify ? await notifyAudience(np, "Reminder") : 0;
  audit(p.id, "activate", by, `Activated ${p.code} v${p.version}${restart ? ` — deadline restarted (${p.due_days} days)` : ""}`);
  res.json({ ok: true, notified, dueAt: overdueAt(np) });
}));

/** Cancel: a never-published draft is deleted; otherwise unpublished edits are discarded (back to the published version). */
router.post("/policies/:id/discard", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.version === 0) {
    if (p.system_key) return fail(res, 400, "Built-in notices cannot be deleted");
    await db.execute(sql`DELETE FROM policies WHERE id = ${p.id} AND version = 0`);
    audit(p.id, "delete-draft", by, `Cancelled draft ${p.code}: ${p.title}`);
    return res.json({ ok: true, deleted: true });
  }
  const [v] = rowsOf(await db.execute(sql`SELECT * FROM policy_versions WHERE policy_id = ${p.id} AND version = ${p.version}`));
  // settings (audience, days, halt) apply as soon as they are saved, so only the versioned text is put back
  await db.execute(sql`UPDATE policies SET title = ${v.title}, body = ${v.body}, requirement = ${v.requirement}, category = ${v.category || p.category}, document_id = ${v.document_id},
      block_access = ${v.requirement === "Mandatory" && p.block_access !== false}, updated_at = now() WHERE id = ${p.id}`);
  gateCache.clear();
  audit(p.id, "discard", by, `Discarded unpublished changes to ${p.code} (back to v${p.version})`);
  res.json({ ok: true });
}));

/** Version history: every published version with its full text, plus the admin action log. */
router.get("/policies/:id/history", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  const versions = rowsOf(await db.execute(sql`SELECT version, title, body, body_sha256 AS "sha256", requirement, category, settings, change_note AS "changeNote", published_at AS "publishedAt", published_by AS "publishedBy",
      document_id AS "documentId", (SELECT file_name FROM policy_documents d WHERE d.id = v.document_id) AS "documentName", (SELECT sha256 FROM policy_documents d WHERE d.id = v.document_id) AS "documentSha",
      (SELECT count(DISTINCT user_id)::int FROM policy_acceptances a WHERE a.policy_id = v.policy_id AND a.version = v.version AND a.decision = 'Accepted') AS accepted
    FROM policy_versions v WHERE policy_id = ${p.id} ORDER BY version DESC`));
  const events = rowsOf(await db.execute(sql`SELECT action, performed_by AS "by", performed_at AS "at", summary FROM audit_logs WHERE entity_type = 'policy' AND entity_id = ${p.id} AND action NOT IN ('accepted', 'declined', 'withdrawn') ORDER BY performed_at DESC LIMIT 200`));
  res.json({ policy: { id: p.id, code: p.code, title: p.title, body: p.body, requirement: p.requirement, version: p.version, status: p.status, documentId: p.document_id, documentName: (await docInfo(p.document_id))?.name || null }, versions, events });
}));

/** Restore an old version's text into the working copy (then publish it as a new version). */
router.post("/policies/:id/restore/:version", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status === "Retired") return fail(res, 400, "Restore the policy from Retired first");
  const [v] = rowsOf(await db.execute(sql`SELECT * FROM policy_versions WHERE policy_id = ${p.id} AND version = ${Number(req.params.version)}`)); if (!v) return fail(res, 404, "Version not found");
  await db.execute(sql`UPDATE policies SET title = ${v.title}, body = ${v.body}, requirement = ${v.requirement}, document_id = ${v.document_id}, block_access = ${v.requirement === "Mandatory" && p.block_access !== false}, updated_at = now() WHERE id = ${p.id}`);
  audit(p.id, "restore", by, `Copied v${v.version} text into ${p.code} as unpublished changes`);
  res.json({ ok: true, note: `Version ${v.version} copied as changes — publish to make it version ${p.version + 1}` });
}));

/** Resend to the audience. scope pending|all; reaccept: publish the same text as a new version so everyone must accept again. */
router.post("/policies/:id/resend", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status !== "Published") return fail(res, 400, "Only a published policy can be sent — activate it first");
  const scope = req.body?.scope === "all" ? "all" : "pending";
  const msg = s(req.body?.message, 300) || null;
  if (req.body?.reaccept) {
    const note = s(req.body?.changeNote, 500) || "Please read and accept again";
    const [v] = rowsOf(await db.execute(sql`SELECT * FROM policy_versions WHERE policy_id = ${p.id} AND version = ${p.version}`));
    const ver = p.version + 1;
    await db.transaction(async tx => {
      await tx.execute(sql`INSERT INTO policy_versions (policy_id, version, title, body, body_sha256, requirement, change_note, published_by, category, settings) VALUES (${p.id}, ${ver}, ${v.title}, ${v.body}, ${v.body_sha256}, ${v.requirement}, ${note}, ${by}, ${v.category || p.category}, ${JSON.stringify(settingsOf(p))}::jsonb)`);
      await tx.execute(sql`UPDATE policy_versions SET document_id = ${v.document_id} WHERE policy_id = ${p.id} AND version = ${ver}`);
      await tx.execute(sql`UPDATE policies SET version = ${ver}, published_at = now(), published_by = ${by}, due_from = NULL, updated_at = now() WHERE id = ${p.id}`);
    });
    gateCache.clear();
    const np = await getPolicy(p.id);
    const notified = await notifyAudience(np, "Updated", "all", msg);
    audit(p.id, "reaccept", by, `Re-acceptance requested for ${p.code}: published unchanged text as v${ver} — ${note} (${notified} notified)`);
    return res.json({ ok: true, version: ver, notified });
  }
  if (req.body?.restartClock) { await db.execute(sql`UPDATE policies SET due_from = now(), updated_at = now() WHERE id = ${p.id}`); gateCache.clear(); }
  const np = await getPolicy(p.id);
  const notified = await notifyAudience(np, scope === "all" ? "Resent" : "Reminder", scope, msg);
  audit(p.id, "resend", by, `Resent ${p.code} v${p.version} to ${scope === "all" ? "everyone" : "people who have not accepted"} (${notified})${req.body?.restartClock ? " — deadline restarted" : ""}`);
  res.json({ ok: true, notified, dueAt: overdueAt(np) });
}));

/** Duplicate as a new draft. */
router.post("/policies/:id/duplicate", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  const [n] = rowsOf(await db.execute(sql`SELECT coalesce(max(substring(code from 5)::int), 0) + 1 AS n FROM policies WHERE code ~ '^POL-[0-9]+$'`));
  const code = `POL-${String(n.n).padStart(4, "0")}`;
  const [r] = rowsOf(await db.execute(sql`INSERT INTO policies (code, title, category, body, requirement, audience, due_days, allow_withdraw, push, block_access, created_by, document_id)
    VALUES (${code}, ${`Copy of ${p.title}`.slice(0, 200)}, ${p.category}, ${p.body}, ${p.requirement}, ${JSON.stringify(p.audience)}::jsonb, ${p.due_days}, ${p.allow_withdraw}, ${p.push}, ${p.block_access}, ${by}, ${p.document_id}) RETURNING id, code`));
  audit(r.id, "create", by, `Draft ${r.code} copied from ${p.code}`);
  res.status(201).json(r);
}));

/** Bring a retired policy back (inactive if it was ever published, else draft). */
router.post("/policies/:id/unretire", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status !== "Retired") return fail(res, 400, "This policy is not retired");
  const st = p.version > 0 ? "Inactive" : "Draft";
  await db.execute(sql`UPDATE policies SET status = ${st}, status_note = NULL, updated_at = now() WHERE id = ${p.id}`);
  audit(p.id, "unretire", by, `Restored ${p.code} from Retired (now ${st})`);
  res.json({ ok: true, status: st });
}));

/** Acceptance register for one policy: everyone in the audience with their decision on the current version. */
router.get("/policies/:id/report", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  const versions = rowsOf(await db.execute(sql`SELECT version, title, body_sha256 AS "sha256", change_note AS "changeNote", published_at AS "publishedAt", published_by AS "publishedBy",
      (SELECT count(DISTINCT user_id)::int FROM policy_acceptances a WHERE a.policy_id = v.policy_id AND a.version = v.version AND a.decision = 'Accepted') AS accepted
    FROM policy_versions v WHERE policy_id = ${p.id} ORDER BY version DESC`));
  res.json({ policy: { id: p.id, code: p.code, title: p.title, version: p.version, requirement: p.requirement, dueAt: overdueAt(p) }, users: p.version ? await statusRows(p) : [], versions });
}));
/** 2.30 (ITH-224): summary — who can read, opened, must accept, accepted, pending, overdue; by department; people lists. */
router.get("/policies/:id/summary", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  const [p] = rowsOf(await db.execute(sql`SELECT * FROM policies WHERE id = ${Number(req.params.id)}`)); if (!p) return fail(res, 404, "Policy not found");
  const versions = rowsOf(await db.execute(sql`SELECT version, published_at AS "publishedAt" FROM policy_versions WHERE policy_id = ${p.id} ORDER BY version DESC`));
  const version = Number(req.query.version) || p.version;
  if (!version) return res.json({ policy: { id: p.id, code: p.code, title: p.title, version: 0 }, versions, counts: null, byDepartment: [], people: [] });
  const due = overdueAt(p); const late = version === p.version && p.status === "Published" && p.requirement === "Mandatory" && !!due && due < new Date();
  const people = (await readerRows(p, version)).map(r => {
    const accepted = r.decision === "Accepted", declined = r.decision === "Declined";
    const state = !r.mustAccept ? (r.acknowledgedAt ? "Marked as read" : r.openedAt ? "Opened" : "Not opened") : accepted ? "Accepted" : declined ? "Declined" : late ? (p.block_access !== false ? "Overdue — access halted" : "Overdue") : "Pending";
    return { ...r, state };
  });
  const count = (l: any[]) => { const must = l.filter(x => x.mustAccept), ro = l.filter(x => !x.mustAccept);
    const acc = must.filter(x => x.decision === "Accepted").length, dec = must.filter(x => x.decision === "Declined").length;
    return { canRead: l.length, opened: l.filter(x => x.openedAt || x.decision).length, mustAccept: must.length, accepted: acc, declined: dec, pending: must.length - acc - dec,
      overdue: late ? must.length - acc - dec : 0, readOnly: ro.length, readOnlyOpened: ro.filter(x => x.openedAt).length, acknowledged: ro.filter(x => x.acknowledgedAt).length,
      acceptedPct: must.length ? Math.round(acc / must.length * 100) : null, openedPct: l.length ? Math.round(l.filter(x => x.openedAt || x.decision).length / l.length * 100) : null }; };
  const depts = [...new Set(people.map(x => x.department || "—"))].sort();
  res.json({ policy: { id: p.id, code: p.code, title: p.title, version: p.version, requirement: p.requirement, category: p.category, status: p.status, dueAt: due, blockAccess: p.block_access !== false,
      readAudience: readAudOf(p), audience: p.audience }, version, versions, counts: count(people),
    byDepartment: depts.map(d => ({ department: d, ...count(people.filter(x => (x.department || "—") === d)) })), people,
    note: version !== p.version ? "Groups are today's groups; decisions and reads are for the version shown." : undefined });
}));

/** Full decision log (all versions, append-only) — for audit / DPDP requests. */
router.get("/policies/:id/log", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  // 2.10 (ITH-194): the IP address stays in the database (evidence) but is not sent to the screen or the download
  res.json(rowsOf(await db.execute(sql`SELECT a.id, p.code, p.title, p.category AS type, a.version, a.decision, a.method, a.user_agent AS "userAgent", a.body_sha256 AS "sha256", a.note, a.at, u.name, u.email, u.employee_code AS "employeeCode"
    FROM policy_acceptances a JOIN users u ON u.id = a.user_id JOIN policies p ON p.id = a.policy_id WHERE a.policy_id = ${Number(req.params.id)} ORDER BY a.at DESC LIMIT 5000`)));
}));

/* ── ITH-124 read-only PDF for the in-app viewer (no download link anywhere; every opening is logged) ── */
router.get("/policies/:id/document", requireAuth, wrap(async (req, res) => {
  // 2.26 (ITH-218): only the in-app viewer may fetch the PDF — opening the address directly (to save it) is refused
  const download = req.query.download === "1";
  if (download && !await canDownloadPdf(req)) return fail(res, 403, "Only the Super Admin and the Policy Owner role can download policy PDFs");
  if (!download && (req.get("X-Policy-Viewer") !== "1" || req.get("Sec-Fetch-Dest") === "document")) return fail(res, 403, "Policy documents can only be read inside IT Hub (My Policies) — they cannot be downloaded");
  const me = uid(req)!; const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  const manager = await admin(req, "read"); let docId: number | null = null; let version: number | null = null;
  if (req.query.draft === "1") { if (!manager) return fail(res, 403, NO_ACCESS); docId = p.document_id; }
  else {
    version = Number(req.query.version || p.version);
    const [v] = rowsOf(await db.execute(sql`SELECT document_id FROM policy_versions WHERE policy_id = ${p.id} AND version = ${version}`)); docId = v?.document_id ?? null;
    if (!manager) {
      const mine = p.status === "Published" && version === p.version && (await policiesFor(me)).some(x => x.id === p.id);
      const [had] = rowsOf(await db.execute(sql`SELECT 1 AS ok FROM policy_acceptances WHERE policy_id = ${p.id} AND version = ${version} AND user_id = ${me} LIMIT 1`));
      if (!mine && !had) return fail(res, 403, "This document is not available to you");
    }
  }
  if (!docId) return fail(res, 404, "No PDF is attached to this policy");
  const [d] = rowsOf(await db.execute(sql`SELECT id, file_name, data, object_key, store_cfg FROM policy_documents WHERE id = ${docId}`)); if (!d) return fail(res, 404, "Document not found");
  if (!d.data && d.object_key) {   // 2.14: kept in cloud storage
    const { getObject } = await import("../lib/file-store");
    try { d.data = await getObject(typeof d.store_cfg === "string" ? JSON.parse(d.store_cfg) : d.store_cfg, d.object_key); } catch (e: any) { return fail(res, 502, `Could not read the PDF from cloud storage: ${e.message}`); }
  }
  await db.execute(sql`INSERT INTO policy_document_views (policy_id, version, document_id, user_id, ip) VALUES (${p.id}, ${version}, ${d.id}, ${me}, ${req.ip || null})`).catch(() => {});
  res.setHeader("Content-Type", "application/pdf"); res.setHeader("Cache-Control", "no-store, private"); res.setHeader("X-Content-Type-Options", "nosniff");
  if (download) {
    const by = await getPerformedBy(me).catch(() => "User");
    await logAudit({ entityType: "policy", entityId: p.id, action: "download_pdf", performedBy: by, summary: `Downloaded the PDF of ${p.code} (${version ? `version ${version}` : "working copy"}): ${d.file_name}` }).catch(() => {});
    const fname = `${p.code}_${version ? `v${version}` : "draft"}_${String(d.file_name).replace(/[^\w. -]/g, "_")}`.replace(/(\.pdf)?$/i, ".pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fname}"`);
    return res.send(Buffer.isBuffer(d.data) ? d.data : Buffer.from(d.data));
  }
  if (await canDownloadPdf(req)) res.setHeader("X-Can-Download", "1");
  res.setHeader("Content-Disposition", "inline"); res.setHeader("Content-Security-Policy", "sandbox"); res.setHeader("X-Robots-Tag", "noindex");
  res.send(Buffer.isBuffer(d.data) ? d.data : Buffer.from(d.data));
}));

/* ═══ 2.27 (ITH-220) supporting files ═══════════════════════════════════════
 * Any number of supporting files on a policy (types / size set by the Super Admin). Anyone who can see the policy
 * (its audience while published, anyone who accepted a version, Policy Register users) can download them; every
 * download, upload and removal is in the audit log. Removed files are hidden, not deleted. */
const SF_DEF = { types: ["pdf", "docx", "doc", "xlsx", "xls", "csv", "pptx", "ppt", "txt", "png", "jpg", "jpeg", "zip", "msg"], maxMB: 20, maxFiles: 10 };
export async function supportingFileSettings() {
  const { BLOCKED, cleanExt } = await import("../lib/upload-policy");
  const r = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'policies.supportingFiles'`).catch(() => ({ rows: [] })));
  let v: any = r[0]?.value; if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = {}; } }
  const types = (Array.isArray(v?.types) && v.types.length ? v.types : SF_DEF.types).map(cleanExt).filter((t: string) => t && !BLOCKED.includes(t));
  const serverMax = Number(process.env.UPLOAD_MAX_MB || 25);
  return { types: [...new Set<string>(types)], maxMB: Math.min(Number(v?.maxMB) > 0 ? Number(v.maxMB) : SF_DEF.maxMB, serverMax), maxFiles: Number(v?.maxFiles) > 0 ? Math.min(50, Number(v.maxFiles)) : SF_DEF.maxFiles, serverMaxMB: serverMax, blocked: BLOCKED };
}
export async function checkSupportingFile(name: string, size: number) {
  const c = await supportingFileSettings(); const ext = (String(name).match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
  if (!ext || !c.types.includes(ext)) return `.${ext || "?"} files are not allowed as supporting files. Allowed: ${c.types.map(t => "." + t).join(", ")} (Policy Register › Supporting file settings)`;
  if (size > c.maxMB * 1048576) return `Supporting files can be up to ${c.maxMB} MB`;
  return null;
}
async function canSeePolicy(req: Request, p: any) {
  if (await admin(req, "read")) return true; const me = uid(req)!;
  if (p.status === "Published" && (await policiesFor(me)).some(x => x.id === p.id)) return true;
  return rowsOf(await db.execute(sql`SELECT 1 FROM policy_acceptances WHERE policy_id = ${p.id} AND user_id = ${me} LIMIT 1`)).length > 0;
}
export const filesOf = async (policyId: number) => rowsOf(await db.execute(sql`SELECT id, file_name AS "name", description, size_bytes AS "size", content_type AS "type", sha256, uploaded_by AS "by", uploaded_at AS "at"
  FROM policy_files WHERE policy_id = ${policyId} AND removed_at IS NULL ORDER BY uploaded_at, id`)).map((f: any) => ({ ...f, by: String(f.by || "").replace(/ <.*>$/, "") }));

router.get("/policy-file-settings", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  res.json({ ...(await supportingFileSettings()), canEdit: await superAdmin(req) });
}));
router.put("/policy-file-settings", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Only the Super Admin can change the supporting file settings");
  const { BLOCKED, cleanExt } = await import("../lib/upload-policy");
  const cur = await supportingFileSettings();
  const raw = Array.isArray(req.body?.types) ? req.body.types : String(req.body?.types || "").split(/[,;\s]+/);
  const asked = [...new Set<string>(raw.map(cleanExt).filter(Boolean))];
  const bad = asked.filter(t => BLOCKED.includes(t)); if (bad.length) return fail(res, 400, `These types can never be allowed (programs / scripts / web pages): ${bad.map(t => "." + t).join(", ")}`);
  if (!asked.length) return fail(res, 400, "Allow at least one file type");
  const maxMB = Math.round(Number(req.body?.maxMB ?? cur.maxMB)); if (!(maxMB >= 1 && maxMB <= cur.serverMaxMB)) return fail(res, 400, `Size limit must be 1–${cur.serverMaxMB} MB (the server's limit)`);
  const maxFiles = Math.round(Number(req.body?.maxFiles ?? cur.maxFiles)); if (!(maxFiles >= 1 && maxFiles <= 50)) return fail(res, 400, "Files per policy must be 1–50");
  const next = { types: asked, maxMB, maxFiles };
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('policies.supportingFiles', ${JSON.stringify(next)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const added = asked.filter(t => !cur.types.includes(t)), removed = cur.types.filter(t => !asked.includes(t));
  if (!added.length && !removed.length && maxMB === cur.maxMB && maxFiles === cur.maxFiles) return res.json({ ok: true, unchanged: true, ...(await supportingFileSettings()) });
  await logAudit({ entityType: "policy_settings", entityId: 0, action: "update", performedBy: by, summary: `Supporting files: ${[added.length ? `allowed ${added.map(t => "." + t).join(", ")}` : "", removed.length ? `no longer allowed ${removed.map(t => "." + t).join(", ")}` : "", maxMB !== cur.maxMB ? `size ${cur.maxMB} → ${maxMB} MB` : "", maxFiles !== cur.maxFiles ? `files per policy ${cur.maxFiles} → ${maxFiles}` : ""].filter(Boolean).join("; ") || "no change"}` }).catch(() => {});
  res.json({ ok: true, ...(await supportingFileSettings()) });
}));
router.get("/policies/:id/files", requireAuth, wrap(async (req, res) => {
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (!await canSeePolicy(req, p)) return fail(res, 403, "This policy is not available to you");
  res.json(await filesOf(p.id));
}));
router.post("/policies/:id/files", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (p.status === "Retired") return fail(res, 400, "The policy is retired");
  const cfg = await supportingFileSettings();
  if ((await filesOf(p.id)).length >= cfg.maxFiles) return fail(res, 400, `A policy can have up to ${cfg.maxFiles} supporting files`);
  const { readObject, deleteObject } = await import("./storage");
  const objectPath = String(req.body?.objectPath || "");
  let f: { buffer: Buffer; name: string | null; contentType: string };
  try { f = await readObject(objectPath); } catch { return fail(res, 400, "The uploaded file was not found — upload it again"); }
  const name = String(req.body?.fileName || f.name || "file").replace(/[\\/]/g, "_").slice(0, 200);
  const bad = await checkSupportingFile(name, f.buffer.length); if (bad) { await deleteObject(objectPath).catch(() => false); return fail(res, 400, bad); }
  const desc = String(req.body?.description || "").trim().slice(0, 300) || null;
  const { fileStore, keyOf, FOLDERS, safeName, stamp, putObject } = await import("../lib/file-store");
  const cloud = await fileStore().catch(() => null); let key: string | null = null;
  if (cloud) { key = keyOf(cloud, FOLDERS.policies, p.code, "supporting", `${p.code}_${stamp()}_${safeName(name)}`); try { await putObject(cloud, key, f.buffer); } catch (e: any) { return fail(res, 502, `Could not save the file to cloud storage: ${e.message}`); } }
  const [row] = rowsOf(await db.execute(sql`INSERT INTO policy_files (policy_id, file_name, description, size_bytes, content_type, sha256, data, object_key, store_cfg, uploaded_by)
    VALUES (${p.id}, ${name}, ${desc}, ${f.buffer.length}, ${f.contentType || null}, ${crypto.createHash("sha256").update(f.buffer).digest("hex")}, ${cloud ? null : f.buffer}, ${key}, ${cloud ? JSON.stringify(cloud) : null}::jsonb, ${by}) RETURNING id`));
  await deleteObject(objectPath).catch(() => false);
  audit(p.id, "add_file", by, `${p.code}: supporting file added — ${name}${desc ? ` (${desc})` : ""}`);
  res.status(201).json({ ok: true, id: row.id, files: await filesOf(p.id) });
}));
router.post("/policies/:id/files/:fileId/remove", requireAuth, wrap(async (req, res) => {
  const by = await adminGuard(req, res); if (!by) return;
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  const reason = String(req.body?.reason || req.query.reason || "").trim(); if (reason.length < 5) return fail(res, 400, "Give a reason for removing the file");
  const [f] = rowsOf(await db.execute(sql`UPDATE policy_files SET removed_at = now(), removed_by = ${by}, removed_reason = ${reason} WHERE id = ${Number(req.params.fileId)} AND policy_id = ${p.id} AND removed_at IS NULL RETURNING file_name`));
  if (!f) return fail(res, 404, "File not found");
  audit(p.id, "remove_file", by, `${p.code}: supporting file removed — ${f.file_name}. Reason: ${reason}`);
  res.json({ ok: true, files: await filesOf(p.id) });
}));
router.get("/policies/:id/files/:fileId/download", requireAuth, wrap(async (req, res) => {
  const p = await getPolicy(req.params.id); if (!p) return fail(res, 404, "Policy not found");
  if (!await canSeePolicy(req, p)) return fail(res, 403, "This policy is not available to you");
  const [f] = rowsOf(await db.execute(sql`SELECT id, file_name, content_type, data, object_key, store_cfg FROM policy_files WHERE id = ${Number(req.params.fileId)} AND policy_id = ${p.id} AND removed_at IS NULL`));
  if (!f) return fail(res, 404, "File not found");
  let buf: Buffer = f.data;
  if (!buf && f.object_key) { const { getObject } = await import("../lib/file-store"); try { buf = await getObject(typeof f.store_cfg === "string" ? JSON.parse(f.store_cfg) : f.store_cfg, f.object_key); } catch (e: any) { return fail(res, 502, `Could not read the file from cloud storage: ${e.message}`); } }
  const by = await getPerformedBy(uid(req)!).catch(() => "User");
  void logAudit({ entityType: "policy", entityId: p.id, action: "download_file", performedBy: by, summary: `Downloaded supporting file of ${p.code}: ${f.file_name}` }).catch(() => {});
  res.setHeader("Content-Type", "application/octet-stream"); res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Content-Security-Policy", "sandbox");
  res.setHeader("Content-Disposition", `attachment; filename="${String(f.file_name).replace(/[^\w. ()-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.send(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
}));

/** People picker for "Selected employees" (searchable, one by one). */
router.get("/policies-people", requireAuth, wrap(async (req, res) => {
  if (!await admin(req)) return fail(res, 403, NO_ACCESS);
  const ids = String(req.query.ids || "").split(",").map(Number).filter(Boolean).slice(0, 2000);
  const q = String(req.query.q || "").trim().toLowerCase().slice(0, 60);
  const rows = rowsOf(await db.execute(ids.length
    ? sql`SELECT u.id, u.name, u.email, u.employee_code AS "employeeCode", coalesce(m.label, u.department) AS department, u.is_active AS "active" FROM users u LEFT JOIN masters m ON m.category = 'department' AND m.key = u.department WHERE u.id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) ORDER BY u.name`
    : sql`SELECT u.id, u.name, u.email, u.employee_code AS "employeeCode", coalesce(m.label, u.department) AS department, u.is_active AS "active" FROM users u LEFT JOIN masters m ON m.category = 'department' AND m.key = u.department
        WHERE u.is_active AND (${q} = '' OR lower(u.name) LIKE ${"%" + q + "%"} OR lower(u.email) LIKE ${"%" + q + "%"} OR lower(coalesce(u.employee_code, '')) LIKE ${"%" + q + "%"}) ORDER BY u.name LIMIT 30`));
  res.json(rows);
}));

/** Who opened the PDF (for audits). */
router.get("/policies/:id/views", requireAuth, wrap(async (req, res) => {
  if (!await admin(req, "read")) return fail(res, 403, NO_ACCESS);
  res.json(rowsOf(await db.execute(sql`SELECT v.version, v.viewed_at AS "at", u.name, u.email FROM policy_document_views v JOIN users u ON u.id = v.user_id WHERE v.policy_id = ${Number(req.params.id)} ORDER BY v.viewed_at DESC LIMIT 2000`)));
}));

/* ═══ push subscriptions ═════════════════════════════════════════════════ */
router.get("/push/key", requireAuth, wrap(async (req, res) => {
  const { vapidKeys } = await import("../lib/webpush");
  const [n] = rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = ${uid(req)!}`));
  const [en] = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'push.enabled'`));
  res.json({ publicKey: (await vapidKeys()).publicKey, devices: n.n, enabled: !(en && (en.value === false || en.value === "false")) });
}));
router.post("/push/subscribe", requireAuth, wrap(async (req, res) => {
  const sub = req.body?.subscription || req.body;
  const endpoint = s(sub?.endpoint, 1000), p256dh = s(sub?.keys?.p256dh, 200), auth = s(sub?.keys?.auth, 100);
  if (!endpoint || !/^https:\/\//.test(endpoint) || !p256dh || !auth) return fail(res, 400, "Invalid push subscription");
  await db.execute(sql`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES (${uid(req)!}, ${endpoint}, ${p256dh}, ${auth}, ${String(req.get("user-agent") || "").slice(0, 300)})
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, failures = 0`);
  res.status(201).json({ ok: true });
}));
/** Only IT can switch push off for someone (users cannot unsubscribe themselves). */
router.delete("/push/subscribe", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Push notifications are managed by IT and cannot be switched off here");
  const endpoint = s(req.body?.endpoint, 1000);
  if (endpoint) await db.execute(sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`);
  res.status(204).end();
}));

/* ── admin: push on/off for everyone, per-person devices ───────────────── */
router.get("/push/admin", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Only administrators manage push notifications");
  const [en] = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'push.enabled'`));
  const users = rowsOf(await db.execute(sql`SELECT u.id AS "userId", u.name, u.email, coalesce(u.user_type, 'internal') AS "userType", count(p.id)::int AS devices, max(p.last_ok_at) AS "lastDelivered", max(p.created_at) AS "since"
    FROM users u LEFT JOIN push_subscriptions p ON p.user_id = u.id WHERE u.is_active GROUP BY u.id ORDER BY count(p.id) DESC, u.name`));
  res.json({ enabled: !(en && (en.value === false || en.value === "false")), users, withPush: users.filter(u => u.devices > 0).length, total: users.length });
}));
router.put("/push/admin", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Only administrators manage push notifications");
  const on = req.body?.enabled !== false;
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('push.enabled', ${JSON.stringify(on)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  void logAudit({ entityType: "settings", action: "update", performedBy: by, summary: `Push notifications switched ${on ? "ON" : "OFF"} for everyone` }).catch(() => {});
  res.json({ ok: true, enabled: on });
}));
router.delete("/push/admin/users/:userId", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Only administrators manage push notifications");
  const id = Number(req.params.userId);
  const r = rowsOf(await db.execute(sql`DELETE FROM push_subscriptions WHERE user_id = ${id} RETURNING id`));
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  void logAudit({ entityType: "user", entityId: id, action: "push_off", performedBy: by, summary: `Push notifications removed from ${r.length} device(s) of user #${id}` }).catch(() => {});
  res.json({ removed: r.length });
}));
router.post("/push/admin/test/:userId", requireAuth, wrap(async (req, res) => {
  if (!await superAdmin(req)) return fail(res, 403, "Only administrators manage push notifications");
  const { pushToUser } = await import("../lib/webpush");
  res.json({ sent: await pushToUser(Number(req.params.userId), { title: "Test from IT", body: "Push notifications are working on this device.", url: "/" }) });
}));
router.post("/push/test", requireAuth, wrap(async (req, res) => {
  const { pushToUser } = await import("../lib/webpush");
  const n = await pushToUser(uid(req)!, { title: "IT Hub notifications are on", body: "You will get alerts for approvals, tickets, policies and devices here.", url: "/" });
  res.json({ sent: n });
}));

export default router;

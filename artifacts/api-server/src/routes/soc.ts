/** 2.33 (ITH-229) — NIYTRI SOC API: overview, RED / AMBER alerts (act on them with a full trail), settings
 *  (rules, alert e-mail recipients, escalation) and the SOC audit trail. Permission: "NIYTRI SOC" (read / write);
 *  settings: Super Admin. */
import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";
import { SOC_RULES, socSettings, cleanEmails, trail, socScan } from "../lib/soc";

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
const uid = (req: Request) => (req.session as any)?.userId as number | undefined;
async function level(req: Request) { const a = await getAccess(req); return { read: !!a && can(a, "soc", "read"), write: !!a && can(a, "soc", "write"), admin: !!a && (a.isAdmin || a.perms?.soc === "admin") }; }   // admin = Super Admin or SOC Admin
const NO = "Your role does not include NIYTRI SOC (ask an administrator: Roles & Permissions › NIYTRI SOC)";
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
const COLS = sql`a.id, a.code, a.rule, a.severity, a.title, a.details, a.agent_id AS "agentId", a.hostname, a.employee_id AS "employeeId", e.name AS employee, e.employee_code AS "employeeCode",
  coalesce(m.label, e.department) AS department, a.windows_user AS "windowsUser", a.first_seen AS "firstSeen", a.last_seen AS "lastSeen", a.occurrences, a.status, a.assigned_to AS "assignedTo", asg.name AS "assignee",
  a.incident_id AS "incidentId", i.ticket_no AS "ticketNo", i.status AS "ticketStatus", a.source_cleared_at AS "sourceClearedAt", a.notified_at AS "notifiedAt", a.escalated_at AS "escalatedAt",
  a.closed_at AS "closedAt", a.closed_by AS "closedBy", a.resolution`;
const JOINS = sql`FROM soc_alerts a LEFT JOIN users e ON e.id = a.employee_id LEFT JOIN users asg ON asg.id = a.assigned_to LEFT JOIN itsm_incidents i ON i.id = a.incident_id
  LEFT JOIN masters m ON m.category = 'department' AND lower(m.key) = lower(coalesce(e.department, ''))`;
const OPEN = sql`a.status NOT IN ('Resolved', 'False positive')`;

router.get("/soc/overview", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.read) return fail(res, 403, NO);
  const [c] = rowsOf(await db.execute(sql`SELECT
      count(*) FILTER (WHERE ${OPEN} AND severity = 'RED')::int AS "openRed", count(*) FILTER (WHERE ${OPEN} AND severity = 'AMBER')::int AS "openAmber",
      count(*) FILTER (WHERE status = 'New' AND severity = 'RED')::int AS "newRed", count(*) FILTER (WHERE escalated_at IS NOT NULL AND ${OPEN})::int AS escalated,
      count(*) FILTER (WHERE first_seen > now() - interval '24 hours')::int AS "last24h",
      count(*) FILTER (WHERE closed_at > now() - interval '7 days')::int AS "closed7d",
      round(avg(extract(epoch FROM (closed_at - first_seen)) / 60) FILTER (WHERE closed_at > now() - interval '30 days'))::int AS "avgCloseMins"
    FROM soc_alerts a`));
  const [d] = rowsOf(await db.execute(sql`SELECT
      (SELECT count(*)::int FROM asset_agent_signins WHERE event = 'Failed sign-in' AND at > now() - interval '24 hours') AS "failed24h",
      (SELECT count(*)::int FROM asset_agents WHERE status = 'Active') AS devices,
      (SELECT count(*)::int FROM asset_agents WHERE status = 'Active' AND compliance_state = 'non_compliant') AS "nonCompliant",
      (SELECT count(*)::int FROM asset_agents WHERE status = 'Active' AND (last_seen_at IS NULL OR last_seen_at < now() - interval '48 hours')) AS silent`).catch(() => ({ rows: [{}] })));
  const trend = rowsOf(await db.execute(sql`SELECT to_char((first_seen AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day, count(*) FILTER (WHERE severity = 'RED')::int AS red, count(*) FILTER (WHERE severity = 'AMBER')::int AS amber
    FROM soc_alerts WHERE first_seen > now() - interval '30 days' GROUP BY 1 ORDER BY 1`));
  const byRule = rowsOf(await db.execute(sql`SELECT rule, count(*)::int AS n FROM soc_alerts a WHERE first_seen > now() - interval '30 days' GROUP BY rule ORDER BY n DESC`));
  const people = rowsOf(await db.execute(sql`SELECT a.employee_id AS "employeeId", coalesce(e.name, a.windows_user, a.hostname) AS name, count(*)::int AS n, count(*) FILTER (WHERE a.severity = 'RED')::int AS red
    FROM soc_alerts a LEFT JOIN users e ON e.id = a.employee_id WHERE a.first_seen > now() - interval '30 days' GROUP BY 1, 2 ORDER BY red DESC, n DESC LIMIT 8`));
  const devices = rowsOf(await db.execute(sql`SELECT a.agent_id AS "agentId", a.hostname, count(*)::int AS n, count(*) FILTER (WHERE a.severity = 'RED')::int AS red
    FROM soc_alerts a WHERE a.first_seen > now() - interval '30 days' AND a.agent_id IS NOT NULL GROUP BY 1, 2 ORDER BY red DESC, n DESC LIMIT 8`));
  const latest = rowsOf(await db.execute(sql`SELECT ${COLS} ${JOINS} WHERE ${OPEN} ORDER BY a.severity = 'RED' DESC, a.last_seen DESC LIMIT 10`));
  res.json({ counts: { ...c, ...d }, trend, byRule: byRule.map(r => ({ ...r, label: SOC_RULES.find(x => x.key === r.rule)?.label || r.rule })), people, devices, latest, canAct: l.write, rules: SOC_RULES.map(r => ({ key: r.key, label: r.label })) });
}));

router.get("/soc/alerts", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.read) return fail(res, 403, NO);
  const st = String(req.query.status || "open"); const sev = String(req.query.severity || ""); const rule = String(req.query.rule || "");
  const q = String(req.query.q || "").trim().toLowerCase(); const emp = Number(req.query.employeeId) || null; const agent = Number(req.query.agentId) || null;
  const from = day(req.query.from), to = day(req.query.to);
  const rows = rowsOf(await db.execute(sql`SELECT ${COLS} ${JOINS} WHERE
      (${st} = 'all' OR (${st} = 'open' AND ${OPEN}) OR (${st} = 'closed' AND NOT (${OPEN})) OR a.status = ${st})
      AND (${sev} = '' OR a.severity = ${sev}) AND (${rule} = '' OR a.rule = ${rule})
      AND (${emp}::int IS NULL OR a.employee_id = ${emp}) AND (${agent}::int IS NULL OR a.agent_id = ${agent})
      AND (${from}::date IS NULL OR (a.first_seen AT TIME ZONE 'Asia/Kolkata')::date >= ${from}::date) AND (${to}::date IS NULL OR (a.first_seen AT TIME ZONE 'Asia/Kolkata')::date <= ${to}::date)
      AND (${q} = '' OR lower(concat_ws(' ', a.code, a.title, a.hostname, a.windows_user, e.name, e.employee_code, i.ticket_no)) LIKE ${"%" + q + "%"})
    ORDER BY (${OPEN}) DESC, a.severity = 'RED' DESC, a.last_seen DESC LIMIT 2000`));
  res.json({ rows, canAct: l.write, rules: SOC_RULES.map(r => ({ key: r.key, label: r.label })) });
}));

router.get("/soc/alerts/:id", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.read) return fail(res, 403, NO);
  const [a] = rowsOf(await db.execute(sql`SELECT ${COLS} ${JOINS} WHERE a.id = ${Number(req.params.id)}`)); if (!a) return fail(res, 404, "Alert not found");
  const tr = rowsOf(await db.execute(sql`SELECT at, by_name AS "by", action, from_status AS "from", to_status AS "to", note FROM soc_alert_trail WHERE alert_id = ${a.id} ORDER BY at DESC, id DESC`));
  const signIns = a.agentId ? rowsOf(await db.execute(sql`SELECT at, event, user_name AS "user", how, source, reason FROM asset_agent_signins WHERE agent_id = ${a.agentId}
      AND at BETWEEN ${a.firstSeen}::timestamptz - interval '2 hours' AND ${a.lastSeen}::timestamptz + interval '2 hours' ORDER BY at DESC LIMIT 100`)) : [];
  res.json({ alert: { ...a, ruleLabel: SOC_RULES.find(x => x.key === a.rule)?.label || a.rule }, trail: tr, signIns, canAct: l.write });
}));

const NEXT: Record<string, string> = { acknowledge: "Acknowledged", investigate: "Investigating", resolve: "Resolved", false_positive: "False positive", reopen: "Acknowledged" };
router.post("/soc/alerts/:id/action", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.write) return fail(res, 403, "You can view NIYTRI SOC but not act on alerts");
  const action = String(req.body?.action || ""); const note = String(req.body?.note || "").trim().slice(0, 2000);
  const [a] = rowsOf(await db.execute(sql`SELECT * FROM soc_alerts WHERE id = ${Number(req.params.id)}`)); if (!a) return fail(res, 404, "Alert not found");
  const by = await getPerformedBy(uid(req)).catch(() => "SOC");
  const closed = a.status === "Resolved" || a.status === "False positive";
  if (["acknowledge", "investigate", "assign", "incident", "resolve", "false_positive"].includes(action) && closed) return fail(res, 400, `${a.code} is already ${a.status.toLowerCase()} — reopen it first`);
  if (action === "note") { if (note.length < 3) return fail(res, 400, "Write the note"); await trail(a.id, by, "Note", note); }
  else if (action === "assign") {
    const to = Number(req.body?.assignee) || null;
    const [u] = to ? rowsOf(await db.execute(sql`SELECT id, name FROM users WHERE id = ${to} AND is_active`)) : [null];
    if (to && !u) return fail(res, 400, "Choose an active user");
    await db.execute(sql`UPDATE soc_alerts SET assigned_to = ${to}, status = CASE WHEN status = 'New' THEN 'Acknowledged' ELSE status END WHERE id = ${a.id}`);
    await trail(a.id, by, to ? `Assigned to ${u.name}` : "Unassigned", note || null, a.status, a.status === "New" ? "Acknowledged" : a.status);
    if (u) await db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${u.id}, ${`${a.severity} alert ${a.code} assigned to you`.slice(0, 200)}, ${a.title}, ${a.severity === "RED" ? "error" : "warning"}, ${`/soc/alerts?open=${a.id}`})`).catch(() => {});
  } else if (action === "incident") {
    if (a.incident_id) return fail(res, 400, "An incident is already linked");
    const { createSystemIncident } = await import("./itsm");
    const want: Record<string, string> = { failed_signins: "Unauthorized Access", night_signin: "Unauthorized Access", new_admin: "Unauthorized Access", identity: "Unauthorized Access", antivirus_off: "Malware", blocked_software: "Malware" };
    const subs = rowsOf(await db.execute(sql`SELECT subcategory FROM itsm_catalog WHERE ticket_type = 'Incident' AND category = 'Security' AND is_active AND coalesce(subcategory, '') <> '' ORDER BY sort_order`)).map(r => r.subcategory);
    const sub = subs.find(x => x === (want[a.rule] || "Vulnerability")) || subs.find(x => x === "Others") || subs[0] || null;
    const inc = await createSystemIncident({ title: `[${a.code}] ${a.title}`, description: `Raised from NIYTRI SOC ${a.severity} alert ${a.code}.\n${a.title}\nComputer: ${a.hostname || "—"} · Windows user: ${a.windows_user || "—"}\nFirst seen: ${new Date(a.first_seen).toISOString()}${note ? `\n\n${note}` : ""}`,
      priority: a.severity === "RED" ? "High" : "Medium", severity: a.severity === "RED" ? "S2" : "S3", category: "Security", subcategory: sub, requesterUserId: a.employee_id, by, affectedSystem: a.hostname, source: "NIYTRI SOC" });
    await db.execute(sql`UPDATE soc_alerts SET incident_id = ${inc.id}, status = CASE WHEN status IN ('New', 'Acknowledged') THEN 'Investigating' ELSE status END WHERE id = ${a.id}`);
    await trail(a.id, by, `Incident ${inc.ticketNo} raised`, note || null, a.status, a.status === "New" || a.status === "Acknowledged" ? "Investigating" : a.status);
  } else if (NEXT[action]) {
    const to = NEXT[action];
    if ((action === "resolve" || action === "false_positive" || action === "reopen") && note.length < 10) return fail(res, 400, "Write what was found / done (at least 10 characters)");
    if (action === "reopen" && !closed) return fail(res, 400, "Only closed alerts can be reopened");
    if (!closed && action !== "reopen" && to === a.status) return fail(res, 400, `Already ${to.toLowerCase()}`);
    if (action === "reopen") {
      const [dup] = rowsOf(await db.execute(sql`SELECT code FROM soc_alerts WHERE dedupe_key = ${a.dedupe_key} AND id <> ${a.id} AND status NOT IN ('Resolved', 'False positive')`));
      if (dup) return fail(res, 400, `The same finding is already open as ${dup.code}`);
    }
    const closing = to === "Resolved" || to === "False positive";
    await db.execute(sql`UPDATE soc_alerts SET status = ${to}, closed_at = ${closing ? sql`now()` : sql`NULL`}, closed_by = ${closing ? by : null}, resolution = ${closing ? note : sql`resolution`},
      assigned_to = CASE WHEN ${action === "acknowledge"} AND assigned_to IS NULL THEN ${uid(req) ?? null}::int ELSE assigned_to END WHERE id = ${a.id}`);
    await trail(a.id, by, action === "acknowledge" ? "Acknowledged" : action === "investigate" ? "Investigation started" : action === "resolve" ? "Resolved" : action === "false_positive" ? "Closed as false positive" : "Reopened", note || null, a.status, to);
  } else return fail(res, 400, "Unknown action");
  void logAudit({ entityType: "soc_alert", entityId: a.id, action: `soc_${action}`, performedBy: by, summary: `${a.code} (${a.severity}) ${action.replace("_", " ")}${note ? ` — ${note.slice(0, 300)}` : ""}` }).catch(() => {});
  const [x] = rowsOf(await db.execute(sql`SELECT ${COLS} ${JOINS} WHERE a.id = ${a.id}`)); res.json(x);
}));

router.get("/soc/settings", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.read) return fail(res, 403, NO);
  const st = await socSettings();
  res.json({ ...st, catalogue: SOC_RULES, canEdit: l.admin });
}));
router.put("/soc/settings", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.admin) return fail(res, 403, "Only the Super Admin or SOC Admin can change NIYTRI SOC settings");
  const cur = await socSettings(); const b = req.body || {}; const next: any = { rules: {}, emails: {}, escalateMins: cur.escalateMins, notifyStaff: cur.notifyStaff }; const ch: string[] = [];
  for (const r of SOC_RULES) {
    const c = cur.rules[r.key]; const i = b.rules?.[r.key] || {};
    const on = i.on === undefined ? c.on : !!i.on; const severity = i.severity === "RED" || i.severity === "AMBER" ? i.severity : c.severity;
    const params: any = { ...c.params };
    for (const [k, v] of Object.entries(i.params || {})) {
      if (!(k in (r.params || {}))) continue;
      if (typeof r.params![k] === "number") { const n = Number(v); if (!Number.isFinite(n) || n < 1 || n > 10000) return fail(res, 400, `${r.label}: ${k} must be a number`); params[k] = Math.round(n); }
      else { if (!/^\d{1,2}:\d{2}$/.test(String(v))) return fail(res, 400, `${r.label}: ${k} must be a time like 22:00`); params[k] = String(v); }
    }
    next.rules[r.key] = { on, severity, params };
    if (on !== c.on) ch.push(`${r.label} ${on ? "on" : "off"}`); if (severity !== c.severity) ch.push(`${r.label} ${c.severity} → ${severity}`);
    for (const k of Object.keys(params)) if (String(params[k]) !== String(c.params?.[k])) ch.push(`${r.label} ${k} ${c.params?.[k]} → ${params[k]}`);
  }
  for (const k of ["red", "amber", "escalation"] as const) {
    next.emails[k] = b.emails?.[k] === undefined ? cur.emails[k] : cleanEmails(b.emails[k]);
    if (next.emails[k].join(",") !== cur.emails[k].join(",")) ch.push(`${k.toUpperCase()} e-mails: ${next.emails[k].join(", ") || "none"}`);
  }
  if (b.escalateMins !== undefined) { const n = Math.round(Number(b.escalateMins)); if (!(n >= 5 && n <= 1440)) return fail(res, 400, "Escalate after 5–1440 minutes"); if (n !== cur.escalateMins) ch.push(`Escalate after ${cur.escalateMins} → ${n} min`); next.escalateMins = n; }
  if (b.notifyStaff !== undefined && !!b.notifyStaff !== cur.notifyStaff) { next.notifyStaff = !!b.notifyStaff; ch.push(`Notify SOC staff in IT Hub ${next.notifyStaff ? "on" : "off"}`); }
  if (!ch.length) return res.json({ ok: true, unchanged: true, ...(await socSettings()) });
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('soc.settings', ${JSON.stringify(next)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  await logAudit({ entityType: "soc_settings", entityId: 0, action: "update", performedBy: by, summary: `NIYTRI SOC settings: ${ch.join("; ")}`.slice(0, 2000), newValues: next });
  res.json({ ok: true, ...(await socSettings()) });
}));
router.post("/soc/settings/test-email", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.admin) return fail(res, 403, "Only the Super Admin or SOC Admin can send a test");
  const to = cleanEmails(req.body?.to); if (!to.length) return fail(res, 400, "Add at least one e-mail address");
  const { sendDirect } = await import("../lib/mailer");
  const r: any = await sendDirect("soc_alert_test", to, "Test — NIYTRI SOC RED alert e-mails", "<p>This is a test. Real-time RED alerts from NIYTRI SOC will arrive at this address.</p>", "Sent by NIYTRI SOC.");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  void logAudit({ entityType: "soc_settings", entityId: 0, action: "test_email", performedBy: by, summary: `Test alert e-mail to ${to.join(", ")}: ${r?.status || "sent"}` }).catch(() => {});
  res.json({ ok: r?.status !== "Failed", status: r?.status, error: r?.error || null });
}));
router.post("/soc/scan", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.write) return fail(res, 403, NO);
  res.json(await socScan());
}));

/** SOC audit trail: every SOC action, setting change, export and view of monitoring data */
router.get("/soc/audit", requireAuth, wrap(async (req, res) => {
  const l = await level(req); if (!l.read) return fail(res, 403, NO);
  const from = day(req.query.from) || new Date(Date.now() + 330 * 60e3 - 29 * 86400e3).toISOString().slice(0, 10), to = day(req.query.to) || new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  const q = String(req.query.q || "").trim().toLowerCase();
  const rows = rowsOf(await db.execute(sql`SELECT id, performed_at AS at, entity_type AS area, entity_id AS "entityId", action, performed_by AS "by", summary FROM audit_logs
    WHERE (entity_type IN ('soc_alert', 'soc_settings', 'device_policy', 'device_data', 'asset_agent', 'agent_tracking', 'software_rule') OR (entity_type = 'setting' AND action LIKE 'agent_%'))
      AND (performed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
      AND (${q} = '' OR lower(concat_ws(' ', action, performed_by, summary)) LIKE ${"%" + q + "%"})
    ORDER BY performed_at DESC LIMIT 5000`));
  res.json({ from, to, rows });
}));

export default router;

/** 2.38 (ITH-245) — temporary USB access: the employee asks for USB on their own computer for a window of at most
 *  3 hours (start now or later, with a reason); the Agent Admin / Super Admin approves or sends it back (never their own
 *  request); IT can also grant directly with a reason. While the window is open the device gets USB as asked; when it ends
 *  the device goes back to its policy (the server asks it to report, and agent 1.5.1 also puts it back by itself, even
 *  offline). Everything is in the Agent Audit Trail. */
import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";
import { sendPush } from "./agent-push";

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
const uid = (req: Request) => (req.session as any)?.userId as number | undefined;
async function lv(req: Request) { const a = await getAccess(req); return { read: !!a && (a.isAdmin || can(a, "agent", "read")), approve: !!a && (a.isAdmin || a.perms?.agent === "admin") }; }
const audit = (id: number, action: string, by: string, summary: string, v?: any) => logAudit({ entityType: "usb_request", entityId: id, action, performedBy: by, summary: summary.slice(0, 2000), newValues: v }).catch(() => {});
const ist = (d: any) => d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const MODES: Record<string, string> = { allow: "read and copy", readonly: "read only" };
const OWNER = sql`coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)`;
const SELECT = sql`SELECT r.id, r.code, r.agent_id AS "agentId", g.hostname, r.employee_id AS "employeeId", e.name AS employee, e.employee_code AS "employeeCode", e.department,
    r.requested_by AS "requestedBy", r.requested_by_id AS "requestedById", r.reason, r.mode, r.minutes, r.want_start AS "wantStart", r.status, r.direct,
    r.decided_by AS "decidedBy", r.decided_at AS "decidedAt", r.decision_note AS "decisionNote", r.starts_at AS "startsAt", r.ends_at AS "endsAt", r.ended_at AS "endedAt", r.ended_by AS "endedBy", r.created_at AS "createdAt"
  FROM agent_usb_requests r JOIN asset_agents g ON g.id = r.agent_id LEFT JOIN users e ON e.id = r.employee_id`;

async function approvers() {
  return rowsOf(await db.execute(sql`SELECT DISTINCT u.id FROM users u WHERE u.is_active AND (u.role = 'admin' OR u.id IN (SELECT ur.user_id FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE rp.module = 'agent' AND rp.access_level = 'admin'))`));
}
const notify = (userId: number, title: string, message: string, type: string, link: string) =>
  db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${userId}, ${title}, ${message}, ${type}, ${link})`).catch(() => {});
/** ask the device to report now so the change reaches it within about a minute */
/** 2.40: also tell the computer itself (Windows notification from the NIYTRI tray) */
const toPc = (agentId: number, title: string, body: string, severity = "info") => sendPush([agentId], { title, body, link: "/my-device", severity, source: "usb", by: "NIYTRI Agent", hours: 4 }).catch(() => null);
const refresh = (agentId: number, by: string) => db.execute(sql`UPDATE asset_agents SET refresh_requested_at = now(), refresh_requested_by = ${by} WHERE id = ${agentId}`).catch(() => {});

function window(body: any) {
  const minutes = Math.round(Number(body?.minutes));
  if (!(minutes >= 15 && minutes <= 180)) throw Object.assign(new Error("Choose 15 minutes to 3 hours — temporary USB access is never more than 3 hours"), { status: 400 });
  let want: Date | null = null;
  if (body?.startAt) { want = new Date(body.startAt); if (isNaN(+want)) throw Object.assign(new Error("Start time is not valid"), { status: 400 });
    if (+want < Date.now() - 5 * 60e3) throw Object.assign(new Error("Start time is in the past"), { status: 400 });
    if (+want > Date.now() + 7 * 86400e3) throw Object.assign(new Error("Start within the next 7 days"), { status: 400 }); }
  const mode = body?.mode === "readonly" ? "readonly" : "allow";
  const reason = String(body?.reason || "").trim().slice(0, 1000); if (reason.length < 10) throw Object.assign(new Error("Say why USB is needed (at least 10 characters)"), { status: 400 });
  return { minutes, want, mode, reason };
}
async function setCode(id: number) { await db.execute(sql`UPDATE agent_usb_requests SET code = 'USB-' || lpad(id::text, 6, '0') WHERE id = ${id}`); return `USB-${String(id).padStart(6, "0")}`; }
async function activeOrOverlap(agentId: number, start: Date, end: Date) {
  return rowsOf(await db.execute(sql`SELECT code FROM agent_usb_requests WHERE agent_id = ${agentId} AND status = 'Approved' AND starts_at < ${end.toISOString()}::timestamptz AND ends_at > ${start.toISOString()}::timestamptz`))[0];
}

/* ── employee: my computers and my requests ── */
router.get("/my-usb-requests", requireAuth, wrap(async (req, res) => {
  const me = uid(req);
  const devices = rowsOf(await db.execute(sql`SELECT g.id, g.hostname, g.agent_version AS "agentVersion", st.desired->>'usb' AS usb FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id
    LEFT JOIN agent_policy_state st ON st.agent_id = g.id WHERE g.status = 'Active' AND ${OWNER} = ${me} ORDER BY g.hostname`));
  const rows = rowsOf(await db.execute(sql`${SELECT} WHERE r.employee_id = ${me} OR r.requested_by_id = ${me} ORDER BY r.id DESC LIMIT 200`));
  res.json({ devices, rows, maxMinutes: 180 });
}));
router.post("/my-usb-requests", requireAuth, wrap(async (req, res) => {
  const me = uid(req); const w = window(req.body);
  const [g] = rowsOf(await db.execute(sql`SELECT g.id, g.hostname FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id WHERE g.id = ${Number(req.body?.agentId)} AND g.status = 'Active' AND ${OWNER} = ${me}`));
  if (!g) return fail(res, 403, "You can ask only for a computer linked to you");
  const [open] = rowsOf(await db.execute(sql`SELECT code FROM agent_usb_requests WHERE agent_id = ${g.id} AND status = 'Pending'`));
  if (open) return fail(res, 400, `${open.code} for this computer is still waiting for approval`);
  const by = await getPerformedBy(me).catch(() => "Employee");
  const [r] = rowsOf(await db.execute(sql`INSERT INTO agent_usb_requests (agent_id, employee_id, requested_by, requested_by_id, reason, mode, minutes, want_start)
    VALUES (${g.id}, ${me}, ${by}, ${me}, ${w.reason}, ${w.mode}, ${w.minutes}, ${w.want ? w.want.toISOString() : null}) RETURNING id`));
  const code = await setCode(r.id);
  await audit(r.id, "request", by, `${code}: USB (${MODES[w.mode]}) on ${g.hostname} for ${w.minutes} min${w.want ? ` from ${ist(w.want)}` : " as soon as approved"} — ${w.reason}`);
  for (const a of await approvers()) if (a.id !== me) await notify(a.id, `USB access request ${code}`, `${String(by).replace(/ <.*>$/, "")} asks for USB on ${g.hostname} for ${w.minutes} min — ${w.reason.slice(0, 120)}`, "warning", "/agent/usb");
  res.status(201).json({ id: r.id, code });
}));
router.post("/my-usb-requests/:id/cancel", requireAuth, wrap(async (req, res) => {
  const me = uid(req);
  const [r] = rowsOf(await db.execute(sql`SELECT r.*, g.hostname FROM agent_usb_requests r JOIN asset_agents g ON g.id = r.agent_id WHERE r.id = ${Number(req.params.id)} AND (r.employee_id = ${me} OR r.requested_by_id = ${me})`));
  if (!r) return fail(res, 404, "Request not found");
  const by = await getPerformedBy(me).catch(() => "Employee");
  if (r.status === "Pending") { await db.execute(sql`UPDATE agent_usb_requests SET status = 'Cancelled', ended_at = now(), ended_by = ${by} WHERE id = ${r.id}`); await audit(r.id, "cancel", by, `${r.code} cancelled by the requester`); return res.json({ ok: true, status: "Cancelled" }); }
  if (r.status === "Approved") {   // finish early: USB goes back to the policy now
    await db.execute(sql`UPDATE agent_usb_requests SET status = 'Expired', ends_at = least(ends_at, now()), ended_at = now(), ended_by = ${by} WHERE id = ${r.id}`);
    await refresh(r.agent_id, by); await audit(r.id, "finish", by, `${r.code} finished early by the employee — USB on ${r.hostname} back to its policy`); return res.json({ ok: true, status: "Expired" });
  }
  fail(res, 400, `Already ${r.status}`);
}));

/* ── IT: all requests, approve / send back / revoke / grant directly ── */
router.get("/usb-requests", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, "NIYTRI Agent: Super Admin or Agent Admin only");
  await db.execute(sql`UPDATE agent_usb_requests SET code = 'USB-' || lpad(id::text, 6, '0') WHERE code IS NULL`);   // rows added outside the app
  const rows = rowsOf(await db.execute(sql`${SELECT} ORDER BY CASE r.status WHEN 'Pending' THEN 0 WHEN 'Approved' THEN 1 ELSE 2 END, r.id DESC LIMIT 5000`));
  const devices = rowsOf(await db.execute(sql`SELECT g.id::text AS value, g.hostname || coalesce(' · ' || e.name, '') AS label FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${OWNER} WHERE g.status = 'Active' ORDER BY g.hostname`));
  res.json({ rows, devices, canApprove: l.approve, me: uid(req) });
}));
router.post("/usb-requests/grant", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.approve) return fail(res, 403, "Only the Super Admin or Agent Admin can grant USB access");
  const w = window(req.body); const me = uid(req);
  const [g] = rowsOf(await db.execute(sql`SELECT g.id, g.hostname, ${OWNER} AS owner FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id WHERE g.id = ${Number(req.body?.agentId)} AND g.status = 'Active'`));
  if (!g) return fail(res, 404, "Computer not found");
  const start = w.want && +w.want > Date.now() ? w.want : new Date(); const end = new Date(+start + w.minutes * 60e3);
  const ov = await activeOrOverlap(g.id, start, end); if (ov) return fail(res, 400, `${ov.code} already gives USB on this computer in that time`);
  const by = await getPerformedBy(me).catch(() => "Admin");
  const [r] = rowsOf(await db.execute(sql`INSERT INTO agent_usb_requests (agent_id, employee_id, requested_by, requested_by_id, reason, mode, minutes, want_start, status, direct, decided_by, decided_by_id, decided_at, decision_note, starts_at, ends_at)
    VALUES (${g.id}, ${g.owner ?? null}, ${by}, ${me}, ${w.reason}, ${w.mode}, ${w.minutes}, ${w.want ? w.want.toISOString() : null}, 'Approved', true, ${by}, ${me}, now(), 'Granted directly by IT', ${start.toISOString()}, ${end.toISOString()}) RETURNING id`));
  const code = await setCode(r.id);
  if (+start <= Date.now()) await refresh(g.id, by);
  await audit(r.id, "grant", by, `${code}: USB (${MODES[w.mode]}) granted directly on ${g.hostname}, ${ist(start)} – ${ist(end)} IST — ${w.reason}`);
  await toPc(g.id, `USB access ${code} granted`, `USB (${MODES[w.mode]}) ${+start <= Date.now() ? "is on now" : `from ${ist(start)}`} until ${ist(end)} IST. It switches off by itself.`);
  if (g.owner) await notify(g.owner, `USB access ${code} granted`, `USB (${MODES[w.mode]}) on ${g.hostname} from ${ist(start)} to ${ist(end)} IST.`, "success", "/my-device");
  res.status(201).json({ id: r.id, code, startsAt: start, endsAt: end });
}));
router.post("/usb-requests/:id/:action", requireAuth, (req, _res, next) => ["approve", "reject", "revoke"].includes(String(req.params.action)) ? next() : next("route"), wrap(async (req, res) => {
  const l = await lv(req); if (!l.approve) return fail(res, 403, "Only the Super Admin or Agent Admin can decide USB requests");
  const me = uid(req); const action = String(req.params.action); const note = String(req.body?.note || "").trim().slice(0, 1000);
  const [r] = rowsOf(await db.execute(sql`SELECT r.*, g.hostname FROM agent_usb_requests r JOIN asset_agents g ON g.id = r.agent_id WHERE r.id = ${Number(req.params.id)}`));
  if (!r) return fail(res, 404, "Request not found");
  const by = await getPerformedBy(me).catch(() => "Admin");
  if (action === "approve") {
    if (r.status !== "Pending") return fail(res, 400, `Already ${r.status}`);
    if (r.requested_by_id === me || r.employee_id === me) return fail(res, 400, "Someone else must approve your own USB request");
    const minutes = req.body?.minutes ? Math.round(Number(req.body.minutes)) : r.minutes;
    if (!(minutes >= 15 && minutes <= r.minutes)) return fail(res, 400, `Approve 15 to ${r.minutes} minutes (you can shorten, not extend)`);
    const start = r.want_start && +new Date(r.want_start) > Date.now() ? new Date(r.want_start) : new Date(); const end = new Date(+start + minutes * 60e3);
    const ov = await activeOrOverlap(r.agent_id, start, end); if (ov) return fail(res, 400, `${ov.code} already gives USB on this computer in that time`);
    await db.execute(sql`UPDATE agent_usb_requests SET status = 'Approved', minutes = ${minutes}, decided_by = ${by}, decided_by_id = ${me}, decided_at = now(), decision_note = ${note || null}, starts_at = ${start.toISOString()}, ends_at = ${end.toISOString()} WHERE id = ${r.id}`);
    if (+start <= Date.now()) await refresh(r.agent_id, by);
    await audit(r.id, "approve", by, `${r.code} approved: USB (${MODES[r.mode]}) on ${r.hostname}, ${ist(start)} – ${ist(end)} IST${minutes !== r.minutes ? ` (shortened from ${r.minutes} to ${minutes} min)` : ""}${note ? ` — ${note}` : ""}`);
    await toPc(r.agent_id, `USB access ${r.code} approved`, `USB (${MODES[r.mode]}) ${+start <= Date.now() ? "is on now" : `from ${ist(start)}`} until ${ist(end)} IST. It switches off by itself.`);
    if (r.employee_id) await notify(r.employee_id, `USB access ${r.code} approved`, `USB (${MODES[r.mode]}) on ${r.hostname} from ${ist(start)} to ${ist(end)} IST. It switches off by itself at the end.`, "success", "/my-device");
    return res.json({ ok: true, status: "Approved", startsAt: start, endsAt: end });
  }
  if (action === "reject") {
    if (r.status !== "Pending") return fail(res, 400, `Already ${r.status}`);
    if (note.length < 5) return fail(res, 400, "Say why it is not approved");
    await db.execute(sql`UPDATE agent_usb_requests SET status = 'Rejected', decided_by = ${by}, decided_by_id = ${me}, decided_at = now(), decision_note = ${note} WHERE id = ${r.id}`);
    await audit(r.id, "reject", by, `${r.code} not approved — ${note}`);
    await toPc(r.agent_id, `USB access ${r.code} not approved`, note, "warning");
    if (r.employee_id) await notify(r.employee_id, `USB access ${r.code} not approved`, note, "error", "/my-device");
    return res.json({ ok: true, status: "Rejected" });
  }
  // revoke: end an approved window now (or cancel a future one)
  if (r.status !== "Approved") return fail(res, 400, "Only approved access can be revoked");
  if (note.length < 5) return fail(res, 400, "Say why access is taken back");
  await db.execute(sql`UPDATE agent_usb_requests SET status = 'Revoked', ends_at = least(ends_at, now()), ended_at = now(), ended_by = ${by}, decision_note = coalesce(decision_note || ' · ', '') || ${"Revoked: " + note} WHERE id = ${r.id}`);
  await refresh(r.agent_id, by);
  await audit(r.id, "revoke", by, `${r.code} revoked — USB on ${r.hostname} back to its policy now. ${note}`);
  await toPc(r.agent_id, `USB access ${r.code} ended by IT`, note, "warning");
  if (r.employee_id) await notify(r.employee_id, `USB access ${r.code} ended by IT`, note, "warning", "/my-device");
  res.json({ ok: true, status: "Revoked" });
}));

/* ── every minute: start windows that begin now, end windows that are over (device asked to report) ── */
export async function usbTick() {
  const started = rowsOf(await db.execute(sql`UPDATE agent_usb_requests SET decision_note = decision_note WHERE status = 'Approved' AND starts_at <= now() AND starts_at > now() - interval '70 seconds' RETURNING agent_id`));
  for (const s of started) await refresh(s.agent_id, "USB window start");
  const ended = rowsOf(await db.execute(sql`UPDATE agent_usb_requests SET status = 'Expired', ended_at = now(), ended_by = 'Time window over' WHERE status = 'Approved' AND ends_at <= now() RETURNING id, code, agent_id`));
  // 10 minutes before the end: warn on the computer once
  const soon = rowsOf(await db.execute(sql`UPDATE agent_usb_requests SET warned_at = now() WHERE status = 'Approved' AND warned_at IS NULL AND starts_at <= now() AND ends_at <= now() + interval '10 minutes' AND ends_at > now() RETURNING agent_id, code, ends_at`));
  for (const w of soon) await toPc(w.agent_id, `USB access ends at ${ist(w.ends_at).split(", ").pop()}`, `${w.code}: save and remove your USB drive — USB switches off in about 10 minutes.`, "warning");
  for (const e of ended) { await toPc(e.agent_id, `USB access ${e.code} ended`, "USB storage is back to the company device policy.");
    await refresh(e.agent_id, "USB window end"); await audit(e.id, "expire", "NIYTRI Agent", `${e.code} ended — time window over; USB back to the device policy`); }
  await db.execute(sql`UPDATE agent_usb_requests SET status = 'Expired', ended_at = now(), ended_by = 'Not approved in time', decision_note = 'Request expired: the asked start time passed 2 hours ago without a decision'
    WHERE status = 'Pending' AND coalesce(want_start, created_at + interval '22 hours') < now() - interval '2 hours'`);
}
let started = false;
export function startUsbTimer() { if (started) return; started = true; setInterval(() => usbTick().catch(e => console.error("usb tick", e?.message)), 60_000).unref?.(); }

export default router;

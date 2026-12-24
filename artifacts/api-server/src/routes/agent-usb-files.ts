/** 2.44 (ITH-258) — USB file activity. The native NIYTRI Agent (2.1.0+) records files written, renamed or deleted on
 *  USB drives: file name, folder, size, time, drive (label, serial, model) and the Windows user signed in at the
 *  computer. Never file contents. Files read FROM a USB drive are not seen (Windows does not report reads).
 *  Who sees it: Super Admin, or the "USB Activity Reviewer" role (usb_files = read). Settings: Super Admin only.
 *  Large copies (more than X MB or Y files within Z minutes) raise an alert to the reviewers, once per computer per window.
 *  Switched off under Agent Settings › Data collection ("Files copied to USB drives") — stops collecting and hides it.
 *  Employees excluded from optional tracking are neither collected nor shown. Nothing here can be deleted. */
import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
const NO = "USB file activity is for the Super Admin or the USB Activity Reviewer role";
async function lv(req: Request) { const a = await getAccess(req); return { read: !!a && (a.isAdmin || can(a, "usb_files", "read")), admin: !!a?.isAdmin }; }
const str = (v: unknown, n: number) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).replace(/[\u0000-\u001f]/g, "").trim().slice(0, n));
const ACTIONS: Record<string, string> = { created: "Copied / written", modified: "Changed", renamed: "Renamed", deleted: "Deleted" };
const OWNER = sql`coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)`;

export type UsbAlert = { mb: number; files: number; minutes: number };
export async function alertSettings(): Promise<UsbAlert> {
  const r = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'assetAgent.usbAlert'`).catch(() => ({ rows: [] })));
  let v: any = r[0]?.value; if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = {}; } }
  const n = (x: any, d: number, lo: number, hi: number) => { const k = Math.round(Number(x)); return Number.isFinite(k) && k >= lo && k <= hi ? k : d; };
  return { mb: n(v?.mb, 500, 1, 1_000_000), files: n(v?.files, 200, 1, 1_000_000), minutes: n(v?.minutes, 60, 5, 1440) };
}

async function reviewers() {
  return rowsOf(await db.execute(sql`SELECT DISTINCT u.id FROM users u WHERE u.is_active AND (u.role = 'admin' OR u.id IN (
    SELECT ur.user_id FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE rp.module = 'usb_files' AND rp.access_level IN ('read', 'write', 'admin')))`)).map(r => Number(r.id));
}

/** called by the agent endpoint (asset-agent.ts) */
export async function ingest(ag: any, body: any) {
  const col = await (await import("../lib/agent-collection")).collection();
  if (!col.usbFiles) return { stored: 0, off: true };
  const [ex] = rowsOf(await db.execute(sql`SELECT 1 AS x FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id JOIN agent_tracking_rules t ON t.user_id = ${OWNER} AND t.level = 'excluded' WHERE g.id = ${ag.id}`));
  if (ex) return { stored: 0, excluded: true };
  const list: any[] = Array.isArray(body?.events) ? body.events.slice(0, 500) : [];
  let stored = 0;
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const id = str(e.id, 64), action = String(e.action || ""), path = str(e.path, 1000), at = Date.parse(String(e.at || ""));
    if (!id || !ACTIONS[action] || !path || !at || at > Date.now() + 10 * 60e3 || at < Date.now() - 90 * 86400e3) continue;
    const name = path.split(/[\\/]/).pop() || path; const dot = name.lastIndexOf(".");
    const size = Number(e.size); const sz = Number.isFinite(size) && size >= 0 && size < 1e15 ? Math.round(size) : null;
    const r: any = await db.execute(sql`INSERT INTO agent_usb_file_events (agent_id, event_id, occurred_at, action, path, old_path, file_name, ext, size_bytes, drive, volume_label, volume_serial, device_model, device_serial, win_user)
      VALUES (${ag.id}, ${id}, ${new Date(at).toISOString()}::timestamptz, ${action}, ${path}, ${str(e.oldPath, 1000)}, ${name.slice(0, 255)}, ${dot > 0 ? name.slice(dot + 1, dot + 17).toLowerCase() : null}, ${sz},
        ${str(e.drive, 8)}, ${str(e.label, 64)}, ${str(e.volSerial, 32)}, ${str(e.model, 120)}, ${str(e.devSerial, 120)}, ${str(e.user, 120)})
      ON CONFLICT (agent_id, event_id) DO NOTHING`);
    stored += Number(r.rowCount ?? r.count ?? 0);
  }
  const dropped = Math.max(0, Math.round(Number(body?.dropped) || 0));
  if (dropped) void logAudit({ entityType: "usb_file_alert", entityId: ag.id, action: "usb_events_dropped", performedBy: "Device agent", summary: `Device ${ag.hostname}: ${dropped} USB file event(s) were not kept — the computer was offline too long and its local buffer was full` }).catch(() => {});
  if (stored) await checkAlert(ag).catch(e => console.error("usb alert", e?.message));
  return { stored, received: list.length };
}

async function checkAlert(ag: any) {
  const t = await alertSettings();
  const [w] = rowsOf(await db.execute(sql`SELECT count(*)::int AS files, coalesce(sum(size_bytes), 0)::bigint AS bytes, min(occurred_at) AS "fromAt", max(occurred_at) AS "toAt",
      (array_agg(win_user ORDER BY occurred_at DESC) FILTER (WHERE win_user IS NOT NULL))[1] AS "user"
    FROM agent_usb_file_events WHERE agent_id = ${ag.id} AND action IN ('created', 'modified') AND occurred_at > now() - (${t.minutes} || ' minutes')::interval`));
  const mb = Number(w?.bytes || 0) / 1048576;
  if (!w || (mb <= t.mb && w.files <= t.files)) return;
  const [recent] = rowsOf(await db.execute(sql`SELECT 1 AS x FROM agent_usb_file_alerts WHERE agent_id = ${ag.id} AND created_at > now() - (${t.minutes} || ' minutes')::interval`));
  if (recent) return;
  const reason = `${w.files} file(s), ${mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`} written to USB within ${t.minutes} minutes (limit ${t.mb} MB / ${t.files} files)`;
  const [a] = rowsOf(await db.execute(sql`INSERT INTO agent_usb_file_alerts (agent_id, from_at, to_at, files, bytes, reason, win_user) VALUES (${ag.id}, ${w.fromAt}, ${w.toAt}, ${w.files}, ${w.bytes}, ${reason}, ${w.user || null}) RETURNING id`));
  const title = `Large copy to USB — ${ag.hostname}`, msg = `${w.user ? `${w.user}: ` : ""}${reason}.`;
  for (const u of await reviewers()) await db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${u}, ${title}, ${msg}, 'warning', ${`/agent/usb-files?agent=${ag.id}`})`).catch(() => {});
  void logAudit({ entityType: "usb_file_alert", entityId: a?.id || ag.id, action: "usb_large_copy", performedBy: "NIYTRI Agent", summary: `${title}: ${msg}` }).catch(() => {});
}

/* ── viewing ── */
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
const istDay = (back = 0) => new Date(Date.now() + 330 * 60e3 - back * 86400e3).toISOString().slice(0, 10);

router.get("/usb-files", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, NO);
  const col = await (await import("../lib/agent-collection")).collection();
  const from = day(req.query.from) || istDay(6), to = day(req.query.to) || istDay();
  const agent = Number(req.query.agent) || 0, q = String(req.query.q || "").trim().toLowerCase().slice(0, 100), action = ACTIONS[String(req.query.action || "")] ? String(req.query.action) : "";
  const page = Math.max(1, Number(req.query.page) || 1), size = 100;
  const W = sql`(e.occurred_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
    AND (${agent} = 0 OR e.agent_id = ${agent}) AND (${action} = '' OR e.action = ${action})
    AND (${q} = '' OR lower(concat_ws(' ', e.path, e.old_path, e.win_user, g.hostname, u.name, u.employee_code, e.volume_label, e.device_model, e.device_serial)) LIKE ${"%" + q + "%"})
    AND NOT EXISTS (SELECT 1 FROM agent_tracking_rules t WHERE t.user_id = ${OWNER} AND t.level = 'excluded')`;
  const FROM = sql`FROM agent_usb_file_events e JOIN asset_agents g ON g.id = e.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users u ON u.id = ${OWNER}`;
  if (!col.usbFiles) return res.json({ off: true, from, to, rows: [], total: 0, summary: null, top: [], alerts: [], settings: await alertSettings(), canEdit: l.admin });
  const [sum] = rowsOf(await db.execute(sql`SELECT count(*)::int AS events, count(*) FILTER (WHERE e.action IN ('created', 'modified'))::int AS written,
      coalesce(sum(e.size_bytes) FILTER (WHERE e.action IN ('created', 'modified')), 0)::bigint AS bytes, count(DISTINCT e.agent_id)::int AS computers,
      count(DISTINCT coalesce(e.device_serial, e.volume_serial))::int AS drives ${FROM} WHERE ${W}`));
  const rows = rowsOf(await db.execute(sql`SELECT e.id, e.occurred_at AS at, e.action, e.path, e.old_path AS "oldPath", e.file_name AS "fileName", e.ext, e.size_bytes AS size,
      e.drive, e.volume_label AS label, e.volume_serial AS "volSerial", e.device_model AS model, e.device_serial AS "devSerial", e.win_user AS "winUser",
      e.agent_id AS "agentId", g.hostname, u.name AS employee, u.employee_code AS "employeeCode", u.department
    ${FROM} WHERE ${W} ORDER BY e.occurred_at DESC, e.id DESC LIMIT ${req.query.all === "1" ? 20000 : size} OFFSET ${req.query.all === "1" ? 0 : (page - 1) * size}`));
  const top = rowsOf(await db.execute(sql`SELECT e.agent_id AS "agentId", g.hostname, u.name AS employee, count(*) FILTER (WHERE e.action IN ('created', 'modified'))::int AS files,
      coalesce(sum(e.size_bytes) FILTER (WHERE e.action IN ('created', 'modified')), 0)::bigint AS bytes, max(e.occurred_at) AS "lastAt"
    ${FROM} WHERE ${W} GROUP BY e.agent_id, g.hostname, u.name ORDER BY bytes DESC, files DESC LIMIT 10`));
  const alerts = rowsOf(await db.execute(sql`SELECT a.id, a.agent_id AS "agentId", g.hostname, a.files, a.bytes, a.reason, a.win_user AS "winUser", a.from_at AS "fromAt", a.to_at AS "toAt", a.created_at AS "createdAt"
    FROM agent_usb_file_alerts a JOIN asset_agents g ON g.id = a.agent_id WHERE (a.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date AND (${agent} = 0 OR a.agent_id = ${agent})
    ORDER BY a.created_at DESC LIMIT 200`));
  const devices = rowsOf(await db.execute(sql`SELECT DISTINCT g.id AS value, g.hostname AS label FROM agent_usb_file_events e JOIN asset_agents g ON g.id = e.agent_id ORDER BY g.hostname LIMIT 2000`));
  if (req.query.all === "1") void logAudit({ entityType: "usb_file_alert", entityId: 0, action: "usb_files_exported", performedBy: await getPerformedBy(req.session.userId), summary: `USB file activity exported: ${from} to ${to}${agent ? `, device ${agent}` : ""}${q ? `, search "${q}"` : ""} — ${rows.length} rows` }).catch(() => {});
  res.json({ from, to, rows, total: sum?.events || 0, page, size, summary: sum, top, alerts, devices, settings: await alertSettings(), canEdit: l.admin });
}));

router.put("/usb-files/settings", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.admin) return fail(res, 403, "Only the Super Admin can change the large-copy alert");
  const before = await alertSettings();
  const mb = Math.round(Number(req.body?.mb)), files = Math.round(Number(req.body?.files)), minutes = Math.round(Number(req.body?.minutes));
  if (!(mb >= 1 && mb <= 1_000_000) || !(files >= 1 && files <= 1_000_000) || !(minutes >= 5 && minutes <= 1440)) return fail(res, 400, "MB and files must be 1 or more; the window 5 to 1440 minutes");
  const v = { mb, files, minutes };
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('assetAgent.usbAlert', ${JSON.stringify(v)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  void logAudit({ entityType: "setting", entityId: 0, action: "agent_usb_alert", performedBy: await getPerformedBy(req.session.userId), summary: `Large-copy USB alert: ${before.mb} MB / ${before.files} files / ${before.minutes} min → ${mb} MB / ${files} files / ${minutes} min`, newValues: { before, after: v } }).catch(() => {});
  res.json({ ok: true, settings: v });
}));

export default router;

import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";

/*
 * Device data (IT): what the agents report, searchable — daily usage per Windows user, applications, hardware / security
 * inventory, installed software — and the per-employee tracking rules an administrator sets.
 */
const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); }
};
/** ITH-074: how people use their computers (usage, applications) is for Super Admin only. */
async function isSuper(req: Request) { const a = await getAccess(req); return !!a && (a.isAdmin || a.perms?.soc === "admin"); }   // 2.34: usage reports — Super Admin or SOC Admin
async function isIT(req: Request) { const a = await getAccess(req); return !!a && (a.isAdmin || can(a, "soc", "read")); }   // 2.34: Device data is part of NIYTRI SOC
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
const like = (q: unknown) => { const t = String(q || "").trim().toLowerCase(); return t ? `%${t}%` : null; };
/** Employee of a device: register holder when issued, else the employee of the installer key. */
const EMP = sql`coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)`;
const FROM = sql`FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP} LEFT JOIN agent_tracking_rules t ON t.user_id = e.id`;
/** 2.32: one employee (searchable dropdown on the page) */
const empOf = (req: Request) => Number(req.query.employeeId) || null;
const range = (req: Request) => {
  const to = day(req.query.to) || new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  const from = day(req.query.from) || new Date(new Date(to).getTime() - 6 * 86400e3).toISOString().slice(0, 10);
  return { from, to };
};

/** Daily usage: one row per computer, Windows user and day. */
router.get("/asset-agents/data/usage", requireAuth, wrap(async (req, res) => {
  { const col = await (await import("../lib/agent-collection")).collection(); if (!col.usage) return res.json({ from: null, to: null, rows: [], hidden: "Active / idle time is switched off in Data collection" }); }   // 2.21: switched off → not shown
  if (!await isSuper(req)) return fail(res, 403, "Usage data is available to the Super Admin and SOC Admin only");
  const { from, to } = range(req); const q = like(req.query.q);
  const rows = rowsOf(await db.execute(sql`SELECT g.id AS "agentId", g.hostname, s.asset_tag AS "assetTag", e.id AS "employeeId", e.employee_code AS "employeeCode", e.name AS "employee", e.department,
      to_char(u.day, 'YYYY-MM-DD') AS day, u.user_name AS "windowsUser", u.first_seen AS "firstSeen", u.last_seen AS "lastSeen", u.active_mins AS active, u.idle_mins AS idle,
      (SELECT k FROM jsonb_each_text(u.apps) AS x(k, v) ORDER BY v::int DESC LIMIT 1) AS "topApp", coalesce(t.level, 'standard') AS tracking
    FROM asset_usage_daily u JOIN asset_agents g ON g.id = u.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP} LEFT JOIN agent_tracking_rules t ON t.user_id = e.id
    WHERE u.day BETWEEN ${from}::date AND ${to}::date
      AND (${q}::text IS NULL OR lower(concat_ws(' ', g.hostname, g.serial_number, s.asset_tag, e.name, e.employee_code, e.email, e.department, u.user_name)) LIKE ${q})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})
    ORDER BY u.day DESC, u.active_mins DESC LIMIT 5000`));
  res.json({ from, to, rows });
}));

/** 2.32 (ITH-226): user-wise, date-wise daily report — first sign-in / first activity, last sign-out / last activity,
 *  active and idle time, sign-ins and failed sign-ins, per employee, Windows user, computer and day (IST). Super Admin only.
 *  Sign-in data is always collected; active / idle time is left blank when switched off or for excluded employees. */
router.get("/asset-agents/data/daily-report", requireAuth, wrap(async (req, res) => {
  if (!await isSuper(req)) return fail(res, 403, "This report is available to the Super Admin and SOC Admin only");
  const { from, to } = range(req); const q = like(req.query.q); const agentId = Number(req.query.agentId) || null;
  if (Date.parse(to) - Date.parse(from) > 366 * 86400e3) return fail(res, 400, "Choose up to one year at a time");
  const col = await (await import("../lib/agent-collection")).collection(); const exc = await (await import("../lib/agent-collection")).excludedUserIds();
  const rows = rowsOf(await db.execute(sql`
    WITH s AS (SELECT agent_id, (at AT TIME ZONE 'Asia/Kolkata')::date AS day, lower(user_name) AS uk, min(user_name) AS user_name,
                 min(at) FILTER (WHERE event = 'Sign-in') AS first_in, max(at) FILTER (WHERE event = 'Sign-out') AS last_out,
                 count(*) FILTER (WHERE event = 'Sign-in')::int AS ins, count(*) FILTER (WHERE event = 'Failed sign-in')::int AS fails
               FROM asset_agent_signins WHERE (at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date AND user_name IS NOT NULL
                 AND (${agentId}::int IS NULL OR agent_id = ${agentId}) GROUP BY 1, 2, 3),
         u AS (SELECT agent_id, day, lower(user_name) AS uk, user_name, first_seen, last_seen, active_mins, idle_mins FROM asset_usage_daily
               WHERE day BETWEEN ${from}::date AND ${to}::date AND (${agentId}::int IS NULL OR agent_id = ${agentId})),
         j AS (SELECT coalesce(u.agent_id, s.agent_id) AS agent_id, coalesce(u.day, s.day) AS day, coalesce(u.user_name, s.user_name) AS user_name,
                 s.first_in, s.last_out, s.ins, s.fails, u.first_seen, u.last_seen, u.active_mins, u.idle_mins
               FROM u FULL JOIN s ON s.agent_id = u.agent_id AND s.day = u.day AND s.uk = u.uk)
    SELECT to_char(j.day, 'YYYY-MM-DD') AS day, e.id AS "employeeId", e.name AS employee, e.employee_code AS "employeeCode", coalesce(m.label, e.department) AS department,
           g.hostname, s.asset_tag AS "assetTag", j.user_name AS "windowsUser",
           j.first_in AS "firstSignIn", j.first_seen AS "firstActive", j.last_out AS "lastSignOut", j.last_seen AS "lastActive",
           j.active_mins AS active, j.idle_mins AS idle, coalesce(j.ins, 0) AS "signIns", coalesce(j.fails, 0) AS "failedSignIns"
    FROM j JOIN asset_agents g ON g.id = j.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP}
    LEFT JOIN masters m ON m.category = 'department' AND lower(m.key) = lower(coalesce(e.department, ''))
    WHERE (${q}::text IS NULL OR lower(concat_ws(' ', g.hostname, g.serial_number, s.asset_tag, e.name, e.employee_code, e.email, e.department, j.user_name)) LIKE ${q})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})
    ORDER BY j.day DESC, e.name NULLS LAST, g.hostname, j.user_name LIMIT 20000`));
  for (const r of rows as any[]) {
    if (!col.usage || (r.employeeId && exc.has(Number(r.employeeId)))) { r.firstActive = null; r.lastActive = null; r.active = null; r.idle = null; r.usageHidden = true; }
    const t = (v: any) => v ? new Date(v).getTime() : null;
    const starts = [t(r.firstSignIn), t(r.firstActive)].filter(Boolean) as number[], ends = [t(r.lastSignOut), t(r.lastActive)].filter(Boolean) as number[];
    r.dayStart = starts.length ? new Date(Math.min(...starts)).toISOString() : null; r.dayEnd = ends.length ? new Date(Math.max(...ends)).toISOString() : null;
  }
  const by = await getPerformedBy((req.session as any)?.userId).catch(() => "Admin");
  if (req.query.export === "1") void logAudit({ entityType: "device_data", entityId: agentId || 0, action: "export_daily_report", performedBy: by, summary: `Daily sign-in / usage report ${from} to ${to}${agentId ? ` (device #${agentId})` : ""}${q ? ` filter "${String(req.query.q)}"` : ""}: ${rows.length} rows` }).catch(() => {});
  res.json({ from, to, rows, usageHidden: !col.usage });
}));

/** 2.32 (ITH-228): one person-day in detail — sign-in / sign-out / lock / failed events (timeline), first / last, active / idle,
 *  applications for that day. Super Admin only; optional usage data follows Data collection and the exclusion list. */
router.get("/asset-agents/data/day-detail", requireAuth, wrap(async (req, res) => {
  if (!await isSuper(req)) return fail(res, 403, "Usage data is available to the Super Admin and SOC Admin only");
  const agentId = Number(req.query.agentId); const d = day(req.query.day); const user = String(req.query.user || "").slice(0, 200);
  if (!agentId || !d) return fail(res, 400, "Choose the computer and the day");
  const col = await (await import("../lib/agent-collection")).collection(); const exc = await (await import("../lib/agent-collection")).excludedUserIds();
  const [g] = rowsOf(await db.execute(sql`SELECT g.id AS "agentId", g.hostname, g.serial_number AS serial, g.model, s.asset_tag AS "assetTag", e.id AS "employeeId", e.name AS employee, e.employee_code AS "employeeCode", e.email,
      coalesce(m.label, e.department) AS department FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP}
      LEFT JOIN masters m ON m.category = 'department' AND lower(m.key) = lower(coalesce(e.department, '')) WHERE g.id = ${agentId}`));
  if (!g) return fail(res, 404, "Computer not found");
  const showUsage = col.usage && !(g.employeeId && exc.has(Number(g.employeeId)));
  const [u] = rowsOf(await db.execute(sql`SELECT user_name AS "windowsUser", first_seen AS "firstSeen", last_seen AS "lastSeen", active_mins AS active, idle_mins AS idle, apps
    FROM asset_usage_daily WHERE agent_id = ${agentId} AND day = ${d}::date AND (${user} = '' OR lower(user_name) = lower(${user})) ORDER BY active_mins DESC LIMIT 1`));
  const events = rowsOf(await db.execute(sql`SELECT at, event, user_name AS "user", how, source, reason FROM asset_agent_signins
    WHERE agent_id = ${agentId} AND (at AT TIME ZONE 'Asia/Kolkata')::date = ${d}::date ${col.lockEvents ? sql`` : sql`AND event NOT IN ('Locked', 'Unlocked')`}
      AND (${user} = '' OR lower(user_name) = lower(${user}) OR event = 'Failed sign-in') ORDER BY at`));
  const apps = showUsage && col.apps && u?.apps ? Object.entries(typeof u.apps === "string" ? JSON.parse(u.apps) : u.apps).map(([app, mins]) => ({ app, mins: Number(mins) })).sort((a, b) => b.mins - a.mins) : [];
  const ins = events.filter((e: any) => e.event === "Sign-in"), outs = events.filter((e: any) => e.event === "Sign-out");
  const t = (v: any) => v ? new Date(v).getTime() : null; const pick = (l: (number | null)[], f: (...x: number[]) => number) => { const x = l.filter(Boolean) as number[]; return x.length ? new Date(f(...x)).toISOString() : null; };
  const firstIn = ins[0]?.at || null, lastOut = outs.length ? outs[outs.length - 1].at : null;
  const summary = { day: d, windowsUser: u?.windowsUser || user || ins[0]?.user || null, firstSignIn: firstIn, lastSignOut: lastOut,
    firstActive: showUsage ? u?.firstSeen || null : null, lastActive: showUsage ? u?.lastSeen || null : null, active: showUsage ? u?.active ?? null : null, idle: showUsage ? u?.idle ?? null : null,
    dayStart: pick([t(firstIn), showUsage ? t(u?.firstSeen) : null], Math.min), dayEnd: pick([t(lastOut), showUsage ? t(u?.lastSeen) : null], Math.max),
    signIns: ins.length, signOuts: outs.length, failedSignIns: events.filter((e: any) => e.event === "Failed sign-in").length, locks: events.filter((e: any) => e.event === "Locked").length };
  const by = await getPerformedBy((req.session as any)?.userId).catch(() => "Admin");
  void logAudit({ entityType: "device_data", entityId: agentId, action: "view_day_detail", performedBy: by, summary: `Viewed day detail: ${g.hostname} ${summary.windowsUser || ""} ${d}` }).catch(() => {});
  res.json({ device: g, summary, events, apps, usageHidden: !showUsage, appsHidden: !col.apps });
}));

/** Applications: active minutes per application, with how many people / computers used it. Optional employee / device filter. */
router.get("/asset-agents/data/apps", requireAuth, wrap(async (req, res) => {
  { const col = await (await import("../lib/agent-collection")).collection(); if (!col.usage || !col.apps) return res.json({ from: null, to: null, totalActive: 0, rows: [], hidden: "Applications used is switched off in Data collection" }); }   // 2.21: switched off → not shown
  if (!await isSuper(req)) return fail(res, 403, "Usage data is available to the Super Admin and SOC Admin only");
  const { from, to } = range(req); const q = like(req.query.q); const app = like(req.query.app);
  const rows = rowsOf(await db.execute(sql`SELECT x.k AS app, sum(x.v::int)::int AS mins, count(DISTINCT u.user_name)::int AS users, count(DISTINCT u.agent_id)::int AS devices, count(DISTINCT u.day)::int AS days,
      string_agg(DISTINCT coalesce(e.name, u.user_name), ', ') AS people
    FROM asset_usage_daily u JOIN asset_agents g ON g.id = u.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP}, jsonb_each_text(u.apps) AS x(k, v)
    WHERE u.day BETWEEN ${from}::date AND ${to}::date
      AND (${q}::text IS NULL OR lower(concat_ws(' ', g.hostname, s.asset_tag, e.name, e.employee_code, e.email, u.user_name)) LIKE ${q})
      AND (${app}::text IS NULL OR lower(x.k) LIKE ${app})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})
    GROUP BY x.k ORDER BY mins DESC LIMIT 500`));
  const total = rowsOf(await db.execute(sql`SELECT coalesce(sum(u.active_mins), 0)::int AS active FROM asset_usage_daily u JOIN asset_agents g ON g.id = u.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP}
    WHERE u.day BETWEEN ${from}::date AND ${to}::date AND (${q}::text IS NULL OR lower(concat_ws(' ', g.hostname, s.asset_tag, e.name, e.employee_code, e.email, u.user_name)) LIKE ${q})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})`))[0];
  res.json({ from, to, totalActive: total.active, rows });
}));

/** Inventory: latest hardware / OS / security reported by each computer. */
router.get("/asset-agents/data/inventory", requireAuth, wrap(async (req, res) => {
  if (!await isIT(req)) return fail(res, 403, "No access to device data");
  const q = like(req.query.q);
  const rows = rowsOf(await db.execute(sql`SELECT g.id AS "agentId", g.hostname, g.serial_number AS "serial", g.manufacturer, g.model, g.platform, g.os_name AS "os", g.os_version AS "osVersion", g.agent_version AS "agentVersion",
      g.last_user AS "lastUser", g.last_ip AS "ip", g.last_seen_at AS "lastSeenAt", g.health_state AS "health", g.status, s.asset_tag AS "assetTag", e.employee_code AS "employeeCode", e.name AS "employee", e.department,
      g.latest->'cpu'->>'name' AS cpu, g.latest->'mem'->>'totalGb' AS "memGb",
      (SELECT string_agg((d->>'drive') || ' ' || coalesce(d->>'freeGb', '?') || '/' || coalesce(d->>'sizeGb', '?') || ' GB', ', ') FROM jsonb_array_elements(coalesce(g.latest->'disks', '[]'::jsonb)) d WHERE coalesce((d->>'sizeGb')::numeric, 0) >= 1) AS disks,
      g.latest->'battery'->>'healthPct' AS "batteryPct",
      (SELECT string_agg((a->>'name') || CASE WHEN (a->>'enabled')::boolean THEN ' on' ELSE ' OFF' END, ', ') FROM jsonb_array_elements(coalesce(g.latest->'security'->'av', '[]'::jsonb)) a) AS antivirus,
      (SELECT string_agg((b->>'drive') || ' ' || coalesce(b->>'status', ''), ', ') FROM jsonb_array_elements(coalesce(g.latest->'security'->'bitlocker', '[]'::jsonb)) b) AS bitlocker,
      g.latest->'patches'->>'lastInstalled' AS "lastPatch", g.latest->>'uptimeHours' AS "uptimeHours", coalesce(t.level, 'standard') AS tracking
    ${FROM} WHERE (${q}::text IS NULL OR lower(concat_ws(' ', g.hostname, g.serial_number, g.model, g.os_name, s.asset_tag, e.name, e.employee_code, e.email, g.last_user, g.last_ip)) LIKE ${q})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})
    ORDER BY g.status = 'Active' DESC, g.hostname LIMIT 3000`));
  if (!(await (await import("../lib/agent-collection")).collection()).network) for (const r of rows as any[]) delete r.ip;   // 2.21
  res.json({ rows });
}));

/** Installed software across the fleet: which computers have it. */
router.get("/asset-agents/data/software", requireAuth, wrap(async (req, res) => {
  { const col = await (await import("../lib/agent-collection")).collection(); if (!col.software) return res.json({ rows: [], hidden: "Installed software is switched off in Data collection" }); }   // 2.21: switched off → not shown
  if (!await isIT(req)) return fail(res, 403, "No access to device data");
  const q = like(req.query.q); const who = like(req.query.who);
  const rows = rowsOf(await db.execute(sql`SELECT w.name, w.version, w.publisher, count(DISTINCT w.agent_id)::int AS devices,
      string_agg(DISTINCT g.hostname || coalesce(' (' || e.name || ')', ''), ', ') AS computers
    FROM asset_software w JOIN asset_agents g ON g.id = w.agent_id AND g.status = 'Active' LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = ${EMP}
    WHERE (${q}::text IS NULL OR lower(concat_ws(' ', w.name, w.publisher, w.version)) LIKE ${q})
      AND (${who}::text IS NULL OR lower(concat_ws(' ', g.hostname, s.asset_tag, e.name, e.employee_code)) LIKE ${who})
      AND (${empOf(req)}::int IS NULL OR e.id = ${empOf(req)})
    GROUP BY w.name, w.version, w.publisher ORDER BY devices DESC, w.name LIMIT 2000`));
  res.json({ rows });
}));

/* ── tracking rules (administrators) ────────────────────────────────────── */
const LEVELS = ["standard", "usage", "detailed", "excluded"];
router.get("/asset-agents/tracking", requireAuth, wrap(async (req, res) => {
  if (!await isIT(req)) return fail(res, 403, "No access to device data");
  const [st] = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'assetAgent.trackApps'`));
  res.json({ globalApps: st?.value !== false && st?.value !== "false", rules: rowsOf(await db.execute(sql`SELECT t.user_id AS "userId", t.level, t.reason, t.set_by AS "setBy", t.set_at AS "setAt", u.name, u.employee_code AS "employeeCode", u.department,
    (SELECT count(*)::int FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id WHERE g.status = 'Active' AND ${EMP} = t.user_id) AS devices
    FROM agent_tracking_rules t JOIN users u ON u.id = t.user_id ORDER BY u.name`)) });
}));
router.put("/asset-agents/tracking/:userId", requireAuth, wrap(async (req, res) => {
  const a = await getAccess(req); if (!a?.isAdmin) return fail(res, 403, "Only an administrator can change what is tracked");
  const userId = Number(req.params.userId); const level = String(req.body?.level || "");
  if (!LEVELS.includes(level)) return fail(res, 400, "Choose standard, usage only, detailed or excluded");
  const reason = String(req.body?.reason || "").trim().slice(0, 500);
  if (reason.length < 10) return fail(res, 400, "Give the reason (at least 10 characters) — it is kept in the audit log");
  const [u] = rowsOf(await db.execute(sql`SELECT id, name, employee_code FROM users WHERE id = ${userId}`)); if (!u) return fail(res, 404, "Employee not found");
  const by = await getPerformedBy((req.session as any)?.userId).catch(() => "Admin");
  const [old] = rowsOf(await db.execute(sql`SELECT level FROM agent_tracking_rules WHERE user_id = ${userId}`));
  if (level === "standard") await db.execute(sql`DELETE FROM agent_tracking_rules WHERE user_id = ${userId}`);
  else await db.execute(sql`INSERT INTO agent_tracking_rules (user_id, level, reason, set_by) VALUES (${userId}, ${level}, ${reason}, ${by})
    ON CONFLICT (user_id) DO UPDATE SET level = EXCLUDED.level, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = now()`);
  // 2.21: every change is kept in the data-collection history
  await db.execute(sql`INSERT INTO agent_collection_history (item, user_id, old_value, new_value, reason, changed_by) VALUES ('exclusion', ${userId}, ${old?.level || "standard"}, ${level}, ${reason}, ${by})`).catch(() => {});
  let purged = 0;
  if (false && req.body?.purge && (level === "excluded" || level === "usage")) {   // 2.21: collected data is always kept in the database (only hidden)
    const ids = sql`(SELECT g.id FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id WHERE ${EMP} = ${userId})`;
    purged = rowsOf(level === "excluded"
      ? await db.execute(sql`DELETE FROM asset_usage_daily WHERE agent_id IN ${ids} RETURNING 1`)
      : await db.execute(sql`UPDATE asset_usage_daily SET apps = '{}'::jsonb WHERE agent_id IN ${ids} AND apps <> '{}'::jsonb RETURNING 1`)).length;
  }
  const label: Record<string, string> = { standard: "Standard", usage: "Usage only (no applications)", detailed: "Detailed (usage + applications)", excluded: "Excluded (no usage tracking)" };
  await logAudit({ entityType: "agent_tracking", entityId: userId, action: level === "standard" ? "reset" : level, performedBy: by,
    newValues: { employee: `${u.name} (${u.employee_code || "-"})`, from: old?.level || "standard", to: level, reason, purgedDays: purged },
    summary: `Tracking for ${u.name} (${u.employee_code || "-"}): ${label[old?.level || "standard"]} → ${label[level]} — ${reason}${purged ? ` · ${purged} day(s) of collected data ${level === "excluded" ? "deleted" : "stripped of applications"}` : ""}` });
  res.json({ ok: true, purged });
}));

export default router;

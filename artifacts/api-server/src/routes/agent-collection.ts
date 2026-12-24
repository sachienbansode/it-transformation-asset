/** 2.21 (ITH-210) — IT Assets › Data collection: what the device agent collects and IT Hub shows; employee exclusions; history. */
import { Router, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAuth } from "./auth";
import { logAudit, getPerformedBy } from "./audit-logs";
import { getAccess, can } from "../lib/rbac";
import { isSuperAdmin } from "../lib/access-model";
import { COLLECTION_ITEMS, collection, clearCollectionCache } from "../lib/agent-collection";

const router = Router();
const rowsOf = (r: any) => (r.rows ?? r) as any[];
const fail = (res: Response, code: number, error: string) => res.status(code).json({ error });
const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => { try { await fn(req, res); } catch (e: any) { if (!res.headersSent) fail(res, e?.status || 500, e?.message || String(e)); } };
const canView = async (req: Request) => { const a = await getAccess(req); return !!a && (a.isAdmin || can(a, "agent", "read") || can(a, "soc", "read")); };   // 2.35: data collection is in NIYTRI Agent (SOC can view)
const canAgent = async (req: Request, w = false) => { const a = await getAccess(req); return !!a && (a.isAdmin || can(a, "agent", w ? "write" : "read")); };   // 2.34: Agent Admin
const EMP = sql`coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)`;

router.get("/agent-collection", requireAuth, wrap(async (req, res) => {
  if (!await canView(req)) return fail(res, 403, "No access to device data settings");
  const col = await collection();
  const exclusions = rowsOf(await db.execute(sql`SELECT t.user_id AS "userId", u.name, u.employee_code AS "employeeCode", u.department, t.reason, t.set_by AS "setBy", t.set_at AS "setAt",
      (SELECT count(*)::int FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id WHERE g.status = 'Active' AND ${EMP} = t.user_id) AS devices
    FROM agent_tracking_rules t JOIN users u ON u.id = t.user_id WHERE t.level = 'excluded' ORDER BY u.name`));
  const history = rowsOf(await db.execute(sql`SELECT h.id, h.item, h.user_id AS "userId", u.name AS "userName", u.employee_code AS "employeeCode", h.old_value AS "oldValue", h.new_value AS "newValue", h.reason, h.changed_by AS "changedBy", h.changed_at AS "changedAt"
    FROM agent_collection_history h LEFT JOIN users u ON u.id = h.user_id ORDER BY h.changed_at DESC, h.id DESC LIMIT 300`));
  const a = await getAccess(req);
  return res.json({ items: COLLECTION_ITEMS.map(i => ({ ...i, enabled: i.mandatory ? true : (col as any)[i.key] })), exclusions, history, canEdit: isSuperAdmin(a) });
}));

router.put("/agent-collection/:key", requireAuth, wrap(async (req, res) => {
  if (!isSuperAdmin(await getAccess(req))) return fail(res, 403, "Only the Super Admin can change what devices collect");
  const it = COLLECTION_ITEMS.find(i => i.key === req.params.key); if (!it) return fail(res, 404, "Unknown item");
  if (it.mandatory) return fail(res, 400, `${it.label} is always collected — it cannot be switched off`);
  const enabled = req.body?.enabled === true; const reason = String(req.body?.reason || "").trim().slice(0, 500);
  if (reason.length < 10) return fail(res, 400, "Give the reason (at least 10 characters) — it is kept in the history");
  const col: any = { ...(await collection()) }; const old = col[it.key]; col[it.key] = enabled;
  if (it.key === "apps" && enabled && !col.usage) return fail(res, 400, "Switch on Active / idle time first — applications are counted within it");
  if (it.key === "usage" && !enabled) col.apps = false;
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('assetAgent.collection', ${JSON.stringify(col)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('assetAgent.trackApps', ${JSON.stringify(col.apps)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);   // older screens read this
  clearCollectionCache();
  const by = await getPerformedBy(Number((req.session as any).userId));
  await db.execute(sql`INSERT INTO agent_collection_history (item, old_value, new_value, reason, changed_by) VALUES (${it.key}, ${old ? "On" : "Off"}, ${enabled ? "On" : "Off"}, ${reason}, ${by})`);
  if (it.key === "usage" && !enabled && old) await db.execute(sql`INSERT INTO agent_collection_history (item, old_value, new_value, reason, changed_by) VALUES ('apps', 'On', 'Off', ${"With Active / idle time: " + reason}, ${by})`);
  await logAudit({ entityType: "setting", entityId: 0, action: "agent_collection", performedBy: by, summary: `Device data collection: ${it.label} ${enabled ? "on" : "off"} — ${reason}` });
  return res.json({ ok: true, collection: col });
}));

router.put("/agent-collection/exclusions/:userId", requireAuth, wrap(async (req, res) => {
  if (!isSuperAdmin(await getAccess(req))) return fail(res, 403, "Only the Super Admin can change the exclusion list");
  const userId = Number(req.params.userId); const excluded = req.body?.excluded === true;
  const reason = String(req.body?.reason || "").trim().slice(0, 500); if (reason.length < 10) return fail(res, 400, "Give the reason (at least 10 characters) — it is kept in the history");
  const [u] = rowsOf(await db.execute(sql`SELECT id, name, employee_code FROM users WHERE id = ${userId}`)); if (!u) return fail(res, 404, "Employee not found");
  const by = await getPerformedBy(Number((req.session as any).userId));
  const [old] = rowsOf(await db.execute(sql`SELECT level FROM agent_tracking_rules WHERE user_id = ${userId}`));
  if (excluded) await db.execute(sql`INSERT INTO agent_tracking_rules (user_id, level, reason, set_by) VALUES (${userId}, 'excluded', ${reason}, ${by}) ON CONFLICT (user_id) DO UPDATE SET level = 'excluded', reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = now()`);
  else await db.execute(sql`DELETE FROM agent_tracking_rules WHERE user_id = ${userId} AND level = 'excluded'`);
  await db.execute(sql`INSERT INTO agent_collection_history (item, user_id, old_value, new_value, reason, changed_by) VALUES ('exclusion', ${userId}, ${old?.level || "standard"}, ${excluded ? "excluded" : "standard"}, ${reason}, ${by})`);
  await logAudit({ entityType: "setting", entityId: userId, action: excluded ? "agent_exclude" : "agent_include", performedBy: by, summary: `${u.name} (${u.employee_code || "—"}) ${excluded ? "excluded from" : "back in"} optional device data — ${reason}` });
  return res.json({ ok: true });
}));
/* ── 2.23: agent settings (Admin › Settings › IT Assets & Agent) ── */
const NUM: [string, string, number, number, number][] = [   // key, label, min, max, default
  ["checkinMinutes", "Health report every (minutes)", 5, 240, 15], ["pulseMinutes", "Online signal & push notifications every (minutes)", 1, 10, 1], ["softwareHours", "Installed software list every (hours)", 6, 168, 24], ["retentionDays", "Keep health history / usage for (days)", 30, 3650, 180], ["chatAutoCloseDays", "Close resolved support chats after (days)", 1, 30, 3],
  ["t.diskFreePct", "Alert when free disk below (%)", 1, 50, 10], ["t.batteryHealthPct", "Alert when battery health below (%)", 10, 95, 60], ["t.patchDays", "Alert when no Windows update for (days)", 7, 180, 30],
  ["t.rebootDays", "Alert when not restarted for (days)", 3, 90, 14], ["t.offlineDays", "Offline after no report for (days)", 1, 60, 7], ["t.idleDays", "Idle after no use for (days)", 3, 180, 14],
];
async function getSet(k: string) { const r = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = ${k}`))[0]?.value; return typeof r === "string" ? (() => { try { return JSON.parse(r); } catch { return r; } })() : r; }
async function readAgentSettings() {
  const t = (await getSet("assetAgent.thresholds")) || {};
  const out: any = { requireSigned: (await getSet("assetAgent.requireSigned")) === true, autoTicket: String((await getSet("assetAgent.autoTicket")) ?? "all"), installer: (await getSet("assetAgent.installer")) === "powershell" ? "powershell" : "msi" };
  for (const [k, , , , d] of NUM) { const v = k.startsWith("t.") ? t[k.slice(2)] : await getSet(`assetAgent.${k}`); out[k] = Number(v) || d; }
  return out;
}
router.get("/agent-settings", requireAuth, wrap(async (req, res) => {
  if (!await canAgent(req)) return fail(res, 403, "Agent settings: Super Admin or Agent Admin only");
  const a = await getAccess(req);
  // 2.40: what the agent costs on the computers (from each device's own last report)
  const [fp] = rowsOf(await db.execute(sql`SELECT count(*)::int AS devices,
      round(avg((latest->'agent'->'self'->>'runCpuSec')::numeric), 1) AS "runCpuSec", round(max((latest->'agent'->'self'->>'runCpuSec')::numeric), 1) AS "runCpuSecMax",
      round(avg((latest->'agent'->'self'->>'runSec')::numeric), 1) AS "runSec", round(avg((latest->'agent'->'self'->>'runMemMb')::numeric), 0) AS "runMemMb",
      round(avg((latest->'agent'->'self'->>'monitorMemMb')::numeric), 0) AS "monitorMemMb", round(avg((latest->'agent'->'self'->>'monitorCpuPct')::numeric), 2) AS "monitorCpuPct"
    FROM asset_agents WHERE status = 'Active' AND latest->'agent'->'self'->>'runCpuSec' IS NOT NULL`).catch(() => ({ rows: [{}] })));
  return res.json({ values: await readAgentSettings(), fields: NUM.map(([key, label, min, max, def]) => ({ key, label, min, max, def })), canEdit: await canAgent(req, true), footprint: fp || {} });
}));
router.put("/agent-settings", requireAuth, wrap(async (req, res) => {
  if (!await canAgent(req, true)) return fail(res, 403, "Only the Super Admin or Agent Admin can change agent settings");
  const b = req.body || {}; const old = await readAgentSettings(); const nv: any = { ...old };
  for (const [k, label, min, max] of NUM) if (b[k] !== undefined) { const n = Math.round(Number(b[k])); if (!Number.isFinite(n) || n < min || n > max) return fail(res, 400, `${label}: ${min}–${max}`); nv[k] = n; }
  if (b.autoTicket !== undefined) { if (!["all", "critical", "off"].includes(b.autoTicket)) return fail(res, 400, "Auto tickets: all, critical or off"); nv.autoTicket = b.autoTicket; }
  if (b.requireSigned !== undefined) nv.requireSigned = b.requireSigned === true;
  if (b.installer !== undefined) { if (!["msi", "powershell"].includes(b.installer)) return fail(res, 400, "Installer: msi or powershell"); nv.installer = b.installer; }   // 2.44
  const reason = String(b.reason || "").trim(); if (reason.length < 10) return fail(res, 400, "Give the reason (at least 10 characters) — it is kept in the history");
  const put = (k: string, v: any) => db.execute(sql`INSERT INTO settings (key, value) VALUES (${k}, ${JSON.stringify(v)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const t = (await getSet("assetAgent.thresholds")) || {};
  for (const [k] of NUM) { if (k.startsWith("t.")) t[k.slice(2)] = nv[k]; else await put(`assetAgent.${k}`, nv[k]); }
  await put("assetAgent.thresholds", t); await put("assetAgent.autoTicket", nv.autoTicket); await put("assetAgent.requireSigned", nv.requireSigned); await put("assetAgent.installer", nv.installer);
  const by = await getPerformedBy(Number((req.session as any).userId));
  const changes = Object.keys(nv).filter(k => String(nv[k]) !== String(old[k]));
  for (const k of changes) await db.execute(sql`INSERT INTO agent_collection_history (item, old_value, new_value, reason, changed_by) VALUES (${"setting:" + k}, ${String(old[k])}, ${String(nv[k])}, ${reason}, ${by})`);
  await logAudit({ entityType: "setting", entityId: 0, action: "agent_settings", performedBy: by, summary: `Agent settings: ${changes.map(k => `${k} ${old[k]} → ${nv[k]}`).join(", ") || "no change"} — ${reason}` });
  return res.json({ ok: true, values: nv, changed: changes });
}));
export default router;

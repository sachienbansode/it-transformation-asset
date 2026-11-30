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
const canView = async (req: Request) => { const a = await getAccess(req); return !!a && (a.isAdmin || can(a, "asset_registry", "read")); };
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
export default router;

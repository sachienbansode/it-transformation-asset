/** 2.40 (ITH-249) — push notifications to computers through the NIYTRI agent. IT writes a short message for everyone or
 *  chosen departments / roles / employees / computers; each computer picks it up with its online signal (no extra
 *  connection, nothing sent when there is nothing to show) and the tray shows it as a Windows notification. Also used
 *  automatically (temporary USB access approved / ending / ended). Agent Admin / Super Admin; every send is audited. */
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
const uid = (req: Request) => (req.session as any)?.userId as number | undefined;
async function lv(req: Request) { const a = await getAccess(req); return { read: !!a && (a.isAdmin || can(a, "agent", "read")), write: !!a && (a.isAdmin || can(a, "agent", "write")) }; }
const SEV = ["info", "warning", "critical"];

/** queue one message for these computers; returns the batch code */
export async function sendPush(agentIds: number[], m: { title: string; body: string; link?: string | null; severity?: string; source?: string; by: string; hours?: number }) {
  const ids = [...new Set(agentIds.map(Number).filter(Boolean))]; if (!ids.length) return null;
  const [b] = rowsOf(await db.execute(sql`SELECT 'MSG-' || lpad(nextval('agent_message_batch_seq')::text, 6, '0') AS code`));
  const hours = Math.min(72, Math.max(1, Number(m.hours) || 24));
  await db.execute(sql`INSERT INTO agent_messages (batch, agent_id, title, body, link, severity, source, created_by, expires_at)
    SELECT ${b.code}, x, ${m.title.slice(0, 63)}, ${m.body.slice(0, 250)}, ${m.link || null}, ${SEV.includes(String(m.severity)) ? m.severity : "info"}, ${m.source || "manual"}, ${m.by}, now() + (${hours} || ' hours')::interval
    FROM unnest(${`{${ids.join(",")}}`}::int[]) AS x`);
  return b.code as string;
}

/** history of sends with delivery counts */
router.get("/agent-push", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, "NIYTRI Agent: Super Admin or Agent Admin only");
  const rows = rowsOf(await db.execute(sql`SELECT batch, min(title) AS title, min(body) AS body, min(link) AS link, min(severity) AS severity, min(source) AS source, min(created_by) AS "by", min(created_at) AS at, max(expires_at) AS "expiresAt",
      count(*)::int AS computers, count(delivered_at)::int AS delivered, count(*) FILTER (WHERE delivered_at IS NULL AND expires_at <= now())::int AS expired
    FROM agent_messages GROUP BY batch ORDER BY min(created_at) DESC LIMIT 2000`));
  const [v] = rowsOf(await db.execute(sql`SELECT count(*) FILTER (WHERE status = 'Active')::int AS active,
      count(*) FILTER (WHERE status = 'Active' AND agent_version ~ '^(1\.([6-9]|[0-9]{2,})|[2-9])\.')::int AS ready FROM asset_agents`));
  res.json({ rows, canSend: l.write, devices: v });
}));
router.get("/agent-push/:batch", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.read) return fail(res, 403, "NIYTRI Agent: Super Admin or Agent Admin only");
  res.json({ rows: rowsOf(await db.execute(sql`SELECT m.id, g.hostname, g.agent_version AS "agentVersion", e.name AS employee, m.delivered_at AS "deliveredAt", m.expires_at AS "expiresAt"
    FROM agent_messages m JOIN asset_agents g ON g.id = m.agent_id LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)
    WHERE m.batch = ${String(req.params.batch)} ORDER BY m.delivered_at NULLS FIRST, g.hostname`)) });
}));
router.post("/agent-push", requireAuth, wrap(async (req, res) => {
  const l = await lv(req); if (!l.write) return fail(res, 403, "Only the Super Admin or Agent Admin can send notifications to computers");
  const title = String(req.body?.title || "").trim(), body = String(req.body?.body || "").trim();
  if (title.length < 3 || title.length > 63) return fail(res, 400, "Title: 3–63 characters (Windows shows about 60)");
  if (body.length < 3 || body.length > 250) return fail(res, 400, "Message: 3–250 characters");
  const link = String(req.body?.link || "").trim(); if (link && !/^https:\/\//i.test(link) && !link.startsWith("/")) return fail(res, 400, "Link: an IT Hub page (/my-policies) or an https:// address");
  const { cleanAudience, devicesFor } = await import("../lib/agent-policies");
  const aud = cleanAudience(req.body?.audience);
  const ids = await devicesFor(aud); if (!ids.length) return fail(res, 400, "No active computer matches who you chose");
  const by = await getPerformedBy(uid(req)).catch(() => "Admin");
  const code = await sendPush(ids, { title, body, link: link || null, severity: req.body?.severity, source: "manual", by, hours: req.body?.hours });
  await logAudit({ entityType: "agent_push", entityId: 0, action: "push_send", performedBy: by, summary: `${code}: "${title}" sent to ${ids.length} computer(s) — ${body.slice(0, 200)}` }).catch(() => {});
  res.status(201).json({ batch: code, computers: ids.length });
}));

export default router;

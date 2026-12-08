/** 2.33 (ITH-229) — NIYTRI SOC: detection rules over what the NIYTRI agent reports, RED / AMBER alerts with an
 *  append-only trail, real-time notifications (SOC staff in IT Hub + one or more e-mail groups) and escalation when a
 *  RED alert is not picked up in time. Alerts are never deleted; analysts acknowledge, investigate and close them. */
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

const rowsOf = (r: any) => (r.rows ?? r) as any[];
export type Sev = "RED" | "AMBER";
export const SOC_RULES: { key: string; label: string; what: string; severity: Sev; params?: Record<string, number | string> }[] = [
  { key: "failed_signins", label: "Repeated failed sign-ins", what: "Failed Windows sign-ins on one computer for one account, at least <count> within <minutes> minutes (password guessing).", severity: "RED", params: { count: 5, minutes: 15 } },
  { key: "identity", label: "Device identity changed", what: "The agent's identity was used from a different computer (agent copied or cloned).", severity: "RED" },
  { key: "agent_removed", label: "Agent uninstalled", what: "The NIYTRI agent was removed from a computer.", severity: "RED" },
  { key: "antivirus_off", label: "Antivirus off", what: "No antivirus is switched on.", severity: "RED" },
  { key: "bitlocker_off", label: "Disk encryption off", what: "The system drive is not encrypted (BitLocker off).", severity: "RED" },
  { key: "blocked_software", label: "Not-allowed software", what: "Software marked “Not allowed” in the software catalogue is installed.", severity: "RED" },
  { key: "firewall_off", label: "Firewall off", what: "Windows Firewall is off for one or more networks.", severity: "AMBER" },
  { key: "new_admin", label: "Unapproved local administrator", what: "A Windows account that is not on the approved list has administrator rights.", severity: "AMBER" },
  { key: "night_signin", label: "Sign-in at night", what: "Someone signed in to a computer between <from> and <to> (IST).", severity: "AMBER", params: { from: "22:00", to: "06:00" } },
  { key: "agent_silent", label: "Agent not reporting", what: "A computer that was reporting has not reported for <hours> hours (switched off for long, agent stopped or blocked).", severity: "AMBER", params: { hours: 48 } },
];
/** health items (asset_agent_alerts.kind) that become SOC alerts */
const FROM_HEALTH: Record<string, string> = { identity: "identity", uninstalled: "agent_removed", antivirus: "antivirus_off", bitlocker: "bitlocker_off", firewall: "firewall_off", "policy:admins": "new_admin" };

export type SocSettings = {
  rules: Record<string, { on: boolean; severity: Sev; params?: Record<string, any> }>;
  emails: { red: string[]; amber: string[]; escalation: string[] };
  escalateMins: number; notifyStaff: boolean;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function socSettings(): Promise<SocSettings> {
  const [r] = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'soc.settings'`).catch(() => ({ rows: [] })));
  let v: any = r?.value; if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = {}; } } v = v || {};
  const rules: SocSettings["rules"] = {};
  for (const d of SOC_RULES) { const s = v.rules?.[d.key] || {}; rules[d.key] = { on: s.on !== false, severity: s.severity === "RED" || s.severity === "AMBER" ? s.severity : d.severity, params: { ...(d.params || {}), ...(s.params || {}) } }; }
  const list = (x: any) => (Array.isArray(x) ? x : []).map((e: any) => String(e).trim().toLowerCase()).filter((e: string) => EMAIL.test(e));
  return { rules, emails: { red: list(v.emails?.red), amber: list(v.emails?.amber), escalation: list(v.emails?.escalation) },
    escalateMins: Math.min(1440, Math.max(5, Number(v.escalateMins) || 30)), notifyStaff: v.notifyStaff !== false };
}
export const cleanEmails = (x: any) => { const raw = (Array.isArray(x) ? x : String(x || "").split(/[,;\s]+/)).map((e: any) => String(e).trim().toLowerCase()).filter(Boolean);
  const bad = raw.filter((e: string) => !EMAIL.test(e)); if (bad.length) throw Object.assign(new Error(`Not valid e-mail address: ${bad.join(", ")}`), { status: 400 }); return [...new Set(raw)] as string[]; };

export async function trail(alertId: number, by: string, action: string, note?: string | null, from?: string | null, to?: string | null) {
  await db.execute(sql`INSERT INTO soc_alert_trail (alert_id, by_name, action, note, from_status, to_status) VALUES (${alertId}, ${by}, ${action}, ${note || null}, ${from || null}, ${to || null})`);
}

type Finding = { rule: string; key: string; title: string; details: any; agentId?: number | null; hostname?: string | null; employeeId?: number | null; windowsUser?: string | null; at?: Date | null; occ?: number };
/** open a new alert, or refresh the open one for the same finding. Returns the id when a NEW alert was opened. */
async function raise(f: Finding, sev: Sev): Promise<number | null> {
  const at = f.at || new Date();
  const [r] = rowsOf(await db.execute(sql`INSERT INTO soc_alerts (rule, severity, title, details, agent_id, hostname, employee_id, windows_user, dedupe_key, first_seen, last_seen, occurrences)
    VALUES (${f.rule}, ${sev}, ${f.title.slice(0, 300)}, ${JSON.stringify(f.details || {})}::jsonb, ${f.agentId ?? null}, ${f.hostname ?? null}, ${f.employeeId ?? null}, ${f.windowsUser ?? null}, ${f.key}, ${at.toISOString()}, ${at.toISOString()}, ${f.occ ?? 1})
    ON CONFLICT (dedupe_key) WHERE status NOT IN ('Resolved', 'False positive') DO UPDATE SET last_seen = greatest(soc_alerts.last_seen, EXCLUDED.last_seen), details = EXCLUDED.details,
      title = EXCLUDED.title, occurrences = greatest(soc_alerts.occurrences, ${f.occ ?? 1}), source_cleared_at = NULL
    RETURNING id, (xmax = 0) AS fresh`));
  if (!r?.fresh) return null;
  await db.execute(sql`UPDATE soc_alerts SET code = 'SOC-' || lpad(id::text, 6, '0') WHERE id = ${r.id}`);
  await trail(r.id, "NIYTRI SOC", "Raised", f.title, null, "New");
  return Number(r.id);
}

const EMP = sql`coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)`;
let running = false;
/** run every rule; new alerts are notified at once. */
export async function socScan() {
  if (running) return { opened: 0 }; running = true;
  const opened: number[] = [];
  try {
    const st = await socSettings(); const on = (k: string) => st.rules[k]?.on; const sev = (k: string) => st.rules[k].severity; const p = (k: string) => st.rules[k].params || {};
    const push = async (f: Finding) => { if (!on(f.rule)) return; const id = await raise(f, sev(f.rule)); if (id) opened.push(id); };
    // 1) from device health items
    const kinds = Object.keys(FROM_HEALTH);
    const hs = rowsOf(await db.execute(sql`SELECT a.id, a.kind, a.message, a.opened_at, a.closed_at, g.id AS agent_id, g.hostname, g.last_user, ${EMP} AS emp
      FROM asset_agent_alerts a JOIN asset_agents g ON g.id = a.agent_id LEFT JOIN assets s ON s.id = g.asset_id
      WHERE (a.kind IN (${sql.join(kinds.map(k => sql`${k}`), sql`, `)}) OR (a.kind LIKE 'software:%' AND a.severity = 'Critical'))
        AND (a.closed_at IS NULL OR a.closed_at > now() - interval '10 minutes') AND (a.ignored_at IS NULL OR a.ignore_until < now())`));
    for (const h of hs) {
      const rule = h.kind.startsWith("software:") ? "blocked_software" : FROM_HEALTH[h.kind];
      if (h.closed_at) {   // fixed on the device: note it on the open SOC alert (the analyst still closes it)
        const [o] = rowsOf(await db.execute(sql`UPDATE soc_alerts SET source_cleared_at = now() WHERE dedupe_key = ${`health:${h.id}`} AND status NOT IN ('Resolved', 'False positive') AND source_cleared_at IS NULL RETURNING id`));
        if (o) await trail(o.id, "NIYTRI SOC", "Fixed on the device", "The latest device report shows this is no longer a problem.");
        continue;
      }
      await push({ rule, key: `health:${h.id}`, title: `${h.hostname}: ${h.message}`, details: { message: h.message, healthItem: h.id, kind: h.kind }, agentId: h.agent_id, hostname: h.hostname, employeeId: h.emp, windowsUser: h.last_user, at: new Date(h.opened_at) });
    }
    // 2) repeated failed sign-ins
    if (on("failed_signins")) {
      const n = Math.max(2, Number(p("failed_signins").count) || 5), mins = Math.max(1, Number(p("failed_signins").minutes) || 15);
      const fs = rowsOf(await db.execute(sql`SELECT f.agent_id, lower(f.user_name) AS uk, min(f.user_name) AS user_name, count(*)::int AS n, min(f.at) AS first_at, max(f.at) AS last_at,
          string_agg(DISTINCT nullif(f.source, ''), ', ') AS sources, string_agg(DISTINCT nullif(f.reason, ''), ', ') AS reasons, g.hostname, ${EMP} AS emp
        FROM asset_agent_signins f JOIN asset_agents g ON g.id = f.agent_id LEFT JOIN assets s ON s.id = g.asset_id
        WHERE f.event = 'Failed sign-in' AND f.at > now() - make_interval(mins => ${mins}) GROUP BY f.agent_id, lower(f.user_name), g.hostname, emp HAVING count(*) >= ${n}`));
      for (const f of fs) await push({ rule: "failed_signins", key: `failed:${f.agent_id}:${f.uk}`, title: `${f.hostname}: ${f.n} failed sign-ins for ${f.user_name || "an account"} in ${mins} min`,
        details: { failed: f.n, minutes: mins, from: f.first_at, to: f.last_at, sources: f.sources, reasons: f.reasons }, agentId: f.agent_id, hostname: f.hostname, employeeId: f.emp, windowsUser: f.user_name, at: new Date(f.last_at), occ: f.n });
    }
    // 3) night sign-ins (IST)
    if (on("night_signin")) {
      const hm = (v: any, d: number) => { const m = String(v || "").match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : d; };
      const a = hm(p("night_signin").from, 1320), b = hm(p("night_signin").to, 360);
      const ns = rowsOf(await db.execute(sql`SELECT f.agent_id, lower(f.user_name) AS uk, min(f.user_name) AS user_name, (f.at AT TIME ZONE 'Asia/Kolkata')::date AS day, min(f.at) AS at, count(*)::int AS n, g.hostname, ${EMP} AS emp
        FROM asset_agent_signins f JOIN asset_agents g ON g.id = f.agent_id LEFT JOIN assets s ON s.id = g.asset_id
        WHERE f.event = 'Sign-in' AND f.at > now() - interval '2 days'
          AND ((extract(hour FROM f.at AT TIME ZONE 'Asia/Kolkata') * 60 + extract(minute FROM f.at AT TIME ZONE 'Asia/Kolkata'))::int ${a > b ? sql`NOT BETWEEN ${b} AND ${a - 1}` : sql`BETWEEN ${a} AND ${b - 1}`})
        GROUP BY f.agent_id, lower(f.user_name), day, g.hostname, emp`));
      for (const x of ns) await push({ rule: "night_signin", key: `night:${x.agent_id}:${x.uk}:${new Date(x.day).toISOString().slice(0, 10)}`, title: `${x.hostname}: ${x.user_name} signed in at night (${new Date(new Date(x.at).getTime() + 330 * 60e3).toISOString().slice(11, 16)} IST)`,
        details: { firstAt: x.at, signIns: x.n }, agentId: x.agent_id, hostname: x.hostname, employeeId: x.emp, windowsUser: x.user_name, at: new Date(x.at) });
    }
    // 4) agent not reporting
    if (on("agent_silent")) {
      const hrs = Math.max(1, Number(p("agent_silent").hours) || 48);
      const ss = rowsOf(await db.execute(sql`SELECT g.id, g.hostname, g.last_seen_at, g.last_user, ${EMP} AS emp FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id
        WHERE g.status = 'Active' AND g.last_seen_at < now() - make_interval(hours => ${hrs}) AND g.last_seen_at > now() - interval '30 days'`));
      for (const x of ss) await push({ rule: "agent_silent", key: `silent:${x.id}:${new Date(x.last_seen_at).toISOString()}`, title: `${x.hostname}: no report for more than ${hrs} hours`, details: { lastSeen: x.last_seen_at }, agentId: x.id, hostname: x.hostname, employeeId: x.emp, windowsUser: x.last_user });
    }
    for (const id of opened) await notifyNew(id).catch(e => console.error("soc notify", e?.message));
    await escalate().catch(e => console.error("soc escalate", e?.message));
  } finally { running = false; }
  return { opened: opened.length };
}

const base = () => (process.env.APP_URL || "").replace(/\/$/, "");
const esc = (x: any) => String(x ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const ist = (d: any) => d ? new Date(d).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
async function alertRow(id: number) {
  const [a] = rowsOf(await db.execute(sql`SELECT a.*, e.name AS employee, e.employee_code FROM soc_alerts a LEFT JOIN users e ON e.id = a.employee_id WHERE a.id = ${id}`)); return a;
}
/** SOC staff: Super Admins and anyone whose role has the NIYTRI SOC permission */
export async function socStaff() {
  return rowsOf(await db.execute(sql`SELECT DISTINCT u.id, u.email FROM users u WHERE u.is_active AND (u.role = 'admin' OR u.id IN (SELECT ur.user_id FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE rp.module = 'soc' AND rp.access_level IN ('read', 'write', 'admin')))`));
}
function mailHtml(a: any, intro: string) {
  const rows = [["Alert", `${a.code} — ${a.severity}`], ["What", a.title], ["Computer", a.hostname || "—"], ["Employee", a.employee ? `${a.employee}${a.employee_code ? ` (${a.employee_code})` : ""}` : "—"], ["Windows user", a.windows_user || "—"], ["First seen", ist(a.first_seen)]];
  return `<p>${esc(intro)}</p><table style="border-collapse:collapse;font-size:13px">${rows.map(([k, v]) => `<tr><td style="padding:3px 10px 3px 0;color:#64748b">${esc(k)}</td><td style="padding:3px 0"><b>${esc(v)}</b></td></tr>`).join("")}</table>
    <p><a href="${base()}/soc/alerts?open=${a.id}">Open the alert in NIYTRI SOC</a></p>`;
}
async function notifyNew(id: number) {
  const a = await alertRow(id); if (!a) return; const st = await socSettings();
  const title = `${a.severity === "RED" ? "RED ALERT" : "AMBER alert"} ${a.code}: ${a.title}`.slice(0, 200);
  if (st.notifyStaff) for (const u of await socStaff()) await db.execute(sql`INSERT INTO notifications (user_id, title, message, type, link) VALUES (${u.id}, ${title}, ${`${a.hostname || ""} · ${ist(a.first_seen)} — open NIYTRI SOC to acknowledge.`}, ${a.severity === "RED" ? "error" : "warning"}, ${`/soc/alerts?open=${a.id}`})`).catch(() => {});
  const to = a.severity === "RED" ? st.emails.red : st.emails.amber;
  if (to.length) { const { sendDirect } = await import("./mailer"); await sendDirect("soc_alert", to, title, mailHtml(a, a.severity === "RED" ? "A RED security alert was raised. Please acknowledge it in NIYTRI SOC." : "An AMBER security alert was raised."), "Sent by NIYTRI SOC — real-time security alerts."); }
  await db.execute(sql`UPDATE soc_alerts SET notified_at = now() WHERE id = ${id}`);
  await trail(id, "NIYTRI SOC", "Notified", `${st.notifyStaff ? "SOC staff in IT Hub" : ""}${to.length ? `${st.notifyStaff ? "; " : ""}e-mail: ${to.join(", ")}` : ""}` || "nobody (no recipients set)");
}
/** RED alerts still "New" after the set minutes: escalate once */
async function escalate() {
  const st = await socSettings();
  const due = rowsOf(await db.execute(sql`SELECT id FROM soc_alerts WHERE severity = 'RED' AND status = 'New' AND escalated_at IS NULL AND first_seen < now() - make_interval(mins => ${st.escalateMins}) AND created_at < now() - make_interval(mins => ${st.escalateMins})`));
  for (const d of due) {
    const a = await alertRow(d.id); const to = st.emails.escalation.length ? st.emails.escalation : st.emails.red;
    if (to.length) { const { sendDirect } = await import("./mailer"); await sendDirect("soc_alert_escalation", to, `ESCALATION — RED alert ${a.code} not acknowledged in ${st.escalateMins} min`, mailHtml(a, `This RED alert has not been acknowledged for ${st.escalateMins} minutes.`), "Sent by NIYTRI SOC — escalation."); }
    await db.execute(sql`UPDATE soc_alerts SET escalated_at = now() WHERE id = ${d.id}`);
    await trail(d.id, "NIYTRI SOC", "Escalated", `Not acknowledged in ${st.escalateMins} min${to.length ? ` — e-mail: ${to.join(", ")}` : " — no escalation e-mails set"}`);
  }
}
let kickT: any = null;
/** run the rules soon after new device data arrives (at most once every 20 s) */
export function kickSocScan() { if (kickT) return; kickT = setTimeout(() => { kickT = null; socScan().catch(e => console.error("soc scan", e?.message)); }, 20_000); kickT.unref?.(); }
let started = false;
export function startSocScan() {
  if (started) return; started = true;
  setTimeout(() => socScan().catch(e => console.error("soc scan", e?.message)), 30_000).unref?.();
  setInterval(() => socScan().catch(e => console.error("soc scan", e?.message)), 2 * 60_000).unref?.();
}

/** 2.35 (ITH-233) — NIYTRI Agent device policies: settings the agent applies on Windows (Group-Policy-like), targeted at
 *  everyone or chosen departments / roles / employees / devices. The most specific policy that sets a value wins
 *  (device > employee > role / department > everyone; then the lower priority number). Website rules are one setting:
 *  the winning policy's categories + block list + allow list. */
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

const rowsOf = (r: any) => (r.rows ?? r) as any[];

/* ── website categories (starter lists of the main domains; full coverage needs DNS filtering) ── */
export const WEB_CATEGORIES: { key: string; label: string; domains: string[] }[] = [
  { key: "social", label: "Social media", domains: ["facebook.com", "fb.com", "instagram.com", "x.com", "twitter.com", "snapchat.com", "tiktok.com", "reddit.com", "pinterest.com", "threads.net", "tumblr.com", "quora.com", "sharechat.com", "moj4.com"] },
  { key: "personal_mail", label: "Personal e-mail", domains: ["mail.google.com", "outlook.live.com", "mail.yahoo.com", "proton.me", "protonmail.com", "mail.zoho.com", "mail.rediff.com", "rediffmail.com", "tutanota.com", "gmx.com", "mail.com", "icloud.com"] },
  { key: "file_sharing", label: "File sharing & personal cloud", domains: ["drive.google.com", "dropbox.com", "wetransfer.com", "we.tl", "mega.nz", "mega.io", "mediafire.com", "onedrive.live.com", "1drv.ms", "box.com", "pcloud.com", "sendspace.com", "file.io", "gofile.io", "transfer.sh", "filemail.com", "jumpshare.com"] },
  { key: "messaging", label: "Personal messaging", domains: ["web.whatsapp.com", "web.telegram.org", "telegram.org", "discord.com", "messenger.com", "signal.org", "wechat.com", "web.skype.com"] },
  { key: "ai_tools", label: "Public AI tools", domains: ["chatgpt.com", "chat.openai.com", "gemini.google.com", "claude.ai", "perplexity.ai", "copilot.microsoft.com", "poe.com", "character.ai", "deepseek.com", "chat.deepseek.com", "you.com", "huggingface.co", "grok.com", "meta.ai"] },
  { key: "streaming", label: "Video & music streaming", domains: ["youtube.com", "youtu.be", "netflix.com", "primevideo.com", "hotstar.com", "jiocinema.com", "sonyliv.com", "zee5.com", "twitch.tv", "spotify.com", "gaana.com", "jiosaavn.com", "wynk.in"] },
  { key: "gambling", label: "Gambling, betting & gaming", domains: ["dream11.com", "mpl.live", "my11circle.com", "rummycircle.com", "jungleerummy.com", "pokerbaazi.com", "bet365.com", "1xbet.com", "stake.com", "parimatch.com", "betway.com", "roblox.com", "epicgames.com", "steampowered.com"] },
  { key: "crypto", label: "Crypto exchanges", domains: ["binance.com", "wazirx.com", "coindcx.com", "coinswitch.co", "zebpay.com", "bitbns.com", "coinbase.com", "kucoin.com", "bybit.com", "okx.com"] },
  { key: "shopping", label: "Online shopping", domains: ["amazon.in", "flipkart.com", "myntra.com", "meesho.com", "ajio.com", "nykaa.com", "snapdeal.com", "tatacliq.com", "jiomart.com", "ebay.com"] },
  { key: "jobs", label: "Job portals", domains: ["naukri.com", "indeed.com", "monsterindia.com", "foundit.in", "shine.com", "timesjobs.com", "glassdoor.com", "instahyre.com", "iimjobs.com", "hirist.tech"] },
  { key: "proxy_vpn", label: "Proxies & anonymisers", domains: ["hide.me", "hidester.com", "proxysite.com", "kproxy.com", "croxyproxy.com", "4everproxy.com", "torproject.org", "protonvpn.com", "nordvpn.com", "expressvpn.com", "windscribe.com", "hotspotshield.com"] },
];

/* ── settings catalogue ── */
export const SETTINGS = [
  { key: "screenLockMins", label: "Lock the screen after (minutes) of inactivity", type: "number", min: 1, max: 240 },
  { key: "usb", label: "USB storage (pen drives, external disks)", type: "choice", options: [["allow", "Allowed"], ["readonly", "Read only (no copying to USB)"], ["block", "Blocked"]] },
  { key: "rdp", label: "Remote Desktop into this computer", type: "choice", options: [["off", "Off"], ["allow", "Allowed"]] },
  { key: "guest", label: "Windows Guest account", type: "choice", options: [["off", "Disabled"]] },
  { key: "autorun", label: "Autorun for USB / CD", type: "choice", options: [["off", "Off"]] },
  { key: "firewall", label: "Windows Firewall (all networks)", type: "choice", options: [["on", "On"]] },
  { key: "web", label: "Website control", type: "web" },
] as const;
const KEYS = SETTINGS.map(s => s.key) as string[];

export type Aud = { all?: boolean; departments?: string[]; roles?: number[]; users?: number[]; agents?: number[] };
const domainRe = /^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}(\/[^\s]*)?$/i;
export function cleanDomains(list: any, label: string): string[] {
  const raw = (Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)).map((x: any) => String(x).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/^(\*\.|www\.)/, "")).filter(Boolean);
  const bad = raw.filter((d: string) => !domainRe.test(d)); if (bad.length) throw Object.assign(new Error(`${label}: not a website address — ${bad.slice(0, 5).join(", ")}`), { status: 400 });
  return [...new Set<string>(raw)].slice(0, 500);
}
/** validate one policy's settings (null / missing = not managed by this policy) */
export function cleanSettings(s: any) {
  const out: Record<string, any> = {}; s = s || {};
  for (const d of SETTINGS) {
    const v = s[d.key]; if (v === undefined || v === null || v === "") continue;
    if (d.type === "number") { const n = Math.round(Number(v)); if (!(n >= (d as any).min && n <= (d as any).max)) throw Object.assign(new Error(`${d.label}: ${(d as any).min}–${(d as any).max}`), { status: 400 }); out[d.key] = n; }
    else if (d.type === "choice") { if (!(d as any).options.some((o: any) => o[0] === v)) throw Object.assign(new Error(`${d.label}: not a valid choice`), { status: 400 }); out[d.key] = v; }
    else if (d.type === "web") {
      const cats = (Array.isArray(v.categories) ? v.categories : []).filter((k: string) => WEB_CATEGORIES.some(c => c.key === k));
      const w = { categories: [...new Set<string>(cats)], block: cleanDomains(v.block, "Blocked websites"), allow: cleanDomains(v.allow, "Always-allowed websites") };
      if (w.categories.length || w.block.length || w.allow.length) out.web = w;
    }
  }
  return out;
}
export function cleanAudience(a: any): Aud {
  if (!a || a.all) return { all: true };
  const out: Aud = { departments: (a.departments || []).map(String).filter(Boolean), roles: (a.roles || []).map(Number).filter(Boolean), users: (a.users || []).map(Number).filter(Boolean), agents: (a.agents || []).map(Number).filter(Boolean) };
  if (!out.departments!.length && !out.roles!.length && !out.users!.length && !out.agents!.length) throw Object.assign(new Error("Choose who the policy applies to (everyone, or departments / roles / employees / devices)"), { status: 400 });
  return out;
}

/** every Active device with its employee, department and roles */
async function devices(agentId?: number) {
  return rowsOf(await db.execute(sql`SELECT g.id, g.hostname, g.platform, e.id AS emp, lower(coalesce(e.department, '')) AS dept,
      (SELECT lower(m.key) FROM masters m WHERE m.category = 'department' AND (lower(m.key) = lower(coalesce(e.department, '')) OR lower(m.label) = lower(coalesce(e.department, ''))) LIMIT 1) AS dept_key,
      (SELECT lower(m.label) FROM masters m WHERE m.category = 'department' AND (lower(m.key) = lower(coalesce(e.department, '')) OR lower(m.label) = lower(coalesce(e.department, ''))) LIMIT 1) AS dept_label,
      coalesce((SELECT array_agg(role_id) FROM user_roles ur WHERE ur.user_id = e.id), '{}') AS roles
    FROM asset_agents g LEFT JOIN assets s ON s.id = g.asset_id LEFT JOIN users e ON e.id = coalesce(CASE WHEN s.status = 'Allocated' THEN s.owner_id END, g.user_id)
    WHERE g.status = 'Active' ${agentId ? sql`AND g.id = ${agentId}` : sql``}`));
}
/** how specifically a policy's audience matches a device: 0 = not at all */
export function rankFor(a: Aud, d: any): number {
  if (a && (a.agents || []).includes(Number(d.id))) return 4;
  if (d.platform && d.platform !== "Workstation") return 0;   // servers: only when picked under Specific devices
  if (!a || a.all) return 1;
  if (d.emp && (a.users || []).includes(Number(d.emp))) return 3;
  const depts = (a.departments || []).map(x => String(x).toLowerCase());
  if ((d.dept && depts.includes(d.dept)) || (d.dept_key && depts.includes(d.dept_key)) || (d.dept_label && depts.includes(d.dept_label))) return 2;   // users may hold the department key or its label
  if ((a.roles || []).some(r => (d.roles || []).map(Number).includes(Number(r)))) return 2;
  return 0;
}
async function livePolicies() {
  return rowsOf(await db.execute(sql`SELECT id, code, name, published FROM agent_policies WHERE status = 'Published' AND published IS NOT NULL`))
    .map(p => ({ ...p, published: typeof p.published === "string" ? JSON.parse(p.published) : p.published }))
    .filter(p => !p.published.validUntil || new Date(p.published.validUntil).getTime() > Date.now());
}
/** settings a device should have, and which policy each came from */
export function merge(pols: any[], d: any) {
  const app = pols.map(p => ({ p, rank: rankFor(p.published.audience, d) })).filter(x => x.rank > 0)
    .sort((a, b) => b.rank - a.rank || (Number(a.p.published.priority) || 100) - (Number(b.p.published.priority) || 100) || b.p.id - a.p.id);
  const desired: Record<string, any> = {}, sources: Record<string, any> = {};
  for (const k of KEYS) for (const x of app) { const v = x.p.published.settings?.[k]; if (v !== undefined && v !== null) { desired[k] = v; sources[k] = { id: x.p.id, code: x.p.code, name: x.p.name }; break; } }
  return { desired, sources, applies: app.map(x => ({ id: x.p.id, code: x.p.code, name: x.p.name })) };
}
/** what goes to the agent: web rules turned into domain lists */
export function toEnforce(desired: Record<string, any>) {
  const e: any = {};
  if (desired.screenLockMins) e.screenLockSecs = desired.screenLockMins * 60;
  for (const k of ["usb", "rdp", "guest", "autorun", "firewall"]) if (desired[k]) e[k] = desired[k];
  if (desired.web) {
    const block = new Set<string>(desired.web.block || []);
    for (const k of desired.web.categories || []) for (const dom of WEB_CATEGORIES.find(c => c.key === k)?.domains || []) block.add(dom);
    const allow = new Set<string>(desired.web.allow || []); for (const a of allow) block.delete(a);
    e.web = { block: [...block].sort(), allow: [...allow].sort() };
  }
  return e;
}
const hashOf = (o: any) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 16);

/** called at check-in: the settings for this device (also records what was sent) */
export async function policyFor(agentId: number, fallbackScreenLockSecs?: number | null) {
  const [d] = await devices(agentId); if (!d) return null;
  const { desired, sources } = merge(await livePolicies(), d);
  if (!desired.screenLockMins && fallbackScreenLockSecs) { desired.screenLockMins = Math.round(fallbackScreenLockSecs / 60); sources.screenLockMins = { id: 0, code: "DEVICE-POLICY", name: "Device Policy (NIYTRI SOC) — screen lock rule" }; }
  const enforce = toEnforce(desired); const hash = hashOf(enforce);
  await db.execute(sql`INSERT INTO agent_policy_state (agent_id, desired, desired_hash, sources, sent_at, state) VALUES (${agentId}, ${JSON.stringify(desired)}::jsonb, ${hash}, ${JSON.stringify(sources)}::jsonb, now(), 'Pending')
    ON CONFLICT (agent_id) DO UPDATE SET desired = EXCLUDED.desired, sources = EXCLUDED.sources, sent_at = now(),
      state = CASE WHEN agent_policy_state.applied_hash = EXCLUDED.desired_hash THEN agent_policy_state.state ELSE 'Pending' END, desired_hash = EXCLUDED.desired_hash`);
  return { ...enforce, hash };
}
/** the agent reports what it applied */
export async function recordResult(agentId: number, hash: string, results: Record<string, string>) {
  const failed = Object.entries(results || {}).filter(([, v]) => String(v).toLowerCase() !== "ok");
  const clean: Record<string, string> = {}; for (const [k, v] of Object.entries(results || {}).slice(0, 20)) clean[String(k).slice(0, 30)] = String(v).slice(0, 300);
  await db.execute(sql`UPDATE agent_policy_state SET applied_hash = ${String(hash).slice(0, 32)}, applied_at = now(), results = ${JSON.stringify(clean)}::jsonb,
      state = CASE WHEN desired_hash = ${String(hash).slice(0, 32)} THEN ${failed.length ? "Failed" : "Applied"} ELSE 'Pending' END WHERE agent_id = ${agentId}`);
  return { failed: failed.length };
}
/** which Active devices a policy reaches now (for the screen, before or after publishing) */
export async function reach(content: any) {
  const ds = await devices(); const a = content?.audience || { all: true };
  return ds.filter(d => rankFor(a, d) > 0).map(d => d.id as number);
}
export async function makerChecker() {
  const [r] = rowsOf(await db.execute(sql`SELECT value FROM settings WHERE key = 'agentPolicies.makerChecker'`).catch(() => ({ rows: [] })));
  return r?.value === false || r?.value === "false" ? false : true;
}

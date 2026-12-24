/** 2.21 (ITH-210) — what the device agent may collect, and what IT Hub shows, set by the administrator.
 *  Mandatory (always on): device health, sign-in / sign-out, failed sign-in attempts.
 *  Optional: active / idle time, applications used, installed software, network details, screen lock / unlock.
 *  Switching an item off stops collecting it AND hides what was already collected (the data stays in the database). */
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const COLLECTION_ITEMS = [
  { key: "health", label: "Device health", what: "Hardware, disks, battery, memory, antivirus, encryption, firewall, updates, USB / admin / remote-access settings", mandatory: true },
  { key: "signIns", label: "Sign-in and sign-out", what: "Who signed in to the device and when (at the device, Remote Desktop, cached)", mandatory: true },
  { key: "failedSignIns", label: "Failed sign-in attempts", what: "Failed sign-ins with the reason (wrong password, locked account …) and remote address", mandatory: true },
  { key: "usage", label: "Active / idle time", what: "Minutes active and idle per day, first and last activity", mandatory: false },
  { key: "apps", label: "Applications used", what: "Minutes per application in use (never window titles, screenshots or keystrokes)", mandatory: false },
  { key: "software", label: "Installed software", what: "Software list for licence and software-policy checks", mandatory: false },
  { key: "network", label: "Network details", what: "Device IP address", mandatory: false },
  { key: "lockEvents", label: "Screen lock / unlock", what: "When the screen was locked and unlocked", mandatory: false },
  { key: "usbFiles", label: "Files copied to USB drives", what: "File name, folder, size and time of files written, renamed or deleted on USB drives, with the drive and Windows user (never file contents) — native agent 2.1+", mandatory: false },
] as const;
export type Collection = { usage: boolean; apps: boolean; software: boolean; network: boolean; lockEvents: boolean; usbFiles: boolean };
const DEF: Collection = { usage: true, apps: true, software: true, network: true, lockEvents: true, usbFiles: true };

let cache: { at: number; c: Collection } | null = null;
export async function collection(): Promise<Collection> {
  if (cache && Date.now() - cache.at < 15_000) return cache.c;
  const r: any = await db.execute(sql`SELECT value FROM settings WHERE key = 'assetAgent.collection'`).catch(() => ({ rows: [] }));
  let v: any = (r.rows ?? r)[0]?.value; if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = {}; } }
  const c = { ...DEF } as any; for (const k of Object.keys(DEF)) if (v && typeof v[k] === "boolean") c[k] = v[k];
  cache = { at: Date.now(), c }; return c;
}
export const clearCollectionCache = () => { cache = null; };

/** users whose optional data is neither collected nor shown */
export async function excludedUserIds(): Promise<Set<number>> {
  const r: any = await db.execute(sql`SELECT user_id FROM agent_tracking_rules WHERE level = 'excluded'`).catch(() => ({ rows: [] }));
  return new Set((r.rows ?? r).map((x: any) => Number(x.user_id)));
}

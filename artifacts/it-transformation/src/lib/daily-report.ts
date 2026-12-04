/** 2.32 (ITH-226) — user-wise, date-wise daily report (Excel): first sign-in / activity, last sign-out / activity, active / idle time. */
import { apiFetch } from "@/lib/api";

const IST = (v?: string | null) => v ? new Date(new Date(v).getTime() + 330 * 60e3).toISOString().slice(11, 16) : "";
const hm = (m?: number | null) => m === null || m === undefined ? "" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const minsOfDay = (v?: string | null) => { if (!v) return null; const d = new Date(new Date(v).getTime() + 330 * 60e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const clock = (m: number | null) => m === null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;

export async function downloadDailyReport(o: { from: string; to: string; q?: string; agentId?: number; employeeId?: number; title?: string }) {
  const qs = new URLSearchParams({ from: o.from, to: o.to, export: "1", ...(o.q ? { q: o.q } : {}), ...(o.agentId ? { agentId: String(o.agentId) } : {}), ...(o.employeeId ? { employeeId: String(o.employeeId) } : {}) });
  const data = await apiFetch<any>(`/asset-agents/data/daily-report?${qs}`);
  const XLSX = await import("xlsx");
  const at = new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata" });
  const head = [[o.title || "Daily sign-in and usage report"], [`Period ${data.from} to ${data.to} · times in IST · as on ${at} IST`], data.usageHidden ? ["Active / idle time is switched off in Data collection — only sign-in times are shown."] : [], []];
  const rows = data.rows.map((r: any) => ({
    Date: r.day, Employee: r.employee || "", "Employee code": r.employeeCode || "", Department: r.department || "", Computer: r.hostname || "", "Asset tag": r.assetTag || "", "Windows user": r.windowsUser || "",
    "Day start": IST(r.dayStart), "First sign-in": IST(r.firstSignIn), "First activity": IST(r.firstActive),
    "Last sign-out": IST(r.lastSignOut), "Last active": IST(r.lastActive), "Day end": IST(r.dayEnd),
    "Active (h:mm)": hm(r.active), "Idle (h:mm)": hm(r.idle), "Sign-ins": r.signIns, "Failed sign-ins": r.failedSignIns,
  }));
  const ws = XLSX.utils.aoa_to_sheet(head); XLSX.utils.sheet_add_json(ws, rows, { origin: -1 });
  ws["!cols"] = [10, 22, 12, 16, 16, 12, 24, 9, 11, 11, 11, 10, 9, 11, 10, 8, 12].map(w => ({ wch: w }));
  // summary per employee (or Windows user when the computer is not linked to an employee)
  const by = new Map<string, any[]>(); for (const r of data.rows) { const k = r.employeeId ? `e${r.employeeId}` : `w${r.windowsUser}`; if (!by.has(k)) by.set(k, []); by.get(k)!.push(r); }
  const sum = [...by.values()].map(l => {
    const days = new Set(l.map(r => r.day)); const starts: number[] = [], ends: number[] = [];
    for (const d of days) { const dl = l.filter(r => r.day === d); const s = dl.map(r => minsOfDay(r.dayStart)).filter((x): x is number => x !== null); const e = dl.map(r => minsOfDay(r.dayEnd)).filter((x): x is number => x !== null); if (s.length) starts.push(Math.min(...s)); if (e.length) ends.push(Math.max(...e)); }
    const act = l.reduce((a, r) => a + (r.active || 0), 0); const avg = (x: number[]) => x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
    return { Employee: l[0].employee || l[0].windowsUser, "Employee code": l[0].employeeCode || "", Department: l[0].department || "", "Days used": days.size,
      "Earliest start": clock(starts.length ? Math.min(...starts) : null), "Average start": clock(avg(starts)), "Average end": clock(avg(ends)), "Latest end": clock(ends.length ? Math.max(...ends) : null),
      "Total active (h:mm)": data.usageHidden ? "" : hm(act), "Average active per day (h:mm)": data.usageHidden || !days.size ? "" : hm(Math.round(act / days.size)), "Failed sign-ins": l.reduce((a, r) => a + (r.failedSignIns || 0), 0) };
  }).sort((a, b) => String(a.Employee).localeCompare(String(b.Employee)));
  const ws2 = XLSX.utils.aoa_to_sheet(head); XLSX.utils.sheet_add_json(ws2, sum, { origin: -1 });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Daily"); XLSX.utils.book_append_sheet(wb, ws2, "Summary by employee");
  const n = new Date(Date.now() + 330 * 60e3).toISOString();
  XLSX.writeFile(wb, `Daily_signin_usage_${data.from}_to_${data.to}${o.agentId ? "_device" + o.agentId : ""}_${n.slice(0, 10)}_${n.slice(11, 13)}${n.slice(14, 16)}.xlsx`);
  return data.rows.length;
}

/** 2.30 (ITH-224) — policy summary: who can read, opened, must accept, accepted %, pending, overdue; by department;
 *  people lists (search, Excel export with date / time). */
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { fmtDateTime } from "@/lib/date";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Download, Search, Users, Eye, CheckCircle2, Clock, AlertOctagon, BookOpen } from "lucide-react";

type Tab = "pending" | "accepted" | "readOnlyRead" | "readOnlyNot" | "all";
const pct = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${n}%`;

export function PolicySummary({ policyId }: { policyId: number }) {
  const [version, setVersion] = useState<number | null>(null); const [tab, setTab] = useState<Tab>("pending"); const [q, setQ] = useState(""); const [dept, setDept] = useState(false);
  const { data, isLoading } = useQuery<any>({ queryKey: ["policy-summary", policyId, version], queryFn: () => apiFetch(`/policies/${policyId}/summary${version ? `?version=${version}` : ""}`) });
  const people: any[] = data?.people || [];
  const lists = useMemo(() => ({
    pending: people.filter(x => x.mustAccept && x.decision !== "Accepted" && x.decision !== "Declined"),
    accepted: people.filter(x => x.mustAccept && (x.decision === "Accepted" || x.decision === "Declined")),
    readOnlyRead: people.filter(x => !x.mustAccept && x.openedAt),
    readOnlyNot: people.filter(x => !x.mustAccept && !x.openedAt),
    all: people,
  }), [people]);
  if (isLoading) return <div className="text-sm text-muted-foreground">Loading summary…</div>;
  if (!data?.counts) return <div className="text-sm text-muted-foreground rounded-md border p-3">Not published yet — the summary starts when the policy is published.</div>;
  const c = data.counts;
  const shown = lists[tab].filter(x => !q.trim() || [x.name, x.email, x.employeeCode, x.department].some((v: string) => v?.toLowerCase().includes(q.trim().toLowerCase())));
  async function exportXlsx() {
    const XLSX = await import("xlsx");
    const at = new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata" });
    const wb = XLSX.utils.book_new();
    const head = [[`${data.policy.code} — ${data.policy.title} — version ${data.version}`], [`As on ${at} IST`], []];
    const sum = XLSX.utils.aoa_to_sheet([...head, ["Can read", c.canRead], ["Opened / read", c.opened, pct(c.openedPct)], ["Must accept", c.mustAccept], ["Accepted", c.accepted, pct(c.acceptedPct)], ["Declined", c.declined], ["Pending", c.pending], ["Overdue", c.overdue], ["Read only (no acceptance needed)", c.readOnly], ["Read only — opened", c.readOnlyOpened], ["Read only — marked as read", c.acknowledged]]);
    XLSX.utils.book_append_sheet(wb, sum, "Summary");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.byDepartment.map((d: any) => ({ Department: d.department, "Can read": d.canRead, Opened: d.opened, "Must accept": d.mustAccept, Accepted: d.accepted, "Accepted %": pct(d.acceptedPct), Pending: d.pending, Overdue: d.overdue }))), "By department");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(people.map(x => ({ Name: x.name, "Employee code": x.employeeCode, Email: x.email, Department: x.department, "User type": x.userType, "Must accept": x.mustAccept ? "Yes" : "No — read only", Status: x.state, "Decided at": x.decidedAt ? fmtDateTime(x.decidedAt) : "", "First opened": x.openedAt ? fmtDateTime(x.openedAt) : "", "Marked as read": x.acknowledgedAt ? fmtDateTime(x.acknowledgedAt) : "" }))), "People");
    const d = new Date(Date.now() + 330 * 60_000).toISOString();
    XLSX.writeFile(wb, `${data.policy.code}_v${data.version}_summary_${d.slice(0, 10)}_${d.slice(11, 13)}${d.slice(14, 16)}.xlsx`);
  }
  const Card = ({ label, value, sub, icon: I, tone }: any) => <div className="rounded-lg border bg-card px-3 py-2.5"><div className="flex items-center justify-between text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">{label}<I className={cn("w-3.5 h-3.5", tone)} /></div><div className={cn("text-xl font-bold mt-0.5", tone)}>{value}</div>{sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}</div>;
  const TABS: [Tab, string, number][] = [["pending", "Must accept — pending", lists.pending.length], ["accepted", "Must accept — done", lists.accepted.length], ["readOnlyRead", "Read only — opened", lists.readOnlyRead.length], ["readOnlyNot", "Read only — not opened", lists.readOnlyNot.length], ["all", "Everyone", people.length]];
  return (
    <div className="space-y-3" data-testid="policy-summary">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm font-semibold">Summary</div>
        {data.versions.length > 1 && <select className="h-8 rounded-md border bg-background px-2 text-xs" value={data.version} onChange={e => setVersion(Number(e.target.value))} data-testid="summary-version">{data.versions.map((v: any) => <option key={v.version} value={v.version}>Version {v.version}</option>)}</select>}
        {data.note && <span className="text-[11px] text-muted-foreground">{data.note}</span>}
        <Button size="sm" variant="outline" className="ml-auto gap-1 h-8" onClick={exportXlsx} data-testid="summary-export"><Download className="w-4 h-4" />Excel</Button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Card label="Can read" value={c.canRead} sub={`${c.readOnly} read only`} icon={Users} />
        <Card label="Opened" value={c.opened} sub={`${pct(c.openedPct)} of readers`} icon={Eye} />
        <Card label="Must accept" value={c.mustAccept} sub={c.readOnly ? `${c.acknowledged} read-only marked as read` : "everyone who can read"} icon={BookOpen} />
        <Card label="Accepted" value={`${c.accepted}${c.mustAccept ? ` · ${pct(c.acceptedPct)}` : ""}`} sub={`${c.pending} pending${c.declined ? ` · ${c.declined} declined` : ""}`} icon={CheckCircle2} tone="text-emerald-600" />
      </div>
      {c.mustAccept > 0 && <div><div className="h-2 rounded-full bg-muted overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${c.acceptedPct || 0}%` }} /></div>
        <div className="flex justify-between text-[11px] text-muted-foreground mt-1"><span><Clock className="inline w-3 h-3 mr-0.5" />{c.pending} pending</span>{c.overdue > 0 && <span className="text-red-600"><AlertOctagon className="inline w-3 h-3 mr-0.5" />{c.overdue} overdue{data.policy.blockAccess ? " — access halted" : ""}</span>}</div></div>}
      <div className="rounded-lg border">
        <button type="button" className="w-full text-left px-3 py-2 text-xs font-semibold flex items-center justify-between" onClick={() => setDept(!dept)}>By department ({data.byDepartment.length}) <span className="text-muted-foreground font-normal">{dept ? "Hide" : "Show"}</span></button>
        {dept && <div className="overflow-x-auto border-t"><table className="w-full text-xs" data-testid="summary-dept">
          <thead><tr className="text-left text-muted-foreground border-b"><th className="px-3 py-1.5">Department</th><th className="px-2">Can read</th><th className="px-2">Opened</th><th className="px-2">Must accept</th><th className="px-2">Accepted</th><th className="px-2">%</th><th className="px-2">Pending</th><th className="px-2">Overdue</th></tr></thead>
          <tbody>{data.byDepartment.map((d: any) => <tr key={d.department} className="border-b last:border-0"><td className="px-3 py-1.5 font-medium">{d.department}</td><td className="px-2">{d.canRead}</td><td className="px-2">{d.opened}</td><td className="px-2">{d.mustAccept}</td><td className="px-2">{d.accepted}</td><td className="px-2">{pct(d.acceptedPct)}</td><td className="px-2">{d.pending}</td><td className={cn("px-2", d.overdue && "text-red-600")}>{d.overdue}</td></tr>)}</tbody>
        </table></div>}
      </div>
      <div className="flex flex-wrap gap-1">{TABS.filter(([k, , n]) => n > 0 || k === "pending" || k === "all").map(([k, l, n]) => <button key={k} type="button" onClick={() => setTab(k)} className={cn("rounded-full border px-2.5 py-1 text-xs", tab === k ? "border-primary bg-primary/10 text-primary font-semibold" : "text-muted-foreground hover:bg-muted")} data-testid={`summary-tab-${k}`}>{l} ({n})</button>)}</div>
      <div className="relative"><Search className="w-4 h-4 absolute left-2.5 top-2 text-muted-foreground" /><Input className="pl-8 h-8 text-sm" placeholder="Search name, code, email, department…" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="max-h-[300px] overflow-y-auto rounded-lg border"><table className="w-full text-xs">
        <thead className="sticky top-0 bg-muted/80"><tr className="text-left text-muted-foreground"><th className="px-3 py-1.5">Name</th><th className="px-2">Department</th><th className="px-2">Status</th><th className="px-2">When</th></tr></thead>
        <tbody>{shown.slice(0, 500).map(x => <tr key={x.userId} className="border-t"><td className="px-3 py-1.5"><div className="font-medium">{x.name}</div><div className="text-[10px] text-muted-foreground">{x.employeeCode || "—"} · {x.email}</div></td>
          <td className="px-2">{x.department || "—"}</td>
          <td className="px-2"><span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", /Accepted|Marked/.test(x.state) ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300" : /Overdue/.test(x.state) ? "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300" : /Pending|Declined/.test(x.state) ? "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300" : x.state === "Opened" ? "bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300" : "bg-muted text-muted-foreground")}>{x.state}</span>{!x.mustAccept && <span className="ml-1 text-[10px] text-muted-foreground">read only</span>}</td>
          <td className="px-2 whitespace-nowrap text-muted-foreground">{x.decidedAt ? fmtDateTime(x.decidedAt) : x.acknowledgedAt ? fmtDateTime(x.acknowledgedAt) : x.openedAt ? `opened ${fmtDateTime(x.openedAt)}` : "—"}</td></tr>)}
          {!shown.length && <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">Nobody here.</td></tr>}</tbody>
      </table></div>
    </div>
  );
}

/* 2.33 (ITH-229) — NIYTRI SOC: Overview, RED / AMBER alerts (act with a full trail), Settings (rules, alert e-mail
   groups, escalation) and the SOC audit trail. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/date";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SearchSelect } from "@/components/search-select";
import { PdfButton } from "@/components/pdf-button";
import { ShieldAlert, Siren, AlertTriangle, CheckCircle2, Clock, Users, Monitor, Download, Search, Settings2, ScrollText, Loader2, Mail, RefreshCw, Ticket, UserCheck, Activity } from "lucide-react";

const SEV: Record<string, string> = { RED: "bg-red-600 text-white", AMBER: "bg-amber-400 text-amber-950" };
const ST: Record<string, string> = { New: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300", Acknowledged: "bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300", Investigating: "bg-violet-50 text-violet-700 dark:bg-violet-900/20 dark:text-violet-300", Resolved: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300", "False positive": "bg-muted text-muted-foreground" };
const Sev = ({ s }: { s: string }) => <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide", SEV[s])}>{s}</span>;
const Stat = ({ s }: { s: string }) => <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", ST[s])}>{s}</span>;
const istDay = (back = 0) => new Date(Date.now() + 330 * 60e3 - back * 86400e3).toISOString().slice(0, 10);
const csvDl = (rows: any[], cols: [string, string][], name: string) => {
  const e = (v: any) => { const x = String(v ?? "").replace(/"/g, '""'); return /[,"\n]/.test(x) ? `"${x}"` : x; };
  const lines = [cols.map(c => c[0]).join(","), ...rows.map(r => cols.map(c => e(r[c[1]])).join(","))];
  const n = new Date(Date.now() + 330 * 60e3).toISOString();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv" })), download: `${name}_${n.slice(0, 10)}_${n.slice(11, 13)}${n.slice(14, 16)}.csv` }); a.click(); URL.revokeObjectURL(a.href);
};
function Head({ icon: I, title, sub, right }: { icon: any; title: string; sub: string; right?: React.ReactNode }) {
  return <div className="flex flex-wrap items-start justify-between gap-3"><div>
    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">NIYTRI SOC</div>
    <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><I className="w-6 h-6 text-red-600" />{title}</h1>
    <p className="text-sm text-muted-foreground">{sub}</p></div>{right}</div>;
}

/* ─── Overview ─── */
export function SocOverview() {
  const { data, isLoading, error } = useQuery<any>({ queryKey: ["soc-overview"], queryFn: () => apiFetch("/soc/overview"), refetchInterval: 30_000 });
  const ref = useRef<HTMLDivElement>(null);
  if (error) return <div className="p-6 text-sm text-red-600">{(error as Error).message}</div>;
  if (isLoading || !data) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  const c = data.counts; const max = Math.max(1, ...data.trend.map((t: any) => t.red + t.amber));
  const tiles: [string, any, any, string, string][] = [["Open RED", c.openRed, Siren, "text-red-600", "/soc/alerts?severity=RED"], ["Open AMBER", c.openAmber, AlertTriangle, "text-amber-600", "/soc/alerts?severity=AMBER"],
    ["RED not picked up", c.newRed, Clock, c.newRed ? "text-red-600" : "", "/soc/alerts?status=New"], ["Escalated", c.escalated, ShieldAlert, c.escalated ? "text-red-600" : "", "/soc/alerts"],
    ["Failed sign-ins (24 h)", c.failed24h ?? 0, Users, "", "/asset-agents/data"], ["Devices failing policy", `${c.nonCompliant ?? 0} / ${c.devices ?? 0}`, Monitor, c.nonCompliant ? "text-amber-600" : "", "/device-policy"],
    ["Devices not reporting (48 h)", c.silent ?? 0, Activity, c.silent ? "text-amber-600" : "", "/asset-agents"], ["Closed in 7 days", `${c.closed7d}${c.avgCloseMins ? ` · avg ${c.avgCloseMins < 120 ? `${c.avgCloseMins} min` : `${Math.round(c.avgCloseMins / 60)} h`}` : ""}`, CheckCircle2, "text-emerald-600", "/soc/alerts?status=closed"]];
  return <div className="space-y-4 max-w-7xl bg-background" ref={ref} data-testid="soc-overview">
    <Head icon={ShieldAlert} title="SOC Overview" sub="Security alerts raised from what the NIYTRI agent reports on every computer — refreshed every 30 seconds."
      right={<PdfButton target={ref} name="SOC_overview" title="NIYTRI SOC — overview" label="PDF" />} />
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{tiles.map(([l, v, I, tone, href]) => <Link key={l} href={href}><div className="rounded-xl border bg-card px-3.5 py-3 cursor-pointer hover:border-primary/40">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">{l}<I className={cn("w-4 h-4", tone)} /></div><div className={cn("text-2xl font-bold mt-1", tone)}>{v}</div></div></Link>)}</div>
    <div className="grid lg:grid-cols-3 gap-3">
      <Card className="lg:col-span-2"><CardContent className="p-4 space-y-2">
        <div className="text-sm font-semibold">Alerts — last 30 days</div>
        <div className="flex items-end gap-[3px] h-28 border-b">{Array.from({ length: 30 }, (_, i) => istDay(29 - i)).map(d => { const t = data.trend.find((x: any) => x.day === d) || { red: 0, amber: 0 };
          return <div key={d} className="flex-1 flex flex-col justify-end h-full" title={`${fmtDate(d)}: ${t.red} RED, ${t.amber} AMBER`}><div className="bg-amber-400" style={{ height: `${t.amber / max * 100}%` }} /><div className="bg-red-600" style={{ height: `${t.red / max * 100}%` }} /></div>; })}</div>
        <div className="flex justify-between text-[10px] text-muted-foreground"><span>{fmtDate(istDay(29))}</span><span><span className="inline-block w-2 h-2 bg-red-600 mr-1" />RED <span className="inline-block w-2 h-2 bg-amber-400 mx-1" />AMBER</span><span>today</span></div>
      </CardContent></Card>
      <Card><CardContent className="p-4 space-y-1.5"><div className="text-sm font-semibold">By rule (30 days)</div>
        {data.byRule.map((r: any) => <Link key={r.rule} href={`/soc/alerts?status=all&rule=${r.rule}`}><div className="flex justify-between text-xs py-0.5 hover:underline cursor-pointer"><span>{r.label}</span><b>{r.n}</b></div></Link>)}
        {!data.byRule.length && <div className="text-xs text-muted-foreground">No alerts in 30 days.</div>}</CardContent></Card>
    </div>
    <div className="grid lg:grid-cols-3 gap-3">
      <Card className="lg:col-span-2"><CardContent className="p-0"><div className="flex items-center justify-between px-4 pt-3 pb-2"><div className="text-sm font-semibold">Open alerts</div><Link href="/soc/alerts" className="text-xs text-primary">All alerts →</Link></div>
        <div className="divide-y border-t">{data.latest.map((a: any) => <Link key={a.id} href={`/soc/alerts?open=${a.id}`}><div className="flex items-center gap-2 px-4 py-2 text-sm hover:bg-muted/40 cursor-pointer"><Sev s={a.severity} /><span className="font-mono text-xs text-muted-foreground">{a.code}</span><span className="flex-1 min-w-0 truncate">{a.title}</span><Stat s={a.status} /><span className="text-[11px] text-muted-foreground whitespace-nowrap">{fmtDateTime(a.lastSeen)}</span></div></Link>)}
          {!data.latest.length && <div className="px-4 py-6 text-center text-sm text-muted-foreground flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-600" />No open alerts.</div>}</div></CardContent></Card>
      <Card><CardContent className="p-4 space-y-3">
        <div><div className="text-sm font-semibold mb-1">People with most alerts (30 days)</div>{data.people.map((p: any, i: number) => <Link key={i} href={p.employeeId ? `/soc/alerts?status=all&employeeId=${p.employeeId}` : "/soc/alerts?status=all"}><div className="flex justify-between text-xs py-0.5 hover:underline cursor-pointer"><span>{p.name}</span><span>{p.red ? <b className="text-red-600">{p.red} RED</b> : null} {p.n}</span></div></Link>)}{!data.people.length && <div className="text-xs text-muted-foreground">—</div>}</div>
        <div><div className="text-sm font-semibold mb-1">Computers with most alerts</div>{data.devices.map((p: any) => <Link key={p.agentId} href={`/soc/alerts?status=all&agentId=${p.agentId}`}><div className="flex justify-between text-xs py-0.5 hover:underline cursor-pointer"><span>{p.hostname}</span><span>{p.red ? <b className="text-red-600">{p.red} RED</b> : null} {p.n}</span></div></Link>)}{!data.devices.length && <div className="text-xs text-muted-foreground">—</div>}</div>
      </CardContent></Card>
    </div>
  </div>;
}

/* ─── Alerts ─── */
export function SocAlerts() {
  const qs = () => new URLSearchParams(window.location.search);
  const [status, setStatus] = useState(qs().get("status") || "open"); const [sev, setSev] = useState(qs().get("severity") || ""); const [rule, setRule] = useState(qs().get("rule") || "");
  const [emp, setEmp] = useState(qs().get("employeeId") || ""); const [agent] = useState(qs().get("agentId") || ""); const [q, setQ] = useState(""); const [from, setFrom] = useState(qs().get("from") || ""); const [to, setTo] = useState(qs().get("to") || "");
  const [open, setOpen] = useState<number | null>(Number(qs().get("open")) || null);
  const params = new URLSearchParams({ status, severity: sev, rule, q, ...(emp ? { employeeId: emp } : {}), ...(agent ? { agentId: agent } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, isLoading } = useQuery<any>({ queryKey: ["soc-alerts", params.toString()], queryFn: () => apiFetch(`/soc/alerts?${params}`), refetchInterval: 20_000 });
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["asset-people"], queryFn: () => apiFetch("/asset-people") });
  const rows: any[] = data?.rows || []; const ref = useRef<HTMLDivElement>(null);
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="soc-alerts">
    <Head icon={Siren} title="RED Alerts" sub="Every security alert with what was done about it. RED = act now; AMBER = check today. Click an alert to acknowledge, assign, raise an incident or close it."
      right={<div className="flex gap-2"><PdfButton target={ref} name="SOC_alerts" title="NIYTRI SOC — alerts" subtitle={`${rows.length} alerts`} label="PDF" />
        <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(rows.map(r => ({ ...r, firstSeen: fmtDateTime(r.firstSeen), lastSeen: fmtDateTime(r.lastSeen), closedAt: r.closedAt ? fmtDateTime(r.closedAt) : "" })), [["Alert", "code"], ["Severity", "severity"], ["Status", "status"], ["Rule", "rule"], ["What", "title"], ["Computer", "hostname"], ["Employee", "employee"], ["Employee code", "employeeCode"], ["Department", "department"], ["Windows user", "windowsUser"], ["First seen", "firstSeen"], ["Last seen", "lastSeen"], ["Occurrences", "occurrences"], ["Assigned to", "assignee"], ["Incident", "ticketNo"], ["Closed at", "closedAt"], ["Closed by", "closedBy"], ["Resolution", "resolution"]], "SOC_alerts")}><Download className="w-4 h-4" />CSV</Button></div>} />
    <div className="flex flex-wrap gap-2 items-center">
      <div className="inline-flex bg-muted rounded-[10px] p-[3px] gap-[3px]">{[["open", "Open"], ["New", "Not picked up"], ["closed", "Closed"], ["all", "All"]].map(([k, l]) => <button key={k} onClick={() => setStatus(k)} className={cn("px-3 py-1.5 rounded-[8px] text-[12.5px]", status === k ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")} data-testid={`soc-status-${k}`}>{l}</button>)}</div>
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={sev} onChange={e => setSev(e.target.value)} data-testid="soc-sev"><option value="">RED and AMBER</option><option value="RED">RED only</option><option value="AMBER">AMBER only</option></select>
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={rule} onChange={e => setRule(e.target.value)}><option value="">All rules</option>{(data?.rules || []).map((r: any) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
      <div className="w-60"><SearchSelect options={[{ value: "", label: "All employees" }, ...people.map((p: any) => ({ value: String(p.id), label: `${p.name}${p.employeeCode ? ` · ${p.employeeCode}` : ""}` }))]} value={emp} onChange={setEmp} placeholder="All employees" testId="soc-emp" /></div>
      <Input type="date" className="w-36 h-9" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /><span className="text-xs text-muted-foreground">to</span><Input type="date" className="w-36 h-9" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} />
      <div className="relative flex-1 min-w-[200px]"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Alert no., computer, user, ticket…" value={q} onChange={e => setQ(e.target.value)} /></div>
    </div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Alert</th><th className="p-2.5">What</th><th className="p-2.5">Who / computer</th><th className="p-2.5">First / last seen</th><th className="p-2.5">Status</th><th className="p-2.5">With</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(a => <tr key={a.id} className={cn("border-b last:border-0 cursor-pointer hover:bg-muted/40", a.severity === "RED" && a.status === "New" && "bg-red-50/60 dark:bg-red-900/10")} onClick={() => setOpen(a.id)} data-testid="soc-row">
          <td className="p-2.5 whitespace-nowrap"><Sev s={a.severity} /> <span className="font-mono text-xs">{a.code}</span>{a.escalatedAt && a.status === "New" && <div className="text-[10px] text-red-600 font-semibold">escalated</div>}</td>
          <td className="p-2.5 min-w-[260px]">{a.title}{a.occurrences > 1 && <span className="text-[11px] text-muted-foreground"> · {a.occurrences}×</span>}{a.sourceClearedAt && a.status !== "Resolved" && <div className="text-[11px] text-emerald-700">fixed on the device — close it</div>}</td>
          <td className="p-2.5 text-xs"><div className="font-medium">{a.employee || a.windowsUser || "—"}</div><div className="text-muted-foreground">{a.hostname}</div></td>
          <td className="p-2.5 text-xs whitespace-nowrap">{fmtDateTime(a.firstSeen)}<div className="text-muted-foreground">{fmtDateTime(a.lastSeen)}</div></td>
          <td className="p-2.5"><Stat s={a.status} /></td>
          <td className="p-2.5 text-xs">{a.assignee || "—"}{a.ticketNo && <div className="text-muted-foreground">{a.ticketNo}</div>}</td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No alerts here.</td></tr>}</tbody>
    </table></CardContent></Card>
    {open && <AlertDialog id={open} onClose={() => { setOpen(null); }} />}
  </div>;
}

function AlertDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient(); const ref = useRef<HTMLDivElement>(null);
  const { data, refetch } = useQuery<any>({ queryKey: ["soc-alert", id], queryFn: () => apiFetch(`/soc/alerts/${id}`) });
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["asset-people"], queryFn: () => apiFetch("/asset-people") });
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(""); const [who, setWho] = useState("");
  async function act(action: string, extra: any = {}) {
    setBusy(action);
    try { await apiFetch(`/soc/alerts/${id}/action`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ action, note, ...extra }) }); setNote(""); refetch(); qc.invalidateQueries({ queryKey: ["soc-alerts"] }); qc.invalidateQueries({ queryKey: ["soc-overview"] }); toast({ title: "Saved" }); }
    catch (e: any) { toast({ title: "Not done", description: e.message, variant: "destructive" }); } finally { setBusy(""); }
  }
  const a = data?.alert; const closed = a && (a.status === "Resolved" || a.status === "False positive"); const can = data?.canAct;
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="soc-alert">
    {!a ? <div className="p-6 text-sm text-muted-foreground">Loading…</div> : <>
      <DialogHeader><DialogTitle className="flex items-center gap-2 flex-wrap"><Sev s={a.severity} /><span className="font-mono">{a.code}</span><Stat s={a.status} /></DialogTitle>
        <DialogDescription>{a.ruleLabel}</DialogDescription></DialogHeader>
      <div className="flex justify-end"><PdfButton target={ref} name={`SOC_${a.code}`} title={`NIYTRI SOC ${a.code} — ${a.severity}`} subtitle={a.title} label="PDF" /></div>
      <div ref={ref} className="space-y-3 bg-background p-1">
        <div className="text-base font-semibold">{a.title}</div>
        <div className="grid sm:grid-cols-3 gap-2 text-xs">{[["Employee", a.employee ? `${a.employee}${a.employeeCode ? ` (${a.employeeCode})` : ""}` : "—"], ["Department", a.department || "—"], ["Computer", a.hostname || "—"], ["Windows user", a.windowsUser || "—"], ["First seen", fmtDateTime(a.firstSeen)], ["Last seen", `${fmtDateTime(a.lastSeen)}${a.occurrences > 1 ? ` · ${a.occurrences}×` : ""}`], ["Assigned to", a.assignee || "—"], ["Incident", a.ticketNo ? `${a.ticketNo} (${a.ticketStatus})` : "—"], ["Notified", a.notifiedAt ? fmtDateTime(a.notifiedAt) : "—"]].map(([k, v]) =>
          <div key={k} className="rounded-md border p-2"><div className="text-muted-foreground">{k}</div><div className="font-medium mt-0.5">{v}</div></div>)}</div>
        {a.sourceClearedAt && !closed && <div className="text-xs rounded-md bg-emerald-50 dark:bg-emerald-900/20 text-emerald-800 dark:text-emerald-300 px-2.5 py-1.5">The device reported this as fixed on {fmtDateTime(a.sourceClearedAt)} — check and close it.</div>}
        {closed && <div className="text-xs rounded-md bg-muted px-2.5 py-1.5"><b>{a.status}</b> by {a.closedBy} on {fmtDateTime(a.closedAt)} — {a.resolution}</div>}
        {a.details && Object.keys(a.details).length > 0 && <div className="text-xs text-muted-foreground">{Object.entries(a.details).filter(([k]) => !["healthItem"].includes(k)).map(([k, v]) => <span key={k} className="mr-3">{k}: <b className="text-foreground">{String(v).match(/^\d{4}-\d{2}-\d{2}T/) ? fmtDateTime(String(v)) : String(v ?? "—")}</b></span>)}</div>}
        {data.signIns.length > 0 && <div><div className="text-xs font-semibold mb-1">Sign-in activity around the alert</div><div className="rounded-md border divide-y text-xs max-h-40 overflow-y-auto">{data.signIns.map((s: any, i: number) => <div key={i} className="flex gap-3 px-2.5 py-1"><span className="w-28 shrink-0">{fmtDateTime(s.at)}</span><span className={cn("w-28 shrink-0", s.event === "Failed sign-in" && "text-red-600 font-semibold")}>{s.event}</span><span className="truncate">{s.user}{s.source ? ` · from ${s.source}` : ""}{s.reason ? ` · ${s.reason}` : ""}</span></div>)}</div></div>}
        <div><div className="text-xs font-semibold mb-1 flex items-center gap-1"><ScrollText className="w-3.5 h-3.5" />Trail (latest on top — cannot be changed)</div>
          <div className="rounded-md border divide-y text-xs">{data.trail.map((t: any, i: number) => <div key={i} className="px-2.5 py-1.5"><div className="flex justify-between gap-2"><b>{t.action}</b><span className="text-muted-foreground whitespace-nowrap">{fmtDateTime(t.at)}</span></div><div className="text-muted-foreground">{String(t.by || "").replace(/ <.*>$/, "")}{t.from && t.to && t.from !== t.to ? ` · ${t.from} → ${t.to}` : ""}</div>{t.note && <div className="mt-0.5 whitespace-pre-wrap">{t.note}</div>}</div>)}</div></div>
      </div>
      {can && <div className="space-y-2 border-t pt-3">
        <Textarea rows={2} placeholder={closed ? "Why reopen it (at least 10 characters)…" : "Note — what you checked or did (needed to resolve or mark false positive, at least 10 characters)…"} value={note} onChange={e => setNote(e.target.value)} data-testid="soc-note" />
        {!closed ? <div className="flex flex-wrap gap-2 items-center">
          {a.status === "New" && <Button size="sm" disabled={!!busy} onClick={() => act("acknowledge")} data-testid="soc-ack"><UserCheck className="w-4 h-4 mr-1" />Acknowledge</Button>}
          {a.status !== "Investigating" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("investigate")}>Start investigating</Button>}
          {!a.incidentId && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("incident")} data-testid="soc-incident"><Ticket className="w-4 h-4 mr-1" />Raise incident</Button>}
          <Button size="sm" variant="outline" disabled={!!busy || note.trim().length < 3} onClick={() => act("note")}>Add note</Button>
          <div className="flex items-center gap-1"><div className="w-48"><SearchSelect options={people.map((p: any) => ({ value: String(p.id), label: p.name }))} value={who} onChange={setWho} placeholder="Assign to…" /></div><Button size="sm" variant="outline" disabled={!who || !!busy} onClick={() => act("assign", { assignee: Number(who) })}>Assign</Button></div>
          <span className="flex-1" />
          <Button size="sm" variant="outline" disabled={!!busy || note.trim().length < 10} onClick={() => act("false_positive")}>False positive</Button>
          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" disabled={!!busy || note.trim().length < 10} onClick={() => act("resolve")} data-testid="soc-resolve"><CheckCircle2 className="w-4 h-4 mr-1" />Resolve</Button>
        </div> : <Button size="sm" variant="outline" disabled={!!busy || note.trim().length < 10} onClick={() => act("reopen")}>Reopen</Button>}
      </div>}
    </>}
  </DialogContent></Dialog>;
}

/* ─── Settings ─── */
export function SocSettings() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data } = useQuery<any>({ queryKey: ["soc-settings"], queryFn: () => apiFetch("/soc/settings") });
  const [d, setD] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setD({ rules: JSON.parse(JSON.stringify(data.rules)), red: data.emails.red.join(", "), amber: data.emails.amber.join(", "), escalation: data.emails.escalation.join(", "), escalateMins: data.escalateMins, notifyStaff: data.notifyStaff }); }, [data]);
  if (!data || !d) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  const edit = data.canEdit; const setR = (k: string, f: string, v: any) => setD((x: any) => ({ ...x, rules: { ...x.rules, [k]: { ...x.rules[k], [f]: v } } }));
  const setP = (k: string, p: string, v: any) => setD((x: any) => ({ ...x, rules: { ...x.rules, [k]: { ...x.rules[k], params: { ...x.rules[k].params, [p]: v } } } }));
  async function save() {
    setBusy(true);
    try { await apiFetch("/soc/settings", { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ rules: d.rules, emails: { red: d.red, amber: d.amber, escalation: d.escalation }, escalateMins: Number(d.escalateMins), notifyStaff: d.notifyStaff }) }); toast({ title: "NIYTRI SOC settings saved" }); qc.invalidateQueries({ queryKey: ["soc-settings"] }); }
    catch (e: any) { toast({ title: "Not saved", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  async function test(list: string) {
    try { const r = await apiFetch<any>("/soc/settings/test-email", { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ to: list }) }); toast({ title: r.ok ? "Test e-mail sent" : "Test e-mail failed", description: r.error || r.status, variant: r.ok ? undefined : "destructive" }); }
    catch (e: any) { toast({ title: "Test failed", description: e.message, variant: "destructive" }); }
  }
  const Mails = ({ k, label, hint }: { k: "red" | "amber" | "escalation"; label: string; hint: string }) => <div className="space-y-1">
    <div className="text-xs font-medium">{label}</div>
    <div className="flex gap-2"><Input disabled={!edit} value={d[k]} onChange={e => setD({ ...d, [k]: e.target.value })} placeholder="e.g. soc@company.com, it-security@company.com" data-testid={`soc-mail-${k}`} />{edit && <Button size="sm" variant="outline" className="gap-1" disabled={!d[k].trim()} onClick={() => test(d[k])}><Mail className="w-4 h-4" />Test</Button>}</div>
    <div className="text-[11px] text-muted-foreground">{hint}</div></div>;
  return <div className="space-y-4 max-w-5xl" data-testid="soc-settings">
    <Head icon={Settings2} title="SOC Settings" sub={`Detection rules, who is told about alerts and when RED alerts are escalated.${edit ? "" : " Only the Super Admin can change these."}`}
      right={edit && <Button onClick={save} disabled={busy}>{busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}Save</Button>} />
    <Card><CardContent className="p-4 space-y-3">
      <div className="text-sm font-semibold flex items-center gap-1.5"><Mail className="w-4 h-4" />Real-time alert e-mails</div>
      <Mails k="red" label="RED alerts — e-mail group(s)" hint="Every new RED alert is e-mailed at once to all these addresses (one or more, separated by commas)." />
      <Mails k="amber" label="AMBER alerts — e-mail group(s) (optional)" hint="Leave empty to see AMBER alerts in IT Hub only." />
      <Mails k="escalation" label="Escalation — e-mail group(s)" hint="Told when a RED alert is not acknowledged in time (empty = the RED list)." />
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">Escalate RED alerts not acknowledged within <Input disabled={!edit} type="number" className="w-20 h-8" value={d.escalateMins} onChange={e => setD({ ...d, escalateMins: e.target.value })} /> minutes</label>
        <label className="flex items-center gap-2"><Switch disabled={!edit} checked={d.notifyStaff} onCheckedChange={v => setD({ ...d, notifyStaff: v })} />Also notify SOC staff in IT Hub (and push)</label>
      </div>
    </CardContent></Card>
    <Card><CardContent className="p-4 space-y-2">
      <div className="text-sm font-semibold flex items-center gap-1.5"><ShieldAlert className="w-4 h-4" />Detection rules</div>
      <div className="divide-y border rounded-lg">{data.catalogue.map((r: any) => { const v = d.rules[r.key]; return <div key={r.key} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5", !v.on && "opacity-60")} data-testid={`soc-rule-${r.key}`}>
        <Switch disabled={!edit} checked={v.on} onCheckedChange={x => setR(r.key, "on", x)} />
        <div className="flex-1 min-w-[260px]"><div className="text-sm font-medium">{r.label}</div><div className="text-[11px] text-muted-foreground">{r.what.replace(/<(\w+)>/g, (_: string, k: string) => String(v.params?.[k] ?? ""))}</div></div>
        {Object.keys(r.params || {}).map(k => <label key={k} className="flex items-center gap-1 text-xs text-muted-foreground">{k}<Input disabled={!edit} className="h-8 w-20 text-sm" value={v.params?.[k] ?? ""} onChange={e => setP(r.key, k, e.target.value)} /></label>)}
        <select disabled={!edit} value={v.severity} onChange={e => setR(r.key, "severity", e.target.value)} className={cn("h-8 rounded-md border bg-background px-2 text-xs font-semibold", v.severity === "RED" ? "text-red-600" : "text-amber-600")}><option>RED</option><option>AMBER</option></select>
      </div>; })}</div>
    </CardContent></Card>
  </div>;
}

/* ─── Audit trail ─── */
export function SocAudit() {
  const [from, setFrom] = useState(istDay(29)); const [to, setTo] = useState(istDay()); const [q, setQ] = useState("");
  const { data, isLoading } = useQuery<any>({ queryKey: ["soc-audit", from, to, q], queryFn: () => apiFetch(`/soc/audit?${new URLSearchParams({ from, to, q })}`) });
  const rows: any[] = data?.rows || []; const ref = useRef<HTMLDivElement>(null);
  const AREA: Record<string, string> = { soc_alert: "Alert", soc_settings: "SOC settings", device_policy: "Device policy", device_data: "Device data / reports", asset_agent: "Agent", agent_tracking: "Tracking rule", software_rule: "Software rule", setting: "Data collection / agent" };
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="soc-audit">
    <Head icon={ScrollText} title="SOC Audit Trail" sub="Every action on alerts, every change to rules, device policy and data collection, and every report viewed or downloaded. Read-only."
      right={<div className="flex gap-2"><PdfButton target={ref} name="SOC_audit_trail" title="NIYTRI SOC — audit trail" subtitle={`${fmtDate(from)} to ${fmtDate(to)}`} label="PDF" />
        <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(rows.map(r => ({ ...r, at: fmtDateTime(r.at), area: AREA[r.area] || r.area })), [["When", "at"], ["Area", "area"], ["Action", "action"], ["By", "by"], ["Details", "summary"]], "SOC_audit_trail")}><Download className="w-4 h-4" />CSV</Button></div>} />
    <div className="flex flex-wrap gap-2 items-center"><Input type="date" className="w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /><span className="text-xs text-muted-foreground">to</span><Input type="date" className="w-40" value={to} min={from} max={istDay()} onChange={e => setTo(e.target.value)} />
      <div className="relative flex-1 min-w-[220px]"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Search action, person, details…" value={q} onChange={e => setQ(e.target.value)} /></div></div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">When</th><th className="p-2.5">Area</th><th className="p-2.5">Action</th><th className="p-2.5">By</th><th className="p-2.5">Details</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.id} className="border-b last:border-0 align-top"><td className="p-2.5 whitespace-nowrap text-xs">{fmtDateTime(r.at)}</td><td className="p-2.5 text-xs">{AREA[r.area] || r.area}</td><td className="p-2.5 text-xs">{String(r.action).replace(/_/g, " ")}</td><td className="p-2.5 text-xs whitespace-nowrap">{String(r.by || "").replace(/ <.*>$/, "")}</td><td className="p-2.5 text-xs">{r.summary}</td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">Nothing in this period.</td></tr>}</tbody>
    </table></CardContent></Card>
  </div>;
}

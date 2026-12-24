/* 2.35 (ITH-233) — NIYTRI Agent: Device Policies (create, target, approve, push, status per device), Website Control,
   Policy Status and the Agent audit trail. */
import React, { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/date";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SearchMulti, SearchSelect } from "@/components/search-select";
import { PdfButton } from "@/components/pdf-button";
import { reasonDialog } from "@/components/confirm-dialog";
import { ShieldCheck, Globe, Plus, Send, CheckCircle2, XCircle, Clock, RefreshCw, Download, Search, ScrollText, Loader2, Undo2, Monitor, Usb, Lock, Copy, History, FileBarChart } from "lucide-react";

const ST: Record<string, string> = { Draft: "bg-muted text-muted-foreground", "Awaiting approval": "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300", Published: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300", Unpublished: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" };
const DS: Record<string, string> = { Applied: "text-emerald-700", Failed: "text-red-600 font-semibold", Pending: "text-amber-700" };
const LBL: Record<string, string> = { screenLockMins: "Screen lock", usb: "USB storage", rdp: "Remote Desktop", guest: "Guest account", autorun: "Autorun", firewall: "Firewall", web: "Websites" };
const istDay = (back = 0) => new Date(Date.now() + 330 * 60e3 - back * 86400e3).toISOString().slice(0, 10);
const csvDl = (rows: any[], cols: [string, string][], name: string) => {
  const e = (v: any) => { const x = String(v ?? "").replace(/"/g, '""'); return /[,"\n]/.test(x) ? `"${x}"` : x; };
  const n = new Date(Date.now() + 330 * 60e3).toISOString();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["﻿" + [cols.map(c => c[0]).join(","), ...rows.map(r => cols.map(c => e(r[c[1]])).join(","))].join("\n")], { type: "text/csv" })), download: `${name}_${n.slice(0, 10)}_${n.slice(11, 13)}${n.slice(14, 16)}.csv` }); a.click(); URL.revokeObjectURL(a.href);
};
function Head({ icon: I, title, sub, right }: { icon: any; title: string; sub: string; right?: React.ReactNode }) {
  return <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">NIYTRI Agent</div>
    <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><I className="w-6 h-6 text-[#2D7FF9]" />{title}</h1><p className="text-sm text-muted-foreground">{sub}</p></div>{right}</div>;
}
function audText(a: any, o: any) {
  if (!a || a.all) return "Everyone (all computers)";
  const name = (list: any[], v: any) => list?.find((x: any) => String(x.value) === String(v))?.label || v;
  return [a.departments?.length && `Departments: ${a.departments.map((d: string) => name(o?.departments, d)).join(", ")}`, a.roles?.length && `Roles: ${a.roles.map((r: number) => name(o?.roles, r)).join(", ")}`,
    a.users?.length && `Employees: ${a.users.map((u: number) => String(name(o?.people, u)).split(" · ")[0]).join(", ")}`, a.agents?.length && `Devices: ${a.agents.map((g: number) => String(name(o?.devices, g)).split(" · ")[0]).join(", ")}`].filter(Boolean).join(" · ");
}

/* ─── Device Policies ─── */
export function AgentPolicies() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data, isLoading, error } = useQuery<any>({ queryKey: ["agent-policies"], queryFn: () => apiFetch("/agent-policies") });
  const { data: opts } = useQuery<any>({ queryKey: ["agent-policy-options"], queryFn: () => apiFetch("/agent-policy-options") });
  const [edit, setEdit] = useState<any>(null); const [view, setView] = useState<any>(null); const [hist, setHist] = useState<any>(null);
  const [q, setQ] = useState(""); const [stF, setStF] = useState(""); const [emp, setEmp] = useState(""); const [page, setPage] = useState(1);
  const { data: stat } = useQuery<any>({ queryKey: ["agent-policy-status"], queryFn: () => apiFetch("/agent-policy-status"), enabled: !!emp });
  const reload = () => { qc.invalidateQueries({ queryKey: ["agent-policies"] }); qc.invalidateQueries({ queryKey: ["agent-policy-devices"] }); qc.invalidateQueries({ queryKey: ["agent-policy-status"] }); };
  async function clone(p: any) {
    try { const r = await apiFetch<any>(`/agent-policies/${p.id}/clone`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: "{}" });
      const src = p.published || p.draft || {};
      toast({ title: `Cloned as ${r.code} (Draft)`, description: "Change the name, who it applies to and the settings, then submit for approval." }); reload();
      setEdit({ id: r.id, code: r.code, name: r.name, description: p.description, ...src });
    } catch (e: any) { toast({ title: "Not cloned", description: e.message, variant: "destructive" }); }
  }
  async function act(p: any, action: string, needNote = false, msg?: string) {
    let note = "";
    if (needNote) { const r = await reasonDialog(msg || "Reason", { title: action === "reject" ? "Send back" : action === "unpublish" ? "Unpublish policy" : "Note", confirmText: action === "reject" ? "Send back" : action === "unpublish" ? "Unpublish" : "OK", destructive: action === "unpublish", label: "Reason (kept in the audit trail)", minLength: 5 }); if (!r) return; note = r; }
    try { const r = await apiFetch<any>(`/agent-policies/${p.id}/${action}`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ note }) });
      toast({ title: action === "approve" || r.status === "Published" ? `Published v${r.version} — pushed to ${r.pushed} device(s)` : action === "push" ? `Pushed to ${r.pushed} device(s)` : action === "submit" ? "Submitted for approval" : action === "unpublish" ? "Unpublished" : "Sent back" }); reload(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Not done", description: e.message, variant: "destructive" }); }
  }
  if (error) return <div className="p-6 text-sm text-red-600">{(error as Error).message}</div>;
  const all: any[] = data?.policies || []; const qq = q.trim().toLowerCase();
  const empDevs: any[] = emp ? (stat?.rows || []).filter((r: any) => String(r.employeeId) === emp) : [];
  const empDevIds = new Set(empDevs.map(d => d.id));
  const ps0 = all.filter(p => (!stF || p.status === stF) && (!qq || [p.name, p.code, p.summary, p.description].some(x => String(x || "").toLowerCase().includes(qq)))
    && (!emp || (p.deviceIds || []).some((i: number) => empDevIds.has(i)) || ((p.published || p.draft)?.audience?.users || []).map(String).includes(emp)));
  const PAGE = 10; const pages = Math.max(1, Math.ceil(ps0.length / PAGE)); const pg = Math.min(page, pages); const ps = ps0.slice((pg - 1) * PAGE, pg * PAGE);
  const empName = emp ? (opts?.people || []).find((o: any) => o.value === emp)?.label : "";
  return <div className="space-y-4 max-w-7xl" data-testid="agent-policies">
    <Head icon={ShieldCheck} title="Device Policies" sub="Settings the NIYTRI agent applies on Windows computers — like Group Policy. Make as many policies as you need (e.g. one for everyone, stricter ones for chosen departments, roles, employees or devices); for each setting the most specific policy wins. Clone a policy to start a new one from it."
      right={data?.canEdit && <Button className="gap-2" onClick={() => setEdit({ name: "", settings: {}, audience: { all: true }, priority: 100 })} data-testid="agp-new"><Plus className="w-4 h-4" />New device policy</Button>} />
    {data && <div className="text-xs text-muted-foreground rounded-md border px-3 py-2">How it works: create → submit → {data.makerChecker ? "a second person (Super Admin / Agent Admin) approves" : "Super Admin / Agent Admin publishes"} → every device gets it within about a minute (or at its next report). Each device reports Applied / Failed. Needs agent 1.5.0 (devices update themselves).
      {data.canSettings && <MakerChecker on={data.makerChecker} onDone={reload} />}</div>}
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-64"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Search policy name, code, setting…" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} data-testid="agp-search" /></div>
      <div className="w-72"><SearchSelect options={[{ value: "", label: "Any employee" }, ...(opts?.people || [])]} value={emp} onChange={v => { setEmp(v); setPage(1); }} placeholder="Employee — which policies apply" testId="agp-emp" /></div>
      <div className="flex gap-1">{["", "Published", "Awaiting approval", "Draft", "Unpublished"].map(x => <button key={x} onClick={() => { setStF(x); setPage(1); }} className={cn("rounded-full border px-2.5 py-1 text-xs", stF === x ? "border-primary bg-primary/10 text-primary font-semibold" : "text-muted-foreground")}>{x || "All"} ({all.filter(p => !x || p.status === x).length})</button>)}</div>
    </div>
    {emp && <Card data-testid="agp-emp-panel"><CardContent className="p-3 text-xs space-y-1.5"><div className="text-sm font-semibold">What applies to {String(empName || "this employee").split(" · ")[0]}</div>
      {!empDevs.length && <div className="text-muted-foreground">No active computer with the agent is linked to this employee. Policies that name them are listed below.</div>}
      {empDevs.map(d => <div key={d.id} className="rounded-md border p-2"><b>{d.hostname}</b> <span className={cn(DS[d.state || "Pending"])}>· {d.state || "Pending"}</span>
        <div className="grid sm:grid-cols-2 gap-x-4 mt-1">{Object.entries(d.desired || {}).map(([k, v]: any) => <div key={k}>{LBL[k] || k}: <b>{k === "web" ? `${(v.categories || []).length} categories, ${(v.block || []).length} sites` : k === "screenLockMins" ? `${v} min` : String(v)}</b> <span className="text-muted-foreground">({(d.sources || {})[k]?.code} {(d.sources || {})[k]?.name})</span></div>)}
          {!Object.keys(d.desired || {}).length && <span className="text-muted-foreground">No managed settings yet (device reports at its next check-in).</span>}</div></div>)}
    </CardContent></Card>}
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-3">Policy</th><th className="p-3">Applies to</th><th className="p-3">Settings</th><th className="p-3">Devices</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {ps.map(p => <tr key={p.id} className="border-b last:border-0 align-top">
          <td className="p-3 min-w-[200px]"><button className="font-medium hover:underline text-left" onClick={() => setView(p)}>{p.name}</button>{p.seedKey && <span className="ml-1.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle">BFSI default</span>}<div className="text-xs text-muted-foreground">{p.code}{p.version ? ` · v${p.version}` : ""} · priority {(p.published || p.draft)?.priority ?? 100}{(p.published || p.draft)?.validUntil ? ` · until ${fmtDate((p.published || p.draft).validUntil)}` : ""}</div></td>
          <td className="p-3 text-xs min-w-[160px]">{audText((p.published || p.draft)?.audience, opts)}</td>
          <td className="p-3 text-xs min-w-[220px]">{p.summary}{p.status !== "Draft" && (p.pendingChanges || []).length > 0 && <div className="text-amber-700 mt-0.5">Changes not yet approved: {p.pendingChanges.join("; ")}</div>}{p.updatedAt && <div className="text-muted-foreground mt-0.5">Last changed {fmtDateTime(p.updatedAt)} by {String(p.updatedBy || "—").replace(/ <.*>$/, "")}</div>}</td>
          <td className="p-3 text-xs whitespace-nowrap">{p.published ? <><b>{p.devices}</b> devices<div><span className="text-emerald-700">{p.applied} applied</span>{p.pending ? <span className="text-amber-700"> · {p.pending} pending</span> : null}{p.failed ? <span className="text-red-600"> · {p.failed} failed</span> : null}</div></> : "—"}</td>
          <td className="p-3"><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", ST[p.status])}>{p.status}</span>{p.reviewNote && p.status !== "Published" && <div className="text-[11px] text-muted-foreground mt-1 max-w-[180px]">{p.reviewNote}</div>}</td>
          <td className="p-3"><div className="flex flex-wrap justify-end gap-1">
            {data.canEdit && p.status !== "Awaiting approval" && <Button size="sm" variant="outline" onClick={() => setEdit({ ...p, ...(p.draft || {}) })}>Edit</Button>}
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setHist(p)} data-testid={`agp-hist-${p.id}`}><History className="w-3.5 h-3.5" />History</Button>
            {data.canEdit && <Button size="sm" variant="outline" className="gap-1" onClick={() => clone(p)} title="Make a copy for another team or person" data-testid={`agp-clone-${p.id}`}><Copy className="w-3.5 h-3.5" />Clone</Button>}
            {data.canEdit && (p.status === "Draft" || p.status === "Unpublished" || (p.status === "Published" && (p.pendingChanges || []).length > 0)) && <Button size="sm" variant="outline" className="gap-1" onClick={() => act(p, "submit")} data-testid={`agp-submit-${p.id}`}><Send className="w-3.5 h-3.5" />Submit</Button>}
            {data.canApprove && p.status === "Awaiting approval" && <><Button size="sm" className="gap-1" onClick={() => act(p, "approve")} data-testid={`agp-approve-${p.id}`}><CheckCircle2 className="w-3.5 h-3.5" />Approve & publish</Button><Button size="sm" variant="outline" onClick={() => act(p, "reject", true, `Send “${p.name}” back to the maker?`)}>Send back</Button></>}
            {data.canEdit && p.status === "Published" && <Button size="sm" variant="outline" className="gap-1" onClick={() => act(p, "push")} title="Ask the targeted devices to report now"><RefreshCw className="w-3.5 h-3.5" />Push now</Button>}
            {data.canApprove && p.status === "Published" && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => act(p, "unpublish", true, `Unpublish “${p.name}”? Devices go back to their other policies at the next report.`)}><Undo2 className="w-3.5 h-3.5" />Unpublish</Button>}
          </div></td></tr>)}
        {!isLoading && !ps.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{all.length ? "Nothing matches the search." : "No device policies yet."}</td></tr>}</tbody>
    </table></CardContent></Card>
    <Pager page={pg} pages={pages} total={ps0.length} size={PAGE} onPage={setPage} />
    {hist && <PolicyHistory p={hist} onClose={() => setHist(null)} />}
    {edit && <PolicyEditor p={edit} data={data} opts={opts} onClose={() => setEdit(null)} onDone={reload} />}
    {view && <PolicyView p={view} data={data} opts={opts} onClose={() => setView(null)} />}
  </div>;
}

export function Pager({ page, pages, total, size, onPage }: { page: number; pages: number; total: number; size: number; onPage: (n: number) => void }) {
  if (total <= size) return total ? <div className="text-xs text-muted-foreground">{total} shown</div> : null;
  return <div className="flex items-center gap-2 text-xs" data-testid="pager"><span className="text-muted-foreground">{(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}</span>
    <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><span>Page {page} / {pages}</span><Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)} data-testid="pager-next">Next</Button></div>;
}
const ACT: Record<string, string> = { create: "Created", edit: "Edited", submit: "Submitted for approval", publish: "Approved & published", reject: "Sent back", unpublish: "Unpublished", push: "Pushed now", clone: "Cloned (new copy)", settings: "Settings" };
function PolicyHistory({ p, onClose }: { p: any; onClose: () => void }) {
  const { data } = useQuery<any>({ queryKey: ["agent-policy-history", p.id], queryFn: () => apiFetch(`/agent-policies/${p.id}/history`) });
  const ref = useRef<HTMLDivElement>(null); const rows: any[] = data?.rows || [];
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="agp-history">
    <DialogHeader><DialogTitle>History — {p.name} <span className="text-sm font-normal text-muted-foreground">{p.code}</span></DialogTitle><DialogDescription>Every change: when, who, and exactly what changed. Published versions below.</DialogDescription></DialogHeader>
    <div className="flex justify-end gap-2"><PdfButton target={ref} name={`${p.code}_history`} title={`Device policy ${p.code} — history`} label="PDF" />
      <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(rows.map(r => ({ ...r, at: fmtDateTime(r.at), action: ACT[r.action] || r.action, by: String(r.by || "").replace(/ <.*>$/, ""), changes: (r.changes || []).join("; ") })), [["When", "at"], ["What", "action"], ["By", "by"], ["What changed", "changes"], ["Details", "summary"]], `${p.code}_history`)}><Download className="w-4 h-4" />CSV</Button></div>
    <div ref={ref} className="space-y-3 bg-background p-1">
      <div className="rounded-lg border divide-y text-xs">{rows.map(r => <div key={r.id} className="px-3 py-2"><div className="flex flex-wrap gap-x-2"><b>{ACT[r.action] || r.action}</b><span className="text-muted-foreground">{fmtDateTime(r.at)} · {String(r.by || "").replace(/ <.*>$/, "")}</span></div>
        {r.changes?.length ? <ul className="list-disc pl-5 mt-1">{r.changes.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul> : <div className="text-muted-foreground mt-0.5">{r.summary}</div>}</div>)}
        {!rows.length && <div className="p-4 text-center text-muted-foreground">No history yet.</div>}</div>
      {(data?.versions || []).length > 0 && <div><div className="text-xs font-semibold mb-1">Published versions</div><div className="rounded-lg border divide-y text-xs">{data.versions.map((v: any) => <div key={v.version} className="px-3 py-2"><b>v{v.version}</b> · {fmtDateTime(v.publishedAt)} · approved by {String(v.approvedBy || "—").replace(/ <.*>$/, "")} (submitted by {String(v.submittedBy || "—").replace(/ <.*>$/, "")})
        <ul className="list-disc pl-5 mt-1">{v.changes.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>)}</div></div>}
    </div>
  </DialogContent></Dialog>;
}

function MakerChecker({ on, onDone }: { on: boolean; onDone: () => void }) {
  const { toast } = useToast();
  return <label className="ml-2 inline-flex items-center gap-1.5 align-middle"><Switch checked={on} onCheckedChange={async v => { try { await apiFetch("/agent-policy-settings", { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ makerChecker: v }) }); toast({ title: `Maker-checker ${v ? "on" : "off"}` }); onDone(); } catch (e: any) { toast({ title: "Not changed", description: e.message, variant: "destructive" }); } }} data-testid="agp-maker-checker" /><span className="text-foreground">Maker-checker</span></label>;
}

function PolicyEditor({ p, data, opts, onClose, onDone }: { p: any; data: any; opts: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast(); const [busy, setBusy] = useState(false);
  const [f, setF] = useState<any>({ name: p.name || "", description: p.description || "", settings: { ...(p.settings || {}) }, audience: p.audience || { all: true }, priority: p.priority ?? 100, validUntil: p.validUntil || "" });
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, settings: { ...x.settings, [k]: v } }));
  const un = (k: string) => setF((x: any) => { const s = { ...x.settings }; delete s[k]; return { ...x, settings: s }; });
  const a = f.audience; const setA = (k: string, v: any) => setF((x: any) => ({ ...x, audience: { ...x.audience, [k]: v } }));
  const web = f.settings.web || null;
  async function save() {
    setBusy(true);
    try {
      const body = { name: f.name, description: f.description, settings: f.settings, audience: a.all ? { all: true } : { departments: a.departments || [], roles: (a.roles || []).map(Number), users: (a.users || []).map(Number), agents: (a.agents || []).map(Number) }, priority: Number(f.priority), validUntil: f.validUntil || null };
      if (p.id) await apiFetch(`/agent-policies/${p.id}`, { method: "PATCH", headers: { "X-No-Confirm": "1" }, body: JSON.stringify(body) }); else await apiFetch("/agent-policies", { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify(body) });
      toast({ title: "Saved — submit it for approval to publish" }); onDone(); onClose();
    } catch (e: any) { toast({ title: "Not saved", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  const Row = ({ k, label, children }: { k: string; label: string; children: React.ReactNode }) => <div className="flex flex-wrap items-center gap-3 px-3 py-2.5" data-testid={`agp-set-${k}`}>
    <Switch checked={f.settings[k] !== undefined} onCheckedChange={v => v ? set(k, k === "screenLockMins" ? 10 : k === "usb" ? "readonly" : k === "rdp" ? "off" : k === "firewall" ? "on" : k === "web" ? { categories: [], block: [], allow: [] } : "off") : un(k)} />
    <div className="flex-1 min-w-[220px] text-sm">{label}<div className="text-[11px] text-muted-foreground">{f.settings[k] === undefined ? "Not managed by this policy" : "Managed"}</div></div>{f.settings[k] !== undefined && children}</div>;
  return <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="agp-editor">
    <DialogHeader><DialogTitle>{p.id ? `Edit ${p.code}` : "New device policy"}</DialogTitle><DialogDescription>Only the switched-on settings are managed by this policy. Changes go live after approval.</DialogDescription></DialogHeader>
    <div className="grid gap-3">
      <div className="grid sm:grid-cols-3 gap-3"><div className="sm:col-span-2 space-y-1"><div className="text-xs font-medium">Name *</div><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Standard laptop, Dealing room" data-testid="agp-name" /></div>
        <div className="space-y-1"><div className="text-xs font-medium">Priority (1 = strongest)</div><Input type="number" min={1} max={999} value={f.priority} onChange={e => setF({ ...f, priority: e.target.value })} /></div></div>
      <div className="space-y-1"><div className="text-xs font-medium">Description</div><Input value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></div>
      <div className="rounded-lg border"><div className="px-3 py-2 text-xs font-semibold border-b">Settings</div><div className="divide-y">
        <Row k="screenLockMins" label="Lock the screen after inactivity"><Input type="number" className="w-20 h-8" value={f.settings.screenLockMins ?? ""} onChange={e => set("screenLockMins", Number(e.target.value))} /><span className="text-xs text-muted-foreground">minutes</span></Row>
        <Row k="usb" label="USB storage (pen drives, external disks)"><select className="h-8 rounded-md border bg-background px-2 text-sm" value={f.settings.usb} onChange={e => set("usb", e.target.value)} data-testid="agp-usb"><option value="readonly">Read only (no copying to USB)</option><option value="block">Blocked</option><option value="allow">Allowed</option></select></Row>
        <Row k="rdp" label="Remote Desktop into this computer"><select className="h-8 rounded-md border bg-background px-2 text-sm" value={f.settings.rdp} onChange={e => set("rdp", e.target.value)}><option value="off">Off</option><option value="allow">Allowed</option></select></Row>
        <Row k="guest" label="Windows Guest account disabled"><span className="text-xs">Disabled</span></Row>
        <Row k="autorun" label="Autorun for USB / CD off"><span className="text-xs">Off</span></Row>
        <Row k="firewall" label="Windows Firewall on for all networks"><span className="text-xs">On</span></Row>
        <Row k="web" label="Website control (Chrome, Edge, Firefox)"><span className="text-xs text-muted-foreground">see below</span></Row>
        {web && <div className="px-3 py-3 space-y-2 bg-muted/30">
          <div className="text-xs font-medium">Block these categories</div>
          <div className="flex flex-wrap gap-1.5">{(data?.categories || []).map((c: any) => { const on = web.categories.includes(c.key); return <button key={c.key} type="button" onClick={() => set("web", { ...web, categories: on ? web.categories.filter((x: string) => x !== c.key) : [...web.categories, c.key] })} title={c.domains.join(", ")}
            className={cn("rounded-full border px-2.5 py-1 text-xs", on ? "border-red-500 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300 font-semibold" : "text-muted-foreground hover:bg-muted")} data-testid={`agp-cat-${c.key}`}>{c.label} ({c.count})</button>; })}</div>
          <div className="grid sm:grid-cols-2 gap-2"><div className="space-y-1"><div className="text-xs font-medium">Also block (one per line)</div><Textarea rows={3} placeholder={"example.com\nbadsite.in"} value={(web.block || []).join("\n")} onChange={e => set("web", { ...web, block: e.target.value.split(/\n/) })} data-testid="agp-block" /></div>
            <div className="space-y-1"><div className="text-xs font-medium">Always allow (wins over blocks)</div><Textarea rows={3} placeholder={"linkedin.com"} value={(web.allow || []).join("\n")} onChange={e => set("web", { ...web, allow: e.target.value.split(/\n/) })} /></div></div>
          <div className="text-[11px] text-muted-foreground">Blocking a site blocks its sub-domains too. Categories are starter lists of the main sites; full category coverage in every app needs DNS filtering (planned).</div>
        </div>}
      </div></div>
      <div className="rounded-lg border p-3 space-y-2"><div className="text-xs font-semibold">Applies to</div>
        <div className="flex gap-4 text-sm"><label className="flex items-center gap-2"><input type="radio" checked={!!a.all} onChange={() => setF({ ...f, audience: { all: true } })} />Everyone (all computers)</label><label className="flex items-center gap-2"><input type="radio" checked={!a.all} onChange={() => setF({ ...f, audience: { all: false, departments: [], roles: [], users: [], agents: [] } })} data-testid="agp-custom" />Chosen people / devices</label></div>
        {!a.all && <div className="pl-6 grid sm:grid-cols-2 gap-2">
          <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Departments</div><SearchMulti options={opts?.departments || []} value={a.departments || []} onChange={v => setA("departments", v)} placeholder="Add department…" /></div>
          <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Roles</div><SearchMulti options={opts?.roles || []} value={(a.roles || []).map(String)} onChange={v => setA("roles", v)} placeholder="Add role…" /></div>
          <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Employees (their computers)</div><SearchMulti options={opts?.people || []} value={(a.users || []).map(String)} onChange={v => setA("users", v)} placeholder="Add employee…" testId="agp-users" /></div>
          <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Specific devices</div><SearchMulti options={opts?.devices || []} value={(a.agents || []).map(String)} onChange={v => setA("agents", v)} placeholder="Add computer…" /></div>
        </div>}
        <div className="text-[11px] text-muted-foreground">Desktops and laptops only. A server gets a policy only when it is picked under Specific devices.</div>
        <div className="flex items-center gap-2 text-sm"><span className="text-xs text-muted-foreground">Valid until (optional — for temporary exceptions)</span><Input type="date" className="w-40 h-8" min={istDay()} value={f.validUntil ? String(f.validUntil).slice(0, 10) : ""} onChange={e => setF({ ...f, validUntil: e.target.value })} /></div>
      </div>
      <div className="flex gap-2"><Button onClick={save} disabled={busy} data-testid="agp-save">{busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}Save</Button><Button variant="outline" onClick={onClose}>Cancel</Button></div>
    </div>
  </DialogContent></Dialog>;
}

function PolicyView({ p, data, opts, onClose }: { p: any; data: any; opts: any; onClose: () => void }) {
  const { data: d } = useQuery<any>({ queryKey: ["agent-policy-devices", p.id], queryFn: () => apiFetch(`/agent-policies/${p.id}/devices`) });
  const ref = useRef<HTMLDivElement>(null); const devs: any[] = d?.devices || [];
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="agp-view">
    <DialogHeader><DialogTitle>{p.name} <span className="text-sm font-normal text-muted-foreground">{p.code} · {p.status}{p.version ? ` · v${p.version}` : ""}</span></DialogTitle><DialogDescription>{audText((p.published || p.draft)?.audience, opts)}</DialogDescription></DialogHeader>
    <div className="flex justify-end gap-2"><PdfButton target={ref} name={`${p.code}_devices`} title={`Device policy ${p.code} — ${p.name}`} label="PDF" />
      <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(devs.map(x => ({ ...x, lastSeenAt: x.lastSeenAt ? fmtDateTime(x.lastSeenAt) : "", appliedAt: x.appliedAt ? fmtDateTime(x.appliedAt) : "", wins: x.wins.join(" "), overridden: x.overridden.map((o: any) => `${o.key} by ${o.by}`).join("; "), results: JSON.stringify(x.results || {}) })), [["Computer", "hostname"], ["Employee", "employee"], ["Code", "employeeCode"], ["Agent", "agentVersion"], ["State", "state"], ["Applied at", "appliedAt"], ["Settings from this policy", "wins"], ["Overridden", "overridden"], ["Results", "results"], ["Last report", "lastSeenAt"]], `${p.code}_devices`)}><Download className="w-4 h-4" />CSV</Button></div>
    <div ref={ref} className="space-y-3 bg-background p-1">
      <div className="text-sm">{p.summary}</div>
      <div className="grid grid-cols-3 gap-2 text-sm">{[["Devices", devs.length], ["Applied", devs.filter(x => x.state === "Applied").length], ["Failed", devs.filter(x => x.state === "Failed").length]].map(([l, v]) => <div key={l as string} className="rounded-md border p-2"><div className="text-[11px] text-muted-foreground">{l}</div><div className="text-lg font-bold">{v}</div></div>)}</div>
      <div className="rounded-lg border overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Computer</th><th className="p-2">Employee</th><th className="p-2">State</th><th className="p-2">From this policy</th><th className="p-2">Details</th></tr></thead>
        <tbody>{devs.map(x => <tr key={x.id} className="border-b last:border-0 align-top"><td className="p-2 font-medium">{x.hostname}<div className="text-muted-foreground font-normal">agent {x.agentVersion || "—"}{x.oldAgent ? " — updates to 1.5.0 at its next report" : ""}</div></td><td className="p-2">{x.employee || "—"}</td>
          <td className={cn("p-2 whitespace-nowrap", DS[x.state || "Pending"])}>{x.state || "Pending"}{x.appliedAt && <div className="text-muted-foreground font-normal">{fmtDateTime(x.appliedAt)}</div>}</td>
          <td className="p-2">{x.wins.map((k: string) => LBL[k] || k).join(", ") || "—"}{x.overridden.length > 0 && <div className="text-muted-foreground">overridden: {x.overridden.map((o: any) => `${LBL[o.key] || o.key} by ${o.by}`).join(", ")}</div>}</td>
          <td className="p-2">{Object.entries(x.results || {}).filter(([, v]) => String(v) !== "ok").map(([k, v]) => <div key={k} className="text-red-600">{k}: {String(v)}</div>)}</td></tr>)}
          {!devs.length && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">No devices reached.</td></tr>}</tbody></table></div>
      {(d?.versions || []).length > 0 && <div><div className="text-xs font-semibold mb-1">Versions</div><div className="rounded-md border divide-y text-xs">{d.versions.map((v: any) => <div key={v.version} className="px-2.5 py-1.5"><b>v{v.version}</b> · {fmtDateTime(v.publishedAt)} · submitted by {String(v.submittedBy || "—").replace(/ <.*>$/, "")} · approved by {String(v.approvedBy || "—").replace(/ <.*>$/, "")}<div className="text-muted-foreground">{v.summary}</div></div>)}</div></div>}
    </div>
  </DialogContent></Dialog>;
}

/* ─── Website Control ─── */
export function AgentWeb() {
  const { data } = useQuery<any>({ queryKey: ["agent-policies"], queryFn: () => apiFetch("/agent-policies") });
  const [q, setQ] = useState(""); const ps: any[] = (data?.policies || []).filter((p: any) => p.published?.settings?.web);
  const cats: any[] = data?.categories || [];
  return <div className="space-y-4 max-w-6xl" data-testid="agent-web">
    <Head icon={Globe} title="Website Control" sub="Which websites are blocked or always allowed, by which device policy. Set the rules inside a Device Policy (Website control). Enforced in Chrome, Edge and Firefox by the agent." />
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-3">Policy</th><th className="p-3">Blocked categories</th><th className="p-3">Also blocked</th><th className="p-3">Always allowed</th><th className="p-3">Devices</th></tr></thead>
      <tbody>{ps.map(p => { const w = p.published.settings.web; return <tr key={p.id} className="border-b last:border-0 align-top"><td className="p-3 font-medium">{p.name}<div className="text-xs text-muted-foreground">{p.code}</div></td>
        <td className="p-3 text-xs">{w.categories.map((k: string) => cats.find(c => c.key === k)?.label || k).join(", ") || "—"}</td><td className="p-3 text-xs">{(w.block || []).join(", ") || "—"}</td><td className="p-3 text-xs">{(w.allow || []).join(", ") || "—"}</td><td className="p-3 text-xs">{p.devices}</td></tr>; })}
        {!ps.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No published policy controls websites yet — add “Website control” to a Device Policy.</td></tr>}</tbody></table></CardContent></Card>
    <Card><CardContent className="p-4 space-y-2"><div className="flex items-center justify-between gap-2"><div className="text-sm font-semibold">Categories</div><div className="relative w-64"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Find a website…" value={q} onChange={e => setQ(e.target.value)} /></div></div>
      <div className="grid md:grid-cols-2 gap-2">{cats.filter(c => !q.trim() || c.domains.some((d: string) => d.includes(q.trim().toLowerCase())) || c.label.toLowerCase().includes(q.trim().toLowerCase())).map(c =>
        <div key={c.key} className="rounded-md border p-2.5"><div className="text-sm font-medium">{c.label} <span className="text-xs text-muted-foreground">({c.count})</span></div><div className="text-[11px] text-muted-foreground mt-0.5">{c.domains.map((d: string) => <span key={d} className={cn("mr-1.5", q.trim() && d.includes(q.trim().toLowerCase()) && "text-foreground font-semibold")}>{d}</span>)}</div></div>)}</div>
      <div className="text-[11px] text-muted-foreground">Starter lists of the main sites. Full category coverage in every app (and logs of blocked visits) comes with DNS filtering.</div></CardContent></Card>
  </div>;
}

/* ─── Policy status per device ─── */
export function AgentStatus() {
  const { data, isLoading } = useQuery<any>({ queryKey: ["agent-policy-status"], queryFn: () => apiFetch("/agent-policy-status"), refetchInterval: 30_000 });
  const [f, setF] = useState(""); const [q, setQ] = useState(""); const qq = q.trim().toLowerCase();
  const rows: any[] = (data?.rows || []).filter((r: any) => (!f || (r.state || "Pending") === f) && (!qq || [r.hostname, r.employee, r.employeeCode].some(x => String(x || "").toLowerCase().includes(qq))));
  const ref = useRef<HTMLDivElement>(null);
  const val = (k: string, v: any) => k === "web" ? `${(v.categories || []).length} categories, ${(v.block || []).length} sites` : k === "screenLockMins" ? `${v} min` : String(v);
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="agent-status">
    <Head icon={Monitor} title="Policy Status" sub="What each computer should have, which policy each setting comes from, and what the agent reported." right={<div className="flex gap-2"><PdfButton target={ref} name="Policy_status" title="NIYTRI Agent — policy status" label="PDF" />
      <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl((data?.rows || []).map((r: any) => ({ ...r, state: r.state || "Pending", settings: Object.entries(r.desired || {}).map(([k, v]) => `${k}=${val(k, v)} (${(r.sources || {})[k]?.code || ""})`).join("; "), errors: Object.entries(r.results || {}).filter(([, v]) => String(v) !== "ok").map(([k, v]) => `${k}: ${v}`).join("; "), appliedAt: r.appliedAt ? fmtDateTime(r.appliedAt) : "" })), [["Computer", "hostname"], ["Employee", "employee"], ["Code", "employeeCode"], ["Agent", "agentVersion"], ["State", "state"], ["Settings (policy)", "settings"], ["Errors", "errors"], ["Applied at", "appliedAt"]], "Policy_status")}><Download className="w-4 h-4" />CSV</Button></div>} />
    <div className="flex flex-wrap items-center gap-1">{["", "Applied", "Pending", "Failed"].map(s => <button key={s} onClick={() => setF(s)} className={cn("rounded-full border px-3 py-1 text-xs", f === s ? "border-primary bg-primary/10 text-primary font-semibold" : "text-muted-foreground")}>{s || "All"} ({(data?.rows || []).filter((r: any) => !s || (r.state || "Pending") === s).length})</button>)}
      <div className="relative ml-auto w-72"><Search className="w-4 h-4 absolute left-2.5 top-2 text-muted-foreground" /><Input className="pl-8 h-8" placeholder="Employee, code or computer — what applies to them" value={q} onChange={e => setQ(e.target.value)} data-testid="ags-search" /></div></div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Computer</th><th className="p-2.5">Employee</th><th className="p-2.5">State</th><th className="p-2.5">Settings (from policy)</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.id} className="border-b last:border-0 align-top"><td className="p-2.5 font-medium">{r.hostname}<div className="text-xs text-muted-foreground font-normal">agent {r.agentVersion || "—"}</div></td><td className="p-2.5 text-xs">{r.employee || "—"}</td>
          <td className={cn("p-2.5 text-xs whitespace-nowrap", DS[r.state || "Pending"])}>{r.state || "Pending"}{r.appliedAt && <div className="text-muted-foreground font-normal">{r.state === "Pending" ? "last applied " : ""}{fmtDateTime(r.appliedAt)}</div>}</td>
          <td className="p-2.5 text-xs">{Object.entries(r.desired || {}).map(([k, v]) => <div key={k}>{LBL[k] || k}: <b>{val(k, v)}</b> <span className="text-muted-foreground">({(r.sources || {})[k]?.code})</span>{r.results?.[k] && String(r.results[k]) !== "ok" && <span className="text-red-600"> — {String(r.results[k])}{r.state === "Pending" ? " (last report)" : ""}</span>}</div>)}{!Object.keys(r.desired || {}).length && <span className="text-muted-foreground">No managed settings</span>}</td></tr>)}
      </tbody></table></CardContent></Card>
  </div>;
}

/* ─── Agent audit trail ─── */
export function AgentAudit() {
  const [from, setFrom] = useState(istDay(29)); const [to, setTo] = useState(istDay()); const [q, setQ] = useState("");
  const { data, isLoading } = useQuery<any>({ queryKey: ["agent-audit", from, to, q], queryFn: () => apiFetch(`/agent-audit?${new URLSearchParams({ from, to, q })}`) });
  const rows: any[] = data?.rows || []; const ref = useRef<HTMLDivElement>(null);
  const AREA: Record<string, string> = { agent_policy: "Device policy", usb_request: "USB access", agent_push: "Notification to computers", device: "Device (agent report)", asset_agent: "Device / agent", asset_agent_code: "Installation key", asset_agent_alert: "Health item", agent_tracking: "Tracking rule", device_chat: "Device chat", setting: "Agent settings / data collection" };
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="agent-audit">
    <Head icon={ScrollText} title="Agent Audit Trail" sub="Every device policy change and approval, push, key, install / uninstall, setting and data-collection change. Read-only." right={<div className="flex gap-2"><PdfButton target={ref} name="Agent_audit_trail" title="NIYTRI Agent — audit trail" subtitle={`${fmtDate(from)} to ${fmtDate(to)}`} label="PDF" />
      <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(rows.map(r => ({ ...r, at: fmtDateTime(r.at), area: AREA[r.area] || r.area })), [["When", "at"], ["Area", "area"], ["Action", "action"], ["By", "by"], ["Details", "summary"]], "Agent_audit_trail")}><Download className="w-4 h-4" />CSV</Button></div>} />
    <div className="flex flex-wrap gap-2 items-center"><Input type="date" className="w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /><span className="text-xs text-muted-foreground">to</span><Input type="date" className="w-40" value={to} min={from} max={istDay()} onChange={e => setTo(e.target.value)} />
      <div className="relative flex-1 min-w-[220px]"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} /></div></div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">When</th><th className="p-2.5">Area</th><th className="p-2.5">Action</th><th className="p-2.5">By</th><th className="p-2.5">Details</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.id} className="border-b last:border-0 align-top"><td className="p-2.5 text-xs whitespace-nowrap">{fmtDateTime(r.at)}</td><td className="p-2.5 text-xs">{AREA[r.area] || r.area}</td><td className="p-2.5 text-xs">{String(r.action).replace(/_/g, " ")}</td><td className="p-2.5 text-xs whitespace-nowrap">{String(r.by || "").replace(/ <.*>$/, "")}</td><td className="p-2.5 text-xs">{r.summary}</td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">Nothing in this period.</td></tr>}</tbody></table></CardContent></Card>
  </div>;
}

/* ─── 2.38 Compliance report by role ─── */
const RS: Record<string, string> = { Compliant: "text-emerald-700", Failed: "text-red-600 font-semibold", Pending: "text-amber-700", "Not reported": "text-slate-500", "Partly reported": "text-amber-700", "No policy": "text-slate-500" };
export function AgentReport() {
  const { data, isLoading } = useQuery<any>({ queryKey: ["agent-policy-report"], queryFn: () => apiFetch("/agent-policy-report") });
  const [role, setRole] = useState(""); const [st, setSt] = useState(""); const [q, setQ] = useState(""); const [page, setPage] = useState(1); const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null); const qq = q.trim().toLowerCase();
  const rows0: any[] = (data?.rows || []).filter((r: any) => (!role || (role === "(no role)" ? !r.roles.length : r.roles.includes(role))) && (!st || r.status === st)
    && (!qq || [r.employee, r.employeeCode, r.hostname, r.department, ...r.policies.map((p: any) => `${p.code} ${p.name}`)].some(x => String(x || "").toLowerCase().includes(qq))));
  const PAGE = 15; const pages = Math.max(1, Math.ceil(rows0.length / PAGE)); const pg = Math.min(page, pages); const rows = rows0.slice((pg - 1) * PAGE, pg * PAGE);
  const sum: any[] = data?.summary || []; const all: any[] = data?.rows || [];
  const csv = () => csvDl(rows0.flatMap((r: any) => (r.settings.length ? r.settings : [{ label: "—", required: "No device policy applies", from: "", status: r.status, detail: "" }]).map((s: any) => ({
    employee: r.employee || "(no employee)", code: r.employeeCode, department: r.department, roles: r.roles.join(", "), computer: r.hostname, agent: r.agentVersion, policies: r.policies.map((p: any) => p.code).join(" "),
    device: r.status, setting: s.label, required: s.required, from: `${s.from} ${s.fromName || ""}`.trim(), status: s.status, detail: s.detail, last: r.lastSeenAt ? fmtDateTime(r.lastSeenAt) : "" }))),
    [["Employee", "employee"], ["Code", "code"], ["Department", "department"], ["Roles", "roles"], ["Computer", "computer"], ["Agent", "agent"], ["Policies applied", "policies"], ["Device status", "device"], ["Setting", "setting"], ["Required", "required"], ["From policy", "from"], ["Status", "status"], ["Details", "detail"], ["Last report", "last"]], "Device_policy_compliance");
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="agent-report">
    <Head icon={FileBarChart} title="Compliance Report" sub="By role: which device policies apply to each person's computer, what each policy requires, what the computer has applied, and what is missing."
      right={<div className="flex gap-2"><PdfButton target={ref} name="Device_policy_compliance" title="NIYTRI Agent — device policy compliance by role" subtitle={data?.at ? `As of ${fmtDateTime(data.at)}` : ""} label="PDF" /><Button size="sm" variant="outline" className="gap-1" onClick={csv} data-testid="rep-csv"><Download className="w-4 h-4" />CSV (every setting)</Button></div>} />
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">{[["Computers", all.length, ""], ["Compliant", all.filter(r => r.status === "Compliant").length, "Compliant"], ["Failed", all.filter(r => r.status === "Failed").length, "Failed"], ["Pending / not reported", all.filter(r => ["Pending", "Not reported", "Partly reported"].includes(r.status)).length, "Pending"], ["No policy", all.filter(r => r.status === "No policy").length, "No policy"]].map(([l, v, k]) =>
      <button key={l as string} onClick={() => { setSt(st === k ? "" : k as string); setPage(1); }} className={cn("rounded-md border p-2.5 text-left", st === k && k && "border-primary bg-primary/5")}><div className="text-[11px] text-muted-foreground">{l}</div><div className={cn("text-xl font-bold", RS[k as string])}>{v}</div></button>)}</div>
    <Card><CardContent className="p-0 overflow-x-auto"><div className="px-3 pt-3 text-sm font-semibold">By role</div><table className="w-full text-sm" data-testid="rep-roles">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Role</th><th className="p-2.5">People</th><th className="p-2.5">Computers</th><th className="p-2.5">Compliant</th><th className="p-2.5">Not fully</th><th className="p-2.5">Policies applied</th><th className="p-2.5">Most missing</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {sum.map(g => <tr key={g.role} className={cn("border-b last:border-0 align-top cursor-pointer hover:bg-muted/40", role === g.role && "bg-primary/5")} onClick={() => { setRole(role === g.role ? "" : g.role); setPage(1); }}>
          <td className="p-2.5 font-medium">{g.role}</td><td className="p-2.5">{g.employees}</td><td className="p-2.5">{g.devices}</td>
          <td className="p-2.5"><b className={g.pct === 100 ? "text-emerald-700" : g.pct >= 70 ? "text-amber-700" : "text-red-600"}>{g.pct}%</b> <span className="text-xs text-muted-foreground">({g.compliant})</span></td>
          <td className="p-2.5 text-xs">{g.partial ? `${g.partial} failed / pending` : ""}{g.notReported ? `${g.partial ? " · " : ""}${g.notReported} not reported` : ""}{g.noPolicy ? ` · ${g.noPolicy} no policy` : ""}{!g.partial && !g.notReported && !g.noPolicy ? "—" : ""}</td>
          <td className="p-2.5 text-xs">{g.policies.join(", ") || "—"}</td><td className="p-2.5 text-xs">{g.missing.slice(0, 4).join(", ") || "—"}</td></tr>)}</tbody></table></CardContent></Card>
    <div className="flex flex-wrap items-center gap-2"><div className="relative w-72"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Employee, code, computer, department, policy…" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} data-testid="rep-search" /></div>
      {role && <span className="text-xs rounded-full border px-2.5 py-1">Role: <b>{role}</b> <button className="ml-1 text-muted-foreground" onClick={() => setRole("")}>✕</button></span>}
      {st && <span className="text-xs rounded-full border px-2.5 py-1">Status: <b>{st}</b> <button className="ml-1 text-muted-foreground" onClick={() => setSt("")}>✕</button></span>}</div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm" data-testid="rep-rows">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Employee</th><th className="p-2.5">Computer</th><th className="p-2.5">Policies applied</th><th className="p-2.5">Status</th><th className="p-2.5">Missing / not compliant</th></tr></thead>
      <tbody>{rows.map(r => <React.Fragment key={r.agentId}><tr className="border-b align-top cursor-pointer hover:bg-muted/40" onClick={() => setOpen(open === r.agentId ? null : r.agentId)}>
        <td className="p-2.5">{r.employee || <span className="text-muted-foreground">(no employee)</span>}<div className="text-xs text-muted-foreground">{[r.employeeCode, r.department, r.roles.join(", ")].filter(Boolean).join(" · ")}</div></td>
        <td className="p-2.5 text-xs">{r.hostname}<div className="text-muted-foreground">agent {r.agentVersion || "—"}</div></td>
        <td className="p-2.5 text-xs">{r.policies.map((p: any) => `${p.code} ${p.name}`).join(", ") || "—"}</td>
        <td className={cn("p-2.5 text-xs whitespace-nowrap", RS[r.status])}>{r.status}<div className="text-muted-foreground font-normal">{r.compliant}/{r.total} settings</div></td>
        <td className="p-2.5 text-xs">{r.missing.join(", ") || "—"}</td></tr>
        {open === r.agentId && <tr className="border-b bg-muted/30"><td colSpan={5} className="p-2.5"><table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th className="p-1">Setting</th><th className="p-1">Required</th><th className="p-1">From policy</th><th className="p-1">On the computer</th></tr></thead>
          <tbody>{r.settings.map((s: any) => <tr key={s.key}><td className="p-1">{s.label}</td><td className="p-1 font-medium">{s.required}</td><td className="p-1">{s.from} {s.fromName}</td><td className={cn("p-1", RS[s.status])}>{s.status}{s.detail && <span className="text-muted-foreground font-normal"> — {s.detail}</span>}</td></tr>)}
            {!r.settings.length && <tr><td colSpan={4} className="p-1 text-muted-foreground">No published device policy applies to this computer.</td></tr>}</tbody></table></td></tr>}</React.Fragment>)}
        {!isLoading && !rows.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Nothing matches.</td></tr>}</tbody></table></CardContent></Card>
    <Pager page={pg} pages={pages} total={rows0.length} size={PAGE} onPage={setPage} />
  </div>;
}

/* ─── 2.38 Temporary USB access (IT) ─── */
const US: Record<string, string> = { Pending: "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300", Approved: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300", Rejected: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300", Revoked: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300", Expired: "bg-muted text-muted-foreground", Cancelled: "bg-muted text-muted-foreground" };
const usbState = (r: any) => r.status === "Approved" ? (new Date(r.startsAt).getTime() > Date.now() ? "Approved — starts later" : "Active now") : r.status;
const dur = (m: number) => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
export const USB_MINUTES = [15, 30, 60, 90, 120, 180];
function UsbForm({ devices, onSubmit, busy, direct }: { devices: any[]; onSubmit: (b: any) => void; busy: boolean; direct?: boolean }) {
  const [f, setF] = useState<any>({ agentId: devices.length === 1 ? String(devices[0].value ?? devices[0].id) : "", minutes: 60, mode: "allow", when: "now", startAt: "", reason: "" });
  return <div className="grid gap-2 text-sm" data-testid="usb-form">
    <div className="grid sm:grid-cols-2 gap-2">
      <div className="space-y-1"><div className="text-xs font-medium">Computer</div>{direct ? <SearchSelect options={devices} value={f.agentId} onChange={v => setF({ ...f, agentId: v })} placeholder="Choose computer…" testId="usb-device" />
        : <select className="h-9 w-full rounded-md border bg-background px-2" value={f.agentId} onChange={e => setF({ ...f, agentId: e.target.value })} data-testid="usb-device"><option value="">Choose…</option>{devices.map((d: any) => <option key={d.id} value={d.id}>{d.hostname}</option>)}</select>}</div>
      <div className="space-y-1"><div className="text-xs font-medium">USB access</div><select className="h-9 w-full rounded-md border bg-background px-2" value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })} data-testid="usb-mode"><option value="allow">Read and copy files</option><option value="readonly">Read only (open files from USB)</option></select></div>
      <div className="space-y-1"><div className="text-xs font-medium">For how long (max 3 hours)</div><select className="h-9 w-full rounded-md border bg-background px-2" value={f.minutes} onChange={e => setF({ ...f, minutes: Number(e.target.value) })} data-testid="usb-minutes">{USB_MINUTES.map(m => <option key={m} value={m}>{dur(m)}</option>)}</select></div>
      <div className="space-y-1"><div className="text-xs font-medium">From</div><div className="flex gap-2"><select className="h-9 rounded-md border bg-background px-2" value={f.when} onChange={e => setF({ ...f, when: e.target.value })} data-testid="usb-when"><option value="now">{direct ? "Now" : "As soon as approved"}</option><option value="later">A chosen time</option></select>
        {f.when === "later" && <Input type="datetime-local" className="h-9" value={f.startAt} onChange={e => setF({ ...f, startAt: e.target.value })} data-testid="usb-start" />}</div></div>
    </div>
    <div className="space-y-1"><div className="text-xs font-medium">Why is USB needed? *</div><Textarea rows={2} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="e.g. copy signed KYC scans from the branch scanner pen drive" data-testid="usb-reason" /></div>
    <div className="text-[11px] text-muted-foreground">USB switches off by itself when the window ends, even if the computer is offline. Every request and decision is in the audit trail.</div>
    <div><Button disabled={busy || !f.agentId || f.reason.trim().length < 10 || (f.when === "later" && !f.startAt)} onClick={() => onSubmit({ agentId: Number(f.agentId), minutes: f.minutes, mode: f.mode, reason: f.reason, startAt: f.when === "later" && f.startAt ? new Date(f.startAt).toISOString() : null })} data-testid="usb-submit">{busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}{direct ? "Grant USB access" : "Send request"}</Button></div>
  </div>;
}
export function AgentUsb() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data, isLoading } = useQuery<any>({ queryKey: ["usb-requests"], queryFn: () => apiFetch("/usb-requests"), refetchInterval: 30_000 });
  const [tab, setTab] = useState("Pending"); const [q, setQ] = useState(""); const [page, setPage] = useState(1); const [grant, setGrant] = useState(false); const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ["usb-requests"] });
  const all: any[] = data?.rows || []; const qq = q.trim().toLowerCase();
  const inTab = (r: any) => tab === "Pending" ? r.status === "Pending" : tab === "Active" ? r.status === "Approved" : !["Pending", "Approved"].includes(r.status);
  const rows0 = all.filter(r => inTab(r) && (!qq || [r.code, r.employee, r.employeeCode, r.hostname, r.reason, r.requestedBy].some(x => String(x || "").toLowerCase().includes(qq))));
  const PAGE = 15; const pages = Math.max(1, Math.ceil(rows0.length / PAGE)); const pg = Math.min(page, pages); const rows = rows0.slice((pg - 1) * PAGE, pg * PAGE);
  async function act(r: any, action: string) {
    let body: any = {};
    if (action !== "approve") { const n = await reasonDialog(action === "reject" ? `Not approve ${r.code}?` : `End USB access ${r.code} now?`, { title: action === "reject" ? "Not approve" : "Revoke USB access", confirmText: action === "reject" ? "Not approve" : "Revoke now", destructive: true, label: "Reason (the employee sees it)", minLength: 5 }); if (!n) return; body.note = n; }
    try { await apiFetch(`/usb-requests/${r.id}/${action}`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify(body) }); toast({ title: action === "approve" ? `${r.code} approved` : action === "reject" ? `${r.code} not approved` : `${r.code} revoked` }); reload(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Not done", description: e.message, variant: "destructive" }); }
  }
  async function doGrant(b: any) { setBusy(true); try { const r = await apiFetch<any>("/usb-requests/grant", { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify(b) }); toast({ title: `${r.code}: USB granted until ${fmtDateTime(r.endsAt)}` }); setGrant(false); setTab("Active"); reload(); } catch (e: any) { toast({ title: "Not granted", description: e.message, variant: "destructive" }); } finally { setBusy(false); } }
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="agent-usb">
    <Head icon={Usb} title="Temporary USB Access" sub="Employees ask for USB on their own computer for up to 3 hours with a reason; the Agent Admin / Super Admin approves (never their own). USB switches back to the device policy automatically when the window ends."
      right={<div className="flex gap-2">{data?.canApprove && <Button className="gap-2" onClick={() => setGrant(true)} data-testid="usb-grant"><Plus className="w-4 h-4" />Grant directly</Button>}<PdfButton target={ref} name="USB_access" title="NIYTRI Agent — temporary USB access" label="PDF" />
        <Button size="sm" variant="outline" className="gap-1" onClick={() => csvDl(all.map(r => ({ ...r, state: usbState(r), mode: r.mode === "allow" ? "Read and copy" : "Read only", requestedBy: String(r.requestedBy || "").replace(/ <.*>$/, ""), decidedBy: String(r.decidedBy || "").replace(/ <.*>$/, ""), createdAt: fmtDateTime(r.createdAt), startsAt: r.startsAt ? fmtDateTime(r.startsAt) : "", endsAt: r.endsAt ? fmtDateTime(r.endsAt) : "", decidedAt: r.decidedAt ? fmtDateTime(r.decidedAt) : "" })),
          [["Request", "code"], ["Employee", "employee"], ["Code", "employeeCode"], ["Computer", "hostname"], ["Access", "mode"], ["Minutes", "minutes"], ["Reason", "reason"], ["Requested by", "requestedBy"], ["Requested at", "createdAt"], ["Status", "state"], ["Decided by", "decidedBy"], ["Decided at", "decidedAt"], ["Note", "decisionNote"], ["From", "startsAt"], ["To", "endsAt"], ["Ended by", "endedBy"]], "USB_access")}><Download className="w-4 h-4" />CSV</Button></div>} />
    <div className="flex flex-wrap items-center gap-2"><div className="flex gap-1">{[["Pending", "Waiting for approval"], ["Active", "Approved / active"], ["History", "History"]].map(([k, l]) => <button key={k} onClick={() => { setTab(k); setPage(1); }} className={cn("rounded-full border px-3 py-1 text-xs", tab === k ? "border-primary bg-primary/10 text-primary font-semibold" : "text-muted-foreground")} data-testid={`usb-tab-${k}`}>{l} ({all.filter(r => k === "Pending" ? r.status === "Pending" : k === "Active" ? r.status === "Approved" : !["Pending", "Approved"].includes(r.status)).length})</button>)}</div>
      <div className="relative ml-auto w-72"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Request, employee, computer, reason…" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} /></div></div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Request</th><th className="p-2.5">Employee / computer</th><th className="p-2.5">Access & window</th><th className="p-2.5">Reason</th><th className="p-2.5">Status</th><th className="p-2.5 text-right">Actions</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.id} className="border-b last:border-0 align-top" data-testid={`usb-row-${r.code}`}>
          <td className="p-2.5 font-medium whitespace-nowrap">{r.code}<div className="text-xs text-muted-foreground font-normal">{fmtDateTime(r.createdAt)}</div>{r.direct && <div className="text-[11px] text-blue-700">Granted directly</div>}</td>
          <td className="p-2.5 text-xs">{r.employee || "—"}{r.employeeCode ? ` (${r.employeeCode})` : ""}<div className="text-muted-foreground">{r.hostname}{r.department ? ` · ${r.department}` : ""}</div></td>
          <td className="p-2.5 text-xs">{r.mode === "allow" ? "Read and copy" : "Read only"} · {dur(r.minutes)}<div className="text-muted-foreground">{r.startsAt ? `${fmtDateTime(r.startsAt)} – ${fmtDateTime(r.endsAt)}` : r.wantStart ? `from ${fmtDateTime(r.wantStart)}` : "as soon as approved"}</div></td>
          <td className="p-2.5 text-xs max-w-[260px]">{r.reason}<div className="text-muted-foreground">by {String(r.requestedBy || "").replace(/ <.*>$/, "")}</div></td>
          <td className="p-2.5 text-xs"><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", US[r.status])}>{usbState(r)}</span>{r.decidedBy && <div className="text-muted-foreground mt-1">{String(r.decidedBy).replace(/ <.*>$/, "")}{r.decisionNote ? ` — ${r.decisionNote}` : ""}</div>}{r.endedBy && <div className="text-muted-foreground">ended: {String(r.endedBy).replace(/ <.*>$/, "")}</div>}</td>
          <td className="p-2.5"><div className="flex flex-wrap justify-end gap-1">
            {data.canApprove && r.status === "Pending" && <><Button size="sm" className="gap-1" disabled={r.requestedById === data.me || r.employeeId === data.me} title={r.requestedById === data.me ? "Someone else must approve your own request" : ""} onClick={() => act(r, "approve")} data-testid={`usb-approve-${r.code}`}><CheckCircle2 className="w-3.5 h-3.5" />Approve</Button><Button size="sm" variant="outline" onClick={() => act(r, "reject")} data-testid={`usb-reject-${r.code}`}>Not approve</Button></>}
            {data.canApprove && r.status === "Approved" && <Button size="sm" variant="outline" className="text-red-600 gap-1" onClick={() => act(r, "revoke")} data-testid={`usb-revoke-${r.code}`}><XCircle className="w-3.5 h-3.5" />Revoke</Button>}
          </div></td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{tab === "Pending" ? "Nothing waiting for approval." : "Nothing here."}</td></tr>}</tbody></table></CardContent></Card>
    <Pager page={pg} pages={pages} total={rows0.length} size={PAGE} onPage={setPage} />
    {grant && <Dialog open onOpenChange={o => !o && !busy && setGrant(false)}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Grant temporary USB access</DialogTitle><DialogDescription>For a computer, up to 3 hours, with a reason. Recorded as granted directly by you.</DialogDescription></DialogHeader>
      <UsbForm devices={data?.devices || []} onSubmit={doGrant} busy={busy} direct /></DialogContent></Dialog>}
  </div>;
}

/* ─── 2.38 My Device: ask for temporary USB access ─── */
export function MyUsbAccess() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data } = useQuery<any>({ queryKey: ["my-usb-requests"], queryFn: () => apiFetch("/my-usb-requests"), refetchInterval: 60_000 });
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  if (!data?.devices?.length && !data?.rows?.length) return null;
  async function send(b: any) { setBusy(true); try { const r = await apiFetch<any>("/my-usb-requests", { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify(b) }); toast({ title: `${r.code} sent for approval` }); setOpen(false); qc.invalidateQueries({ queryKey: ["my-usb-requests"] }); } catch (e: any) { toast({ title: "Not sent", description: e.message, variant: "destructive" }); } finally { setBusy(false); } }
  async function cancel(r: any) { try { await apiFetch(`/my-usb-requests/${r.id}/cancel`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: "{}" }); toast({ title: r.status === "Pending" ? `${r.code} cancelled` : `${r.code} finished — USB back to normal` }); qc.invalidateQueries({ queryKey: ["my-usb-requests"] }); } catch (e: any) { toast({ title: "Not done", description: e.message, variant: "destructive" }); } }
  const rows: any[] = (data?.rows || []).slice(0, 5);
  return <Card data-testid="my-usb"><CardContent className="p-4 space-y-2">
    <div className="flex items-center gap-2"><Usb className="w-4 h-4 text-primary" /><div className="text-sm font-semibold">Temporary USB access</div>
      {!!data?.devices?.length && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setOpen(true)} data-testid="my-usb-new">Request USB access</Button>}</div>
    <div className="text-xs text-muted-foreground">USB storage follows company policy. If you need a pen drive for work, ask here for up to 3 hours; IT approves and it switches off by itself.</div>
    {rows.map(r => <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"><b>{r.code}</b><span>{r.hostname} · {r.mode === "allow" ? "read and copy" : "read only"} · {dur(r.minutes)}</span>
      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", US[r.status])}>{usbState(r)}</span>{r.startsAt && <span className="text-muted-foreground">{fmtDateTime(r.startsAt)} – {fmtDateTime(r.endsAt)}</span>}{r.decisionNote && <span className="text-muted-foreground">{r.decisionNote}</span>}
      {(r.status === "Pending" || r.status === "Approved") && <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => cancel(r)} data-testid={`my-usb-cancel-${r.code}`}>{r.status === "Pending" ? "Cancel" : "Finish now"}</Button>}</div>)}
    {open && <Dialog open onOpenChange={o => !o && !busy && setOpen(false)}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Request temporary USB access</DialogTitle><DialogDescription>Up to 3 hours on your own computer. IT approves; you get a notification.</DialogDescription></DialogHeader>
      <UsbForm devices={data.devices} onSubmit={send} busy={busy} /></DialogContent></Dialog>}
  </CardContent></Card>;
}

/* ─── 2.40 Push notifications to computers ─── */
const SEVC: Record<string, string> = { info: "bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300", warning: "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300", critical: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300" };
export function AgentNotify() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data, isLoading } = useQuery<any>({ queryKey: ["agent-push"], queryFn: () => apiFetch("/agent-push"), refetchInterval: 30_000 });
  const { data: opts } = useQuery<any>({ queryKey: ["agent-policy-options"], queryFn: () => apiFetch("/agent-policy-options") });
  const [f, setF] = useState<any>({ title: "", body: "", link: "", severity: "info", hours: 24, audience: { all: true } });
  const [busy, setBusy] = useState(false); const [q, setQ] = useState(""); const [page, setPage] = useState(1); const [open, setOpen] = useState<any>(null);
  const a = f.audience; const setA = (k: string, v: any) => setF((x: any) => ({ ...x, audience: { ...x.audience, [k]: v } }));
  const all: any[] = data?.rows || []; const qq = q.trim().toLowerCase();
  const rows0 = all.filter(r => !qq || [r.batch, r.title, r.body, r.by, r.source].some(x => String(x || "").toLowerCase().includes(qq)));
  const PAGE = 15; const pages = Math.max(1, Math.ceil(rows0.length / PAGE)); const pg = Math.min(page, pages); const rows = rows0.slice((pg - 1) * PAGE, pg * PAGE);
  async function send() {
    setBusy(true);
    try { const r = await apiFetch<any>("/agent-push", { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ ...f, audience: a.all ? { all: true } : { departments: a.departments || [], roles: (a.roles || []).map(Number), users: (a.users || []).map(Number), agents: (a.agents || []).map(Number) } }) });
      toast({ title: `${r.batch} sent to ${r.computers} computer(s)`, description: "Shown on each computer at its next online signal." }); setF({ ...f, title: "", body: "", link: "" }); qc.invalidateQueries({ queryKey: ["agent-push"] }); }
    catch (e: any) { toast({ title: "Not sent", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  return <div className="space-y-3 max-w-7xl" data-testid="agent-notify">
    <Head icon={Send} title="Notifications to Computers" sub="Send a Windows notification through the NIYTRI agent — to everyone or chosen departments, roles, employees or computers. It appears from the NIYTRI tray within about a minute (agent 1.6+); clicking it opens the link." />
    {data?.devices && <div className="text-xs text-muted-foreground">{data.devices.ready} of {data.devices.active} active computers can show notifications (agent 1.6+; the rest update themselves). Messages wait up to the chosen hours for computers that are off.</div>}
    {data?.canSend && <Card><CardContent className="p-4 grid gap-3" data-testid="push-form">
      <div className="grid sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 space-y-1"><div className="text-xs font-medium">Title * <span className="text-muted-foreground">({f.title.length}/63)</span></div><Input maxLength={63} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Restart today for the security update" data-testid="push-title" /></div>
        <div className="space-y-1"><div className="text-xs font-medium">Type</div><select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })} data-testid="push-sev"><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
      </div>
      <div className="space-y-1"><div className="text-xs font-medium">Message * <span className="text-muted-foreground">({f.body.length}/250)</span></div><Textarea rows={2} maxLength={250} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} placeholder="Save your work and restart before 6 PM. IT Helpdesk ext. 200." data-testid="push-body" /></div>
      <div className="grid sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 space-y-1"><div className="text-xs font-medium">Opens when clicked (optional)</div><Input value={f.link} onChange={e => setF({ ...f, link: e.target.value })} placeholder="/my-policies or https://…" /></div>
        <div className="space-y-1"><div className="text-xs font-medium">Keep for computers that are off</div><select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.hours} onChange={e => setF({ ...f, hours: Number(e.target.value) })}>{[1, 4, 8, 24, 48, 72].map(h => <option key={h} value={h}>{h} hours</option>)}</select></div>
      </div>
      <div className="rounded-lg border p-3 space-y-2"><div className="text-xs font-semibold">Send to</div>
        <div className="flex gap-4 text-sm"><label className="flex items-center gap-2"><input type="radio" checked={!!a.all} onChange={() => setF({ ...f, audience: { all: true } })} />Everyone (all computers)</label><label className="flex items-center gap-2"><input type="radio" checked={!a.all} onChange={() => setF({ ...f, audience: { all: false, departments: [], roles: [], users: [], agents: [] } })} data-testid="push-custom" />Chosen people / computers</label></div>
        {!a.all && <div className="pl-6 grid sm:grid-cols-2 gap-2">
          <SearchMulti options={opts?.departments || []} value={a.departments || []} onChange={v => setA("departments", v)} placeholder="Add department…" />
          <SearchMulti options={opts?.roles || []} value={(a.roles || []).map(String)} onChange={v => setA("roles", v)} placeholder="Add role…" />
          <SearchMulti options={opts?.people || []} value={(a.users || []).map(String)} onChange={v => setA("users", v)} placeholder="Add employee…" testId="push-users" />
          <SearchMulti options={opts?.devices || []} value={(a.agents || []).map(String)} onChange={v => setA("agents", v)} placeholder="Add computer…" />
        </div>}
      </div>
      <div><Button className="gap-2" disabled={busy || f.title.trim().length < 3 || f.body.trim().length < 3} onClick={send} data-testid="push-send">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Send notification</Button></div>
    </CardContent></Card>}
    <div className="flex items-center gap-2"><div className="text-sm font-semibold">Sent</div><div className="relative ml-auto w-72"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 h-9" placeholder="Search…" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} /></div></div>
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Sent</th><th className="p-2.5">Notification</th><th className="p-2.5">From</th><th className="p-2.5">Delivered</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.batch} className="border-b last:border-0 align-top cursor-pointer hover:bg-muted/40" onClick={() => setOpen(r)} data-testid={`push-row-${r.batch}`}>
          <td className="p-2.5 text-xs whitespace-nowrap"><b>{r.batch}</b><div className="text-muted-foreground">{fmtDateTime(r.at)}</div></td>
          <td className="p-2.5 text-xs"><span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold mr-1.5", SEVC[r.severity])}>{r.severity}</span><b>{r.title}</b><div className="text-muted-foreground">{r.body}</div></td>
          <td className="p-2.5 text-xs">{r.source === "manual" ? String(r.by || "").replace(/ <.*>$/, "") : r.source === "usb" ? "USB access (automatic)" : r.source}</td>
          <td className="p-2.5 text-xs whitespace-nowrap"><b>{r.delivered}</b> / {r.computers}{r.expired ? <div className="text-muted-foreground">{r.expired} expired (computer off)</div> : null}</td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">Nothing sent yet.</td></tr>}</tbody></table></CardContent></Card>
    <Pager page={pg} pages={pages} total={rows0.length} size={PAGE} onPage={setPage} />
    {open && <PushDetail r={open} onClose={() => setOpen(null)} />}
  </div>;
}
function PushDetail({ r, onClose }: { r: any; onClose: () => void }) {
  const { data } = useQuery<any>({ queryKey: ["agent-push", r.batch], queryFn: () => apiFetch(`/agent-push/${r.batch}`) });
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="push-detail">
    <DialogHeader><DialogTitle>{r.batch} — {r.title}</DialogTitle><DialogDescription>{r.body}</DialogDescription></DialogHeader>
    <table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground border-b"><th className="p-1.5">Computer</th><th className="p-1.5">Employee</th><th className="p-1.5">Agent</th><th className="p-1.5">Delivered</th></tr></thead>
      <tbody>{(data?.rows || []).map((x: any) => <tr key={x.id} className="border-b last:border-0"><td className="p-1.5">{x.hostname}</td><td className="p-1.5">{x.employee || "—"}</td><td className="p-1.5">{x.agentVersion || "—"}</td>
        <td className="p-1.5">{x.deliveredAt ? fmtDateTime(x.deliveredAt) : new Date(x.expiresAt).getTime() < Date.now() ? <span className="text-muted-foreground">expired — computer was off</span> : <span className="text-amber-700">waiting (updates to 1.6 or comes online)</span>}</td></tr>)}</tbody></table>
  </DialogContent></Dialog>;
}

/* ─── 2.44 (ITH-258) USB file activity ─── */
const UA: Record<string, string> = { created: "Copied / written", modified: "Changed", renamed: "Renamed", deleted: "Deleted" };
const UAC: Record<string, string> = { created: "text-blue-700 dark:text-blue-300", modified: "text-amber-700", renamed: "text-slate-600", deleted: "text-red-600" };
const fmtBytes = (b: any) => { const n = Number(b); if (!Number.isFinite(n) || b === null || b === undefined) return "—"; if (n < 1024) return `${n} B`; if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`; if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`; return `${(n / 1073741824).toFixed(2)} GB`; };
export function AgentUsbFiles() {
  const { toast } = useToast(); const qc = useQueryClient();
  const qs0 = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const [from, setFrom] = useState(istDay(6)); const [to, setTo] = useState(istDay()); const [q, setQ] = useState(""); const [action, setAction] = useState("");
  const [agent, setAgent] = useState(qs0.get("agent") || ""); const [page, setPage] = useState(1); const [edit, setEdit] = useState<any>(null);
  const params = { from, to, q, action, agent, page: String(page) };
  const { data, isLoading } = useQuery<any>({ queryKey: ["usb-files", params], queryFn: () => apiFetch(`/usb-files?${new URLSearchParams(params)}`) });
  const ref = useRef<HTMLDivElement>(null);
  const rows: any[] = data?.rows || []; const s = data?.summary || {}; const set = data?.settings || {};
  const pages = Math.max(1, Math.ceil((data?.total || 0) / (data?.size || 100)));
  const COLS: [string, string][] = [["When", "when"], ["Computer", "hostname"], ["Employee", "employee"], ["Windows user", "winUser"], ["Action", "act"], ["File", "path"], ["Renamed from", "oldPath"], ["Size", "sz"], ["Drive", "drive"], ["Label", "label"], ["USB model", "model"], ["USB serial", "devSerial"]];
  const exportCsv = async () => {
    const all: any = await apiFetch(`/usb-files?${new URLSearchParams({ ...params, all: "1" })}`);
    csvDl((all.rows || []).map((r: any) => ({ ...r, when: fmtDateTime(r.at), act: UA[r.action] || r.action, sz: r.size ?? "" })), COLS, "USB_file_activity");
  };
  const saveSet = async () => {
    try { await apiFetch("/usb-files/settings", { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ mb: Number(edit.mb), files: Number(edit.files), minutes: Number(edit.minutes) }) }); setEdit(null); qc.invalidateQueries({ queryKey: ["usb-files"] }); toast({ title: "Large-copy alert saved" }); }
    catch (e: any) { toast({ title: "Not saved", description: e.message, variant: "destructive" }); }
  };
  const reset = (f: () => void) => { f(); setPage(1); };
  return <div className="space-y-3 max-w-7xl bg-background" ref={ref} data-testid="usb-files">
    <Head icon={Usb} title="USB File Activity" sub="Files written, renamed or deleted on USB drives — file name, folder, size, time, drive and Windows user. File contents are never collected. Files read from a USB drive are not recorded (Windows does not report reads)."
      right={<div className="flex gap-2"><PdfButton target={ref} name="USB_file_activity" title="NIYTRI Agent — USB file activity" subtitle={`${from} to ${to}`} label="PDF" /><Button size="sm" variant="outline" className="gap-1" onClick={exportCsv} data-testid="usb-files-csv"><Download className="w-4 h-4" />Excel (CSV)</Button></div>} />
    {data?.off && <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm" data-testid="usb-files-off">Collection is switched off (Agent Settings › Data collection › Files copied to USB drives). Nothing is collected and what was collected is hidden.</div>}
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">{[["Files written", s.written ?? 0], ["Data written", fmtBytes(s.bytes ?? 0)], ["All changes", s.events ?? 0], ["Computers", s.computers ?? 0], ["USB drives", s.drives ?? 0]].map(([l, v]) =>
      <div key={l as string} className="rounded-md border p-2.5"><div className="text-[11px] text-muted-foreground">{l}</div><div className="text-lg font-semibold">{v as any}</div></div>)}</div>
    <div className="flex flex-wrap gap-2 items-center"><Input type="date" className="w-40" value={from} max={to} onChange={e => reset(() => setFrom(e.target.value))} /><span className="text-xs text-muted-foreground">to</span><Input type="date" className="w-40" value={to} min={from} onChange={e => reset(() => setTo(e.target.value))} />
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={agent} onChange={e => reset(() => setAgent(e.target.value))} data-testid="usb-files-device"><option value="">All computers</option>{(data?.devices || []).map((d: any) => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={action} onChange={e => reset(() => setAction(e.target.value))}><option value="">All actions</option>{Object.entries(UA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <div className="relative flex-1 min-w-[220px]"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8" placeholder="File, folder, user, computer, USB serial…" value={q} onChange={e => reset(() => setQ(e.target.value))} data-testid="usb-files-q" /></div></div>
    {(data?.alerts || []).length > 0 && <Card><CardContent className="p-0 overflow-x-auto"><div className="px-3 pt-3 text-sm font-semibold text-red-600">Large copies ({data.alerts.length})</div><table className="w-full text-sm" data-testid="usb-files-alerts">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Raised</th><th className="p-2.5">Computer</th><th className="p-2.5">Windows user</th><th className="p-2.5">What</th></tr></thead>
      <tbody>{data.alerts.map((a: any) => <tr key={a.id} className="border-b last:border-0 cursor-pointer hover:bg-muted/40" onClick={() => reset(() => setAgent(String(a.agentId)))}><td className="p-2.5 text-xs whitespace-nowrap">{fmtDateTime(a.createdAt)}</td><td className="p-2.5 text-xs">{a.hostname}</td><td className="p-2.5 text-xs">{a.winUser || "—"}</td><td className="p-2.5 text-xs">{a.reason}</td></tr>)}</tbody></table></CardContent></Card>}
    {(data?.top || []).length > 0 && !agent && <Card><CardContent className="p-0 overflow-x-auto"><div className="px-3 pt-3 text-sm font-semibold">Most written to USB</div><table className="w-full text-sm" data-testid="usb-files-top">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">Computer</th><th className="p-2.5">Employee</th><th className="p-2.5">Files</th><th className="p-2.5">Data</th><th className="p-2.5">Last</th></tr></thead>
      <tbody>{data.top.map((t: any) => <tr key={t.agentId} className="border-b last:border-0 cursor-pointer hover:bg-muted/40" onClick={() => reset(() => setAgent(String(t.agentId)))}><td className="p-2.5 text-xs">{t.hostname}</td><td className="p-2.5 text-xs">{t.employee || "—"}</td><td className="p-2.5 text-xs">{t.files}</td><td className="p-2.5 text-xs">{fmtBytes(t.bytes)}</td><td className="p-2.5 text-xs">{fmtDateTime(t.lastAt)}</td></tr>)}</tbody></table></CardContent></Card>}
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm" data-testid="usb-files-rows">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-2.5">When</th><th className="p-2.5">Computer / user</th><th className="p-2.5">Action</th><th className="p-2.5">File on the USB drive</th><th className="p-2.5">Size</th><th className="p-2.5">USB drive</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {rows.map(r => <tr key={r.id} className="border-b last:border-0 align-top"><td className="p-2.5 text-xs whitespace-nowrap">{fmtDateTime(r.at)}</td>
          <td className="p-2.5 text-xs">{r.hostname}<div className="text-muted-foreground">{[r.winUser, r.employee].filter(Boolean).join(" · ") || "—"}</div></td>
          <td className={cn("p-2.5 text-xs whitespace-nowrap font-medium", UAC[r.action])}>{UA[r.action] || r.action}</td>
          <td className="p-2.5 text-xs break-all">{r.path}{r.oldPath && <div className="text-muted-foreground">from {r.oldPath}</div>}</td>
          <td className="p-2.5 text-xs whitespace-nowrap">{fmtBytes(r.size)}</td>
          <td className="p-2.5 text-xs">{[r.drive, r.label].filter(Boolean).join(" ")}<div className="text-muted-foreground">{[r.model, r.devSerial && `SN ${r.devSerial}`].filter(Boolean).join(" · ")}</div></td></tr>)}
        {!isLoading && !rows.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Nothing in this period.</td></tr>}</tbody></table></CardContent></Card>
    <Pager page={Math.min(page, pages)} pages={pages} total={data?.total || 0} size={data?.size || 100} onPage={setPage} />
    <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2" data-testid="usb-files-rule">Large-copy alert: more than <b>{set.mb} MB</b> or <b>{set.files} files</b> written to USB within <b>{set.minutes} minutes</b> — the Super Admin and USB Activity Reviewers are notified.
      {data?.canEdit && <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setEdit({ ...set })} data-testid="usb-files-rule-edit">Change</Button>}
      <span>Needs NIYTRI Agent 2.1 or later (MSI). Employees excluded from optional data are not collected or shown.</span></div>
    <Dialog open={!!edit} onOpenChange={o => !o && setEdit(null)}><DialogContent><DialogHeader><DialogTitle>Large-copy alert</DialogTitle><DialogDescription>Raise an alert when one computer writes more than this to USB within the window.</DialogDescription></DialogHeader>
      {edit && <div className="grid grid-cols-3 gap-2">{[["mb", "MB"], ["files", "Files"], ["minutes", "Minutes"]].map(([k, l]) => <div key={k}><div className="text-xs mb-1">{l}</div><Input type="number" value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value })} data-testid={`usb-rule-${k}`} /></div>)}</div>}
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={saveSet} data-testid="usb-rule-save">Save</Button></div></DialogContent></Dialog>
  </div>;
}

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
import { SearchMulti } from "@/components/search-select";
import { PdfButton } from "@/components/pdf-button";
import { reasonDialog } from "@/components/confirm-dialog";
import { ShieldCheck, Globe, Plus, Send, CheckCircle2, XCircle, Clock, RefreshCw, Download, Search, ScrollText, Loader2, Undo2, Monitor, Usb, Lock, Copy } from "lucide-react";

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
  const [edit, setEdit] = useState<any>(null); const [view, setView] = useState<any>(null);
  const reload = () => { qc.invalidateQueries({ queryKey: ["agent-policies"] }); qc.invalidateQueries({ queryKey: ["agent-policy-devices"] }); };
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
  const ps: any[] = data?.policies || [];
  return <div className="space-y-4 max-w-7xl" data-testid="agent-policies">
    <Head icon={ShieldCheck} title="Device Policies" sub="Settings the NIYTRI agent applies on Windows computers — like Group Policy. Make as many policies as you need (e.g. one for everyone, stricter ones for chosen departments, roles, employees or devices); for each setting the most specific policy wins. Clone a policy to start a new one from it."
      right={data?.canEdit && <Button className="gap-2" onClick={() => setEdit({ name: "", settings: {}, audience: { all: true }, priority: 100 })} data-testid="agp-new"><Plus className="w-4 h-4" />New device policy</Button>} />
    {data && <div className="text-xs text-muted-foreground rounded-md border px-3 py-2">How it works: create → submit → {data.makerChecker ? "a second person (Super Admin / Agent Admin) approves" : "Super Admin / Agent Admin publishes"} → every device gets it within about a minute (or at its next report). Each device reports Applied / Failed. Needs agent 1.5.0 (devices update themselves).
      {data.canSettings && <MakerChecker on={data.makerChecker} onDone={reload} />}</div>}
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-3">Policy</th><th className="p-3">Applies to</th><th className="p-3">Settings</th><th className="p-3">Devices</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
      <tbody>{isLoading && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
        {ps.map(p => <tr key={p.id} className="border-b last:border-0 align-top">
          <td className="p-3 min-w-[200px]"><button className="font-medium hover:underline text-left" onClick={() => setView(p)}>{p.name}</button><div className="text-xs text-muted-foreground">{p.code}{p.version ? ` · v${p.version}` : ""} · priority {(p.published || p.draft)?.priority ?? 100}{(p.published || p.draft)?.validUntil ? ` · until ${fmtDate((p.published || p.draft).validUntil)}` : ""}</div></td>
          <td className="p-3 text-xs min-w-[160px]">{audText((p.published || p.draft)?.audience, opts)}</td>
          <td className="p-3 text-xs min-w-[220px]">{p.summary}{p.status === "Published" && JSON.stringify(p.draft) !== JSON.stringify(p.published) && <div className="text-amber-700 mt-0.5">Has changes not yet approved</div>}</td>
          <td className="p-3 text-xs whitespace-nowrap">{p.published ? <><b>{p.devices}</b> devices<div><span className="text-emerald-700">{p.applied} applied</span>{p.pending ? <span className="text-amber-700"> · {p.pending} pending</span> : null}{p.failed ? <span className="text-red-600"> · {p.failed} failed</span> : null}</div></> : "—"}</td>
          <td className="p-3"><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", ST[p.status])}>{p.status}</span>{p.reviewNote && p.status !== "Published" && <div className="text-[11px] text-muted-foreground mt-1 max-w-[180px]">{p.reviewNote}</div>}</td>
          <td className="p-3"><div className="flex flex-wrap justify-end gap-1">
            {data.canEdit && p.status !== "Awaiting approval" && <Button size="sm" variant="outline" onClick={() => setEdit({ ...p, ...(p.draft || {}) })}>Edit</Button>}
            {data.canEdit && <Button size="sm" variant="outline" className="gap-1" onClick={() => clone(p)} title="Make a copy for another team or person" data-testid={`agp-clone-${p.id}`}><Copy className="w-3.5 h-3.5" />Clone</Button>}
            {data.canEdit && (p.status === "Draft" || p.status === "Unpublished" || (p.status === "Published" && JSON.stringify(p.draft) !== JSON.stringify(p.published))) && <Button size="sm" variant="outline" className="gap-1" onClick={() => act(p, "submit")} data-testid={`agp-submit-${p.id}`}><Send className="w-3.5 h-3.5" />Submit</Button>}
            {data.canApprove && p.status === "Awaiting approval" && <><Button size="sm" className="gap-1" onClick={() => act(p, "approve")} data-testid={`agp-approve-${p.id}`}><CheckCircle2 className="w-3.5 h-3.5" />Approve & publish</Button><Button size="sm" variant="outline" onClick={() => act(p, "reject", true, `Send “${p.name}” back to the maker?`)}>Send back</Button></>}
            {data.canEdit && p.status === "Published" && <Button size="sm" variant="outline" className="gap-1" onClick={() => act(p, "push")} title="Ask the targeted devices to report now"><RefreshCw className="w-3.5 h-3.5" />Push now</Button>}
            {data.canApprove && p.status === "Published" && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => act(p, "unpublish", true, `Unpublish “${p.name}”? Devices go back to their other policies at the next report.`)}><Undo2 className="w-3.5 h-3.5" />Unpublish</Button>}
          </div></td></tr>)}
        {!isLoading && !ps.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No device policies yet. Start with “Standard laptop” for everyone (screen lock, USB read-only, firewall on), then stricter ones for chosen teams.</td></tr>}</tbody>
    </table></CardContent></Card>
    {edit && <PolicyEditor p={edit} data={data} opts={opts} onClose={() => setEdit(null)} onDone={reload} />}
    {view && <PolicyView p={view} data={data} opts={opts} onClose={() => setView(null)} />}
  </div>;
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
  const AREA: Record<string, string> = { agent_policy: "Device policy", device: "Device (agent report)", asset_agent: "Device / agent", asset_agent_code: "Installation key", asset_agent_alert: "Health item", agent_tracking: "Tracking rule", device_chat: "Device chat", setting: "Agent settings / data collection" };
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

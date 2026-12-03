import { PolicyEmailTemplates } from "@/components/policy-email-templates";
import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtCell } from "@/lib/date";
import { cn } from "@/lib/utils";
import { confirmDialog, reasonDialog } from "@/components/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SearchMulti, EmployeePicker } from "@/components/search-select";
import { PolicyPdfViewer } from "@/components/policy-pdf-viewer";
import { PolicySupportingFiles, SupportingFileSettings } from "@/components/policy-files";
import { PolicySummary } from "@/components/policy-summary";
import { uploadFile } from "@/components/compliance-shared";
import { useAuth } from "@/contexts/auth-context";
import { FileText, Eye, Mail , Paperclip } from "lucide-react";
import { Plus, Send, BellRing, Users, Download, History, Archive, Edit, Loader2, MoreHorizontal, PauseCircle, PlayCircle, Undo2, Copy, Trash2, ArchiveRestore, RotateCcw } from "lucide-react";

/* Policies & Consent › Policy Register (ITH-124: own menu, role permission "policies") — — write, publish (versioned) and track acceptance of policies, notices and consents. */

const csv = (rows: any[], cols: [string, string][], name: string) => {
  const e = (v: any) => { const x = String(fmtCell(v) ?? "").replace(/"/g, '""'); return /[,"\n]/.test(x) ? `"${x}"` : x; };
  const t = [cols.map(c => c[0]).join(","), ...rows.map(r => cols.map(c => e(r[c[1]])).join(","))].join("\n");
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([t], { type: "text/csv" })), download: name }); a.click(); URL.revokeObjectURL(a.href);
};
const audText = (a: any, deptLabel: (k: string) => string = k => k) => a?.all ? "Everyone" : [a?.agentUsers && "Employees with the device agent", a?.roles?.length && `${a.roles.length} role(s)`, a?.departments?.length && a.departments.map(deptLabel).join(", "), a?.userTypes?.length && a.userTypes.join(" / "), a?.users?.length && `${a.users.length} selected employee${a.users.length > 1 ? "s" : ""}`].filter(Boolean).join(" · ") || "—";
const useDepartments = () => useQuery({ queryKey: ["masters-department"], queryFn: () => apiFetch<any[]>("/masters?category=department&active=true"), staleTime: 300_000 });

export default function AdminPolicies() {
  const qc = useQueryClient(); const { toast } = useToast();
  const { data: list = [], isLoading } = useQuery({ queryKey: ["policies"], queryFn: () => apiFetch<any[]>("/policies") });
  const [edit, setEdit] = useState<any>(null); const [report, setReport] = useState<any>(null); const [publish, setPublish] = useState<any>(null);
  const [resend, setResend] = useState<any>(null); const [history, setHistory] = useState<any>(null); const [activate, setActivate] = useState<any>(null);
  const [show, setShow] = useState<"active" | "draft" | "inactive" | "retired" | "all">("active");
  const { canAccess } = useAuth(); const canWrite = canAccess("policies", "write");
  const { data: depts = [] } = useDepartments(); const deptLabel = (k: string) => depts.find((d: any) => d.key === k)?.label || k;
  const [viewDoc, setViewDoc] = useState<any>(null); const [viewPol, setViewPol] = useState<any>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["policies"] });
  async function act(p: any, path: string, body: any, ok: string) {
    try { await apiFetch(`/policies/${p.id}/${path}`, { method: "POST", body: JSON.stringify(body || {}) }); toast({ title: ok }); refresh(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Could not do that", description: e.message, variant: "destructive" }); }
  }
  async function retire(p: any) {
    const r = await reasonDialog(`Retire "${p.title}"? It disappears from users' lists for good (you can restore it later). All versions and acceptance records are kept.`, { title: "Retire policy", confirmText: "Retire", label: "Reason (optional)", minLength: 0, destructive: true });
    if (r !== null) act(p, "retire", { reason: r }, "Retired");
  }
  async function deactivate(p: any) {
    const r = await reasonDialog(`Deactivate "${p.title}"? Nobody will be asked to accept it and nobody's access is halted by it until you activate it again. Versions and acceptance records are kept.${p.systemKey === "device_agent" ? " While inactive, agent installer links work without showing the notice." : ""}`, { title: "Deactivate policy", confirmText: "Deactivate", label: "Reason (optional)", minLength: 0 });
    if (r !== null) act(p, "deactivate", { reason: r }, "Deactivated");
  }
  async function discard(p: any) {
    const draft = p.version === 0;
    if (!await confirmDialog(draft ? `Cancel the draft "${p.title}"? It has never been published and will be deleted.` : `Discard unpublished changes to "${p.title}"? The text goes back to version ${p.version}.`, { title: draft ? "Cancel draft" : "Discard changes", confirmText: draft ? "Delete draft" : "Discard", destructive: true })) return;
    act(p, "discard", {}, draft ? "Draft cancelled" : "Changes discarded");
  }
  // ITH-124: active policies first view (latest version), newest change on top (server sorts by last update)
  const stOf: Record<string, (p: any) => boolean> = { active: p => p.status === "Published", draft: p => p.status === "Draft", inactive: p => p.status === "Inactive", retired: p => p.status === "Retired", all: () => true };
  const visible = list.filter(stOf[show]);
  const [tplOpen, setTplOpen] = useState(false); const [pfOpen, setPfOpen] = useState(false);
  const count = (k: string) => list.filter(stOf[k]).length;
  return (
    <div className="space-y-5">
      {pfOpen && <SupportingFileSettings onClose={() => setPfOpen(false)} />}
      <PolicyEmailTemplates open={tplOpen} onClose={() => setTplOpen(false)} canEdit={canWrite} />
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div><h1 className="text-2xl font-bold tracking-tight">Policy Register</h1>
          <p className="text-sm text-muted-foreground">Publish policies, notices and consents; every acceptance is recorded with the version, text fingerprint (SHA-256), time and browser; the IP address is kept in the database only, not in downloads. Mandatory items lock IT Hub for a person once the days to accept have passed.</p></div>
        <div className="flex gap-2 items-center"><select data-testid="policy-filter" className="h-9 rounded-md border bg-background px-2 text-sm" value={show} onChange={e => setShow(e.target.value as any)}>
          {([["active", "Active"], ["draft", "Drafts"], ["inactive", "Inactive"], ["retired", "Retired"], ["all", "All"]] as const).map(([k, l]) => <option key={k} value={k}>{l} ({count(k)})</option>)}</select>
        <Button variant="outline" className="gap-2" onClick={() => setPfOpen(true)} data-testid="open-policy-file-settings"><Paperclip className="w-4 h-4" />Supporting file settings</Button>
        <Button variant="outline" className="gap-2" onClick={() => setTplOpen(true)} data-testid="open-policy-email-templates"><Mail className="w-4 h-4" />Email templates</Button>
        {canWrite && <Button className="gap-2" onClick={() => setEdit({ requirement: "Mandatory", category: "Policy", dueDays: 7, audience: { all: true }, allowWithdraw: true, push: true, blockAccess: true })}><Plus className="w-4 h-4" />New policy / notice</Button>}</div>
      </div>
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b"><th className="p-3 font-semibold min-w-[260px]">Policy</th><th className="p-3 font-semibold min-w-[150px]">Type</th><th className="p-3 font-semibold min-w-[130px]">Who</th><th className="p-3 font-semibold">Acceptance</th><th className="p-3 font-semibold">Status</th><th className="p-3 font-semibold text-right w-[1%] whitespace-nowrap">Actions</th></tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Loading…</td></tr>}
            {visible.map((p: any) => { const st = p.stats; const pct = st?.audience ? Math.round(st.accepted / st.audience * 100) : 0; return (
              <tr key={p.id} className="border-b last:border-0">
                <td className="p-3 align-top min-w-[260px] max-w-[380px]"><div className="font-medium flex items-start gap-1.5 leading-snug"><button className="text-left hover:underline" onClick={() => setViewPol(p)}>{p.title}</button>{p.document && <button title={`View ${p.document.name}`} className="text-primary" onClick={() => setViewDoc({ p, draft: !p.publishedDocumentId || p.unpublishedChanges })}><FileText className="w-3.5 h-3.5" /></button>}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{p.code}{p.version ? ` · v${p.version}` : " · draft"}{p.systemKey ? " · built-in" : ""}{p.version ? ` · published ${fmtDate(p.publishedAt)}` : ""}</div>
                  <div className="text-[11px] text-muted-foreground">Updated {fmtDateTime(p.updatedAt)}</div>
                  {p.unpublishedChanges && <div className="mt-1 inline-flex rounded bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">Edited — publish a new version for users to accept</div>}</td>
                <td className="p-3 text-xs align-top min-w-[150px]"><span className={cn("inline-block px-2 py-0.5 rounded-full font-semibold", p.requirement === "Mandatory" ? "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300" : p.requirement === "Optional" ? "bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300" : "bg-muted")}>{p.requirement}</span><div className="text-muted-foreground mt-0.5">{p.category}{p.requirement === "Mandatory" ? (p.blockAccess ? ` · access halted ${p.dueDays ? `after ${p.dueDays} days` : "immediately"}` : ` · ${p.dueDays} days, reminders only`) : ""}</div></td>
                <td className="p-3 text-xs align-top">{p.readAudience && JSON.stringify(p.readAudience) !== JSON.stringify(p.audience) ? <><div><span className="text-muted-foreground">Read:</span> {audText(p.readAudience, deptLabel)}</div><div><span className="text-muted-foreground">Accept:</span> {audText(p.audience, deptLabel)}</div></> : audText(p.audience, deptLabel)}</td>
                <td className="p-3 text-xs align-top min-w-[190px]">{st ? <><div className="flex justify-between"><span>{st.accepted} of {st.audience} accepted</span><span className="font-semibold">{pct}%</span></div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden mt-1"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                  <div className="text-muted-foreground mt-0.5">{st.pending} pending{st.declined ? ` · ${st.declined} declined` : ""}{st.overdue ? <span className="text-red-600"> · {st.overdue} access halted</span> : ""}</div>
                  <div className="text-muted-foreground">{st.readers ?? st.audience} can read · {st.opened ?? 0} opened{st.readOnly ? ` · ${st.readOnly} read only` : ""}</div></> : <span className="text-muted-foreground">—</span>}</td>
                <td className="p-3 text-xs align-top min-w-[140px]"><StatusBadge p={p} />{p.statusNote && <div className="text-muted-foreground mt-0.5 max-w-[180px] truncate" title={p.statusNote}>{p.statusNote}</div>}
                  {p.status === "Published" && p.requirement === "Mandatory" && p.dueAt && <div className="text-muted-foreground mt-0.5">accept by {fmtDate(p.dueAt)}</div>}</td>
                <td className="p-3 align-top"><div className="flex items-center justify-end gap-0.5 [&_button]:h-8 [&_button]:px-2"><Button size="sm" variant="ghost" title="View policy" aria-label="View policy" onClick={() => setViewPol(p)}><Eye className="w-4 h-4" /></Button>{!canWrite ? <>{p.version > 0 && <Button size="sm" variant="ghost" title="Who accepted" onClick={() => setReport(p)}><Users className="w-4 h-4" /></Button>}{p.version > 0 && <Button size="sm" variant="ghost" title="Version history" onClick={() => setHistory(p)}><History className="w-4 h-4" /></Button>}</> : <>
                  {p.status !== "Retired" && <Button size="sm" variant="ghost" title="Edit" onClick={() => setEdit(p)}><Edit className="w-4 h-4" /></Button>}
                  {p.status !== "Retired" && (p.version === 0 || p.unpublishedChanges) && <Button size="sm" variant="ghost" title={p.version === 0 ? "Publish" : "Publish new version"} aria-label="Publish" className="text-amber-600 hover:text-amber-700" onClick={() => setPublish(p)} data-testid={`publish-${p.id}`}><Send className="w-4 h-4" /></Button>}
                  <DropdownMenu><DropdownMenuTrigger asChild><Button size="sm" variant="ghost" title="More actions" aria-label="More actions"><MoreHorizontal className="w-4 h-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      {p.version > 0 && <DropdownMenuItem onClick={() => setReport(p)}><Users className="w-4 h-4 mr-2" />Who accepted</DropdownMenuItem>}
                      {p.status === "Published" && <DropdownMenuItem onClick={() => setResend(p)}><BellRing className="w-4 h-4 mr-2" />Resend / remind</DropdownMenuItem>}
                      {p.version > 0 && <DropdownMenuItem onClick={() => setHistory(p)}><History className="w-4 h-4 mr-2" />Version history</DropdownMenuItem>}
                      {p.version > 0 && <DropdownMenuSeparator />}
                      {p.status === "Published" && <DropdownMenuItem onClick={() => deactivate(p)}><PauseCircle className="w-4 h-4 mr-2" />Deactivate (pause)</DropdownMenuItem>}
                      {p.status === "Inactive" && <DropdownMenuItem onClick={() => setActivate(p)}><PlayCircle className="w-4 h-4 mr-2" />Activate again</DropdownMenuItem>}
                      {p.status === "Published" && <DropdownMenuItem onClick={() => setResend({ ...p, preset: "reaccept" })}><RotateCcw className="w-4 h-4 mr-2" />Ask everyone to accept again</DropdownMenuItem>}
                      {p.unpublishedChanges && <DropdownMenuItem onClick={() => discard(p)}><Undo2 className="w-4 h-4 mr-2" />Discard unpublished changes</DropdownMenuItem>}
                      {p.version === 0 && !p.systemKey && <DropdownMenuItem className="text-red-600" onClick={() => discard(p)}><Trash2 className="w-4 h-4 mr-2" />Cancel draft (delete)</DropdownMenuItem>}
                      <DropdownMenuItem onClick={() => act(p, "duplicate", {}, "Copied as a new draft")}><Copy className="w-4 h-4 mr-2" />Duplicate as new draft</DropdownMenuItem>
                      {p.status === "Retired" && <DropdownMenuItem onClick={() => act(p, "unretire", {}, "Restored")}><ArchiveRestore className="w-4 h-4 mr-2" />Restore from retired</DropdownMenuItem>}
                      {p.status !== "Retired" && !p.systemKey && p.version > 0 && <><DropdownMenuSeparator /><DropdownMenuItem className="text-red-600" onClick={() => retire(p)}><Archive className="w-4 h-4 mr-2" />Retire</DropdownMenuItem></>}
                    </DropdownMenuContent></DropdownMenu></>}
                </div></td>
              </tr>); })}
            {!isLoading && !visible.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{list.length ? "Nothing in this view — change the filter." : "No policies yet."}</td></tr>}
          </tbody>
        </table>
      </CardContent></Card>
      {edit && <EditDialog p={edit} onClose={() => setEdit(null)} onDone={() => { refresh(); if (!edit.id) setShow("draft"); }} />}   {/* a new policy is a draft: show the Drafts view */}
      {publish && <PublishDialog p={publish} onClose={() => setPublish(null)} onDone={refresh} />}
      {report && <ReportSheet p={report} onClose={() => setReport(null)} />}
      {resend && <ResendDialog p={resend} onClose={() => setResend(null)} onDone={refresh} />}
      {activate && <ActivateDialog p={activate} onClose={() => setActivate(null)} onDone={refresh} />}
      {history && <HistorySheet p={history} onClose={() => setHistory(null)} onDone={refresh} />}
      {viewPol && <Dialog open onOpenChange={o => !o && setViewPol(null)}><DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="register-view">
        <DialogHeader><DialogTitle>{viewPol.title}</DialogTitle><DialogDescription>{viewPol.code} · {viewPol.category} · {viewPol.requirement} · {viewPol.version ? `version ${viewPol.version}, published ${fmtDate(viewPol.publishedAt)}` : "draft — not published"}{viewPol.unpublishedChanges ? " · has unpublished changes (shown below)" : ""}</DialogDescription></DialogHeader>
        <div className="grid sm:grid-cols-3 gap-2 text-xs">
          <div className="rounded-md border p-2"><div className="text-muted-foreground">Status</div><div className="font-semibold mt-0.5"><StatusBadge p={viewPol} /></div></div>
          <div className="rounded-md border p-2"><div className="text-muted-foreground">Who can read</div><div className="font-medium mt-0.5">{audText(viewPol.readAudience || viewPol.audience, deptLabel)}</div></div>
          <div className="rounded-md border p-2"><div className="text-muted-foreground">Who must accept</div><div className="font-medium mt-0.5">{audText(viewPol.audience, deptLabel)}</div></div>
        </div>
        {viewPol.version > 0 && <div className="rounded-lg border p-3"><PolicySummary policyId={viewPol.id} /></div>}
        {viewPol.body && <div className="whitespace-pre-wrap text-sm leading-relaxed border rounded-lg p-3 bg-muted/30 max-h-[35vh] overflow-y-auto">{viewPol.body}</div>}
        {viewPol.document && <PolicyPdfViewer src={!viewPol.publishedDocumentId || viewPol.unpublishedChanges ? `/api/policies/${viewPol.id}/document?draft=1` : `/api/policies/${viewPol.id}/document?version=${viewPol.version}`} height="60vh" />}
        {!viewPol.body && !viewPol.document && <div className="text-sm text-muted-foreground">No text or PDF yet.</div>}
        <PolicySupportingFiles policyId={viewPol.id} edit={canWrite && viewPol.status !== "Retired"} />
        <div className="flex gap-2 justify-end flex-wrap">{viewPol.version > 0 && <Button variant="outline" size="sm" className="gap-1" onClick={() => { setHistory(viewPol); setViewPol(null); }}><History className="w-4 h-4" />Version history</Button>}
          {viewPol.version > 0 && <Button variant="outline" size="sm" className="gap-1" onClick={() => { setReport(viewPol); setViewPol(null); }}><Users className="w-4 h-4" />Who accepted</Button>}
          {canWrite && viewPol.status !== "Retired" && <Button size="sm" className="gap-1" onClick={() => { setEdit(viewPol); setViewPol(null); }}><Edit className="w-4 h-4" />Edit</Button>}</div>
      </DialogContent></Dialog>}
      {viewDoc && <Dialog open onOpenChange={o => !o && setViewDoc(null)}><DialogContent className="max-w-4xl"><DialogHeader><DialogTitle>{viewDoc.p.title}</DialogTitle><DialogDescription>{viewDoc.draft ? "Working copy (not yet published)" : `Version ${viewDoc.p.version}`} · {viewDoc.p.document?.name}</DialogDescription></DialogHeader>
        <PolicyPdfViewer src={viewDoc.draft ? `/api/policies/${viewDoc.p.id}/document?draft=1` : `/api/policies/${viewDoc.p.id}/document?version=${viewDoc.version || viewDoc.p.version}`} /></DialogContent></Dialog>}
    </div>
  );
}

/** 2.30: one audience — everyone, or roles / departments / user types / named employees */
function AudiencePicker({ title, hint, value, onChange, roles, depts, agent, testId }: { title: string; hint: string; value: any; onChange: (v: any) => void; roles: any[]; depts: any[]; agent?: boolean; testId: string }) {
  const a = value || { all: true }; const setA = (k: string, v: any) => onChange({ ...a, [k]: v });
  return (
    <div className="space-y-2 rounded-lg border p-3" data-testid={testId}>
      <div><div className="text-xs font-medium">{title}</div><div className="text-[11px] text-muted-foreground">{hint}</div></div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm"><input type="radio" checked={!!a.all} onChange={() => onChange({ all: true })} data-testid={`${testId}-all`} />Everyone using IT Hub</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" checked={!a.all} onChange={() => onChange({ all: false, roles: [], departments: [], userTypes: [], users: [], ...(agent ? { agentUsers: true } : {}) })} data-testid={`${testId}-custom`} />Custom selection</label>
      </div>
      {!a.all && <div className="pl-6 space-y-2">
        <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Roles</div><div className="flex flex-wrap gap-1">{roles.map((r: any) => { const on = (a.roles || []).includes(r.id); return <button key={r.id} type="button" onClick={() => setA("roles", on ? a.roles.filter((x: number) => x !== r.id) : [...(a.roles || []), r.id])} className={cn("px-2 py-1 rounded border text-xs", on ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground")}>{r.name}</button>; })}</div></div>
        <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Departments</div><SearchMulti testId={`${testId}-dept`} options={depts.map((d: any) => ({ value: d.key, label: d.label }))} value={a.departments || []} onChange={v => setA("departments", v)} placeholder="Add department…" /></div>
        <div className="space-y-1"><div className="text-[11px] text-muted-foreground">Selected employees (added one by one)</div><EmployeePicker value={a.users || []} onChange={v => setA("users", v)} /></div>
        <div className="flex gap-3 text-sm">{["internal", "external"].map(t => <label key={t} className="flex items-center gap-1.5"><input type="checkbox" checked={(a.userTypes || []).includes(t)} onChange={e => setA("userTypes", e.target.checked ? [...(a.userTypes || []), t] : (a.userTypes || []).filter((x: string) => x !== t))} />{t === "internal" ? "All internal staff" : "All external users"}</label>)}</div>
        {agent && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!a.agentUsers} onChange={e => setA("agentUsers", e.target.checked)} />Employees given a device agent key</label>}
      </div>}
    </div>
  );
}

function EditDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const { data: roles = [] } = useQuery({ queryKey: ["roles"], queryFn: () => apiFetch<any>("/roles").then((r: any) => Array.isArray(r) ? r : r.roles || []) });
  const { data: depts = [] } = useDepartments();
  const [pdf, setPdf] = useState<File | null>(null); const [removeDoc, setRemoveDoc] = useState(false); const [preview, setPreview] = useState(false);
  const [f, setF] = useState<any>({ ...p, audience: p.audience || { all: true }, readAudience: p.readAudience || (p.id ? (p.audience || { all: true }) : { all: true }) }); const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v })); const setA = (k: string, v: any) => setF((x: any) => ({ ...x, audience: { ...x.audience, [k]: v } }));
  const a = f.audience;
  const ra = f.readAudience || { all: true };
  // 2.28 (ITH-222): ask first with a readable summary (file names, not storage paths), upload only after Confirm; Cancel changes nothing
  function summary() {
    const rows: { field: string; old?: string; new: string }[] = []; const isNew = !p.id;
    const add = (field: string, o: any, n: any) => { if (isNew) { if (n !== undefined && n !== null && n !== "") rows.push({ field, new: String(n) }); } else if (String(o ?? "") !== String(n ?? "")) rows.push({ field, old: String(o ?? "—"), new: String(n ?? "—") }); };
    add("Title", p.title, f.title); add("Type", p.category, f.category); add("Acceptance", p.requirement, f.requirement);
    if (f.requirement === "Mandatory") { add("Days to accept", p.dueDays, Number(f.dueDays)); add("Halt IT Hub access", p.blockAccess === false ? "No" : p.id ? "Yes" : undefined, f.blockAccess !== false ? "Yes" : "No"); }
    if ((p.body || "") !== (f.body || "")) rows.push({ field: "Text", ...(isNew ? {} : { old: p.body ? `${String(p.body).length} characters` : "—" }), new: f.body ? `${String(f.body).length} characters` : "—" });
    if (pdf) rows.push({ field: "Policy PDF", ...(isNew ? {} : { old: p.document?.name || "—" }), new: `${pdf.name} (${pdf.size < 1048576 ? Math.max(1, Math.round(pdf.size / 1024)) + " KB" : (pdf.size / 1048576).toFixed(1) + " MB"})` });
    else if (removeDoc) rows.push({ field: "Policy PDF", old: p.document?.name || "—", new: "Removed" });
    const oldRead = p.readAudience || (p.id ? p.audience : null) || { all: true };
    if (JSON.stringify(oldRead) !== JSON.stringify(ra) || isNew) rows.push({ field: "Who can read", ...(isNew ? {} : { old: audText(oldRead, (k: string) => k) }), new: audText(ra, (k: string) => k) });
    if (JSON.stringify(p.audience || { all: true }) !== JSON.stringify(a)) rows.push({ field: "Who must accept", ...(isNew ? {} : { old: audText(p.audience || { all: true }, (k: string) => k) }), new: audText(a, (k: string) => k) });
    return rows;
  }
  async function save() {
    if (pdf && !/\.pdf$/i.test(pdf.name)) { toast({ title: "Only PDF files can be attached", variant: "destructive" }); return; }
    if (pdf && pdf.size > 20 * 1024 * 1024) { toast({ title: "The PDF is larger than 20 MB", variant: "destructive" }); return; }
    const rows = summary();
    const head = p.id ? `Save changes to ${p.code} “${f.title || p.title}”?${p.version > 0 ? `\nUsers stay on version ${p.version} until you publish (audience, days and halt-access apply at once).` : ""}` : `Save “${f.title || "new policy"}” as a draft?`;
    if (!await confirmDialog(rows.length ? head : `${head}\nNothing has changed.`, { title: p.id ? "Save policy" : "Save draft", confirmText: "Save", rows })) return;   // Cancel: stay in the form, nothing changed
    setBusy(true);
    try {
      let documentPath: string | undefined;
      if (pdf) documentPath = (await uploadFile(pdf)).objectPath;
      const body = { title: f.title, body: f.body, category: f.category, requirement: f.requirement, dueDays: Number(f.dueDays), audience: a, allowWithdraw: f.allowWithdraw, push: f.push, blockAccess: f.blockAccess !== false, documentPath, removeDocument: removeDoc && !pdf ? true : undefined, readAudience: ra };
      const H = { "X-No-Confirm": "1" };
      if (p.id) { const r = await apiFetch<any>(`/policies/${p.id}`, { method: "PATCH", headers: H, body: JSON.stringify(body) }); toast({ title: "Saved", description: r.note }); }
      else { await apiFetch("/policies", { method: "POST", headers: H, body: JSON.stringify(body) }); toast({ title: "Draft saved — publish it when ready" }); }
      onDone(); onClose();
    } catch (e: any) { if (!e?.cancelled) toast({ title: "Could not save", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{p.id ? `Edit ${p.code}` : "New policy / notice"}</DialogTitle>{p.version > 0 && <DialogDescription>Text and title changes are kept as unpublished changes — users stay on version {p.version} until you publish. Audience, days and halt-access settings apply as soon as you save.</DialogDescription>}</DialogHeader>
      <div className="grid gap-3">
        <div className="space-y-1"><div className="text-xs font-medium">Title *</div><Input value={f.title || ""} onChange={e => set("title", e.target.value)} placeholder="e.g. Acceptable Use Policy" /></div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1"><div className="text-xs font-medium">Type</div><select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.category} onChange={e => set("category", e.target.value)}><option>Policy</option><option>Notice</option><option>Consent</option></select></div>
          <div className="space-y-1"><div className="text-xs font-medium">Acceptance</div><select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.requirement} onChange={e => set("requirement", e.target.value)}><option value="Mandatory">Mandatory (must accept)</option><option value="Optional">Optional (accept / decline)</option><option value="Information">Information (acknowledge)</option></select></div>
        </div>
        {f.requirement === "Mandatory" && <div className={cn("rounded-lg border p-3 space-y-2", f.blockAccess !== false ? "border-red-200 bg-red-50/50 dark:bg-red-900/10 dark:border-red-900" : "")}>
          <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={f.blockAccess !== false} onCheckedChange={v => set("blockAccess", v)} />Halt IT Hub access if not accepted</label>
          <div className="flex items-center gap-2 text-sm flex-wrap">
            <span className="text-muted-foreground">{f.blockAccess !== false ? "Halt access" : "Remind to accept within"}</span>
            <Input type="number" min={0} max={90} className="w-20 h-8" value={f.dueDays} onChange={e => set("dueDays", e.target.value)} />
            <span className="text-muted-foreground">{f.blockAccess !== false ? (Number(f.dueDays) === 0 ? "days after publishing — i.e. immediately: nobody can use IT Hub until they accept" : "days after publishing for anyone who has not accepted (only My Policies stays open)") : "days (reminders only — access is never halted)"}</span>
          </div>
        </div>}
        <div className="space-y-1"><div className="text-xs font-medium">Text {pdf || (p.document && !removeDoc) ? "(summary — the PDF is the policy)" : "*"}</div><Textarea rows={8} value={f.body || ""} onChange={e => set("body", e.target.value)} placeholder="The full text users read before accepting, or a short summary when you attach the PDF." /></div>
        <div className="space-y-1.5 rounded-lg border p-3" data-testid="policy-pdf-field">
          <div className="text-xs font-medium flex items-center gap-1.5"><FileText className="w-3.5 h-3.5" />Policy document (PDF only, up to 20 MB)</div>
          {p.document && !removeDoc && !pdf && <div className="flex items-center gap-2 text-xs flex-wrap"><span className="font-medium">{p.document.name}</span><span className="text-muted-foreground">{Math.round(p.document.size / 1024)} KB{p.document.pages ? ` · ${p.document.pages} pages` : ""} · #{String(p.document.sha256).slice(0, 10)}</span>
            <Button size="sm" variant="ghost" className="h-7 gap-1" onClick={() => setPreview(!preview)}><Eye className="w-3.5 h-3.5" />{preview ? "Hide" : "Preview"}</Button><Button size="sm" variant="ghost" className="h-7 text-red-600" onClick={() => setRemoveDoc(true)}>Remove</Button></div>}
          {preview && p.document && !removeDoc && !pdf && <PolicyPdfViewer src={`/api/policies/${p.id}/document?draft=1`} height="45vh" />}
          {removeDoc && !pdf && <div className="text-xs text-amber-700">The PDF will be removed when you save. <button className="underline" onClick={() => setRemoveDoc(false)}>Undo</button></div>}
          <input type="file" accept="application/pdf,.pdf" className="text-xs" onChange={e => { const x = e.target.files?.[0] || null; if (x && !/\.pdf$/i.test(x.name)) { toast({ title: "Only PDF files can be attached", variant: "destructive" }); e.target.value = ""; return; } setPdf(x); }} />
          <div className="text-[11px] text-muted-foreground">Users read it inside IT Hub only: read-only, watermarked with their name, no download or print. Each published version keeps its own PDF.</div>
        </div>
        {p.id ? <PolicySupportingFiles policyId={p.id} edit /> : <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Supporting files (Word, Excel, forms, images …) can be added after the draft is saved.</div>}
        {/* 2.30 (ITH-224): who can read and who must accept — each everyone or a custom selection */}
        <AudiencePicker title="Who can read" hint="They see it in My Policies and can read the text, PDF and supporting files." value={ra} onChange={v => set("readAudience", v)} roles={roles} depts={depts} agent={p.systemKey === "device_agent"} testId="aud-read" />
        <AudiencePicker title="Who must accept" hint={`Only these people get the accept pop-up, the deadline${f.requirement === "Mandatory" && f.blockAccess !== false ? ", access halt" : ""} and reminders. Everyone else who can read sees it “for information” (optional Mark as read).`} value={a} onChange={v => set("audience", v)} roles={roles} depts={depts} agent={p.systemKey === "device_agent"} testId="aud-accept" />
        {a.all && !ra.all && <div className="text-[11px] text-amber-700 dark:text-amber-300 -mt-1">Everyone must accept, so everyone can read it.</div>}
        <div className="flex flex-wrap gap-5 text-sm">
          {f.requirement === "Optional" && <label className="flex items-center gap-2"><Switch checked={!!f.allowWithdraw} onCheckedChange={v => set("allowWithdraw", v)} />Users can withdraw consent</label>}
          <label className="flex items-center gap-2"><Switch checked={!!f.push} onCheckedChange={v => set("push", v)} />Notify on publish (in-app, email, push)</label>
        </div>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={save} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Save</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function PublishDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast(); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { const r = await apiFetch<any>(`/policies/${p.id}/publish`, { method: "POST", body: JSON.stringify({ changeNote: note.trim() || undefined }) }); toast({ title: `Published version ${r.version}`, description: r.notified ? `${r.notified} people notified` : undefined }); onDone(); onClose(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Could not publish", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Publish {p.title}</DialogTitle><DialogDescription>{p.version ? `Version ${p.version + 1} replaces version ${p.version}; everyone in the audience must accept again.` : "Users in the audience will be asked to accept it."}{p.requirement === "Mandatory" && p.blockAccess ? ` IT Hub access is halted for anyone who has not accepted ${p.dueDays ? `after ${p.dueDays} days` : "— immediately"}.` : ""}</DialogDescription></DialogHeader>
      <div className="space-y-1"><div className="text-xs font-medium">{p.version ? "What changed (shown to users) *" : "Note (optional)"}</div><Textarea minChars={3} rows={3} value={note} onChange={e => setNote(e.target.value)} /></div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={go} disabled={busy || (p.version > 0 && note.trim().length < 3)}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Publish</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function ReportSheet({ p, onClose }: { p: any; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ["policy-report", p.id], queryFn: () => apiFetch<any>(`/policies/${p.id}/report`) });
  const { data: log = [] } = useQuery({ queryKey: ["policy-log", p.id], queryFn: () => apiFetch<any[]>(`/policies/${p.id}/log`) });
  const [tab, setTab] = useState<"all" | "Accepted" | "pending" | "Declined">("all"); const [q, setQ] = useState("");
  const users: any[] = data?.users || [];
  const list = useMemo(() => users.filter(u => (tab === "all" || (tab === "pending" ? !u.decision || u.decision === "Withdrawn" : u.decision === tab)) && (!q.trim() || [u.name, u.email, u.employeeCode, u.department].some((v: string) => v?.toLowerCase().includes(q.trim().toLowerCase())))), [users, tab, q]);
  const cnt = (t: string) => users.filter(u => t === "pending" ? !u.decision || u.decision === "Withdrawn" : u.decision === t).length;
  return (
    <Sheet open onOpenChange={o => !o && onClose()}><SheetContent className="w-full sm:max-w-[720px] overflow-y-auto">
      <SheetHeader><SheetTitle>{p.title} — acceptance register</SheetTitle><SheetDescription>{p.code} · current version {p.version} · {p.requirement}{data?.policy?.dueAt && p.requirement === "Mandatory" ? ` · accept by ${fmtDate(data.policy.dueAt)}` : ""}</SheetDescription></SheetHeader>
      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          {([["all", `All ${users.length}`], ["Accepted", `Accepted ${cnt("Accepted")}`], ["pending", `Pending ${cnt("pending")}`], ["Declined", `Declined ${cnt("Declined")}`]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k as any)} className={cn("px-2.5 py-1 rounded-md text-xs border", tab === k ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground")}>{l}</button>)}
          <Input className="h-8 w-48 ml-auto" placeholder="Search person…" value={q} onChange={e => setQ(e.target.value)} />
          <Button size="sm" variant="outline" className="gap-1 h-8" onClick={() => csv(list.map(u => ({ ...u, code: p.code, title: p.title, type: p.category || "Policy", requirement: p.requirement, status: u.decision || "Pending", version: p.version, how: !u.method ? "" : u.method === "agent-link" ? "Installer link" : "IT Hub" })), [["Policy code", "code"], ["Policy", "title"], ["Type", "type"], ["Requirement", "requirement"], ["Version", "version"], ["Name", "name"], ["Email", "email"], ["Employee Code", "employeeCode"], ["Department", "department"], ["Status", "status"], ["Decided at", "at"], ["How", "how"], ["Last accepted version", "lastAcceptedVersion"]], `${p.code}_v${p.version}_acceptance.csv`)}><Download className="w-3.5 h-3.5" />CSV</Button>
        </div>
        <div className="border rounded-lg divide-y text-xs max-h-[45vh] overflow-y-auto">{list.map(u => (
          <div key={u.userId} className="px-3 py-1.5 flex gap-2 flex-wrap items-center"><span className="font-medium">{u.name}</span><span className="text-muted-foreground">{[u.employeeCode, u.department].filter(Boolean).join(" · ")}</span>
            <span className={cn("ml-auto px-1.5 rounded font-semibold", u.decision === "Accepted" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300" : u.decision === "Declined" ? "bg-muted" : "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300")}>{u.decision || (u.lastAcceptedVersion ? `Pending (accepted v${u.lastAcceptedVersion})` : "Pending")}</span>
            {u.at && <span className="text-muted-foreground">{fmtDateTime(u.at)} · {u.method === "agent-link" ? "installer link" : u.method}</span>}</div>))}
          {!list.length && <div className="px-3 py-3 text-muted-foreground">Nobody here.</div>}</div>
        <section><h4 className="text-xs font-semibold mb-1 flex items-center gap-1"><History className="w-3.5 h-3.5" />Versions</h4>
          <div className="border rounded-lg divide-y text-xs">{(data?.versions || []).map((v: any) => <div key={v.version} className="px-3 py-1.5 flex gap-2 flex-wrap"><b>v{v.version}</b><span>{v.changeNote}</span><span className="ml-auto text-muted-foreground">{fmtDate(v.publishedAt)} · {String(v.publishedBy || "").replace(/ <.*>$/, "")} · {v.accepted} accepted · <span className="font-mono" title={`Fingerprint of the published text (SHA-256): ${v.sha256}`}>#{String(v.sha256).slice(0, 10)}</span></span></div>)}</div></section>
        <section><div className="flex items-center justify-between"><h4 className="text-xs font-semibold">Full decision log (all versions)</h4>
          <Button size="sm" variant="ghost" className="h-7 gap-1" onClick={() => csv(log.map((r: any) => ({ ...r, how: r.method === "agent-link" ? "Installer link" : "IT Hub" })), [["Policy code", "code"], ["Policy", "title"], ["Type", "type"], ["Version", "version"], ["Name", "name"], ["Email", "email"], ["Employee Code", "employeeCode"], ["Decision", "decision"], ["Date & time", "at"], ["How", "how"], ["Browser", "userAgent"], ["Fingerprint of the accepted text (SHA-256)", "sha256"], ["Note", "note"]], `${p.code}_decision_log.csv`)}><Download className="w-3 h-3" />CSV</Button></div>
          <div className="text-[11px] text-muted-foreground">{log.length} records — kept permanently, never edited.</div></section>
      </div>
    </SheetContent></Sheet>
  );
}

function StatusBadge({ p }: { p: any }) {
  const st = p.status === "Published" && p.unpublishedChanges ? "Published · edited" : p.status;
  const c = p.status === "Published" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300" : p.status === "Inactive" ? "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300" : p.status === "Draft" ? "bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300" : "bg-muted text-muted-foreground";
  return <span className={cn("px-2 py-0.5 rounded-full font-semibold whitespace-nowrap", c)}>{st}</span>;
}

function ResendDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast(); const st = p.stats || {};
  const [mode, setMode] = useState<"pending" | "all" | "reaccept">(p.preset || "pending");
  const [msg, setMsg] = useState(""); const [note, setNote] = useState(""); const [restart, setRestart] = useState(false); const [busy, setBusy] = useState(false);
  const halts = p.requirement === "Mandatory" && p.blockAccess;
  async function go() {
    setBusy(true);
    try {
      const r = await apiFetch<any>(`/policies/${p.id}/resend`, { method: "POST", body: JSON.stringify({ scope: mode === "pending" ? "pending" : "all", reaccept: mode === "reaccept", changeNote: note.trim() || undefined, message: msg.trim() || undefined, restartClock: mode !== "reaccept" && restart }) });
      toast({ title: mode === "reaccept" ? `Version ${r.version} published — everyone must accept again` : `Sent to ${r.notified} people`, description: mode === "reaccept" ? `${r.notified} people notified` : undefined }); onDone(); onClose();
    } catch (e: any) { if (!e?.cancelled) toast({ title: "Could not send", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  const opt = (k: typeof mode, t: string, d: string) => <label className={cn("flex gap-2 rounded-lg border p-2.5 cursor-pointer text-sm", mode === k && "border-primary bg-primary/5")}><input type="radio" className="mt-1" checked={mode === k} onChange={() => setMode(k)} /><div><div className="font-medium">{t}</div><div className="text-xs text-muted-foreground">{d}</div></div></label>;
  return (
    <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Resend — {p.title}</DialogTitle><DialogDescription>{p.code} · version {p.version} · {st.accepted ?? 0} of {st.audience ?? 0} accepted</DialogDescription></DialogHeader>
      <div className="space-y-2">
        {opt("pending", `Remind people who have not accepted (${st.pending ?? 0})`, "In-app, email and push to everyone still pending.")}
        {opt("all", `Send to everyone (${st.audience ?? 0})`, "Everyone in the audience, including those who already accepted, is asked to read it again. Their acceptance stays valid.")}
        {opt("reaccept", "Ask everyone to accept again", `Publishes the same text as version ${p.version + 1}. Every acceptance must be given again${halts ? `; access is halted ${p.dueDays ? `after ${p.dueDays} days` : "immediately"} for anyone who has not` : ""}.`)}
        {mode === "reaccept" && <div className="space-y-1"><div className="text-xs font-medium">Reason (shown to users as “What changed”)</div><Input minChars={3} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Annual re-acceptance 2026" /></div>}
        <div className="space-y-1"><div className="text-xs font-medium">Message to add (optional)</div><Input value={msg} onChange={e => setMsg(e.target.value)} placeholder="e.g. Please complete this by Friday." /></div>
        {mode !== "reaccept" && halts && <label className="flex items-center gap-2 text-sm"><Switch checked={restart} onCheckedChange={setRestart} />Restart the {p.dueDays}-day deadline from today{p.dueAt ? ` (now ${fmtDate(p.dueAt)})` : ""}</label>}
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={go} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}{mode === "reaccept" ? "Publish & send" : "Send"}</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function ActivateDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast(); const [restart, setRestart] = useState(true); const [notify, setNotify] = useState(true); const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { const r = await apiFetch<any>(`/policies/${p.id}/activate`, { method: "POST", body: JSON.stringify({ restartClock: restart, notify }) }); toast({ title: "Activated", description: notify ? `${r.notified} people reminded` : undefined }); onDone(); onClose(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Could not activate", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Activate {p.title}</DialogTitle><DialogDescription>Version {p.version} applies again to its audience. Earlier acceptances of this version still count.</DialogDescription></DialogHeader>
      <div className="space-y-3 text-sm">
        {p.requirement === "Mandatory" && <label className="flex items-center gap-2"><Switch checked={restart} onCheckedChange={setRestart} />Give people {p.dueDays} days from today{p.blockAccess ? " before access is halted" : ""}</label>}
        <label className="flex items-center gap-2"><Switch checked={notify} onCheckedChange={setNotify} />Remind people who have not accepted</label>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={go} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Activate</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

/** Line diff (LCS) — small texts only. */
function diffLines(a: string, b: string) {
  const x = (a || "").split("\n"), y = (b || "").split("\n"); const n = x.length, m = y.length;
  if (n * m > 400_000) return [...x.map(t => ({ t, k: "-" })), ...y.map(t => ({ t, k: "+" }))];
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: { t: string; k: string }[] = []; let i = 0, j = 0;
  while (i < n && j < m) { if (x[i] === y[j]) { out.push({ t: x[i], k: " " }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: x[i++], k: "-" }); else out.push({ t: y[j++], k: "+" }); }
  while (i < n) out.push({ t: x[i++], k: "-" }); while (j < m) out.push({ t: y[j++], k: "+" });
  return out;
}

function HistorySheet({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["policy-history", p.id], queryFn: () => apiFetch<any>(`/policies/${p.id}/history`) });
  const versions: any[] = data?.versions || [];
  const items = useMemo(() => [...(p.unpublishedChanges && data ? [{ version: "draft", title: data.policy.title, body: data.policy.body, requirement: data.policy.requirement, changeNote: "Unpublished changes (working copy)" }] : []), ...versions], [versions, data, p.unpublishedChanges]);
  const [sel, setSel] = useState<any>(null); const [cmp, setCmp] = useState<string>("prev");
  const cur = sel ?? items[0]?.version;
  const vi = items.findIndex(v => v.version === cur); const v = items[vi];
  const other = cmp === "none" ? null : cmp === "prev" ? items[vi + 1] : items.find(x => String(x.version) === cmp);
  const diff = useMemo(() => v && other ? diffLines(other.body, v.body) : null, [v, other]);
  async function restore(ver: number) {
    if (!await confirmDialog(`Copy the text of version ${ver} into the working copy? Users stay on version ${p.version} until you publish it as version ${p.version + 1}.`, { title: "Restore version", confirmText: "Copy as changes" })) return;
    try { const r = await apiFetch<any>(`/policies/${p.id}/restore/${ver}`, { method: "POST" }); toast({ title: "Restored as unpublished changes", description: r.note }); onDone(); qc.invalidateQueries({ queryKey: ["policy-history", p.id] }); onClose(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Could not restore", description: e.message, variant: "destructive" }); }
  }
  return (
    <Sheet open onOpenChange={o => !o && onClose()}><SheetContent className="w-full sm:max-w-[900px] overflow-y-auto">
      <SheetHeader><SheetTitle>{p.title} — version history</SheetTitle><SheetDescription>{p.code} · users are on version {p.version} · every published version is kept unchanged with its text fingerprint</SheetDescription></SheetHeader>
      <div className="mt-4 grid md:grid-cols-[230px_1fr] gap-4">
        <div className="border rounded-lg divide-y text-xs self-start">{items.map(x => (
          <button key={x.version} onClick={() => { setSel(x.version); setCmp("prev"); }} className={cn("w-full text-left px-3 py-2 hover:bg-muted/50", cur === x.version && "bg-primary/5 border-l-2 border-primary")}>
            <div className="flex gap-1.5 items-center"><b>{x.version === "draft" ? "Working copy" : `v${x.version}`}</b>{x.version === p.version && <span className="px-1 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300 text-[10px] font-semibold">current</span>}<span className="ml-auto text-muted-foreground">{x.publishedAt ? fmtDate(x.publishedAt) : ""}</span></div>
            <div className="text-muted-foreground truncate">{x.changeNote}</div>
            {x.version !== "draft" && <div className="text-muted-foreground">{x.accepted} accepted · {String(x.publishedBy || "").replace(/ <.*>$/, "")}</div>}
          </button>))}
          {!items.length && <div className="px-3 py-3 text-muted-foreground">Loading…</div>}</div>
        {v && <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-semibold text-sm">{v.title}</div><span className="text-xs text-muted-foreground">{v.requirement}{v.sha256 ? ` · #${String(v.sha256).slice(0, 10)}` : ""}</span>
            <select className="h-8 ml-auto rounded-md border bg-background px-2 text-xs" value={cmp} onChange={e => setCmp(e.target.value)}>
              <option value="none">Show text only</option><option value="prev">Compare with previous</option>
              {items.filter(x => x.version !== v.version).map(x => <option key={x.version} value={String(x.version)}>Compare with {x.version === "draft" ? "working copy" : `v${x.version}`}</option>)}
            </select>
            {v.version !== "draft" && p.status !== "Retired" && <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => restore(v.version)}><Undo2 className="w-3.5 h-3.5" />Restore this text</Button>}
          </div>
          {other && other.title !== v.title && <div className="text-xs">Title: <span className="line-through text-red-600">{other.title}</span> → <span className="text-emerald-700">{v.title}</span></div>}
          {other && other.requirement !== v.requirement && <div className="text-xs">Acceptance: <span className="line-through text-red-600">{other.requirement}</span> → <span className="text-emerald-700">{v.requirement}</span></div>}
          {diff ? <><div className="text-[11px] text-muted-foreground">Changes from {other.version === "draft" ? "working copy" : `v${other.version}`}: <span className="text-emerald-700">+{diff.filter(d => d.k === "+").length}</span> / <span className="text-red-600">−{diff.filter(d => d.k === "-").length}</span> lines{!diff.some(d => d.k !== " ") ? " — text identical" : ""}</div>
            <div className="border rounded-lg text-sm leading-relaxed max-h-[55vh] overflow-y-auto font-[inherit]">{diff.map((d, i) => <div key={i} className={cn("px-3 whitespace-pre-wrap", d.k === "+" ? "bg-emerald-50 dark:bg-emerald-900/20" : d.k === "-" ? "bg-red-50 dark:bg-red-900/20 line-through text-red-700 dark:text-red-300" : "")}>{d.t || " "}</div>)}</div></>
            : <div className="whitespace-pre-wrap text-sm leading-relaxed border rounded-lg p-3 bg-muted/30 max-h-[55vh] overflow-y-auto">{v.body}</div>}
        </div>}
      </div>
      <section className="mt-5"><h4 className="text-xs font-semibold mb-1">Admin activity</h4>
        <div className="border rounded-lg divide-y text-xs max-h-[30vh] overflow-y-auto">{(data?.events || []).map((e: any, i: number) => <div key={i} className="px-3 py-1.5 flex gap-2 flex-wrap"><span className="font-medium capitalize">{String(e.action).replace(/-/g, " ")}</span><span className="text-muted-foreground flex-1 min-w-[200px]">{e.summary}</span><span className="text-muted-foreground">{fmtDateTime(e.at)} · {String(e.by || "").replace(/ <.*>$/, "")}</span></div>)}
          {data && !data.events?.length && <div className="px-3 py-2 text-muted-foreground">No activity recorded.</div>}</div></section>
    </SheetContent></Sheet>
  );
}

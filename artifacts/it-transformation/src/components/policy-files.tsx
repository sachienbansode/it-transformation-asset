/** 2.27 (ITH-220) — supporting files on a policy (Word, Excel, slides, images, zip …). Anyone who can see the policy can
 *  download them; Policy Register users add / remove them; the Super Admin sets the allowed types and size limit. */
import React, { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { fmtDateTime } from "@/lib/date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { reasonDialog } from "@/components/confirm-dialog";
import { Paperclip, Download, Trash2, Upload, Loader2, Settings2 } from "lucide-react";

const size = (b: number) => b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;
const base = () => (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
type Cfg = { types: string[]; maxMB: number; maxFiles: number; serverMaxMB: number; blocked: string[]; canEdit: boolean };

export function PolicySupportingFiles({ policyId, edit = false, compact = false }: { policyId: number; edit?: boolean; compact?: boolean }) {
  const { toast } = useToast(); const qc = useQueryClient(); const inp = useRef<HTMLInputElement>(null);
  const { data: files = [], refetch } = useQuery<any[]>({ queryKey: ["policy-files", policyId], queryFn: () => apiFetch(`/policies/${policyId}/files`) });
  const { data: cfg } = useQuery<Cfg>({ queryKey: ["policy-file-settings"], queryFn: () => apiFetch("/policy-file-settings"), enabled: edit });
  const [desc, setDesc] = useState(""); const [busy, setBusy] = useState(false);
  if (!edit && !files.length) return null;
  async function add(list: FileList | null) {
    const f = list?.[0]; if (!f || !cfg) return;
    const ext = (f.name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
    if (!cfg.types.includes(ext)) { toast({ title: `.${ext || "?"} files are not allowed`, description: `Allowed: ${cfg.types.map(t => "." + t).join(", ")}`, variant: "destructive" }); return; }
    if (f.size > cfg.maxMB * 1048576) { toast({ title: `Larger than ${cfg.maxMB} MB`, variant: "destructive" }); return; }
    setBusy(true);
    try {
      const { uploadURL, objectPath } = await apiFetch<any>("/storage/uploads/request-url", { method: "POST", body: JSON.stringify({ name: f.name, size: f.size, contentType: f.type || "application/octet-stream", purpose: "policy-support" }) });
      const r = await fetch(uploadURL, { method: "PUT", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f, credentials: "include" });
      if (!r.ok) throw new Error(r.status === 413 ? `the web server refused a ${(f.size / 1048576).toFixed(1)} MB file (IT: raise nginx client_max_body_size)` : (await r.json().catch(() => ({} as any))).error || `HTTP ${r.status}`);
      await apiFetch(`/policies/${policyId}/files`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ objectPath, fileName: f.name, description: desc }) });
      toast({ title: `Added ${f.name}` }); setDesc(""); refetch(); qc.invalidateQueries({ queryKey: ["policies"] });
    } catch (e: any) { if (!e?.cancelled) toast({ title: "Not added", description: e.message, variant: "destructive" }); }
    finally { setBusy(false); if (inp.current) inp.current.value = ""; }
  }
  async function remove(f: any) {
    const reason = await reasonDialog(`Remove “${f.name}” from this policy? Users will no longer see it. It is kept in the records.`, { title: "Remove supporting file", confirmText: "Remove", destructive: true, label: "Reason (kept in the audit log)", minLength: 5 });
    if (!reason) return;
    try { await apiFetch(`/policies/${policyId}/files/${f.id}/remove`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ reason }) }); toast({ title: "Removed" }); refetch(); }
    catch (e: any) { if (!e?.cancelled) toast({ title: "Not removed", description: e.message, variant: "destructive" }); }
  }
  return (
    <div className="rounded-lg border p-3 space-y-2" data-testid="policy-files">
      <div className="text-xs font-medium flex items-center gap-1.5"><Paperclip className="w-3.5 h-3.5" />Supporting files{files.length ? ` (${files.length})` : ""}
        {!edit && <span className="font-normal text-muted-foreground">— download for reference</span>}</div>
      {files.length > 0 && <div className="divide-y border rounded-md">{files.map(f => (
        <div key={f.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
          <div className="min-w-0 flex-1"><div className="truncate font-medium">{f.name}</div>
            <div className="text-[11px] text-muted-foreground truncate">{[f.description, size(f.size), !compact && `added by ${f.by} · ${fmtDateTime(f.at)}`].filter(Boolean).join(" · ")}</div></div>
          <a href={`${base()}/api/policies/${policyId}/files/${f.id}/download`} className="inline-flex items-center gap-1 rounded-md border px-2 h-7 text-xs hover:bg-muted" data-testid={`policy-file-dl-${f.id}`}><Download className="w-3.5 h-3.5" />Download</a>
          {edit && <Button size="sm" variant="ghost" className="h-7 text-red-600" onClick={() => remove(f)} aria-label={`Remove ${f.name}`}><Trash2 className="w-3.5 h-3.5" /></Button>}
        </div>))}</div>}
      {edit && cfg && <div className="flex flex-wrap items-center gap-2">
        <Input className="h-8 text-sm flex-1 min-w-[180px]" placeholder="Short description (optional), e.g. Leave form" value={desc} onChange={e => setDesc(e.target.value)} />
        <input ref={inp} type="file" className="hidden" accept={cfg.types.map(t => "." + t).join(",")} onChange={e => add(e.target.files)} data-testid="policy-file-input" />
        <Button size="sm" variant="outline" className="gap-1" disabled={busy || files.length >= cfg.maxFiles} onClick={() => inp.current?.click()}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}Add file</Button>
        <div className="basis-full text-[11px] text-muted-foreground">Allowed: {cfg.types.map(t => "." + t).join(", ")} · up to {cfg.maxMB} MB each · {cfg.maxFiles} files per policy. Users who can see this policy can download them.</div>
      </div>}
    </div>
  );
}

/** Super Admin: which file types may be added as supporting files, size and count limits. */
export function SupportingFileSettings({ onClose }: { onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data: cfg } = useQuery<Cfg>({ queryKey: ["policy-file-settings"], queryFn: () => apiFetch("/policy-file-settings") });
  const [types, setTypes] = useState<string | null>(null); const [maxMB, setMaxMB] = useState<string | null>(null); const [maxFiles, setMaxFiles] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await apiFetch("/policy-file-settings", { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ types: (types ?? cfg!.types.join(", ")).split(/[,;\s]+/).filter(Boolean), maxMB: Number(maxMB ?? cfg!.maxMB), maxFiles: Number(maxFiles ?? cfg!.maxFiles) }) });
      toast({ title: "Supporting file settings saved" }); qc.invalidateQueries({ queryKey: ["policy-file-settings"] }); onClose();
    } catch (e: any) { if (!e?.cancelled) toast({ title: "Not saved", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={o => !o && !busy && onClose()}><DialogContent className="max-w-lg" data-testid="policy-file-settings">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><Settings2 className="w-4 h-4" />Supporting file settings</DialogTitle>
        <DialogDescription>Which files can be attached to policies as supporting files. Users who can see a policy can download them. {cfg && !cfg.canEdit ? "Only the Super Admin can change these." : ""}</DialogDescription></DialogHeader>
      {cfg && <div className="space-y-3">
        <div className="space-y-1"><div className="text-xs font-medium">Allowed file types (extensions, comma separated)</div>
          <Input disabled={!cfg.canEdit} value={types ?? cfg.types.join(", ")} onChange={e => setTypes(e.target.value)} data-testid="pf-types" />
          <div className="text-[11px] text-muted-foreground">Never allowed: {cfg.blocked.map(t => "." + t).join(", ")} (programs, scripts, web pages).</div></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1"><div className="text-xs font-medium">Size limit per file (MB)</div><Input disabled={!cfg.canEdit} type="number" min={1} max={cfg.serverMaxMB} value={maxMB ?? cfg.maxMB} onChange={e => setMaxMB(e.target.value)} /><div className="text-[11px] text-muted-foreground">Server limit {cfg.serverMaxMB} MB</div></div>
          <div className="space-y-1"><div className="text-xs font-medium">Files per policy</div><Input disabled={!cfg.canEdit} type="number" min={1} max={50} value={maxFiles ?? cfg.maxFiles} onChange={e => setMaxFiles(e.target.value)} /></div>
        </div>
        <div className="flex gap-2 pt-1">{cfg.canEdit && <Button disabled={busy} onClick={save}>{busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}Save</Button>}<Button variant="outline" onClick={onClose}>Close</Button></div>
      </div>}
    </DialogContent></Dialog>
  );
}

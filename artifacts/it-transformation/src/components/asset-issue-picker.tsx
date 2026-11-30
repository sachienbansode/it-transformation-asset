/** 2.22 — choose assets to issue (Handovers and Asset Registry). Ready to issue = In Stock, or In Use with nobody holding it. */
import React, { useState } from "react";
import { Link } from "wouter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Search, PackageCheck, UserCheck, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";

export const issuable = (a: any) => a && a.isActive !== false && (a.status === "In Stock" || (a.status === "In Use" && !a.ownerName && !a.ownerId));

/** 2.24 — held by an employee and can be moved straight to another one (returned to store + issued in one step) */
export const reassignable = (a: any) => a && a.isActive !== false && (a.status === "Allocated" || (a.status === "In Use" && !!a.ownerName));
export const holderOf = (a: any) => reassignable(a) ? `${a.ownerName || "an employee"}${a.ownerEmployeeCode ? ` (${a.ownerEmployeeCode})` : ""}` : "";

export function PickAssets({ assets, onClose, onPick }: { assets: any[]; onClose: () => void; onPick: (a: any[]) => void }) {
  const [q, setQ] = useState(""); const [sel, setSel] = useState<number[]>([]); const [tab, setTab] = useState<"ready" | "held" | "other">("ready");
  const all = assets.filter(a => a.isActive !== false);
  const groups = { ready: all.filter(issuable), held: all.filter(a => !issuable(a) && (a.status === "Allocated" || a.ownerName)), other: all.filter(a => !issuable(a) && !(a.status === "Allocated" || a.ownerName)) };
  const match = (a: any) => !q.trim() || [a.assetTag, a.name, a.serialNumber, a.type, a.model, a.ownerName, a.location].some((v: string) => v?.toLowerCase().includes(q.trim().toLowerCase()));
  const list = groups[tab].filter(match);
  const toggle = (id: number) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const TABS: [typeof tab, string, any][] = [["ready", "Ready to issue", PackageCheck], ["held", "With employees", UserCheck], ["other", "Repair / retired / other", Wrench]];
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col" data-testid="pick-assets">
        <DialogHeader>
          <DialogTitle>Issue or reassign assets</DialogTitle>
          <DialogDescription>Tick one or more assets for the same employee, then continue. Assets under “With employees” are reassigned: returned to store from the current holder and issued to the new employee in one step.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1">{TABS.map(([k, l, I]) => <button key={k} type="button" onClick={() => setTab(k)} data-testid={`pick-tab-${k}`} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs", tab === k ? "border-primary bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted")}><I className="w-3.5 h-3.5" />{l} ({groups[k].length})</button>)}</div>
        <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" autoFocus placeholder="Search tag, name, serial, model, type…" value={q} onChange={e => setQ(e.target.value)} data-testid="pick-search" /></div>
        <div className="flex-1 overflow-y-auto border rounded-[10px] divide-y min-h-[160px]">
          {!all.length && <div className="p-6 text-center text-sm text-muted-foreground space-y-2"><div>There are no assets in the register yet.</div><Link href="/asset-registry" className="text-primary hover:underline">Add or import assets in the Asset Registry</Link></div>}
          {!!all.length && !list.length && <div className="p-6 text-center text-sm text-muted-foreground">{q.trim() ? `Nothing matches “${q.trim()}” here.` : tab === "ready" ? <>Nothing is ready to issue. {groups.held.length ? `${groups.held.length} asset(s) are with employees — see “With employees” to reassign.` : ""} Add new assets in the Asset Registry, or mark returned ones “Back to store”.</> : "Nothing here."}</div>}
          {list.map(a => {
            const ok = issuable(a) || reassignable(a);
            return (
              <label key={a.id} className={cn("flex items-center gap-3 px-3 py-2", ok ? "hover:bg-accent/40 cursor-pointer" : "opacity-80")}>
                {ok ? <Checkbox checked={sel.includes(a.id)} onCheckedChange={() => toggle(a.id)} data-testid={`pick-${a.assetTag}`} /> : <span className="w-4" />}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{a.assetTag} <span className="font-normal text-muted-foreground">· {a.type}{a.model ? ` · ${a.model}` : ""}</span></div>
                  <div className="text-xs text-muted-foreground truncate">{a.name}{a.serialNumber ? ` · SN ${a.serialNumber}` : ""}{a.location ? ` · ${a.location}` : ""}</div>
                </div>
                <span className="text-[11px] text-muted-foreground text-right">{a.status}{a.ownerName ? <><br />with {a.ownerName}</> : null}</span>
              </label>
            );
          })}
        </div>
        <div className="flex justify-start gap-2 pt-3 border-t">
          <Button disabled={!sel.length} onClick={() => onPick(all.filter(a => sel.includes(a.id)))} data-testid="pick-continue">Continue with {sel.length || ""} asset{sel.length === 1 ? "" : "s"}</Button>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

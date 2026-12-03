import React, { useEffect, useState } from "react";
import { PolicyPdfViewer } from "@/components/policy-pdf-viewer";
import { PolicySupportingFiles } from "@/components/policy-files";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/date";
import { cn } from "@/lib/utils";
import { FileCheck2, ShieldAlert, Loader2 } from "lucide-react";

/* Policies & notices the signed-in user must act on. Overdue mandatory policies block the app until accepted. */

export function useMyPolicies() {
  return useQuery({ queryKey: ["my-policies"], queryFn: () => apiFetch<any>("/my-policies"), refetchInterval: 5 * 60_000, refetchOnWindowFocus: true, retry: false });
}

/** Read-and-accept panel used by the gate and by My Policies. */
export function PolicyReader({ p, onDone, compact = false }: { p: any; onDone: () => void; compact?: boolean }) {
  const { toast } = useToast(); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  const [ackAt, setAckAt] = useState<string | null>(p.acknowledgedAt || null);
  // 2.30 (ITH-224): opening the policy is recorded (per version) for the "opened" figures
  useEffect(() => { apiFetch(`/my-policies/${p.id}/read`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({}) }).catch(() => {}); }, [p.id, p.version]);
  async function markRead() {
    setBusy(true);
    try { await apiFetch(`/my-policies/${p.id}/read`, { method: "POST", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ acknowledge: true }) }); setAckAt(new Date().toISOString()); toast({ title: `Marked as read: ${p.title}` }); onDone(); }
    catch (e: any) { toast({ title: "Could not record", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  async function decide(decision: "Accepted" | "Declined" | "Withdrawn") {
    setBusy(true);
    try { await apiFetch(`/my-policies/${p.id}/decision`, { method: "POST", body: JSON.stringify({ decision, version: p.version, confirm: decision === "Accepted" ? ok : undefined }) });
      toast({ title: decision === "Accepted" ? `Accepted: ${p.title}` : decision === "Declined" ? "Declined — you can change this later in My Policies" : "Consent withdrawn" }); onDone(); }
    catch (e: any) { toast({ title: "Could not record", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  }
  const accepted = p.decision === "Accepted";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={cn("px-2 py-0.5 rounded-full font-semibold", p.mustAccept === false ? "bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300" : p.requirement === "Mandatory" ? "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300" : p.requirement === "Optional" ? "bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300" : "bg-muted text-muted-foreground")}>{p.mustAccept === false ? "For information" : p.requirement}</span>
        <span className="text-muted-foreground">{p.category} · {p.code} · version {p.version} · published {fmtDate(p.publishedAt)}{p.dueAt ? ` · accept by ${fmtDate(p.dueAt)}` : ""}</span>
      </div>
      {p.changeNote && p.version > 1 && <div className="text-xs rounded-md bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 px-2.5 py-1.5">What changed: {p.changeNote}</div>}
      {p.body && <div className={cn("whitespace-pre-wrap text-sm leading-relaxed border rounded-lg p-3 bg-muted/30 overflow-y-auto", compact ? "max-h-[30vh]" : "max-h-[45vh]")}>{p.body}</div>}
      {p.documentId && <PolicyPdfViewer src={`/api/policies/${p.id}/document?version=${p.version}`} height={compact ? "45vh" : "65vh"} />}
      <PolicySupportingFiles policyId={p.id} compact={compact} />
      {p.mustAccept === false ? <div className="space-y-2" data-testid="policy-info-only">
          <div className="text-xs rounded-md bg-sky-50 dark:bg-sky-900/20 text-sky-800 dark:text-sky-300 px-2.5 py-1.5">Shared with you for information — acceptance is not required.</div>
          {ackAt ? <div className="text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2"><FileCheck2 className="w-4 h-4" />You marked this as read on {fmtDate(ackAt)}.</div>
            : <Button variant="outline" size="sm" disabled={busy} onClick={markRead} data-testid="policy-mark-read">{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Mark as read (optional)</Button>}
        </div>
      : accepted ? <div className="text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2"><FileCheck2 className="w-4 h-4" />You accepted this on {fmtDate(p.decidedAt)}.
          {p.allowWithdraw && <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => decide("Withdrawn")}>Withdraw consent</Button>}</div>
        : <>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ok} onChange={e => setOk(e.target.checked)} />I have read and understood this {p.category.toLowerCase()}{p.requirement === "Information" ? "" : " and I accept it"}.</label>
          <div className="flex gap-2 flex-wrap">
            <Button disabled={!ok || busy} onClick={() => decide("Accepted")}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}{p.requirement === "Information" ? "Acknowledge" : "Accept"}</Button>
            {p.requirement === "Optional" && <Button variant="outline" disabled={busy} onClick={() => decide("Declined")}>{p.decision === "Declined" ? "Keep declined" : "Decline"}</Button>}
          </div>
          <p className="text-[11px] text-muted-foreground">Your decision is recorded with the version, date, time and browser.</p>
        </>}
    </div>
  );
}

/** Shown on every page: blocks when a mandatory policy is overdue; otherwise reminds once per session. */
export function PolicyGate() {
  const { data } = useMyPolicies(); const qc = useQueryClient(); const [loc] = useLocation();
  const [later, setLater] = useState(() => { try { return sessionStorage.getItem("policyLater") === "1"; } catch { return false; } });
  if (!data || loc.startsWith("/my-policies")) return null;
  const blocking = data.policies.filter((p: any) => p.halts);
  const mandatory = data.policies.filter((p: any) => p.pending && p.requirement !== "Optional");
  const list = blocking.length ? blocking : later ? [] : mandatory;
  if (!list.length) return null;
  const p = list[0]; const block = blocking.length > 0;
  const done = () => { qc.invalidateQueries({ queryKey: ["my-policies"] }); qc.invalidateQueries(); };
  return (
    <Dialog open onOpenChange={o => { if (!o && !block) { setLater(true); try { sessionStorage.setItem("policyLater", "1"); } catch { /* ignore */ } } }}>
      <DialogContent className="max-w-2xl" onEscapeKeyDown={e => block && e.preventDefault()} onPointerDownOutside={e => block && e.preventDefault()} hideClose={block}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldAlert className="w-5 h-5 text-primary" />{p.title}</DialogTitle>
          <DialogDescription>{block ? "Your access to IT Hub is halted until you accept this." : `Please read and accept${p.dueAt ? ` by ${fmtDate(p.dueAt)}` : ""}${p.blockAccess ? " — after that your access to IT Hub will be halted until you accept" : ""}.`}{list.length > 1 ? ` (${list.length} to review)` : ""}</DialogDescription>
        </DialogHeader>
        <PolicyReader key={`${p.id}-${p.version}`} p={p} onDone={done} compact />
        {!block && <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={() => { setLater(true); try { sessionStorage.setItem("policyLater", "1"); } catch { /* ignore */ } }}>Remind me later</Button></div>}
      </DialogContent>
    </Dialog>
  );
}

import React, { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { reasonDialog } from "@/components/confirm-dialog";
import { Input } from "@/components/ui/input";
import { fmtDateTime } from "@/lib/date";
import { ArrowLeft, Lock, ShieldCheck, UserX, History, Database } from "lucide-react";

/* 2.21 (ITH-210) — IT Assets › Data collection: what the NIYTRI agent collects and IT Hub shows, employee exclusions, change history.
   Device health, sign-in / sign-out and failed sign-ins are always collected. Switching an item off stops collecting it and hides
   what was already collected; the data stays in the database and shows again when switched back on. */
const ITEM_LABEL: Record<string, string> = { usage: "Active / idle time", apps: "Applications used", software: "Installed software", network: "Network details", lockEvents: "Screen lock / unlock", exclusion: "Exclusion list" };

export default function AgentCollection() {
  const { toast } = useToast();
  const { data, refetch, error } = useQuery<any>({ queryKey: ["agent-collection"], queryFn: () => apiFetch("/agent-collection") });
  const [pick, setPick] = useState<any>(null); const [uq, setUq] = useState("");
  const { data: people = [] } = useQuery<any[]>({ queryKey: ["asset-people"], queryFn: () => apiFetch("/asset-people") });
  const matches = uq.trim().length > 1 ? (people as any[]).filter((p: any) => [p.name, p.email, p.employeeCode].some((v: string) => v?.toLowerCase().includes(uq.trim().toLowerCase()))).slice(0, 8) : [];
  if (error) return <div className="p-6 text-sm text-muted-foreground">{(error as any).message}</div>;
  if (!data) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  const edit = data.canEdit;
  async function toggle(it: any, on: boolean) {
    const reason = await reasonDialog(`${on ? "Start" : "Stop"} collecting “${it.label}”? ${on ? "Devices start sending it at their next report, and data already collected is shown again." : "Devices stop sending it and IT Hub stops showing it. Data already collected stays in the database."}`, { title: `${it.label}: ${on ? "on" : "off"}`, confirmText: on ? "Switch on" : "Switch off", destructive: !on, label: "Reason (kept in the history)", minLength: 10 });
    if (!reason) return;
    try { await apiFetch(`/agent-collection/${it.key}`, { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ enabled: on, reason }) }); toast({ title: `${it.label} switched ${on ? "on" : "off"}` }); refetch(); }
    catch (e: any) { toast({ title: "Not changed", description: e.message, variant: "destructive" }); }
  }
  async function exclude(u: any, on: boolean) {
    const reason = await reasonDialog(on ? `Exclude ${u.name} from optional device data? Only device health and sign-in activity are collected for their devices; data already collected is no longer shown.` : `Take ${u.name} off the exclusion list? Optional data is collected and shown again as set above.`, { title: on ? "Add to exclusion list" : "Remove from exclusion list", confirmText: on ? "Exclude" : "Remove", label: "Reason (kept in the history)", minLength: 10 });
    if (!reason) return;
    try { await apiFetch(`/agent-collection/exclusions/${u.id || u.userId}`, { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ excluded: on, reason }) }); toast({ title: on ? `${u.name} excluded` : `${u.name} removed from the list` }); setPick(null); refetch(); }
    catch (e: any) { toast({ title: "Not changed", description: e.message, variant: "destructive" }); }
  }
  const mand = data.items.filter((i: any) => i.mandatory), opt = data.items.filter((i: any) => !i.mandatory);
  return (
    <div className="space-y-5 max-w-5xl" data-testid="agent-collection">
      <div>
        <Link href="/asset-agents" className="text-xs text-muted-foreground hover:underline inline-flex items-center gap-1"><ArrowLeft className="w-3 h-3" />Devices &amp; Health</Link>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><Database className="w-6 h-6 text-[#2D7FF9]" />Data collection</h1>
        <p className="text-sm text-muted-foreground">What the NIYTRI agent collects from devices and what IT Hub shows. Switching an item off stops collecting it and hides what was already collected — the data stays in the database and is shown again when switched back on. {edit ? "" : "Only the Super Admin can change these settings."}</p>
      </div>

      <Card><CardContent className="p-4 space-y-2">
        <div className="text-sm font-semibold flex items-center gap-1.5"><Lock className="w-4 h-4" />Always collected</div>
        <div className="divide-y border rounded-lg">{mand.map((i: any) => <div key={i.key} className="flex items-center gap-3 px-3 py-2.5" data-testid={`col-${i.key}`}>
          <div className="flex-1"><div className="text-sm font-medium">{i.label}</div><div className="text-xs text-muted-foreground">{i.what}</div></div>
          <span className="text-[11px] rounded-full bg-muted px-2 py-0.5 text-muted-foreground inline-flex items-center gap-1"><Lock className="w-3 h-3" />Mandatory</span>
          <Switch checked disabled /></div>)}</div>
        <div className="text-sm font-semibold flex items-center gap-1.5 pt-3"><ShieldCheck className="w-4 h-4" />Optional</div>
        <div className="divide-y border rounded-lg">{opt.map((i: any) => <div key={i.key} className="flex items-center gap-3 px-3 py-2.5" data-testid={`col-${i.key}`}>
          <div className="flex-1"><div className="text-sm font-medium">{i.label} {!i.enabled && <span className="ml-1 text-[10px] rounded bg-muted px-1.5 py-0.5 text-muted-foreground">OFF — not collected, not shown</span>}</div><div className="text-xs text-muted-foreground">{i.what}</div></div>
          <Switch checked={i.enabled} disabled={!edit} onCheckedChange={v => toggle(i, v)} data-testid={`col-switch-${i.key}`} /></div>)}</div>
        <div className="text-[11px] text-muted-foreground">Never collected: keystrokes, screenshots, window titles, browsing history, file contents.</div>
      </CardContent></Card>

      <Card><CardContent className="p-4 space-y-3" data-testid="exclusion-list">
        <div className="text-sm font-semibold flex items-center gap-1.5"><UserX className="w-4 h-4" />Exclusion list ({data.exclusions.length})</div>
        <div className="text-xs text-muted-foreground">For these employees only the mandatory data is collected (device health, sign-in activity). Their optional data already collected is not shown.</div>
        {edit && <div className="flex gap-2 items-end flex-wrap"><div className="flex-1 min-w-[240px] relative"><Input value={pick ? `${pick.name} (${pick.employeeCode || "—"})` : uq} onChange={e => { setPick(null); setUq(e.target.value); }} placeholder="Find an employee to exclude (name, code or email)…" data-testid="exclude-search" />
            {!pick && matches.length > 0 && <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow">{matches.map((m: any) => <button key={m.id} type="button" className="block w-full text-left px-3 py-1.5 text-sm hover:bg-muted" onClick={() => { setPick(m); setUq(""); }}>{m.name} <span className="text-xs text-muted-foreground">{m.employeeCode} · {m.email}</span></button>)}</div>}</div>
          <Button size="sm" disabled={!pick} onClick={() => pick && exclude(pick, true)} data-testid="exclude-add">Add to exclusion list</Button></div>}
        <div className="divide-y border rounded-lg text-sm">
          {data.exclusions.map((x: any) => <div key={x.userId} className="flex items-center gap-3 px-3 py-2">
            <div className="flex-1"><div className="font-medium">{x.name} <span className="text-xs text-muted-foreground">{x.employeeCode} · {x.department || "—"} · {x.devices} device(s)</span></div><div className="text-xs text-muted-foreground">{x.reason} — {String(x.setBy || "").replace(/ <.*>$/, "")}, {fmtDateTime(x.setAt)}</div></div>
            {edit && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => exclude({ id: x.userId, name: x.name }, false)}>Remove</Button>}
          </div>)}
          {!data.exclusions.length && <div className="px-3 py-3 text-xs text-muted-foreground">Nobody is excluded.</div>}
        </div>
      </CardContent></Card>

      <Card><CardContent className="p-4 space-y-2" data-testid="collection-history">
        <div className="text-sm font-semibold flex items-center gap-1.5"><History className="w-4 h-4" />Change history</div>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground border-b"><th className="py-1.5 pr-3">When</th><th className="pr-3">What</th><th className="pr-3">Change</th><th className="pr-3">Reason</th><th>By</th></tr></thead>
          <tbody>{data.history.map((h: any) => <tr key={h.id} className="border-b align-top">
            <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDateTime(h.changedAt)}</td>
            <td className="pr-3">{ITEM_LABEL[h.item] || h.item}{h.userName ? ` — ${h.userName} (${h.employeeCode || "—"})` : ""}</td>
            <td className="pr-3 whitespace-nowrap">{h.oldValue} → <b>{h.newValue}</b></td>
            <td className="pr-3">{h.reason}</td>
            <td className="whitespace-nowrap">{String(h.changedBy || "").replace(/ <.*>$/, "")}</td></tr>)}
            {!data.history.length && <tr><td colSpan={5} className="py-3 text-muted-foreground">No changes yet.</td></tr>}</tbody>
        </table></div>
      </CardContent></Card>
    </div>
  );
}

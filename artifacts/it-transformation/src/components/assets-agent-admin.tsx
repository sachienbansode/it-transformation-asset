/** 2.23 — Admin › Settings › IT Assets & Agent: everything an administrator sets for IT assets and the NIYTRI agent in one place. */
import React, { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { reasonDialog } from "@/components/confirm-dialog";
import AgentCollection from "@/pages/agent-collection";
import DevicePolicy from "@/pages/device-policy";
import AgentInstall from "@/pages/agent-install";
import { cn } from "@/lib/utils";
import { Settings2, Database, ShieldCheck, Download } from "lucide-react";

const SUBS = [
  { key: "agent", label: "Agent settings", icon: Settings2 },
  { key: "collection", label: "Data collection", icon: Database },
  { key: "policy", label: "Device policy", icon: ShieldCheck },
  { key: "download", label: "Agent download & keys", icon: Download },
] as const;

export function AssetsAgentAdmin() {
  const search = useSearch(); const [, nav] = useLocation();
  const sub = (SUBS.find(x => x.key === new URLSearchParams(search).get("sub"))?.key || "agent") as typeof SUBS[number]["key"];
  return (
    <div className="space-y-4" data-testid="assets-agent-admin">
      <div className="flex flex-wrap gap-1.5">{SUBS.map(x => { const I = x.icon; return <button key={x.key} onClick={() => nav(`/admin?tab=settings&section=assets&sub=${x.key}`)} data-testid={`assets-sub-${x.key}`}
        className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm", sub === x.key ? "border-[#2D7FF9] bg-[#2D7FF9]/10 font-semibold text-[#2D7FF9]" : "text-muted-foreground hover:bg-muted")}><I className="w-4 h-4" />{x.label}</button>; })}</div>
      {sub === "agent" && <AgentSettingsCard />}
      {sub === "collection" && <AgentCollection />}
      {sub === "policy" && <DevicePolicy />}
      {sub === "download" && <AgentInstall />}
    </div>
  );
}

/** 2.34: agent settings on their own page for Agent Admins (IT Assets › Device Health › Agent settings) */
export function AgentSettingsPage() { return <div className="space-y-4 max-w-5xl"><div><h1 className="text-2xl font-bold tracking-tight">Agent settings</h1><p className="text-sm text-muted-foreground">How the NIYTRI agent reports and when it raises health items. Super Admin or Agent Admin.</p></div><AgentSettingsCard /></div>; }
/** 2.40 (ITH-249): what the agent costs on each computer, and what the chosen intervals mean */
function Footprint({ fp, f }: { fp: any; f: any }) {
  const chk = Math.max(5, Number(f.checkinMinutes) || 15), pul = Math.max(1, Number(f.pulseMinutes) || 1), sw = Math.max(6, Number(f.softwareHours) || 24);
  const reports = Math.round(1440 / chk), signals = Math.round(1440 / pul), cpuDay = fp.runCpuSec ? Math.round(reports * Number(fp.runCpuSec) + signals * 0.4) : null;
  return <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1.5" data-testid="agent-footprint">
    <div className="text-sm font-semibold">Load on each computer</div>
    <div>Per day: <b>{reports}</b> health reports, <b>{signals}</b> online signals (also bring push notifications and Refresh now), software list every <b>{sw} h</b>.{cpuDay !== null && <> About <b>{cpuDay >= 120 ? `${(cpuDay / 60).toFixed(1)} CPU-minutes` : `${cpuDay} CPU-seconds`}</b> a day ({(cpuDay * 100 / 86400).toFixed(2)}% of one core).</>}</div>
    {fp.devices ? <div className="text-muted-foreground">Measured on {fp.devices} computer(s): a health report takes {fp.runSec ?? "—"} s and {fp.runCpuSec ?? "—"} CPU-s on average (max {fp.runCpuSecMax ?? "—"}), {fp.runMemMb ?? "—"} MB while it runs; the tray / usage monitor uses {fp.monitorMemMb ?? "—"} MB and {fp.monitorCpuPct ?? "—"}% CPU.</div>
      : <div className="text-muted-foreground">No measurements yet (devices report their own use from agent 1.2.1).</div>}
    <div className="text-muted-foreground">Agent 1.6 runs reports at low priority, skips re-applying unchanged device policies, and sends the software list only on schedule. Online is shown when a computer signalled within {Math.max(3, pul * 2 + 1)} minutes. Longer intervals = lighter computers but slower Refresh now / notifications.</div>
  </div>;
}

function AgentSettingsCard() {
  const { toast } = useToast();
  const { data, refetch } = useQuery<any>({ queryKey: ["agent-settings"], queryFn: () => apiFetch("/agent-settings") });
  const [f, setF] = useState<any>(null);
  useEffect(() => { if (data && !f) setF({ ...data.values }); }, [data]);
  if (!data || !f) return null;
  const dirty = Object.keys(f).some(k => String(f[k]) !== String(data.values[k]));
  async function save() {
    const reason = await reasonDialog("Save the agent settings? Devices pick them up at their next report.", { title: "Agent settings", confirmText: "Save", label: "Reason (kept in the history)", minLength: 10 });
    if (!reason) return;
    try { const r: any = await apiFetch("/agent-settings", { method: "PUT", headers: { "X-No-Confirm": "1" }, body: JSON.stringify({ ...f, reason }) }); toast({ title: "Agent settings saved", description: r.changed.length ? `Changed: ${r.changed.join(", ")}` : "No change" }); setF(null); refetch(); }
    catch (e: any) { toast({ title: "Not saved", description: e.message, variant: "destructive" }); }
  }
  const ed = data.canEdit;
  return (
    <Card data-testid="agent-settings"><CardContent className="p-4 sm:p-5 space-y-4">
      <div><div className="font-semibold">Agent settings</div><div className="text-xs text-muted-foreground">How often devices report, when health items raise alerts, and what happens with them. {ed ? "" : "Only the Super Admin can change these."} Every change is kept in the Data collection history and the audit trail.</div></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {data.fields.map((x: any) => <div key={x.key}><Label className="text-xs">{x.label}</Label><Input type="number" min={x.min} max={x.max} disabled={!ed} value={f[x.key]} onChange={e => setF({ ...f, [x.key]: e.target.value })} data-testid={`agent-set-${x.key}`} /><div className="text-[10px] text-muted-foreground">{x.min}–{x.max} · default {x.def}</div></div>)}
        <div><Label className="text-xs">Raise incidents for health items</Label>
          <select disabled={!ed} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.autoTicket} onChange={e => setF({ ...f, autoTicket: e.target.value })}>
            <option value="all">Warnings and critical</option><option value="critical">Critical only</option><option value="off">Never (IT raises them)</option></select></div>
        <div><Label className="text-xs">Installer handed out with installation keys</Label>
          <select disabled={!ed} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.installer} onChange={e => setF({ ...f, installer: e.target.value })} data-testid="agent-set-installer">
            <option value="msi">NIYTRI Agent 2 — MSI, Windows service (no PowerShell)</option><option value="powershell">NIYTRI Agent 1 — PowerShell scripts</option></select>
          <div className="text-[10px] text-muted-foreground">Computers already installed keep their agent. Installing the MSI over agent 1 keeps the same device.</div></div>
        <div className="flex items-center gap-3 sm:col-span-2 rounded-lg border p-3"><Switch disabled={!ed} checked={!!f.requireSigned} onCheckedChange={v => setF({ ...f, requireSigned: v })} />
          <div><div className="text-sm font-medium">Require signed requests</div><div className="text-xs text-muted-foreground">Refuse devices that do not sign their reports (agent 1.2.0 and later sign). Switch on once every device runs 1.2.0+.</div></div></div>
      </div>
      <Footprint fp={data.footprint || {}} f={f} />
      {ed && <div className="flex justify-end gap-2"><Button variant="outline" disabled={!dirty} onClick={() => setF({ ...data.values })}>Undo</Button><Button disabled={!dirty} onClick={save} data-testid="agent-settings-save">Save</Button></div>}
    </CardContent></Card>
  );
}

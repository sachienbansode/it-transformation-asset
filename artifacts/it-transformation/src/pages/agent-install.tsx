import React, { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth-context";
import { EnrolDialog } from "@/pages/asset-agents";
import { Download, KeyRound, Copy, MonitorDown, Building2, Trash2, LifeBuoy, ShieldCheck, CheckCircle2, ArrowLeft } from "lucide-react";

/* 2.12 — IT Assets › Agent Download: download the NIYTRI agent (IT Hub Agent), how to install it on one computer or many,
   how to check it and how to uninstall it. For Asset Managers and system administrators. */

function Cmd({ c }: { c: string }) {
  const { toast } = useToast();
  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted/50 px-3 py-2 font-mono text-[12px] break-all">
      <span className="flex-1">{c}</span>
      <button className="text-muted-foreground hover:text-foreground shrink-0" title="Copy" onClick={() => { navigator.clipboard?.writeText(c).then(() => toast({ title: "Copied" })).catch(() => {}); }}><Copy className="w-3.5 h-3.5" /></button>
    </div>
  );
}
function Section({ id, icon: Icon, title, children }: { id: string; icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="rounded-xl border bg-card p-4 sm:p-5 space-y-3 scroll-mt-20" data-testid={`agent-sec-${id}`}>
      <h2 className="text-base font-semibold flex items-center gap-2"><Icon className="w-4 h-4 text-[#2D7FF9]" />{title}</h2>
      {children}
    </section>
  );
}
const Steps = ({ items }: { items: React.ReactNode[] }) => <ol className="space-y-2 text-sm">{items.map((x, i) => <li key={i} className="flex gap-2.5"><span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2D7FF9]/10 text-[11px] font-bold text-[#2D7FF9]">{i + 1}</span><div className="flex-1 space-y-1.5">{x}</div></li>)}</ol>;

export default function AgentInstall() {
  const [enrol, setEnrol] = useState(false);
  const { canAccess } = useAuth(); const canEdit = canAccess("asset_registry", "write") || canAccess("agent", "write");   // 2.34: Agent Admin
  const { data: rel } = useQuery({ queryKey: ["agent-release"], queryFn: () => apiFetch<any>("/asset-agents/release") });
  const url = window.location.origin;
  return (
    <div className="space-y-5 max-w-4xl" data-testid="agent-install-page">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <Link href="/asset-agents" className="text-xs text-muted-foreground hover:underline inline-flex items-center gap-1"><ArrowLeft className="w-3 h-3" />Devices &amp; Health</Link>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2"><img src={`${import.meta.env.BASE_URL}niytri-agent.png`} alt="" className="w-7 h-7 rounded-md" />Agent Download</h1>
          <p className="text-sm text-muted-foreground">Download the NIYTRI Agent (a small Windows service installed by an MSI — no PowerShell), install it on one computer or many, check it, and remove it from IT Hub.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {canEdit ? <>
            <Button className="gap-1.5 bg-[#2D7FF9] hover:bg-[#1B63D6] text-white" onClick={() => setEnrol(true)} data-testid="agent-download"><Download className="w-4 h-4" />Download installer</Button>
            <Link href="/asset-agents/keys"><Button variant="outline" className="gap-1.5"><KeyRound className="w-4 h-4" />Installation keys</Button></Link>
          </> : <div className="text-xs text-muted-foreground max-w-[260px]">Downloading needs edit access to the Asset Registry (Asset Manager or administrator).</div>}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
        <div className="rounded-lg border p-3"><div className="text-[11px] text-muted-foreground">Current agent version</div><div className="font-semibold">{rel?.version || "—"}</div><div className="text-[11px] text-muted-foreground">{rel?.devices != null ? `${rel.upToDate} of ${rel.devices} devices on it` : ""}</div></div>
        <div className="rounded-lg border p-3"><div className="text-[11px] text-muted-foreground">Supported</div><div className="font-semibold">Windows 10 / 11, Server 2016+</div><div className="text-[11px] text-muted-foreground">Administrator rights to install</div></div>
        <div className="rounded-lg border p-3"><div className="text-[11px] text-muted-foreground">Connects to</div><div className="font-semibold break-all">{url}</div><div className="text-[11px] text-muted-foreground">Outbound HTTPS (443) only</div></div>
      </div>

      <nav className="flex flex-wrap gap-1.5 text-xs">{[["download", "1. Download"], ["one", "2. Install — one computer"], ["many", "3. Install — many computers"], ["check", "4. Check it works"], ["uninstall", "5. Uninstall"], ["help", "Troubleshooting"]].map(([h, l]) => <a key={h} href={`#${h}`} className="rounded-full border px-2.5 py-1 hover:bg-muted">{l}</a>)}</nav>

      <Section id="download" icon={MonitorDown} title="1. Download the installer">
        <p className="text-sm text-muted-foreground">Every installer carries an installation key. IT Hub refuses a used, expired or disabled key.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg border p-3 space-y-1"><div className="font-semibold">Personal key</div><div className="text-muted-foreground text-xs">For one employee and one computer. If issued for an asset, it installs only on the computer with that serial number. Valid 1–30 days. Can be emailed to the employee.</div></div>
          <div className="rounded-lg border p-3 space-y-1"><div className="font-semibold">Bulk key (administrators)</div><div className="text-muted-foreground text-xs">For Intune, SCCM, an RMM tool or a Group Policy start-up script — many computers, up to the number of devices you set; expires.</div></div>
        </div>
        <Steps items={[
          <>Click <b>Download installer</b> above (or NIYTRI Agent › Download &amp; Guide).</>,
          <>Choose <b>Personal</b> (pick the employee, optionally the asset) or <b>Bulk</b>, set how many days it is valid, and create the key.</>,
          <>Download the zip (or email it to the employee). The zip holds <span className="font-mono text-xs">NiytriAgent.msi</span>, <span className="font-mono text-xs">Install NIYTRI Agent.cmd</span> and <span className="font-mono text-xs">installation-key.txt</span>. No PowerShell scripts.</>,
        ]} />
      </Section>

      <Section id="one" icon={MonitorDown} title="2. Install on one computer">
        <Steps items={[
          <>Copy the zip to the computer and <b>unzip</b> it (right-click › Extract All).</>,
          <>Double-click <b>Install NIYTRI Agent.cmd</b> and allow the administrator prompt (Windows asks for an administrator — a standard user cannot install it).</>,
          <>Or, from an <b>Administrator Command Prompt</b> in the unzipped folder (the key is in installation-key.txt):<Cmd c={`msiexec /i NiytriAgent.msi SERVERURL=${url} INSTALLKEY=ABCD-EFGH-JKLM-NPQR /qb`} /></>,
          <>Within a minute the device appears in <Link href="/asset-agents" className="underline">Devices &amp; Health</Link> and the key shows <b>Installed</b>.</>,
        ]} />
        <p className="text-xs text-muted-foreground">Upgrading a computer that has the older PowerShell agent: just install the MSI — it takes over the same device in IT Hub (no new key needed) and removes the old scheduled tasks.</p>
      </Section>

      <Section id="many" icon={Building2} title="3. Install on many computers (Intune / SCCM / RMM)">
        <div className="text-sm font-semibold">Microsoft Intune (line-of-business or Win32 app)</div>
        <Steps items={[
          <>Download the <b>bulk key</b> zip and take <span className="font-mono text-xs">NiytriAgent.msi</span> and the key from it.</>,
          <>Intune › Apps › Windows › Add › <b>Line-of-business app</b>, upload NiytriAgent.msi and set the command-line arguments:<Cmd c={`SERVERURL=${url} INSTALLKEY=ABCD-EFGH-JKLM-NPQR`} /></>,
          <>Detection is automatic (MSI product code). Assign to the device group(s) as <b>Required</b>.</>,
        ]} />
        <div className="text-sm font-semibold pt-1">SCCM, RMM tool or start-up script (run as SYSTEM)</div>
        <Cmd c={`msiexec /i \\server\share\NiytriAgent.msi SERVERURL=${url} INSTALLKEY=ABCD-EFGH-JKLM-NPQR /qn`} />
        <p className="text-xs text-muted-foreground">Report and online-signal intervals come from Agent Settings. The installation key is hidden in installer logs.</p>
      </Section>

      <Section id="check" icon={CheckCircle2} title="4. Check it works">
        <ul className="text-sm space-y-1.5 list-disc ml-5">
          <li>IT Hub: the device shows in Devices &amp; Health as <b>Online</b>, agent version 2.x.</li>
          <li>On the computer: Services › <b>NIYTRI Agent</b> is Running (Automatic). Status (Administrator Command Prompt):<Cmd c={'"C:\\Program Files\\NIYTRI\\Agent\\niytri-agent.exe" status'} /></li>
          <li>Log file: <span className="font-mono text-xs">C:\ProgramData\NIYTRI\Agent\agent.log</span></li>
        </ul>
      </Section>

      <Section id="uninstall" icon={Trash2} title="5. Pause, remove and uninstall — from IT Hub">
        <p className="text-sm text-muted-foreground">The agent is managed from IT Hub. Standard users cannot stop, change or uninstall it, and the Uninstall button is hidden in Windows Apps. Every action needs a reason and is kept in the audit trail.</p>
        <Steps items={[
          <><b>Pause</b> (Devices &amp; Health › pause button): the agent stops reporting until you <b>Resume</b> it — e.g. a laptop out for repair. Device policies already applied stay.</>,
          <><b>Remove &amp; uninstall</b> (power button): the agent uninstalls itself at its next online signal and the device is marked Removed (history kept). A computer that is off does it when it next comes online.</>,
          <><b>Break-glass</b> (administrator on the computer, only if IT Hub cannot be reached):<Cmd c="msiexec /x NiytriAgent.msi REMOVEDBYAGENT=1 /qn" /></>,
          <>Computers still on the older PowerShell agent: Remove stops them reporting; install the MSI to upgrade them, or remove the old files with <span className="font-mono text-xs">C:\ProgramData\ITHubAgent\Uninstall-ITHubAgent.ps1</span>.</>,
        ]} />
      </Section>

      <Section id="help" icon={LifeBuoy} title="Troubleshooting">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          {[["“Key refused”", "The key is used, expired or disabled, or a personal key issued for an asset is run on a computer with a different serial number. Create a new key."],
            ["Nothing appears in Devices & Health", `Check the computer can open ${url} in a browser (proxy / firewall must allow HTTPS to it), then restart the NIYTRI Agent service and read C:\\ProgramData\\NIYTRI\\Agent\\agent.log.`],
            ["Installer says it needs SERVERURL", "Run Install NIYTRI Agent.cmd from the unzipped folder, or pass SERVERURL= and INSTALLKEY= to msiexec."],
            ["Moved to a new user", "No re-install needed — change the employee / asset link on the device in Devices & Health."]].map(([t, d]) =>
            <div key={t} className="rounded-lg border p-3"><div className="font-semibold">{t}</div><div className="text-xs text-muted-foreground mt-0.5">{d}</div></div>)}
        </div>
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 dark:bg-emerald-900/10 p-3 text-xs"><ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" /><span><b>Privacy (DPDP):</b> the agent records device health and how long the device is actively used, including which applications are in use. It never collects keystrokes, screenshots, window titles, browsing history or file contents. Employees see a notice at installation.</span></div>
      </Section>

      {enrol && <EnrolDialog onClose={() => setEnrol(false)} />}
    </div>
  );
}

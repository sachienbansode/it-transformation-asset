import { ForcePasswordChange } from "@/components/account-security";
import { Info, PackageSearch, Workflow, PlugZap, ShieldAlert, Siren, Settings2 as SocCog, ScrollText as SocLog, Database as SocDb, Activity as SocAct, Globe as AgWeb, KeyRound as AgKey, FileBarChart as AgRep, Usb as AgUsb, BellRing as AgBell } from "lucide-react";
import { usePresenceHeartbeat, useMyPresence, PresenceDot, PRESENCE_LABEL, setMyPresence } from "@/lib/presence";
import React, { useState, useEffect, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth, moduleOfHref } from "@/contexts/auth-context";
import { MajorIncidentBanner } from "@/components/itsm-extras";
import { useCurrency } from "@/contexts/currency-context";
import { useTheme } from "@/contexts/theme-context";
import { PolicyGate } from "@/components/policy-gate";
import { PushPrompt } from "@/pages/my-policies";
import { ChatPopup } from "@/components/device-chat";
import {
  Download as DownloadIcon, Search as SearchIcon2, LayoutDashboard, CheckSquare, Map, Archive, Server, Upload, RefreshCcw,
  BrainCircuit, ShieldCheck, User, Settings, LogOut, ChevronDown,
  Users, Sliders, Database, ChevronRight, Sun, Moon,
  PanelLeftClose, PanelLeftOpen, Menu, X, Building2, Clock, Presentation, Target, ClipboardList, Shield, BarChart3, Search,
  Monitor, AlertTriangle, GitBranch, BookOpen, HardDrive, GitMerge, Wrench, UserCheck, Laptop, ScanLine, FileSignature, TrendingDown, MessageSquare,
  ClipboardCheck, FolderOpen, FileCheck2,
  Activity,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiFetch } from "@/lib/api";
import { cn, getRoleLabel } from "@/lib/utils";
import { SearchModal } from "@/components/search-modal";
import { NotificationBell } from "@/components/notification-bell";

interface AppConfig {
  appName: string;
  appTagline: string;
  logoUrl: string;
  companyName?: string;
}

type SidebarState = "expanded" | "collapsed" | "hidden";
const SIDEBAR_KEY = "ashika-sidebar";
const SECTIONS_KEY = "ithub-sidebar-sections-v2";   // ITH-122: new key so every section starts collapsed

const DRISHTI_ITEMS = [
  { href: "/", label: "Executive Dashboard", icon: LayoutDashboard, module: "dashboard", adminOnly: true },
  { href: "/checklist", label: "IT Master Checklist", icon: CheckSquare, module: "checklist", adminOnly: false },
  { href: "/roadmap", label: "Transformation Roadmap", icon: Map, module: "roadmap", adminOnly: false },
  { href: "/retirements", label: "App Retirement Plan", icon: Archive, module: "retirements", adminOnly: false },
  { href: "/applications", label: "Application Inventory", icon: Server, module: "applications", adminOnly: false },
  { href: "/aibom", label: "AI Bill of Materials", icon: BrainCircuit, module: "aibom", adminOnly: false },
  { href: "/sbom", label: "Software BOM", icon: ShieldCheck, module: "sbom", adminOnly: false },
  { href: "/reports", label: "PPT Reports", icon: Presentation, module: "reports", adminOnly: false },
];

const KPI_ITEMS = [
  { href: "/kpi-dashboard", label: "KPI Dashboard", icon: BarChart3, module: "kpi_dashboard" },
  { href: "/kpis", label: "KPI Management", icon: ClipboardList, module: "kpis" },
];

const ASSET_ITEMS = [
  { href: "/assets", label: "Asset Dashboard", icon: Monitor, module: "assets" },
  { href: "/asset-registry", label: "Asset Registry", icon: HardDrive, module: "asset_registry" },
  { href: "/asset-vendors", label: "Vendors", icon: Building2, module: "asset_vendors" },
  { href: "/asset-licenses", label: "Licenses", icon: Shield, module: "asset_licenses" },
  { href: "/asset-contracts", label: "Contracts & AMC", icon: FileSignature, module: "asset_contracts" },
  { href: "/asset-depreciation", label: "Depreciation", icon: TrendingDown, module: "asset_depreciation" },
  { href: "/asset-allocations", label: "Handovers", icon: Users, module: "asset_allocations" },
  { href: "/asset-employees", label: "Employee Assets", icon: UserCheck, module: "asset_allocations" },
  { href: "/software-compliance", label: "Software & Licences", icon: PackageSearch, module: "asset_registry" },
  { href: "/maintenance-records", label: "Maintenance", icon: Wrench, module: "maintenance_records" },
  { href: "/asset-audits", label: "Physical Audit", icon: ScanLine, module: "asset_audits" },
];

/* 2.12 — menu search covers the whole app: every menu item has extra words people search for, plus pages and tabs
   that are not menu items (opened by a deep link). Each entry is shown only to people with access to its module. */
const MENU_WORDS: Record<string, string> = {
  "/": "home executive overview", "/my-assets": "laptop my devices allocated", "/my-device": "health agent my computer", "/chats": "message support help chat",
  "/my-policies": "accept consent sign acknowledge", "/policies": "policy register publish notice consent decision log",
  "/assets": "asset overview", "/asset-registry": "asset list inventory laptop desktop serial", "/asset-vendors": "supplier vendor", "/asset-licenses": "licence license subscription",
  "/asset-contracts": "amc warranty contract renewal", "/asset-depreciation": "depreciation book value", "/asset-allocations": "handover allocate issue return",
  "/asset-employees": "employee assets who has", "/asset-agents": "device health agent online offline monitoring", "/asset-agents/collection": "data collection privacy usage applications apps software ip network exclusion exclude sign in login logout failed lock tracking", "/asset-agents/install": "agent download install uninstall installer niytri intune sccm setup deploy remove",
  "/device-policy": "device policy rules bitlocker antivirus usb soc security", "/soc": "soc security operations overview red alert threat", "/soc/alerts": "red amber alert security incident failed sign in breach soc",
  "/soc/settings": "soc settings rules alert email group escalation", "/soc/audit": "soc audit trail log who viewed downloaded", "/asset-agents/data": "device data usage report sign in login logout daily report applications", "/software-compliance": "software installed licence compliance", "/maintenance-records": "repair maintenance service",
  "/asset-audits": "physical audit verification", "/itsm": "itsm dashboard tickets overview", "/itsm-incidents": "incident ticket issue outage broken inc major",
  "/itsm-problems": "problem root cause rca known error prb", "/itsm-changes": "change request cr chg cab deployment release bug fix enhancement",
  "/itsm-kb": "knowledge article how to known error kb", "/itsm-sla": "sla response resolution time", "/itsm-requests": "service request sr access new joiner onboarding",
  "/itsm-my-approvals": "approve pending approvals", "/itsm-approval": "approval matrix approver", "/itsm-workflows": "workflow designer approvals flow",
  "/itsm-setup": "teams groups categories catalogue email alerts priority matrix", "/compliance": "audit compliance sebi cscrf", "/compliance-library": "evidence documents",
  "/admin/users": "users people employees reporting manager org tree", "/admin/roles": "roles permissions access rights", "/admin": "settings configuration",
  "/admin?tab=masters": "master data lists departments locations", "/admin?tab=audit": "audit trail log history", "/admin/data-import": "import upload excel bulk",
  "/admin/updates": "updates version release deploy", "/admin/archive": "email smtp m365 mail alerts archive", "/admin/integrations": "integration sso azure entra api storage blob s3 test connection",
};
const DEEP_LINKS: { href: string; label: string; section: string; module?: string; admin?: boolean; words: string }[] = [
  { href: "/itsm-changes?tab=board", label: "Change approval board (CAB)", section: "ITSM", module: "itsm_changes", words: "cab approve change schedule freeze review after go-live" },
  { href: "/itsm-changes?tab=board", label: "Change freeze windows", section: "ITSM", module: "itsm_changes", words: "freeze blackout quarter end" },
  { href: "/itsm-kb?q=Known%20error", label: "Known errors", section: "ITSM", module: "itsm_kb", words: "known error workaround" },
  { href: "/itsm-setup?tab=teams", label: "ITSM teams / groups", section: "ITSM", module: "itsm_setup", words: "team group members lead escalation assignment" },
  { href: "/itsm-setup?tab=catalog", label: "ITSM categories & sub-categories", section: "ITSM", module: "itsm_setup", words: "category subcategory catalogue routing request items questions checklist" },
  { href: "/itsm-setup?tab=emails", label: "ITSM email alerts", section: "ITSM", module: "itsm_setup", words: "email alert notification template" },
  { href: "/itsm-setup?tab=priority", label: "Priority matrix (impact × urgency)", section: "ITSM", module: "itsm_setup", words: "priority impact urgency" },
  { href: "/itsm-setup?tab=lists", label: "ITSM lists (environments, applications)", section: "ITSM", module: "itsm_setup", words: "environment application list dev uat prod" },
  { href: "/agent/policies", label: "Device policies (USB, screen lock, RDP, firewall, websites)", section: "NIYTRI Agent", module: "agent", words: "group policy gpo usb pen drive block screen lock rdp remote desktop firewall guest autorun push publish approve" },
  { href: "/agent/web", label: "Website control (block / allow sites and categories)", section: "NIYTRI Agent", module: "agent", words: "website block allow category social media gmail url filter browser chrome edge firefox" },
  { href: "/agent/status", label: "Device policy status per computer", section: "NIYTRI Agent", module: "agent", words: "applied failed pending policy device status" },
  { href: "/agent/report", label: "Device policy compliance report by role", section: "NIYTRI Agent", module: "agent", words: "compliance report role hod cxo employee missing compliant policy applied" },
  { href: "/agent/notify", label: "Send a notification to computers (push)", section: "NIYTRI Agent", module: "agent", words: "push notification message broadcast alert computers tray toast" },
  { href: "/agent/usb", label: "Temporary USB access requests (approve)", section: "NIYTRI Agent", module: "agent", words: "usb pen drive temporary access request approve grant" },
  { href: "/my-device", label: "Request temporary USB access (My Device)", section: "My Workspace", words: "usb pen drive request temporary access" },
  { href: "/agent/audit", label: "Agent audit trail", section: "NIYTRI Agent", module: "agent", words: "agent audit trail log history who changed" },
  { href: "/asset-agents/settings", label: "Agent settings (report interval, alert limits)", section: "NIYTRI Agent", module: "agent", words: "agent settings check in interval retention alert limits" },
  { href: "/asset-agents/keys", label: "Agent installation keys", section: "NIYTRI Agent", module: "asset_registry", words: "key installation agent bulk personal" },
  { href: "/asset-agents/chats", label: "Device chats", section: "IT Assets", module: "asset_registry", words: "chat remote support device" },
  { href: "/asset-agents/data", label: "Device data", section: "NIYTRI SOC", module: "soc", words: "device data usage report" },
  { href: "/admin?tab=settings&section=files", label: "File storage (Azure Blob / S3)", section: "Admin › Settings", admin: true, words: "blob azure s3 aws storage bucket container recordings files sas upload folders file types size" },
  { href: "/admin?tab=settings&section=assets&sub=agent", label: "Agent settings (report interval, alert limits)", section: "Admin › IT Assets & Agent", admin: true, words: "agent settings check-in interval threshold disk battery patch reboot offline idle retention auto ticket signed" },
  { href: "/asset-agents/collection", label: "Data collection (what the agent collects)", section: "NIYTRI Agent", module: "agent", words: "data collection privacy usage applications apps software ip network exclusion exclude sign in login logout failed lock tracking" },
  { href: "/device-policy", label: "Device policy", section: "NIYTRI SOC", module: "soc", words: "device policy rules bitlocker antivirus usb compliance" },
  { href: "/admin?tab=settings&section=assets&sub=download", label: "Agent download & installation keys", section: "Admin › IT Assets & Agent", admin: true, words: "agent download install uninstall installer niytri intune sccm keys" },
  { href: "/admin?tab=settings&section=modules", label: "Modules (switch on / off)", section: "Admin › Settings", admin: true, words: "module enable disable switch off on turn hide" },
  { href: "/admin?tab=settings&section=general", label: "General & branding", section: "Admin › Settings", admin: true, words: "company name logo branding app name tagline confirm confirmation" },
  { href: "/admin?tab=settings&section=security", label: "Sign-in & security", section: "Admin › Settings", admin: true, words: "sso microsoft entra azure ad authentication registration sign in login" },
  { href: "/admin?tab=settings&section=chats", label: "Chats & remote support", section: "Admin › Settings", admin: true, words: "chat screen session recording remote turn stun attachment" },
  { href: "/admin?tab=settings&section=notifications", label: "Push notifications", section: "Admin › Settings", admin: true, words: "push notification browser phone" },
  { href: "/profile", label: "Profile & Security", section: "My Workspace", words: "password mfa otp profile sign in security" },
  { href: "/about", label: "About IT Hub", section: "My Workspace", words: "version about help" },
];

const ITSM_ITEMS = [
  { href: "/itsm", label: "ITSM Dashboard", icon: BarChart3, module: "itsm_dashboard" },
  { href: "/itsm-incidents", label: "Incidents", icon: AlertTriangle, module: "itsm_incidents" },
  { href: "/itsm-problems", label: "Problems", icon: Database, module: "itsm_problems" },
  { href: "/itsm-changes", label: "Change Requests", icon: GitBranch, module: "itsm_changes" },
  { href: "/itsm-kb", label: "Knowledge Base", icon: BookOpen, module: "itsm_kb" },
  { href: "/itsm-sla", label: "SLA Policies", icon: Shield, module: "itsm_sla" },
  { href: "/itsm-requests", label: "Service Requests", icon: Clock, module: "itsm_requests" },
  { href: "/chats?box=support", label: "Chats", icon: MessageSquare, module: "itsm_problems" },
  { href: "/itsm-my-approvals", label: "My Approvals", icon: CheckSquare, module: "itsm_my_approvals" },
  { href: "/itsm-approval", label: "Approval Matrix", icon: GitMerge, module: "itsm_approval" },
  { href: "/itsm-workflows", label: "Workflow Designer", icon: Workflow, module: "itsm_setup" },
  { href: "/itsm-setup", label: "ITSM Setup", icon: Wrench, module: "itsm_setup" },
];

/* 2.35 (ITH-233) — NIYTRI Agent: its own module and menu */
const AGENT_ITEMS = [
  { href: "/asset-agents", label: "Devices & Health", icon: Activity, module: "asset_registry|agent", exact: true },
  { href: "/agent/policies", label: "Device Policies", icon: ShieldCheck, module: "agent" },
  { href: "/agent/web", label: "Website Control", icon: AgWeb, module: "agent" },
  { href: "/agent/status", label: "Policy Status", icon: Monitor, module: "agent" },
  { href: "/agent/report", label: "Compliance Report", icon: AgRep, module: "agent" },
  { href: "/agent/usb", label: "USB Access Requests", icon: AgUsb, module: "agent" },
  { href: "/agent/usb-files", label: "USB File Activity", icon: AgUsb, module: "usb_files" },   // 2.44
  { href: "/agent/notify", label: "Notifications to Computers", icon: AgBell, module: "agent" },
  { href: "/asset-agents/collection", label: "Data Collection", icon: SocDb, module: "agent|soc" },
  { href: "/asset-agents/settings", label: "Agent Settings", icon: SocCog, module: "agent" },
  { href: "/asset-agents/keys", label: "Installation Keys", icon: AgKey, module: "asset_registry|agent" },
  { href: "/asset-agents/install", label: "Download & Guide", icon: DownloadIcon, module: "asset_registry|agent" },
  { href: "/agent/audit", label: "Agent Audit Trail", icon: SocLog, module: "agent" },
];

/* 2.33 (ITH-229) — NIYTRI SOC */
const SOC_ITEMS = [
  { href: "/soc", label: "SOC Overview", icon: ShieldAlert, module: "soc" },
  { href: "/soc/alerts", label: "RED Alerts", icon: Siren, module: "soc" },
  { href: "/device-policy", label: "Device Policy", icon: Shield, module: "soc" },
  { href: "/asset-agents/data", label: "Device Data & Reports", icon: SocAct, module: "soc" },
  { href: "/soc/audit", label: "SOC Audit Trail", icon: SocLog, module: "soc" },
  { href: "/soc/settings", label: "SOC Settings", icon: SocCog, module: "soc" },
];
const COMPLIANCE_ITEMS = [
  { href: "/compliance", label: "Audits", icon: ClipboardCheck, module: "compliance" },
  { href: "/compliance-library", label: "Evidence Library", icon: FolderOpen, module: "compliance" },
];

const ADMIN_ITEMS = [
  { href: "/admin", label: "Settings", icon: Sliders, tab: "settings" },
  { href: "/admin/users", label: "User Master", icon: Users, tab: "users" },
  { href: "/admin/roles", label: "Roles & Permissions", icon: Shield, tab: "roles" },
  { href: "/admin?tab=masters", label: "Master Data", icon: Database, tab: "masters" },
  { href: "/admin?tab=business-units", label: "Business Units", icon: Building2, tab: "business-units" },
  { href: "/admin?tab=audit", label: "Audit Trail", icon: Clock, tab: "audit" },
  { href: "/admin/data-import", label: "Data Import", icon: Upload, tab: "data-import" },
  { href: "/admin/updates", label: "Updates", icon: RefreshCcw, tab: "updates" },
  { href: "/platform", label: "NIYTRI Platform", icon: Server, tab: "platform" },
  { href: "/admin/archive", label: "Email, Alerts & Archive", icon: Archive, tab: "archive" },
  { href: "/admin/integrations", label: "Integrations", icon: PlugZap, tab: "integrations" },
];

function NavItem({
  href, label, icon: Icon, active, collapsed, badge,
}: {
  href: string; label: string; icon: React.ElementType; active: boolean; collapsed: boolean; badge?: number;
}) {
  return (
    <Link href={href}>
      <div
        title={collapsed ? label : undefined}
        className={cn(
          "group relative flex items-center gap-3 rounded-[9px] text-[10.5px] font-normal transition-colors duration-150 cursor-pointer my-0.5",
          collapsed ? "px-2.5 py-2 justify-center" : "px-3 py-[7px]",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold before:content-[''] before:absolute before:-left-1.5 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r before:bg-sidebar-primary"
            : "text-sidebar-foreground hover:bg-muted hover:text-foreground"
        )}
      >
        <Icon className={cn(
          "flex-shrink-0 transition-colors",
          "w-[17px] h-[17px]",
          active ? "text-sidebar-primary" : "text-muted-foreground group-hover:text-foreground"
        )} />
        {!collapsed && <span className="truncate leading-tight">{label}</span>}
        {!!badge && <span className={cn("ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold grid place-items-center", collapsed && "absolute -top-1 -right-1 ml-0")}>{badge > 99 ? "99+" : badge}</span>}
      </div>
    </Link>
  );
}

function SectionLabel({
  children, collapsed, open, onToggle,
}: {
  children: React.ReactNode; collapsed: boolean; open: boolean; onToggle: () => void;
}) {
  if (collapsed) return <div className="h-px bg-sidebar-border/40 mx-2 my-1.5" />;
  return (
    <button
      onClick={onToggle}
      className="w-full flex items-center justify-between px-3 pt-4 pb-1.5 group/sec"
    >
      <span className="text-[12.5px] font-bold uppercase tracking-[0.6px] text-foreground/85 select-none group-hover/sec:text-foreground transition-colors">
        {children}
      </span>
      <ChevronDown className={cn(
        "h-2.5 w-2.5 text-sidebar-foreground/20 group-hover/sec:text-sidebar-foreground/50 transition-all duration-200 flex-shrink-0",
        open ? "rotate-0" : "-rotate-90"
      )} />
    </button>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [location, navigate] = useLocation();
  const { user, logout, isAdmin, isHR, canAccess, moduleOn } = useAuth();
  const pageOff = (() => { const g = moduleOfHref(location); return g && !moduleOn(g) ? g : null; })();
  // 2.43: home page (Executive Dashboard) switched off -> open the first page that is on, instead of a dead end
  const homeAlt = ["/assets", "/kpi-dashboard", "/checklist", "/my-policies"].find(h => { const g = moduleOfHref(h); return !g || moduleOn(g); }) || "/my-policies";
  useEffect(() => { if (location === "/" && pageOff) navigate(homeAlt, { replace: true }); }, [location, pageOff, homeAlt]);
  const { unit, cycle } = useCurrency();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();

  const isMobile = () => typeof window !== "undefined" && window.innerWidth < 860;
  const [mobile, setMobile] = useState(isMobile());
  const [sidebar, setSidebar] = useState<SidebarState>(() => {
    if (isMobile()) return "hidden"; // phones / tablets: sidebar is an overlay, closed by default
    try { return (localStorage.getItem(SIDEBAR_KEY) as SidebarState) || "expanded"; } catch { return "expanded"; }
  });
  useEffect(() => {
    const onResize = () => setMobile(isMobile());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // close the overlay sidebar after navigating on a phone
  useEffect(() => { if (mobile) setSidebar("hidden"); }, [location, mobile]);
  const [sectionsOpen, setSectionsOpen] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(SECTIONS_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [appConfig, setAppConfig] = useState<AppConfig>({ appName: "IT Hub", appTagline: "", logoUrl: "" });
  const [searchOpen, setSearchOpen] = useState(false); const [searchSeed, setSearchSeed] = useState("");
  const [menuQ, setMenuQ] = useState("");
  const [platformOn, setPlatformOn] = useState(false);   // NIYTRI console instance only
  useEffect(() => { if (isAdmin) apiFetch<{ console: boolean }>("/platform/status").then(r => setPlatformOn(!!r.console)).catch(() => {}); }, [isAdmin]);

  const qcl = useQueryClient(); const [cfgTick, setCfgTick] = useState(0);
  useEffect(() => { const f = () => { setCfgTick(t => t + 1); qcl.invalidateQueries({ queryKey: ["config"] }); }; window.addEventListener("ithub:config-changed", f); return () => window.removeEventListener("ithub:config-changed", f); }, []);
  useEffect(() => {
    apiFetch<AppConfig>("/config").then(cfg => {
      setAppConfig(cfg);
      if (cfg.logoUrl) {
        const link = document.querySelector("link[rel='icon']") as HTMLLinkElement;
        if (link) link.href = cfg.logoUrl;
      }
    }).catch(() => {});
  }, [cfgTick]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearchOpen(prev => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const setSidebarState = useCallback((s: SidebarState) => {
    setSidebar(mobile && s === "collapsed" ? "hidden" : s);
    if (!mobile) { try { localStorage.setItem(SIDEBAR_KEY, s); } catch {} }
  }, [mobile]);

  const toggleSection = useCallback((key: string, isOpen?: boolean) => {
    setSectionsOpen(prev => {
      const next = { ...prev, [key]: !(isOpen ?? prev[key]) };
      try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  usePresenceHeartbeat(!!user);   // ITH-077
  const { data: myPres, refetch: refetchPres } = useMyPresence();
  const setPres = async (mode: "auto" | "dnd", minutes?: number) => { try { await setMyPresence(mode, minutes); refetchPres(); } catch { /* ignore */ } };
  const handleLogout = async () => {
    await logout();
    navigate("/login");
    toast({ title: "Signed out" });
  };

  const visibleDrishtiItems = DRISHTI_ITEMS.filter(item =>
    canAccess(item.module) && (!item.adminOnly || isAdmin)
  );
  const visibleKpiItems = KPI_ITEMS.filter(item => canAccess(item.module));
  const visibleAssetItems = ASSET_ITEMS.filter(item => item.module.split("|").some(m => canAccess(m)));
  const { data: myApprovals } = useQuery({ queryKey: ["my-approvals-count"], queryFn: () => apiFetch<{ count: number }>("/my-approvals/count"), refetchInterval: 120_000, enabled: !!user });
  const anyItsm = ITSM_ITEMS.some(i => i.module.startsWith("itsm_") && i.module !== "itsm_my_approvals" && canAccess(i.module));
  const visibleComplianceItems = COMPLIANCE_ITEMS.filter(item => canAccess(item.module));
  const visibleSocItems = SOC_ITEMS.filter(item => canAccess(item.module));
  const visibleAgentItems = AGENT_ITEMS.filter(item => item.module.split("|").some(m => canAccess(m)));
  const visibleItsmItems = ITSM_ITEMS.filter(item => item.module === "itsm_my_approvals" ? (anyItsm || (myApprovals?.count || 0) > 0) : canAccess(item.module));

  // ITH-122 — one list of menu sections (used for the sidebar and the menu search)
  const isOn = (href: string) => href === "/" ? location === "/" : (location === href.split("?")[0] && (!href.includes("?") || window.location.search === href.slice(href.indexOf("?")))) || location.startsWith(href.split("?")[0] + "/");
  type NavIt = { href: string; label: string; icon: React.ElementType; active: boolean; badge?: number };
  const mk = (items: any[], extra?: (i: any) => Partial<NavIt>): NavIt[] => items.map(i => ({ href: i.href, label: i.label, icon: i.icon, active: isOn(i.href), ...(extra ? extra(i) : {}) }));
  const navSections: { key: string; label: string; items: NavIt[] }[] = [
    { key: "me", label: "My Workspace", items: mk([{ href: "/my-assets", label: "My Assets", icon: Laptop }, { href: "/my-device", label: "My Device", icon: Activity }, { href: "/chats", label: "Chats", icon: MessageSquare }]) },
    { key: "policies", label: "Policies & Consent", items: mk([{ href: "/my-policies", label: "My Policies", icon: FileSignature }, ...(canAccess("policies") ? [{ href: "/policies", label: "Policy Register", icon: FileCheck2 }] : [])]) },
    { key: "drishti", label: "IT – Drishti", items: mk(visibleDrishtiItems) },
    { key: "kpi", label: "Performance", items: mk(visibleKpiItems) },
    { key: "assets", label: "IT Assets", items: mk(visibleAssetItems) },
    { key: "itsm", label: "ITSM", items: mk(visibleItsmItems, i => ({ badge: i.module === "itsm_my_approvals" ? myApprovals?.count : undefined })) },
    { key: "soc", label: "NIYTRI SOC", items: mk(visibleSocItems) },
    { key: "agent", label: "NIYTRI Agent", items: mk(visibleAgentItems, i => i.exact ? { active: location === i.href } : {}) },
    { key: "compliance", label: "Audit & Compliance", items: mk(visibleComplianceItems) },
    ...(isAdmin || isHR ? [{ key: "admin", label: "Admin", items: mk(isAdmin ? ADMIN_ITEMS.filter(i => i.tab !== "platform" || platformOn) : ADMIN_ITEMS.filter(i => i.tab === "users")) }] : []),
  ].map(x => ({ ...x, items: x.items.filter(i => { const g = moduleOfHref(i.href); return !g || moduleOn(g); }) })).filter(x => x.items.length > 0);   // 2.20: switched-off modules are not in the menu
  // exact admin item highlight (all admin pages share /admin)
  for (const it of navSections.find(x => x.key === "admin")?.items || []) it.active = it.href.includes("?") ? location === "/admin" && window.location.search === it.href.slice(it.href.indexOf("?")) : it.href === "/admin" ? location === "/admin" && !window.location.search : location === it.href || location.startsWith(it.href + "/");
  const q = menuQ.trim().toLowerCase();
  const menuHits = (() => {
    if (!q) return [] as any[];
    const words = q.split(/\s+/).filter(Boolean);
    const all = [...navSections.flatMap(sec => sec.items.map(i => ({ ...i, section: sec.key, sectionLabel: sec.label, words: MENU_WORDS[i.href] || "" }))),
      ...DEEP_LINKS.filter(d => (d.admin ? isAdmin : !d.module || canAccess(d.module)) && (() => { const g = moduleOfHref(d.href); return !g || moduleOn(g); })()).map(d => ({ href: d.href, label: d.label, icon: SearchIcon2, active: false, section: "x" + d.label, sectionLabel: d.section, words: d.words }))];
    const scored = all.map(i => {
      const lab = i.label.toLowerCase(), hay = `${lab} ${i.sectionLabel.toLowerCase()} ${i.words}`;
      if (!words.every(w => hay.includes(w))) return null;
      return { i, s: lab.startsWith(q) ? 0 : lab.includes(q) ? 1 : words.every(w => lab.includes(w)) ? 2 : 3 };
    }).filter(Boolean) as { i: any; s: number }[];
    const seen = new Set<string>();
    return scored.sort((a, b) => a.s - b.s).map(x => x.i).filter(i => { const k = i.href + i.label; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 15);
  })();

  // Longest matching href wins (so "/itsm-incidents" is not shown as "/itsm" ITSM Dashboard)
  const best = (items: { href: string; label: string }[]) => items.filter(i => i.href === "/" ? location === "/" : (location === i.href || location.startsWith(i.href + "/") || location.startsWith(i.href + "?"))).sort((a, b) => b.href.length - a.href.length)[0]?.label;
  const currentPage =
    best(ITSM_ITEMS) ?? best(SOC_ITEMS) ?? best(AGENT_ITEMS) ?? best(COMPLIANCE_ITEMS) ?? best(ASSET_ITEMS) ?? best(KPI_ITEMS) ??
    DRISHTI_ITEMS.find(i => i.href === "/" ? location === "/" : location.startsWith(i.href))?.label
    ?? KPI_ITEMS.find(i => location.startsWith(i.href))?.label
    ?? ASSET_ITEMS.find(i => location.startsWith(i.href))?.label
    ?? ITSM_ITEMS.find(i => location.startsWith(i.href))?.label
    ?? (location.startsWith("/policies") || location.startsWith("/admin/policies") ? "Policy Register" : location.startsWith("/my-policies") ? "My Policies" : location.startsWith("/chats") ? "Chats" : location.startsWith("/my-device") ? "My Device" : location.startsWith("/about") ? "About IT Hub" : location.startsWith("/admin") ? "Admin Controls" : location.startsWith("/profile") ? "Profile & Security" : location.startsWith("/my-assets") ? "My Assets" : "");

  const unitLabels: Record<string, string> = { lakhs: "₹ Lakh", crores: "₹ Crore", millions: "₹ Million" };
  const isCollapsed = sidebar === "collapsed";
  const isHidden = sidebar === "hidden";

  return (
    <div className="flex min-h-screen w-full bg-background font-sans text-foreground">

      {/* ─── Sidebar ─────────────────────────────────────── */}
      {!isHidden && (
        <aside className={cn(
          "flex-shrink-0 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-all duration-200 h-screen sticky top-0",
          mobile && "fixed left-0 top-0 z-50 shadow-2xl",
          isCollapsed ? "w-14" : "w-[238px]"
        )}>

          {/* Brand */}
          <div className={cn(
            "h-16 flex items-center shrink-0 gap-2.5",
            isCollapsed ? "px-1.5 justify-center" : "px-3"
          )}>
            <button
              onClick={() => setSidebarState(isCollapsed ? "expanded" : "collapsed")}
              className="h-7 w-7 flex items-center justify-center rounded text-sidebar-foreground/40 hover:text-sidebar-foreground/80 hover:bg-sidebar-accent transition-colors flex-shrink-0"
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isCollapsed
                ? <PanelLeftOpen className="h-3.5 w-3.5" />
                : <PanelLeftClose className="h-3.5 w-3.5" />
              }
            </button>

            {!isCollapsed && (
              <>
                {appConfig.logoUrl ? (
                  <img src={appConfig.logoUrl} alt="Logo" className="h-[38px] w-[38px] object-contain rounded-[11px] bg-white p-[3px] flex-shrink-0 shadow-[0_1px_4px_rgba(16,24,40,.12)]" />
                ) : (
                  <div className="h-[38px] w-[38px] rounded-[11px] bg-sidebar-primary flex items-center justify-center flex-shrink-0 shadow-sm">
                    <span className="text-white font-semibold text-[13px]">AD</span>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[13px] text-foreground leading-tight break-words">
                    {appConfig.appName}
                  </div>
                </div>
                <button
                  onClick={() => setSidebarState("hidden")}
                  className="flex-shrink-0 text-sidebar-foreground/30 hover:text-sidebar-foreground/70 transition-colors"
                  title="Hide sidebar"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>

          {/* Nav — ITH-122: sections start collapsed (the one with the open page opens itself); type to find any menu item */}
          {!isCollapsed && (
            <div className="px-3 pt-1 pb-1 shrink-0">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input value={menuQ} onChange={e => setMenuQ(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setMenuQ(""); if (e.key === "Enter" && menuHits[0]) { navigate(menuHits[0].href); setMenuQ(""); } }}
                  placeholder="Search the app…" aria-label="Search the app" data-testid="menu-search"
                  className="w-full h-8 rounded-md border border-sidebar-border bg-background/60 pl-7 pr-6 text-[12px] outline-none focus:ring-1 focus:ring-primary/40" />
                {menuQ && <button className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setMenuQ("")} aria-label="Clear"><X className="h-3 w-3" /></button>}
              </div>
            </div>
          )}
          <nav className="flex-1 px-3 py-1 overflow-y-auto min-h-0">
            {menuQ.trim() && !isCollapsed ? (
              menuHits.length ? menuHits.map(it => (
                <div key={it.section + it.href} onClick={() => setMenuQ("")}>
                  <NavItem href={it.href} label={it.label} icon={it.icon} active={it.active} collapsed={false} badge={it.badge} />
                  <div className="-mt-1 mb-1 pl-9 text-[9.5px] uppercase tracking-wide text-muted-foreground/70">{it.sectionLabel}</div>
                </div>)).concat(<button key="__all" data-testid="menu-search-all" onClick={() => { setSearchSeed(menuQ.trim()); setSearchOpen(true); setMenuQ(""); }} className="mt-1 w-full text-left px-2.5 py-2 rounded-md text-[12px] text-primary hover:bg-sidebar-accent flex items-center gap-2"><SearchIcon2 className="h-3.5 w-3.5" />Search records for “{menuQ.trim()}”</button>)
              : <div className="px-2 py-4 text-[11px] text-muted-foreground text-center space-y-2"><div>No menu item matches “{menuQ}”</div><button data-testid="menu-search-all" onClick={() => { setSearchSeed(menuQ.trim()); setSearchOpen(true); setMenuQ(""); }} className="text-primary hover:underline">Search records (tickets, assets, people…) for “{menuQ.trim()}”</button></div>
            ) : navSections.map(sec => {
              const open = isCollapsed || (sectionsOpen[sec.key] ?? sec.items.some(i => i.active));
              return (
                <React.Fragment key={sec.key}>
                  <SectionLabel collapsed={isCollapsed} open={open} onToggle={() => toggleSection(sec.key, open)}>{sec.label}</SectionLabel>
                  {open && sec.items.map(item => <NavItem key={item.href + item.label} href={item.href} label={item.label} icon={item.icon} active={item.active} collapsed={isCollapsed} badge={item.badge} />)}
                </React.Fragment>
              );
            })}
            {!navSections.some(x => x.key !== "me" && x.key !== "policies") && (
              <div className="px-2.5 py-4 text-center">
                <p className="text-[10px] text-sidebar-foreground/30 leading-relaxed">
                  No access configured.<br />Contact your administrator.
                </p>
              </div>
            )}
          </nav>

          {/* User footer */}
          <div className="border-t border-sidebar-border shrink-0 pt-2">
            {!isCollapsed ? (
              <div className="px-2 pb-2">
                <div className="flex items-center gap-2">
                  <div className="relative h-8 w-8 rounded-full bg-gradient-to-br from-[#4D93FA] to-[#1B63D6] flex items-center justify-center flex-shrink-0">
                    <span className="text-[12px] text-white font-semibold">{user?.name?.[0]?.toUpperCase()}</span>
                    <PresenceDot status={myPres?.status} className="absolute -bottom-0.5 -right-0.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold text-foreground truncate">{user?.name}</div>
                    <span className={`text-[9px] px-1 py-px rounded border leading-none ${
                      user?.role === "admin" ? "border-primary/30 text-primary bg-accent" : "border-border text-muted-foreground"
                    }`}>{getRoleLabel(user?.role)}</span>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-6 w-6 flex-shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted">
                        <ChevronDown className="h-3 w-3" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="end" className="w-52">
                      <div className="px-3 py-2">
                        <p className="text-sm font-medium">{user?.name}</p>
                        <p className="text-xs text-muted-foreground">{user?.email}</p>
                      </div>
                      <div className="px-3 pb-1 text-[11px] text-muted-foreground flex items-center gap-1.5"><PresenceDot status={myPres?.status} ring={false} />{myPres ? PRESENCE_LABEL[myPres.status] : "…"}{myPres?.status === "dnd" && myPres.dndUntil ? ` until ${new Date(myPres.dndUntil).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}</div>
                      <DropdownMenuItem onClick={() => setPres("auto")}><PresenceDot status="online" ring={false} className="mr-2" />Automatic (Online / Away)</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setPres("dnd", 60)}><PresenceDot status="dnd" ring={false} className="mr-2" />Do not disturb — 1 hour</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setPres("dnd", 240)}><PresenceDot status="dnd" ring={false} className="mr-2" />Do not disturb — 4 hours</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setPres("dnd")}><PresenceDot status="dnd" ring={false} className="mr-2" />Do not disturb — until I turn it off</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => navigate("/profile")}><User className="h-4 w-4 mr-2" /> Profile</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate("/my-assets")}><Laptop className="h-4 w-4 mr-2" /> My Assets</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate("/my-policies")}><FileSignature className="h-4 w-4 mr-2" /> My Policies</DropdownMenuItem>
                      {isAdmin && <DropdownMenuItem onClick={() => navigate("/admin")}><Settings className="h-4 w-4 mr-2" /> Admin Panel</DropdownMenuItem>}
                      {(isAdmin || canAccess("asset_registry", "admin")) && <DropdownMenuItem onClick={() => navigate("/about")}><Info className="h-4 w-4 mr-2" /> About IT Hub</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                        <LogOut className="h-4 w-4 mr-2" /> Sign Out
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ) : (
              <div className="flex justify-center pb-2">
                <button
                  title={user?.name}
                  className="h-8 w-8 rounded-full bg-gradient-to-br from-[#4D93FA] to-[#1B63D6] flex items-center justify-center"
                  onClick={handleLogout}
                >
                  <span className="text-[12px] text-white font-semibold">{user?.name?.[0]?.toUpperCase()}</span>
                </button>
              </div>
            )}
          </div>
        </aside>
      )}

      {mobile && !isHidden && <div className="fixed inset-0 z-40 bg-black/40" onClick={() => setSidebarState("hidden")} />}

      {/* ─── Main ─────────────────────────────────────────── */}
      <main className="flex-1 flex flex-col overflow-hidden min-w-0">

        {/* Header */}
        <header className="h-14 border-b border-border bg-card/85 backdrop-blur-md flex items-center justify-between px-3 sm:px-6 shrink-0 gap-3 sticky top-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            {isHidden ? (
              <button
                onClick={() => setSidebarState("expanded")}
                className="flex items-center justify-center h-7 w-7 rounded-md border border-border bg-muted hover:bg-muted/80 transition-colors text-muted-foreground hover:text-foreground flex-shrink-0"
                title="Show sidebar"
              >
                <Menu className="h-4 w-4" />
              </button>
            ) : null}
            {appConfig.companyName && <span className="text-xs text-muted-foreground hidden sm:block font-medium">{appConfig.companyName}</span>}
            {currentPage && (
              <>
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/40 hidden sm:block" />
                <span className="text-[18px] font-semibold text-foreground truncate">{currentPage}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Global Search */}
            <button
              onClick={() => setSearchOpen(true)}
              className="hidden sm:flex items-center gap-2 text-xs bg-muted hover:bg-muted/80 border border-border rounded-md px-2.5 py-1.5 transition-colors text-muted-foreground hover:text-foreground"
              title="Search (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:block">Search…</span>
              <kbd className="hidden md:block text-[9px] bg-background border border-border rounded px-1">⌘K</kbd>
            </button>

            {/* 2.37 (ITH-239): only on screens that show money */}
            {/^\/(applications|asset-contracts|assets|asset-depreciation|asset-licenses|retirements|roadmap)?$/.test(location) && <button
              onClick={cycle} title="Show amounts in Lakh / Crore / Million" data-testid="currency-unit"
              className="flex items-center gap-1 text-xs bg-muted hover:bg-muted/80 border border-border rounded-md px-2.5 py-1.5 transition-colors font-semibold select-none text-foreground"
            >
              {unitLabels[unit]}
            </button>}

            <NotificationBell />

            <button
              onClick={toggleTheme}
              className="flex items-center justify-center h-8 w-8 rounded-md border border-border bg-muted hover:bg-muted/80 transition-colors text-muted-foreground hover:text-foreground"
              title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="flex items-center gap-2 h-9 pl-1 pr-3 border border-border rounded-full bg-card">
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#4D93FA] to-[#1B63D6] flex items-center justify-center">
                    <span className="text-[11px] text-white font-semibold">{user?.name?.[0]?.toUpperCase()}</span>
                  </div>
                  <span className="text-sm font-medium max-w-20 truncate hidden sm:block">{user?.name?.split(" ")[0]}</span>
                  <ChevronDown className="h-3 w-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <div className="px-3 py-2">
                  <p className="text-sm font-medium">{user?.name}</p>
                  <p className="text-xs text-muted-foreground">{user?.email}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate("/profile")}><User className="h-4 w-4 mr-2" /> Profile & Security</DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate("/my-assets")}><Laptop className="h-4 w-4 mr-2" /> My Assets</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate("/my-policies")}><FileSignature className="h-4 w-4 mr-2" /> My Policies</DropdownMenuItem>
                {isAdmin && <DropdownMenuItem onClick={() => navigate("/admin")}><Settings className="h-4 w-4 mr-2" /> Admin Panel</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive"><LogOut className="h-4 w-4 mr-2" /> Sign Out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 overflow-auto bg-background flex flex-col">
          <div className="flex-1 px-3 sm:px-6 pt-4 sm:pt-[22px] pb-10">
            <PushPrompt />
            {isAdmin && appConfig.appName && !appConfig.companyName && !location.startsWith("/admin") && (
              <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 dark:bg-blue-950/20 px-3 py-2 text-sm flex items-center gap-2 flex-wrap" data-testid="company-name-banner">
                <Building2 className="w-4 h-4 text-blue-600" /><span className="flex-1">Add your company name — it is printed on policy watermarks, reports, asset labels and emails.</span>
                <Link href="/admin" className="text-primary font-medium hover:underline">Admin › Settings › Branding</Link>
              </div>)}
            {moduleOn("itsm") && <MajorIncidentBanner />}
            {pageOff ? <div className="max-w-lg mx-auto mt-16 rounded-xl border p-6 text-center space-y-2" data-testid="module-off"><div className="text-lg font-semibold">This module is switched off</div><div className="text-sm text-muted-foreground">The administrator has switched it off for everyone. It comes back, with all its data, when it is switched on again (Admin › Settings › Modules).</div><Link href={homeAlt} className="text-sm text-primary hover:underline">Go to the home page</Link></div> : children}
            <ForcePasswordChange />
            {moduleOn("policies") && <PolicyGate />}
            {moduleOn("chats") && <ChatPopup />}
          </div>
          <footer className="shrink-0 border-t border-border/40 px-5 py-2 text-center text-[10px] text-muted-foreground/60">
            &copy; 2026 NIYTRI Technologies. All rights reserved.
          </footer>
        </div>
      </main>

      <SearchModal open={searchOpen} onClose={() => { setSearchOpen(false); setSearchSeed(""); }} initialQuery={searchSeed} />
    </div>
  );
}

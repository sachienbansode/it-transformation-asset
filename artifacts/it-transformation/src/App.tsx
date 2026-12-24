import ScreenSession from "@/pages/screen-session";
import About from "@/pages/about";
import React from "react";
import { Switch, Route, Router as WouterRouter, Redirect, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { ConfirmDialogHost } from "@/components/confirm-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/auth-context";
import { CurrencyProvider } from "@/contexts/currency-context";
import { ThemeProvider } from "@/contexts/theme-context";
import { Layout } from "@/components/layout";
import Dashboard from "@/pages/dashboard";
import KpiDashboard from "@/pages/kpi-dashboard";
import NotFound from "@/pages/not-found";
import Checklist from "@/pages/checklist";
import Roadmap from "@/pages/roadmap";
import Retirements from "@/pages/retirements";
import Applications from "@/pages/applications";
import Aibom from "@/pages/aibom";
import Sbom from "@/pages/sbom";
import Login from "@/pages/login";
import Admin from "@/pages/admin";
import AdminUsers from "@/pages/admin-users";
import AdminArchive from "@/pages/admin-archive";
import AdminIntegrations from "@/pages/admin-integrations";
import AdminDataImport from "@/pages/admin-data-import";
import AdminUpdates from "@/pages/admin-updates";
import PlatformConsole from "@/pages/platform-console";
import AdminRoles from "@/pages/admin-roles";
import Profile from "@/pages/profile";
import Reports from "@/pages/reports";
import Kpis from "@/pages/kpis";
import AssetDashboard from "@/pages/asset-dashboard";
import AssetRegistry from "@/pages/asset-registry";
import AssetVendors from "@/pages/asset-vendors";
import AssetLicenses from "@/pages/asset-licenses";
import AssetContracts from "@/pages/asset-contracts";
import AssetDepreciation from "@/pages/asset-depreciation";
import AssetHandovers from "@/pages/asset-handovers";
import AssetEmployees from "@/pages/asset-employees";
import AssetAgents from "@/pages/asset-agents";
import DevicePolicy from "@/pages/device-policy";
import ItsmWorkflows from "@/pages/itsm-workflows";
import SoftwareCompliance from "@/pages/software-compliance";
import AgentKeys from "@/pages/agent-keys";
import AgentInstall from "@/pages/agent-install";
import AgentCollection from "@/pages/agent-collection";
import AgentChats from "@/pages/agent-chats";
import DeviceData from "@/pages/device-data";
import { SocOverview, SocAlerts, SocSettings, SocAudit } from "@/pages/soc";
import { AgentPolicies, AgentWeb, AgentStatus, AgentAudit, AgentReport, AgentUsb, AgentNotify, AgentUsbFiles } from "@/pages/agent";
import { AgentSettingsPage } from "@/components/assets-agent-admin";
import ItsmChats from "@/pages/itsm-chats";
import MyDevice from "@/pages/my-device";
import Chats from "@/pages/chats";
import MyItChats from "@/pages/my-it-chats";
import MyAssets from "@/pages/my-assets";
import MyPolicies from "@/pages/my-policies";
import AdminPolicies from "@/pages/admin-policies";
import AssetScan from "@/pages/asset-scan";
import AssetScanCamera from "@/pages/asset-scan-camera";
import AssetAudits from "@/pages/asset-audits";
import AssetAuditDetail from "@/pages/asset-audit-detail";
import MaintenanceRecords from "@/pages/maintenance-records";
import ItsmDashboard from "@/pages/itsm-dashboard";
import ItsmIncidents from "@/pages/itsm-incidents";
import ItsmProblems from "@/pages/itsm-problems";
import ItsmChanges from "@/pages/itsm-changes";
import ItsmKnowledgeBase from "@/pages/itsm-knowledge-base";
import ItsmSlaPolicies from "@/pages/itsm-sla-policies";
import ItsmServiceRequests from "@/pages/itsm-service-requests";
import ItsmApprovalConfig from "@/pages/itsm-approval-config";
import ItsmMyApprovals from "@/pages/itsm-my-approvals";
import ItsmSetup from "@/pages/itsm-setup";
import Compliance from "@/pages/compliance";
import ComplianceAudit from "@/pages/compliance-audit";
import ComplianceLibrary from "@/pages/compliance-library";
import { AuditorLogin, AuditorSetup, AuditorApp } from "@/pages/auditor-portal";
import { DocViewerProvider } from "@/components/doc-viewer";
import { Skeleton } from "@/components/ui/skeleton";

// Remember where the user was going (e.g. a scanned asset QR link) so login can send them back there
function LoginRedirect() {
  const [location] = useLocation();
  try { if (location && location !== "/" && location !== "/login") sessionStorage.setItem("ashika-after-login", location); } catch { /* ignore */ }
  if (location.startsWith("/auditor")) return <Redirect to="/auditor/login" />;
  return <Redirect to="/login" />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
      staleTime: 30000,
      gcTime: 300000,
    },
  },
});

/* Page-level permission guard (local roles or Ashika Portal page keys). The API enforces the same rules. */
function guard(module: string, Component: React.ComponentType) {
  return function Guarded(props: any) {
    const { canAccess } = useAuth();
    if (!module.split("|").some(m => canAccess(m))) return (
      <div className="max-w-md mx-auto mt-20 text-center space-y-2">
        <div className="text-lg font-semibold">You don't have access to this page</div>
        <p className="text-sm text-muted-foreground">Your role does not include this module. If you need it, ask your administrator to add it to your role in Roles & Permissionstings.</p>
      </div>
    );
    return <Component {...props} />;
  };
}
const G = {
  dashboard: guard("assets", AssetDashboard), registry: guard("asset_registry", AssetRegistry), vendors: guard("asset_vendors", AssetVendors),
  licenses: guard("asset_licenses", AssetLicenses), contracts: guard("asset_contracts", AssetContracts), depreciation: guard("asset_depreciation", AssetDepreciation),
  handovers: guard("asset_allocations", AssetHandovers), employees: guard("asset_allocations", AssetEmployees), agents: guard("asset_registry|agent", AssetAgents), devicePolicy: guard("soc", DevicePolicy), software: guard("asset_registry", SoftwareCompliance), agentKeys: guard("asset_registry|agent", AgentKeys), agentInstall: guard("asset_registry|agent", AgentInstall), agentCollection: guard("agent|soc", AgentCollection), agentChats: guard("asset_registry", AgentChats), deviceData: guard("soc", DeviceData), itsmChats: ItsmChats,
  agentSettings: guard("agent", AgentSettingsPage),
  agentPolicies: guard("agent", AgentPolicies), agentWeb: guard("agent", AgentWeb), agentStatus: guard("agent", AgentStatus), agentAudit: guard("agent", AgentAudit), agentReport: guard("agent", AgentReport), agentUsb: guard("agent", AgentUsb), agentNotify: guard("agent", AgentNotify), agentUsbFiles: guard("usb_files", AgentUsbFiles),   // 2.35
  socOverview: guard("soc", SocOverview), socAlerts: guard("soc", SocAlerts), socSettings: guard("soc", SocSettings), socAudit: guard("soc", SocAudit),   // 2.33 NIYTRI SOC
  audits: guard("asset_audits", AssetAudits), auditDetail: guard("asset_audits", AssetAuditDetail),
};

function ProtectedRoute({ component: Component, adminOnly = false }: { component: React.ComponentType; adminOnly?: boolean }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="space-y-2 w-64">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  if (!user) return <Redirect to="/login" />;
  if (adminOnly && user.role !== "admin") return <Redirect to="/" />;
  return <Component />;
}

function Router() {
  const { user, loading, defaultDashboard, canAccess } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-center space-y-3">
          <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/auditor/login">{user?.auditor ? <Redirect to="/auditor" /> : <AuditorLogin />}</Route>
      <Route path="/auditor/setup" component={AuditorSetup} />
      <Route path="/screen-session/:chatId">{user && !user.auditor ? <ScreenSession /> : <LoginRedirect />}</Route>
      <Route>
        {!user ? (
          <LoginRedirect />
        ) : user.auditor ? (
          <AuditorApp />
        ) : (
          <Layout>
            <Switch>
              {/* Executive Dashboard — admin only; others redirect to their default */}
              <Route path="/">
                {user.role === "admin"
                  ? <Dashboard />
                  : <Redirect to={defaultDashboard || "/kpi-dashboard"} />
                }
              </Route>
              {/* KPI Dashboard for CXO / HR / employee */}
              <Route path="/kpi-dashboard">
                {(user.role === "cxo" || user.role === "kpi_employee" || user.role === "hr" || user.role === "admin")
                  ? <KpiDashboard />
                  : <Redirect to="/" />
                }
              </Route>
              <Route path="/checklist" component={Checklist} />
              <Route path="/roadmap" component={Roadmap} />
              <Route path="/retirements" component={Retirements} />
              <Route path="/applications" component={Applications} />
              <Route path="/aibom" component={Aibom} />
              <Route path="/sbom" component={Sbom} />
              <Route path="/reports" component={Reports} />
              <Route path="/kpis" component={Kpis} />
              <Route path="/assets" component={G.dashboard} />
              <Route path="/asset-registry" component={G.registry} />
              <Route path="/asset-vendors" component={G.vendors} />
              <Route path="/asset-licenses" component={G.licenses} />
              <Route path="/asset-contracts" component={G.contracts} />
              <Route path="/asset-depreciation" component={G.depreciation} />
              <Route path="/asset-allocations" component={G.handovers} />
              <Route path="/asset-employees" component={G.employees} />
              <Route path="/asset-agents/keys" component={G.agentKeys} />
              <Route path="/asset-agents/install" component={G.agentInstall} />
              <Route path="/asset-agents/collection" component={G.agentCollection} />
              <Route path="/asset-agents/settings" component={G.agentSettings} />
              <Route path="/asset-agents/chats" component={G.agentChats} />
              <Route path="/asset-agents/data" component={G.deviceData} />
              <Route path="/itsm-chats" component={G.itsmChats} />
              <Route path="/asset-agents" component={G.agents} />
              <Route path="/device-policy" component={G.devicePolicy} />
              <Route path="/agent/policies" component={G.agentPolicies} />
              <Route path="/agent/web" component={G.agentWeb} />
              <Route path="/agent/status" component={G.agentStatus} />
              <Route path="/agent/audit" component={G.agentAudit} />
              <Route path="/agent/report" component={G.agentReport} />
              <Route path="/agent/usb" component={G.agentUsb} />
              <Route path="/agent/usb-files" component={G.agentUsbFiles} />
              <Route path="/agent/notify" component={G.agentNotify} />
              <Route path="/soc/alerts" component={G.socAlerts} />
              <Route path="/soc/settings" component={G.socSettings} />
              <Route path="/soc/audit" component={G.socAudit} />
              <Route path="/soc" component={G.socOverview} />
              <Route path="/itsm-workflows" component={ItsmWorkflows} />
              <Route path="/software-compliance" component={G.software} />
              <Route path="/my-assets" component={MyAssets} />
              <Route path="/a/:tag" component={AssetScan} />
              <Route path="/asset-scan" component={AssetScanCamera} />
              <Route path="/asset-audits/:id" component={G.auditDetail} />
              <Route path="/asset-audits" component={G.audits} />
              <Route path="/maintenance-records" component={MaintenanceRecords} />
              <Route path="/itsm" component={ItsmDashboard} />
              <Route path="/itsm-incidents" component={ItsmIncidents} />
              <Route path="/itsm-problems" component={ItsmProblems} />
              <Route path="/itsm-changes" component={ItsmChanges} />
              <Route path="/itsm-kb" component={ItsmKnowledgeBase} />
              <Route path="/itsm-sla" component={ItsmSlaPolicies} />
              <Route path="/itsm-requests" component={ItsmServiceRequests} />
              <Route path="/itsm-approval" component={ItsmApprovalConfig} />
              <Route path="/itsm-my-approvals" component={ItsmMyApprovals} />
              <Route path="/itsm-setup" component={ItsmSetup} />
              <Route path="/compliance/:id" component={ComplianceAudit} />
              <Route path="/compliance" component={Compliance} />
              <Route path="/compliance-library" component={ComplianceLibrary} />
              <Route path="/profile" component={Profile} />
              <Route path="/my-policies" component={MyPolicies} />
              <Route path="/my-it-chats" component={MyItChats} />
              <Route path="/my-device" component={MyDevice} />
              <Route path="/about" component={About} />
              <Route path="/chats" component={Chats} />
              <Route path="/admin/policies"><Redirect to="/policies" /></Route>
              <Route path="/policies">
                {canAccess("policies") ? <AdminPolicies /> : <Redirect to="/my-policies" />}
              </Route>
              <Route path="/admin/users">
                {user.role === "admin" ? <AdminUsers /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin/updates">
                {user.role === "admin" ? <AdminUpdates /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/platform">
                {user.role === "admin" ? <PlatformConsole /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin/data-import">
                {user.role === "admin" ? <AdminDataImport /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin/integrations">
                {user.role === "admin" ? <AdminIntegrations /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin/archive">
                {user.role === "admin" ? <AdminArchive /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin/roles">
                {user.role === "admin" ? <AdminRoles /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route path="/admin">
                {user.role === "admin" ? <Admin /> : <Redirect to={defaultDashboard || "/kpi-dashboard"} />}
              </Route>
              <Route component={NotFound} />
            </Switch>
          </Layout>
        )}
      </Route>
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
      <AuthProvider>
        <CurrencyProvider>
          <TooltipProvider>
            <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
              <DocViewerProvider><Router /></DocViewerProvider>
            </WouterRouter>
            <Toaster />
            <ConfirmDialogHost />
          </TooltipProvider>
        </CurrencyProvider>
      </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

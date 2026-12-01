import React, { useRef, useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PdfButton } from "@/components/pdf-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { Plus, Trash2, Edit, Search, Eye, AlertTriangle, CheckCircle2, Timer, XCircle, Download, Clock, Link2, X, ChevronDown, FileWarning, Gauge, Users, Paperclip } from "lucide-react";
import { StatCard } from "@/components/stat-card";
import { useAuth } from "@/contexts/auth-context";
import { Pagination } from "@/components/pagination";
import { apiFetch } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ApprovalMatrix } from "@/components/approval-matrix";
import { KnownErrorHints } from "@/components/itsm-problem-extras";
import { TicketHistory } from "@/components/ticket-history";
import { TicketWorkflow } from "@/components/ticket-workflow";
import { CsatPanel, RelatedRecords, useOpenFromUrl } from "@/components/itsm-extras";
import { TicketAttachments } from "@/components/itsm-attachments";
import { MajorIncidentPanel, ParentIncidentField, ChildIncidents, RepeatBanner, PriorityPreview, priorityFromMatrix } from "@/components/itsm-incident-extras";
import { TicketDialog, FormSection, PendingAttachments, linkPendingFiles, pendingBusy, type PendingFile, EnvAppsFields, EnvAppsView } from "@/components/itsm-form";
import { CategoryFields, RoutingPreview, useRoute, TeamMemberSelect, OnBehalfSelect, useMyTeams, RaisedByCell, WithCell, ClosureCell, TimeCell, ViewTabs, TransferFields, fmtDay } from "@/components/itsm-routing";
import { useItsmConfig } from "@/hooks/use-itsm-config";
import { confirmDialog, reasonDialog } from "@/components/confirm-dialog";
import { fmtCell, fmtDate, fmtDateTime } from "@/lib/date";
import { SlaBadge, SlaPanel } from "@/components/itsm-sla";

const PAGE_SIZE = 10;
const PRIORITIES = ["Critical", "High", "Medium", "Low"];
const SEVERITIES = ["S1", "S2", "S3", "S4"];
const STATUSES = ["Open", "In Progress", "On Hold", "Escalated", "Pending Approval", "Resolved", "Closed"];
// r93: the cards add up to the total — every status belongs to exactly one card
const GROUPS: Record<string, { label: string; statuses: string[] }> = {
  __open: { label: "Open", statuses: ["Open"] },
  __working: { label: "In progress / on hold", statuses: ["In Progress", "On Hold", "Escalated", "Pending Approval"] },
  __done: { label: "Resolved / closed", statuses: ["Resolved", "Closed", "Cancelled"] },
};
const inGroup = (g: string, s: string) => GROUPS[g] ? GROUPS[g].statuses.includes(s) : s === g;
const CREATE_STATUSES = ["Open"];

const PRIORITY_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  Critical: { bg: "bg-red-100 dark:bg-red-900/30", text: "text-red-700 dark:text-red-400", dot: "bg-red-500" },
  High:     { bg: "bg-orange-100 dark:bg-orange-900/30", text: "text-orange-700 dark:text-orange-400", dot: "bg-orange-500" },
  Medium:   { bg: "bg-amber-100 dark:bg-amber-900/30", text: "text-amber-700 dark:text-amber-400", dot: "bg-amber-500" },
  Low:      { bg: "bg-blue-100 dark:bg-blue-900/30", text: "text-blue-700 dark:text-blue-400", dot: "bg-blue-400" },
};

const STATUS_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  Open:              { bg: "bg-red-50 dark:bg-red-900/20", text: "text-red-600 dark:text-red-400", dot: "bg-red-500" },
  "In Progress":     { bg: "bg-amber-50 dark:bg-amber-900/20", text: "text-amber-600 dark:text-amber-400", dot: "bg-amber-500" },
  "Pending Approval":{ bg: "bg-violet-50 dark:bg-violet-900/20", text: "text-violet-600 dark:text-violet-400", dot: "bg-violet-500" },
  "On Hold":         { bg: "bg-slate-100 dark:bg-slate-800/40", text: "text-slate-600 dark:text-slate-300", dot: "bg-slate-400" },
  Escalated:         { bg: "bg-rose-100 dark:bg-rose-900/30", text: "text-rose-700 dark:text-rose-400", dot: "bg-rose-500" },
  Resolved:          { bg: "bg-emerald-50 dark:bg-emerald-900/20", text: "text-emerald-600 dark:text-emerald-400", dot: "bg-emerald-500" },
  Closed:            { bg: "bg-gray-100 dark:bg-gray-800/40", text: "text-gray-500 dark:text-gray-400", dot: "bg-gray-400" },
};

const SEV_STYLES: Record<string, string> = {
  S1: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  S2: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  S3: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  S4: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
};

function PriorityBadge({ value }: { value: string }) {
  const s = PRIORITY_STYLES[value] || { bg: "bg-gray-100", text: "text-gray-600", dot: "bg-gray-400" };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${s.bg} ${s.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
      {value}
    </span>
  );
}

function StatusBadge({ value }: { value: string }) {
  const s = STATUS_STYLES[value] || { bg: "bg-gray-100", text: "text-gray-600", dot: "bg-gray-400" };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${s.bg} ${s.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot} animate-${value === "In Progress" ? "pulse" : "none"}`} />
      {value}
    </span>
  );
}

function SeverityBadge({ value }: { value: string }) {
  return (
    <span className={`inline-flex items-center justify-center w-8 h-6 rounded text-[10px] font-bold tracking-wide ${SEV_STYLES[value] || "bg-gray-100 text-gray-600"}`}>
      {value}
    </span>
  );
}

function AssigneeBadge({ name }: { name?: string }) {
  if (!name) return <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground italic">Unassigned</span>;
  const initials = name.split(" ").map(w => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="inline-flex items-center gap-2">
      <span className="w-6 h-6 rounded-full bg-[#2D7FF9]/20 text-[#1B63D6] text-[10px] font-bold flex items-center justify-center flex-shrink-0">{initials}</span>
      <span className="text-sm font-medium truncate max-w-[100px]">{name}</span>
    </span>
  );
}

function TicketNo({ no }: { no: string }) {
  const [prefix, ...rest] = no.split("-");
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-xs">
      <span className="font-bold text-[#2D7FF9]">{prefix}</span>
      <span className="text-muted-foreground">-{rest.join("-")}</span>
    </span>
  );
}

function timeSince(dateStr: string) {
  const d = new Date(dateStr);
  const diffMs = Date.now() - d.getTime();
  const days = Math.floor(diffMs / 86400000);
  if (days > 30) return `${Math.floor(days / 30)}mo ago`;
  if (days > 0) return `${days}d ago`;
  const hours = Math.floor(diffMs / 3600000);
  return hours > 0 ? `${hours}h ago` : "Just now";
}

function formatDate(dateStr: string | null | undefined) {
  return fmtDate(dateStr);
}

function formatDateTime(dateStr: string | null | undefined) {
  return fmtDateTime(dateStr);
}

async function downloadReport(type: string, filename: string) {
  const data = await apiFetch<any[]>(`/itsm-report?type=${type}`);
  if (!data || !data.length) return;
  const headers = Object.keys(data[0]);
  const csvRows = [headers.join(","), ...data.map(row =>
    headers.map(h => {
      const val = row[h] == null ? "" : String(fmtCell(row[h]));
      return `"${val.replace(/"/g, '""')}"`;
    }).join(",")
  )];
  const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

export default function ItsmIncidents() {
  const cfg = useItsmConfig();
  const CATEGORIES = cfg["itsm.incidentCategories"];
  const URGENCIES = cfg["itsm.urgencyLevels"];
  const IMPACT_LEVELS = cfg["itsm.impactLevels"];
  const SOURCES = cfg["itsm.incidentSources"];
  const SUBCATEGORIES = cfg["itsm.incidentSubcategories"];

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isAdmin, user, canAccess } = useAuth();
  const canEdit = canAccess("itsm_incidents", "write"); const canDelete = canAccess("itsm_incidents", "admin");
  const { data: myTeams = [] } = useMyTeams();
  const isAgent = isAdmin || myTeams.length > 0;
  const myTeamIds = myTeams.map(t => t.id);
  const canWork = (r: any) => isAdmin || (r?.teamId && myTeamIds.includes(r.teamId));
  const [view, setView] = useState("");
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get("q") || "");
  const [filterPriority, setFilterPriority] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [page, setPage] = useState(1);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [viewModal, setViewModal] = useState<any>(null); const viewPdfRef = useRef<HTMLDivElement>(null);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [formData, setFormData] = useState<any>({});

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState("");
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [showBulkBar, setShowBulkBar] = useState(false);

  const { data: incidents = [] } = useQuery({ queryKey: ["incidents", view], queryFn: () => apiFetch<any[]>(`/incidents${view ? `?view=${view}` : ""}`) });
  useOpenFromUrl(incidents, setViewModal);
  const { data: stats } = useQuery({ queryKey: ["incidents-stats"], queryFn: () => apiFetch<any>("/incidents/stats") });
  const { data: problems = [] } = useQuery({ queryKey: ["problems"], queryFn: () => apiFetch<any[]>("/problems") });
  const { data: kbArticles = [] } = useQuery({ queryKey: ["knowledge-base"], queryFn: () => apiFetch<any[]>("/knowledge-base").catch(() => []) });

  const createInc = useMutation({ mutationFn: (data: any) => apiFetch("/incidents", { method: "POST", body: JSON.stringify(data) }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["incidents"] }); queryClient.invalidateQueries({ queryKey: ["incidents-stats"] }); } });
  const updateInc = useMutation({ mutationFn: ({ id, ...data }: any) => apiFetch(`/incidents/${id}`, { method: "PATCH", body: JSON.stringify(data) }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["incidents"] }); queryClient.invalidateQueries({ queryKey: ["incidents-stats"] }); } });
  const deleteInc = useMutation({ mutationFn: ({ id, reason }: { id: number; reason: string }) => apiFetch(`/incidents/${id}`, { method: "DELETE", body: JSON.stringify({ reason }) }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["incidents"] }); queryClient.invalidateQueries({ queryKey: ["incidents-stats"] }); } });
  const bulkUpdate = useMutation({
    mutationFn: (body: any) => apiFetch("/incidents/bulk-update", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["incidents"] }); queryClient.invalidateQueries({ queryKey: ["incidents-stats"] }); setSelectedIds([]); setBulkStatus(""); setBulkAssignee(""); setShowBulkBar(false); }
  });

  const filtered = useMemo(() => {
    let list = incidents;
    if (search) list = list.filter((i: any) => [i.ticketNo, i.title, i.assignedTo, i.reportedBy, i.affectedSystem].some(v => v?.toLowerCase().includes(search.toLowerCase())));
    if (filterPriority) list = list.filter((i: any) => i.priority === filterPriority);
    if (filterStatus) list = list.filter((i: any) => inGroup(filterStatus, i.status));
    if (filterCategory) list = list.filter((i: any) => i.category === filterCategory);
    return list;
  }, [incidents, search, filterPriority, filterStatus, filterCategory]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const openCount = incidents.filter((i: any) => inGroup("__open", i.status)).length;
  const inProgressCount = incidents.filter((i: any) => inGroup("__working", i.status)).length;
  const resolvedCount = incidents.filter((i: any) => inGroup("__done", i.status)).length;
  const criticalOpen = incidents.filter((i: any) => i.priority === "Critical" && (i.status === "Open" || i.status === "In Progress")).length;

  const categoryBreakdown = useMemo(() => {
    if (stats?.byCategory) return stats.byCategory;
    const cats: Record<string, number> = {};
    incidents.forEach((i: any) => { const c = i.category || "Uncategorized"; cats[c] = (cats[c] || 0) + 1; });
    return Object.entries(cats).map(([category, count]) => ({ category, count }));
  }, [stats, incidents]);

  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]); const [saving, setSaving] = useState(false);
  function openCreate() { setEditingItem(null); setFormData({ priority: "Medium", severity: "S3" }); setPendingFiles([]); setIsModalOpen(true); }
  function openEdit(item: any) { setEditingItem(item); setFormData({ ...item, _teamId: item.teamId, _reason: "" }); setIsModalOpen(true); }
  function clearFilters() { setSearch(""); setFilterPriority(""); setFilterStatus(""); setFilterCategory(""); setPage(1); }

  function toggleSelect(id: number) {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }
  function toggleSelectAll() {
    const pagedIds = paged.map((i: any) => i.id);
    const allSelected = pagedIds.every((id: number) => selectedIds.includes(id));
    setSelectedIds(allSelected ? selectedIds.filter(id => !pagedIds.includes(id)) : [...new Set([...selectedIds, ...pagedIds])]);
  }
  async function applyBulkAction() {
    if (!selectedIds.length) return;
    const body: any = { ids: selectedIds };
    if (bulkStatus) body.status = bulkStatus;
    if (bulkAssignee.trim()) body.assignedTo = bulkAssignee.trim();
    try {
      await bulkUpdate.mutateAsync(body);
      toast({ title: `Updated ${selectedIds.length} incidents` });
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  }

  async function handleSave() {
    try {
      const { _teamId, _reason, ...f } = formData;
      if (editingItem) {
        const d: any = { title: f.title, description: f.description, affectedSystem: f.affectedSystem, urgency: f.urgency, impactLevel: f.impactLevel, source: f.source, environment: f.environment ?? null, affectedApps: f.affectedApps || [] };
        if (canWork(editingItem)) {
          Object.assign(d, { priority: f.priorityManual ? f.priority : undefined, priorityManual: !!f.priorityManual, parentIncidentId: f.parentIncidentId ?? null, severity: f.severity, status: f.status, assignedTo: f.assignedTo ?? null, resolutionNotes: f.resolutionNotes, problemId: f.problemId ?? null, ...(f.kbArticleId ? { kbArticleId: Number(f.kbArticleId) } : {}), category: f.category, subcategory: f.subcategory });
          if (_teamId && _teamId !== editingItem.teamId) { d.teamId = _teamId; d.transferReason = _reason; }
          else if (f.category !== editingItem.category || (f.subcategory || null) !== (editingItem.subcategory || null)) d.transferReason = _reason || "Category corrected";
          if (f.reopenReason) d.reopenReason = f.reopenReason;
        }
        await updateInc.mutateAsync({ id: editingItem.id, ...d }); toast({ title: `${editingItem.ticketNo} updated` });
      } else {
        setSaving(true);
        const r: any = await createInc.mutateAsync({ title: f.title, description: f.description, priority: f.priorityManual ? f.priority : (priorityFromMatrix(cfg["itsm.priorityMatrix"], f.impactLevel, f.urgency) || f.priority), priorityManual: !!f.priorityManual, parentIncidentId: f.parentIncidentId || undefined, severity: f.severity, urgency: f.urgency, impactLevel: f.impactLevel, source: f.source, category: f.category, subcategory: f.subcategory, affectedSystem: f.affectedSystem, environment: f.environment || undefined, affectedApps: f.affectedApps || [], problemId: f.problemId || undefined, assignedTo: f.assignedTo || undefined, onBehalfOfUserId: f.onBehalfOfUserId || undefined });
        const bad = pendingFiles.length ? await linkPendingFiles("Incident", r.id, pendingFiles) : 0;
        toast({ title: `${r.ticketNo} logged`, description: `Assigned to ${r.assignedGroup} · expected closure ${fmtDay(r.expectedClosureDate)}${pendingFiles.length ? ` · ${pendingFiles.length - bad} file(s) attached` : ""}${bad ? ` · ${bad} file(s) could not be attached` : ""}` });
      }
      setIsModalOpen(false);
    } catch (e: any) { toast({ title: "Could not save", description: e.message, variant: "destructive" }); }
    finally { setSaving(false); }
  }
  const route = useRoute("incident", isModalOpen && (!editingItem || (canWork(editingItem) && (formData.category !== editingItem.category || (formData.subcategory || null) !== (editingItem.subcategory || null)))) ? formData.category : null, formData.subcategory);
  const workMode = !!editingItem && canWork(editingItem);
  /** after a workflow step / review / publish in the edit dialog: reload the ticket so the form shows the new status */
  async function refreshEditing() {
    if (!editingItem) return;
    try { const l: any[] = await apiFetch("/incidents"); const t = l.find(x => x.id === editingItem.id); if (t) { setEditingItem(t); setFormData((f: any) => ({ ...f, status: t.status, approvalStatus: t.approvalStatus, approvedBy: t.approvedBy, pirAt: t.pirAt, knownError: t.knownError, kbArticleId: t.kbArticleId })); } } catch { /* ignore */ }
    queryClient.invalidateQueries();
  }
  const autoPriority = priorityFromMatrix(cfg["itsm.priorityMatrix"], formData.impactLevel, formData.urgency);
  const reqMode = !!editingItem && !workMode;

  async function handleDelete(id: number, ticket: string) {
    const reason = await reasonDialog(`Delete incident ${ticket}? It is removed from the lists but kept in the audit trail.`, { title: "Delete incident", confirmText: "Delete", destructive: true, label: "Reason for deleting" });
    if (!reason) return;
    try { await deleteInc.mutateAsync({ id, reason }); toast({ title: "Incident deleted" }); }
    catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Incident Management</h1>
          <p className="text-sm text-muted-foreground">Track and resolve IT incidents — {user?.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => downloadReport("incidents", `incidents-report-${new Date().toISOString().slice(0,10)}.csv`)} className="gap-2 text-xs"><Download className="w-3.5 h-3.5" />Export Report</Button>
          {canEdit && <Button onClick={openCreate} className="bg-[#2D7FF9] hover:bg-[#1B63D6] text-white gap-2"><Plus className="w-4 h-4" />New Incident</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <button type="button" className={cn("text-left rounded-xl transition", filterStatus === "__open" && "ring-2 ring-[#2D7FF9]")} title="Show these incidents" data-testid="card__open" onClick={() => { setFilterStatus(filterStatus === "__open" ? "" : "__open"); setPage(1); }}><StatCard icon={AlertTriangle} label="Open" value={openCount} iconBg="bg-red-100 dark:bg-red-900/30" iconColor="text-red-600" borderColor="border-l-red-500" sub={criticalOpen > 0 ? `${criticalOpen} critical` : undefined} /></button>
        <button type="button" className={cn("text-left rounded-xl transition", filterStatus === "__working" && "ring-2 ring-[#2D7FF9]")} title="Show these incidents" data-testid="card__working" onClick={() => { setFilterStatus(filterStatus === "__working" ? "" : "__working"); setPage(1); }}><StatCard icon={Timer} label="In progress / on hold" value={inProgressCount} iconBg="bg-amber-100 dark:bg-amber-900/30" iconColor="text-amber-600" borderColor="border-l-amber-500" /></button>
        <button type="button" className={cn("text-left rounded-xl transition", filterStatus === "__done" && "ring-2 ring-[#2D7FF9]")} title="Show these incidents" data-testid="card__done" onClick={() => { setFilterStatus(filterStatus === "__done" ? "" : "__done"); setPage(1); }}><StatCard icon={CheckCircle2} label="Resolved / closed" value={resolvedCount} iconBg="bg-emerald-100 dark:bg-emerald-900/30" iconColor="text-emerald-600" borderColor="border-l-emerald-500" /></button>
        <button type="button" className={cn("text-left rounded-xl transition", filterStatus === "" && "ring-2 ring-[#2D7FF9]")} title="Show these incidents" data-testid="card__all" onClick={() => { setFilterStatus(filterStatus === "" ? "" : ""); setPage(1); }}><StatCard icon={XCircle} label="Total Incidents" value={incidents.length} iconBg="bg-blue-100 dark:bg-blue-900/30" iconColor="text-blue-600" borderColor="border-l-blue-500" /></button>
      </div>

      {categoryBreakdown.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">By Category</h3>
            <div className="flex flex-wrap gap-2">
              {categoryBreakdown.map((c: any) => (
                <button
                  key={c.category}
                  onClick={() => { setFilterCategory(c.category === filterCategory ? "" : c.category); setPage(1); }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${filterCategory === c.category ? "bg-[#2D7FF9]/10 border-[#2D7FF9]/50 text-[#2D7FF9]" : "bg-muted/30 border-border hover:bg-muted/50"}`}
                >
                  {c.category || "Uncategorized"}
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-background border">{c.count}</span>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap gap-3 items-center p-4 border-b">
            <ViewTabs value={view} onChange={v => { setView(v); setPage(1); }} showTeam={isAgent} />
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Search ticket, title, assignee..." value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} className="pl-9" />
            </div>
            <Select value={filterPriority} onValueChange={v => { setFilterPriority(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger className="w-[130px]"><SelectValue placeholder="Priority" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All Priorities</SelectItem>{PRIORITIES.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={filterStatus} onValueChange={v => { setFilterStatus(v === "all" ? "" : v); setPage(1); }}>
              <SelectTrigger className="w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All Statuses</SelectItem>{Object.entries(GROUPS).map(([k, g]) => <SelectItem key={k} value={k}>All {g.label.toLowerCase()}</SelectItem>)}{STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
            {(search || filterPriority || filterStatus || filterCategory) && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="text-xs text-muted-foreground">Clear filters</Button>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-[#2D7FF9]/5 border-b border-[#2D7FF9]/20">
              <span className="text-xs font-semibold text-[#1B63D6]">{selectedIds.length} selected</span>
              <Select value={bulkStatus} onValueChange={setBulkStatus}>
                <SelectTrigger className="h-7 text-xs w-[140px]"><SelectValue placeholder="Change Status" /></SelectTrigger>
                <SelectContent>{STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
              <Input placeholder="Assign to..." value={bulkAssignee} onChange={e => setBulkAssignee(e.target.value)} className="h-7 text-xs w-[160px]" />
              <Button size="sm" onClick={applyBulkAction} disabled={bulkUpdate.isPending || (!bulkStatus && !bulkAssignee.trim())} className="h-7 text-xs bg-[#2D7FF9] hover:bg-[#1B63D6] text-white">Apply</Button>
              <Button size="sm" variant="ghost" onClick={() => { setSelectedIds([]); setBulkStatus(""); setBulkAssignee(""); }} className="h-7 text-xs text-muted-foreground">
                <X className="w-3 h-3 mr-1" />Clear
              </Button>
            </div>
          )}

          <div className="px-4 py-2 text-xs text-muted-foreground border-b bg-muted/20">
            Showing <span className="font-semibold text-foreground">{filtered.length}</span> of <span className="font-semibold text-foreground">{incidents.length}</span> incidents
            {(search || filterPriority || filterStatus || filterCategory) && <span className="ml-2 inline-flex flex-wrap gap-1 align-middle" data-testid="active-filters">filtered by
              {[search && ["Search", `“${search}”`, () => setSearch("")], filterCategory && ["Category", filterCategory, () => setFilterCategory("")], filterStatus && ["Status", GROUPS[filterStatus]?.label || filterStatus, () => setFilterStatus("")], filterPriority && ["Priority", filterPriority, () => setFilterPriority("")]].filter(Boolean).map((x: any) =>
                <button key={x[0]} type="button" onClick={() => { x[2](); setPage(1); }} className="inline-flex items-center gap-1 rounded-md border bg-[#2D7FF9]/10 border-[#2D7FF9]/40 text-[#2D7FF9] px-1.5 py-0.5 text-[11px]" title="Remove this filter">{x[0]}: {x[1]} ✕</button>)}</span>}
          </div>

          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30 hover:bg-muted/30">
                <TableHead className="w-10 py-3">
                  <Checkbox
                    checked={paged.length > 0 && paged.every((i: any) => selectedIds.includes(i.id))}
                    onCheckedChange={toggleSelectAll}
                    aria-label="Select all"
                  />
                </TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[110px]">Ticket #</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3">Title</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[110px]">Priority</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[60px]">Sev</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[140px]">Status</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[80px]">SLA</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3">Raised by</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3">With</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3">Expected closure</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3">Time</TableHead>
                <TableHead className="text-xs uppercase tracking-wide font-semibold py-3 w-[80px] text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.length === 0 && (
                <TableRow>
                  <TableCell colSpan={12} className="text-center py-16 text-muted-foreground">
                    <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p className="font-medium">No incidents found</p>
                    <p className="text-xs mt-1">Try adjusting your filters</p>
                  </TableCell>
                </TableRow>
              )}
              {paged.map((inc: any) => (
                <TableRow
                  key={inc.id}
                  className={`transition-colors ${selectedIds.includes(inc.id) ? "bg-[#2D7FF9]/5 dark:bg-[#2D7FF9]/5" : inc.priority === "Critical" && inc.status === "Open" ? "bg-red-50/40 dark:bg-red-900/5 hover:bg-red-50/60 dark:hover:bg-red-900/10" : "hover:bg-muted/30"}`}
                >
                  <TableCell className="py-3">
                    <Checkbox checked={selectedIds.includes(inc.id)} onCheckedChange={() => toggleSelect(inc.id)} />
                  </TableCell>
                  <TableCell className="py-3"><TicketNo no={inc.ticketNo} />{inc.isMajor && !inc.majorEndedAt && <span className="ml-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white" data-testid="major-badge">MAJOR</span>}{inc.parentIncidentId && <span className="ml-1.5 text-[10px] text-muted-foreground" title="Child of another incident">↳ child</span>}</TableCell>
                  <TableCell className="py-3">
                    <div className="font-medium text-sm leading-tight max-w-[220px] truncate" title={inc.title}>{inc.title}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5 truncate max-w-[220px]">{[inc.category, inc.subcategory].filter(Boolean).join(" › ") || inc.affectedSystem || "—"}</div>
                  </TableCell>
                  <TableCell className="py-3"><PriorityBadge value={inc.priority} /></TableCell>
                  <TableCell className="py-3"><SeverityBadge value={inc.severity} /></TableCell>
                  <TableCell className="py-3"><StatusBadge value={inc.status} /></TableCell>
                  <TableCell className="py-3"><SlaBadge sla={inc.sla} /></TableCell>
                  <TableCell className="py-3"><RaisedByCell name={inc.reportedBy} createdBy={inc.createdBy} at={inc.createdAt} /></TableCell>
                  <TableCell className="py-3"><WithCell team={inc.assignedGroup} assignee={inc.assignedTo} /></TableCell>
                  <TableCell className="py-3"><ClosureCell date={inc.expectedClosureDate} done={["Resolved", "Closed"].includes(inc.status)} doneAt={inc.resolvedAt || inc.closedAt} /></TableCell>
                  <TableCell className="py-3"><TimeCell createdAt={inc.createdAt} endAt={inc.resolvedAt || inc.closedAt} firstResponseAt={inc.firstResponseAt} /></TableCell>
                  <TableCell className="py-3">
                    <div className="flex items-center gap-0.5 justify-center">
                      <button onClick={() => setViewModal(inc)} title="View details" className="p-2 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"><Eye className="w-4 h-4" /></button>
                      {canEdit && (canWork(inc) || inc.requesterUserId === user?.id) && <button onClick={() => openEdit(inc)} title={canWork(inc) ? "Work on incident" : "Edit my incident"} disabled={(inc.status === "Closed" && !canWork(inc))} className={`p-2 rounded-md transition-colors ${(inc.status === "Closed" && !canWork(inc)) ? "opacity-30 cursor-not-allowed text-muted-foreground" : "hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-500 hover:text-blue-600"}`}><Edit className="w-4 h-4" /></button>}
                      
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="px-4 pb-3">
            <Pagination page={page} totalPages={totalPages} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!viewModal} onOpenChange={() => setViewModal(null)}>
        <DialogContent data-fullpage="" className="left-0 top-0 translate-x-0 translate-y-0 w-full max-w-none h-[100dvh] max-h-[100dvh] rounded-none border-0 overflow-y-auto p-4 sm:p-8 block data-[state=open]:slide-in-from-left-0 data-[state=open]:slide-in-from-top-0">
          <DialogHeader className="mx-auto w-full max-w-[1500px]">
            <DialogTitle className="flex items-center gap-3 w-full">
              <TicketNo no={viewModal?.ticketNo || ""} />
              <StatusBadge value={viewModal?.status || ""} /><span className="ml-auto mr-8">{viewModal && <PdfButton target={viewPdfRef} name={`Incident_${viewModal.ticketNo || viewModal.id}`} title={`Incident ${viewModal.ticketNo || ""} — ${viewModal.title || ""}`} subtitle={`Status: ${viewModal.status || "—"}${viewModal.priority ? " · Priority: " + viewModal.priority : ""}`} wait={800} />}</span>
            </DialogTitle>
          </DialogHeader>
          {viewModal && (
            <div ref={viewPdfRef} className="bg-background mx-auto max-w-[1500px] columns-1 xl:columns-2 gap-8 [&>*]:break-inside-avoid [&>*]:mb-4" data-testid="ticket-view">
              <h3 className="font-semibold text-base">{viewModal.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{viewModal.description || "No description provided"}</p>
              <EnvAppsView env={viewModal.environment} apps={viewModal.affectedApps} />
              <div className="flex flex-wrap gap-2">
                <PriorityBadge value={viewModal.priority} />
                <SeverityBadge value={viewModal.severity} />
              </div>
              <SlaPanel sla={viewModal.sla} firstResponseAt={viewModal.firstResponseAt} />
              <MajorIncidentPanel incident={viewModal} readonly />
              {viewModal.parentIncidentId && (() => { const p = (incidents as any[]).find((x: any) => x.id === viewModal.parentIncidentId); return <div className="text-xs rounded-md border px-3 py-2" data-testid="parent-link">Part of <button type="button" className="font-mono text-primary hover:underline" onClick={() => p && setViewModal(p)}>{p?.ticketNo || `incident #${viewModal.parentIncidentId}`}</button>{p ? ` — ${p.title}` : ""} · resolved together with it</div>; })()}
              <ChildIncidents incident={viewModal} onOpen={id => { const c = (incidents as any[]).find((x: any) => x.id === id); if (c) setViewModal(c); }} />
              
              {viewModal.kbArticleId && (kbArticles as any[]).find((k: any) => k.id === viewModal.kbArticleId) && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg border bg-sky-50 dark:bg-sky-900/10 border-sky-200 dark:border-sky-800 text-sm text-sky-700 dark:text-sky-300">
                  <Link2 className="w-4 h-4 flex-shrink-0" /><span className="font-semibold">Knowledge article:</span>
                  <a className="underline" href={`/itsm-kb?q=${encodeURIComponent((kbArticles as any[]).find((k: any) => k.id === viewModal.kbArticleId)?.title || "")}`}>{(kbArticles as any[]).find((k: any) => k.id === viewModal.kbArticleId)?.title}</a>
                </div>
              )}
              {viewModal.problemId && (problems as any[]).find((p: any) => p.id === viewModal.problemId) && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg border bg-violet-50 dark:bg-violet-900/10 border-violet-200 dark:border-violet-800 text-sm text-violet-700 dark:text-violet-400">
                  <Link2 className="w-4 h-4 flex-shrink-0" />
                  <span className="font-semibold">Linked Problem:</span>
                  <span>{(problems as any[]).find((p: any) => p.id === viewModal.problemId)?.problemNo} — {(problems as any[]).find((p: any) => p.id === viewModal.problemId)?.title}</span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 text-sm">
                {[["Category", viewModal.category], ["Subcategory", viewModal.subcategory], ["Urgency", viewModal.urgency], ["Impact Level", viewModal.impactLevel], ["Source", viewModal.source], ["Assigned To", viewModal.assignedTo], ["Assigned Group", viewModal.assignedGroup], ["Expected closure", fmtDay(viewModal.expectedClosureDate)], ["Reported By", viewModal.reportedBy], ["Affected System", viewModal.affectedSystem], ["Created", formatDateTime(viewModal.createdAt)], ["Last Updated", formatDateTime(viewModal.updatedAt)]].map(([l, v]) => (
                  <div key={l as string} className="space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{l}</div>
                    <div className="font-medium text-sm">{(v as string) || "—"}</div>
                  </div>
                ))}
              </div>
              {viewModal.resolutionNotes && (
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-200/50 dark:border-emerald-800/30 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400 font-semibold mb-1">Resolution Notes</div>
                  <div className="text-sm text-emerald-800 dark:text-emerald-300">{viewModal.resolutionNotes}</div>
                </div>
              )}
              <TicketWorkflow kind="incident" id={viewModal.id} ticketNo={viewModal.ticketNo} readonly />
              <CsatPanel kind="incident" id={viewModal.id} readonly />
              <RelatedRecords kind="incident" id={viewModal.id} readonly />
              <ApprovalMatrix ticketId={viewModal.id} ticketType="Incident" readonly />
              <hr className="border-border/40" />
              <TicketAttachments ticketType="Incident" ticketId={viewModal.id} readonly />
              <TicketHistory kind="incident" id={viewModal.id} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <TicketDialog open={isModalOpen} onOpenChange={setIsModalOpen} kind="incident" status={editingItem?.status} side={editingItem ? <>
        <div className="space-y-3" data-testid="edit-actions">
          <CsatPanel kind="incident" id={editingItem.id} />
          <TicketWorkflow kind="incident" id={editingItem.id} ticketNo={editingItem.ticketNo} onChanged={refreshEditing} />
          <RelatedRecords kind="incident" id={editingItem.id} />
          <TicketHistory kind="incident" id={editingItem.id} canComment />
        </div>
<ApprovalMatrix ticketId={editingItem.id} ticketType="Incident" />
        </> : undefined}
        title={editingItem ? `${editingItem.ticketNo} · ${editingItem.title}` : "Report an incident"}
        subtitle={editingItem ? `${workMode ? "Working on this incident" : "Your incident"} · raised by ${editingItem.reportedBy || "—"}` : "Something is broken or not working as it should. It goes to the right team automatically."}
        footer={<>
          <Button variant="outline" onClick={() => setIsModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || pendingBusy(pendingFiles) || !formData.title || (/^application/i.test(formData.category || "") && !(formData.affectedApps || []).length) || (!editingItem && !route.data?.ok) || (reqMode && editingItem?.status !== "Open") || (workMode && !!formData._teamId && formData._teamId !== editingItem.teamId && (formData._reason || "").trim().length < 5)} className="bg-[#2D7FF9] hover:bg-[#1B63D6] text-white" data-testid="incident-save">{saving ? "Saving…" : pendingBusy(pendingFiles) ? "Uploading files…" : editingItem ? "Save" : "Log incident"}</Button>
        </>}>
        {editingItem && workMode && <div className="space-y-2"><MajorIncidentPanel incident={editingItem} /><RepeatBanner incident={editingItem} /><ChildIncidents incident={editingItem} /></div>}
        <FormSection title="What happened" icon={FileWarning}>
          <div className="sm:col-span-2"><Label>Title *</Label><Input value={formData.title || ""} onChange={e => setFormData({ ...formData, title: e.target.value })} placeholder="e.g. Outlook not opening on my laptop" data-testid="incident-title" /></div>
          <div className="sm:col-span-2"><Label>Description{editingItem ? <span className="text-[11px] font-normal text-muted-foreground"> — fixed once raised; add a comment in the trail below</span> : null}</Label><Textarea disabled={!!editingItem} value={formData.description || ""} onChange={e => setFormData({ ...formData, description: e.target.value })} rows={3} placeholder="What were you doing, what did you see (error message), since when, who else is affected?" /></div>
          <CategoryFields kind="incident" category={formData.category} subcategory={formData.subcategory} disabled={reqMode} onChange={(c, sc) => setFormData({ ...formData, category: c, subcategory: sc, assignedTo: editingItem ? formData.assignedTo : null })} />
          <EnvAppsFields env={formData.environment} apps={formData.affectedApps} appsRequired={/^application/i.test(formData.category || "")} disabled={reqMode && editingItem?.status !== "Open"} onChange={(environment, affectedApps) => setFormData({ ...formData, environment, affectedApps })} />
          {(!editingItem || !["Resolved", "Closed"].includes(editingItem.status)) && <KnownErrorHints text={`${formData.title || ""} ${formData.description || ""}`} category={formData.category} apps={formData.affectedApps} linkedId={formData.kbArticleId} onUse={editingItem && workMode ? (kb => setFormData({ ...formData, kbArticleId: kb })) : undefined} />}
          {(!editingItem || (workMode && (formData.category !== editingItem.category || (formData.subcategory || null) !== (editingItem.subcategory || null)))) && <RoutingPreview route={route.data} loading={route.isFetching && !route.data} />}
          {editingItem && <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-[10px] border bg-muted/30 p-3 text-sm">
            <div><div className="text-[11px] text-muted-foreground">Raised by</div><div className="font-medium">{editingItem.reportedBy || "—"}</div></div>
            <div><div className="text-[11px] text-muted-foreground">Assigned group</div><div className="font-medium">{editingItem.assignedGroup || "—"}</div></div>
            <div><div className="text-[11px] text-muted-foreground">Expected closure</div><div className="font-medium">{fmtDay(editingItem.expectedClosureDate)}</div></div>
          </div>}
          <div><Label>Affected system</Label><Input value={formData.affectedSystem || ""} onChange={e => setFormData({ ...formData, affectedSystem: e.target.value })} placeholder="e.g. ERP, SAP, CRM Portal" /></div>
          <div><Label>Source</Label><Select value={formData.source || "__none__"} onValueChange={v => setFormData({ ...formData, source: v === "__none__" ? "" : v })}><SelectTrigger><SelectValue placeholder="How was it reported?" /></SelectTrigger><SelectContent><SelectItem value="__none__">— None —</SelectItem>{[...SOURCES, ...(formData.source && !SOURCES.includes(formData.source) ? [formData.source] : [])].map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
        </FormSection>
        <FormSection title="How serious is it" icon={Gauge} hint="impact × urgency decide how fast the team responds">
          <div><Label>Impact</Label><Select value={formData.impactLevel || "__none__"} onValueChange={v => setFormData({ ...formData, impactLevel: v === "__none__" ? "" : v })}><SelectTrigger><SelectValue placeholder="Who is affected?" /></SelectTrigger><SelectContent><SelectItem value="__none__">— None —</SelectItem>{IMPACT_LEVELS.map(i => <SelectItem key={i} value={i}>{i}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Urgency</Label><Select value={formData.urgency || "__none__"} onValueChange={v => setFormData({ ...formData, urgency: v === "__none__" ? "" : v })}><SelectTrigger><SelectValue placeholder="How soon is it needed?" /></SelectTrigger><SelectContent><SelectItem value="__none__">— None —</SelectItem>{URGENCIES.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent></Select></div>
          <div><Label className="flex items-center justify-between gap-2">Priority
              {(workMode || (!editingItem && isAgent)) && <label className="flex items-center gap-1.5 text-[11px] font-normal text-muted-foreground"><Checkbox checked={!!formData.priorityManual} onCheckedChange={v => setFormData({ ...formData, priorityManual: !!v, priority: v ? (formData.priority || autoPriority || "Medium") : formData.priority })} data-testid="priority-manual" />set by hand</label>}</Label>
            {formData.priorityManual && (workMode || (!editingItem && isAgent))
              ? <Select value={formData.priority || "Medium"} onValueChange={v => setFormData({ ...formData, priority: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select>
              : <PriorityPreview value={editingItem && !workMode ? editingItem.priority : (autoPriority || (editingItem ? editingItem.priority : null))} manual={!!editingItem?.priorityManual && !workMode} />}</div>
          <div><Label>Severity</Label><Select disabled={reqMode} value={formData.severity || "S3"} onValueChange={v => setFormData({ ...formData, severity: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SEVERITIES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
        </FormSection>
        {(!editingItem || workMode) && <FormSection title={editingItem ? "Work on it" : "People"} icon={Users}>
          {!editingItem && (isAgent ? <div><Label>Reported by</Label><OnBehalfSelect value={formData.onBehalfOfUserId} onChange={id => setFormData({ ...formData, onBehalfOfUserId: id })} /></div>
            : <div><Label>Reported by</Label><div className="h-10 flex items-center text-sm font-medium">{user?.name}</div></div>)}
          {!editingItem && route.data?.ok && route.data.canAssign && <div><Label>Assign to (optional)</Label><TeamMemberSelect teamId={route.data.teamId} value={formData.assignedTo} onChange={v => setFormData({ ...formData, assignedTo: v })} /></div>}
          {workMode && <>
            <div><Label>Status</Label><Select value={formData.status} onValueChange={v => setFormData({ ...formData, status: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
            <div><Label>Assign to (team member)</Label><TeamMemberSelect others={isAdmin} teamId={editingItem.teamId} value={formData.assignedTo} onChange={v => setFormData({ ...formData, assignedTo: v })} /></div>
            <TransferFields currentTeamId={editingItem.teamId} teamId={formData._teamId} reason={formData._reason} onChange={(t, r) => setFormData({ ...formData, _teamId: t, _reason: r })} />
            <ParentIncidentField incidents={incidents as any[]} selfId={editingItem.id} value={formData.parentIncidentId} onChange={v => setFormData({ ...formData, parentIncidentId: v })} />
            {["Resolved", "Closed"].includes(editingItem.status) && !["Resolved", "Closed"].includes(formData.status) && <div className="sm:col-span-2"><Label>Reason to reopen *</Label><Input value={formData.reopenReason || ""} onChange={e => setFormData({ ...formData, reopenReason: e.target.value })} /></div>}
            {(formData.status === "Resolved" || formData.status === "Closed") && <div className="sm:col-span-2"><Label>Resolution notes *</Label><Textarea value={formData.resolutionNotes || ""} onChange={e => setFormData({ ...formData, resolutionNotes: e.target.value })} rows={2} placeholder="What was the cause and what fixed it?" /></div>}
            {(kbArticles as any[]).length > 0 && <div className="sm:col-span-2"><Label>Knowledge article used (optional)</Label>
              <Select value={formData.kbArticleId ? String(formData.kbArticleId) : "none"} onValueChange={v => setFormData({ ...formData, kbArticleId: v === "none" ? null : Number(v) })}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent><SelectItem value="none">None</SelectItem>{(kbArticles as any[]).filter((k: any) => k.status !== "Draft").map((k: any) => <SelectItem key={k.id} value={String(k.id)}>{k.title}</SelectItem>)}</SelectContent>
              </Select></div>}
          </>}
        </FormSection>}
        {reqMode && <div className="text-xs text-muted-foreground">Only {editingItem.assignedGroup || "the assigned team"} can change the status or assign this incident.</div>}
        {reqMode && editingItem.status === "Resolved" && <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-3 space-y-2" data-testid="reopen-own">
          <div className="text-sm font-medium">Not fixed? Reopen it (within 7 days of resolution)</div>
          <Textarea minChars={5} rows={2} value={formData.reopenReason || ""} onChange={e => setFormData({ ...formData, reopenReason: e.target.value })} placeholder="What is still not working?" />
          <Button size="sm" variant="outline" disabled={(formData.reopenReason || "").trim().length < 5} onClick={async () => {
            try { await updateInc.mutateAsync({ id: editingItem.id, status: editingItem.assignedTo ? "In Progress" : "Open", reopenReason: formData.reopenReason }); toast({ title: `${editingItem.ticketNo} reopened`, description: "The team has been told." }); setIsModalOpen(false); }
            catch (e: any) { toast({ title: "Not reopened", description: e.message, variant: "destructive" }); }
          }} data-testid="reopen-own-btn">Reopen ticket</Button>
        </div>}
        <FormSection title="Links & files" icon={Paperclip}>
          {(workMode || !editingItem) && <div className="sm:col-span-2">
            <Label className="flex items-center gap-1.5"><Link2 className="w-3.5 h-3.5 text-muted-foreground" />Link to problem</Label>
            <Select value={formData.problemId ? String(formData.problemId) : "none"} onValueChange={v => setFormData({ ...formData, problemId: v === "none" ? null : parseInt(v) })}>
              <SelectTrigger><SelectValue placeholder="No linked problem" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— No linked problem —</SelectItem>
                {(problems as any[]).filter((p: any) => p.status !== "Closed").map((p: any) => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.problemNo} — {p.title}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>}
          {editingItem ? <div className="sm:col-span-2"><TicketAttachments ticketType="Incident" ticketId={editingItem.id} /></div>
            : <PendingAttachments files={pendingFiles} onChange={setPendingFiles} />}
        </FormSection>
      </TicketDialog>
    </div>
  );
}

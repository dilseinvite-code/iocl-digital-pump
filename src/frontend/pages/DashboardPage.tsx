import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS, PermissionCode } from '../../shared/constants';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import type { DailyFuelSummary, OperationalShiftTankSnapshot, TankStockReading } from '../../shared/types';
import { getLocalDateInputValue } from '../../shared/utils/dateUtils';
import { getWorkDeskIndicators } from '../utils/workDesk';
import { commandWorkflow, commandAttention, latestDashboardShift, dashboardTanks, outletHierarchy, scopeLabel, type DashboardTank } from '../utils/commandCentre';
import './commandCentre.css';
import { WorkspaceTaskFinder } from '../components/layout/WorkspaceTaskFinder';
import { dsrStatusLabel, getDsrWorkflowStatus } from '../../shared/dsrWorkflowStatus';
import { operationalShiftClosure } from '../utils/dsrReportLayout';
import {
  Building2,
  Users,
  ShieldCheck,
  Layers,
  FileText,
  Activity,
  CheckCircle2,
  Fuel,
  ClipboardList,
  Wallet,
  Wrench,
  ChevronRight,
  ArrowUpRight,
  ArrowRight,
  AlertTriangle,
  CalendarDays,
  CircleDot,
  Droplets,
  Gauge,
  GitBranch,
  MapPin,
  RefreshCw,
  LockKeyhole,
  Clock3,
  ChevronDown,
} from 'lucide-react';

interface DashboardPageProps {
  onNavigate?: (tab: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { userCtx, hasPermission } = useAuth();
  const { activeOutlet, activeOutletId, accessibleOutlets, loading: outletLoading, outletLoadError } = useActiveOutlet();
  const outletReady = !outletLoading && !outletLoadError && !!activeOutlet && activeOutlet.id === activeOutletId;
  const businessDate = getLocalDateInputValue();
  const canViewDaily = hasPermission(PERMISSIONS.SHIFTS_READ);
  const [dailyStatus, setDailyStatus] = useState<{ outletId: string; date: string; summary: DailyFuelSummary | null; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [governanceOpen, setGovernanceOpen] = useState(false);

  useEffect(() => {
    if (!outletReady || !activeOutletId || !canViewDaily || !userCtx) return;
    let cancelled = false;
    setDailyStatus(null);
    apiFetch<DailyFuelSummary>(
      '/api/v1/outlets/' + encodeURIComponent(activeOutletId) + '/fuel/daily-summary?businessDate=' + encodeURIComponent(businessDate),
      { cache: 'no-store' }
    )
      .then(res => {
        if (!cancelled) {
          const valid = res.success && res.data?.outletId === activeOutletId && res.data?.businessDate === businessDate;
          setDailyStatus({
            outletId: activeOutletId,
            date: businessDate,
            summary: valid ? res.data : null,
            error: valid ? '' : res.error?.message || 'Could not load today’s operational status.',
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDailyStatus({
            outletId: activeOutletId,
            date: businessDate,
            summary: null,
            error: 'Could not load today’s operational status.',
          });
        }
      });
    return () => { cancelled = true; };
  }, [activeOutletId, outletReady, businessDate, canViewDaily, userCtx, revision]);

  const currentStatus = outletReady && canViewDaily && dailyStatus?.outletId === activeOutletId && dailyStatus?.date === businessDate ? dailyStatus : null;
  const summary = currentStatus?.summary;
  const indicators = summary ? getWorkDeskIndicators(summary) : [];
  const canMonitorTanks = canViewDaily && hasPermission(PERMISSIONS.TANK_STOCK_READ);
  const latestShift = latestDashboardShift(summary);
  const tankShiftId = latestShift?.id;
  const tankKey = canMonitorTanks && outletReady && tankShiftId ? JSON.stringify([activeOutletId, businessDate, tankShiftId, revision]) : null;
  const [tankMonitor, setTankMonitor] = useState<{ key: string; tanks: DashboardTank[]; error: string } | null>(null);

  useEffect(() => {
    if (!tankKey || !tankShiftId || !activeOutletId) return;
    let cancelled = false;
    setTankMonitor(null);
    const prefix = '/api/v1/shifts/' + encodeURIComponent(tankShiftId);
    Promise.all([
      apiFetch<OperationalShiftTankSnapshot[]>(prefix + '/tank-snapshots', { cache: 'no-store' }),
      apiFetch<TankStockReading[]>(prefix + '/tank-readings', { cache: 'no-store' }),
    ])
      .then(([snapshots, readings]) => {
        if (cancelled) return;
        if (!snapshots.success || !readings.success || !Array.isArray(snapshots.data) || !Array.isArray(readings.data)) {
          throw new Error('Saved tank readings unavailable.');
        }
        setTankMonitor({
          key: tankKey,
          tanks: dashboardTanks(snapshots.data, readings.data, activeOutletId, tankShiftId),
          error: '',
        });
      })
      .catch(() => {
        if (!cancelled) setTankMonitor({ key: tankKey, tanks: [], error: 'Could not load saved tank readings.' });
      });
    return () => { cancelled = true; };
  }, [tankKey, tankShiftId, activeOutletId]);

  const savedTanks = tankMonitor?.key === tankKey ? tankMonitor : null;
  const [stats, setStats] = useState({
    outletsCount: null as number | null,
    usersCount: null as number | null,
    scopesCount: null as number | null,
    statesCount: null as number | null,
    auditLogsCount: null as number | null,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!governanceOpen || !userCtx) return;
    let cancelled = false;
    const loadStats = async () => {
      setLoading(true);
      const [outletsRes, usersRes, scopesRes, statesRes, auditRes] = await Promise.all([
        hasPermission(PERMISSIONS.OUTLETS_READ) ? apiFetch<any[]>('/api/v1/outlets') : Promise.resolve({ data: null }),
        hasPermission(PERMISSIONS.USERS_READ) ? apiFetch<any[]>('/api/v1/users') : Promise.resolve({ data: null }),
        hasPermission(PERMISSIONS.SCOPES_READ) ? apiFetch<any[]>('/api/v1/scopes') : Promise.resolve({ data: null }),
        hasPermission(PERMISSIONS.HIERARCHY_READ) ? apiFetch<any[]>('/api/v1/hierarchy/states') : Promise.resolve({ data: null }),
        hasPermission(PERMISSIONS.AUDIT_READ) ? apiFetch<any[]>('/api/v1/audit-logs') : Promise.resolve({ data: null }),
      ]);
      if (cancelled) return;
      setStats({
        outletsCount: outletsRes.data?.length ?? null,
        usersCount: usersRes.data?.length ?? null,
        scopesCount: scopesRes.data?.length ?? null,
        statesCount: statesRes.data?.length ?? null,
        auditLogsCount: auditRes.data?.length ?? null,
      });
      setLoading(false);
    };
    loadStats();
    return () => { cancelled = true; };
  }, [userCtx, governanceOpen]);

  if (!userCtx) return null;

  // Permission-aware shortcuts use the same tab IDs and authorization gates as the sidebar.
  const tasks = [
    { id: 'daily-ops', label: 'Shift & Readings', description: 'Open shifts, enter tank dips and nozzle meters, review stock and close shifts.', icon: ClipboardList, permission: PERMISSIONS.SHIFTS_READ, group: 'daily' },
    { id: 'fuel-receipts', label: 'Fuel Receipt & Decantation', description: 'Record tanker deliveries and independently approve pending receipt work.', icon: Fuel, permission: PERMISSIONS.TANK_STOCK_READ, group: 'daily' },
    { id: 'stock-ops', label: 'Tank Stock & Reconciliation', description: 'Review opening and closing dips, tank stock and reconciliation.', icon: Layers, permission: PERMISSIONS.TANK_STOCK_READ, group: 'daily' },
    { id: 'financials', label: 'Collections & Finance', description: 'Record collections, handovers, deposits and reconciliation.', icon: Wallet, permission: PERMISSIONS.FINANCIAL_RECONCILIATION_READ, group: 'daily' },
    { id: 'cng-ops', label: 'CNG Operations', description: 'Manage CNG logs and readings.', icon: Fuel, permission: PERMISSIONS.CNG_OPERATIONS_READ, group: 'daily' },
    { id: 'lube-ops', label: 'Lube Operations', description: 'Manage lubricant inventory and sales.', icon: Layers, permission: PERMISSIONS.LUBE_OPERATIONS_READ, group: 'daily' },
    { id: 'dsr-reports', label: 'DSR Reports', description: 'Retrieve daily, weekly, monthly or custom PDF reports.', icon: FileText, permission: PERMISSIONS.REPORTS_READ, group: 'reports' },
    { id: 'reports', label: 'Outlet Performance Reports', description: 'Review integrated monthly performance and PDF reports.', icon: FileText, permission: PERMISSIONS.REPORTS_READ, group: 'reports' },
    { id: 'documents', label: 'Documentation & Compliance', description: 'Licences, agreements, claims, evidence and compliance PDFs.', icon: ShieldCheck, permission: PERMISSIONS.DOCUMENTS_READ, group: 'reports' },
    { id: 'equipment-ops', label: 'Equipment & Maintenance', description: 'Equipment condition, breakdowns and maintenance.', icon: Wrench, permission: PERMISSIONS.EQUIPMENT_READ, group: 'support' },
    { id: 'utilities-ops', label: 'Utilities & Bills', description: 'Utility records and sub-meter readings.', icon: Activity, permission: PERMISSIONS.UTILITIES_READ, group: 'support' },
    { id: 'hr-workforce', label: 'Workforce & Roster', description: 'Staff, attendance and rosters.', icon: Users, permission: PERMISSIONS.HR_READ, group: 'support' },
    { id: 'municipal-taxes', label: 'Municipal Taxes', description: 'Manage tax records.', icon: FileText, permission: PERMISSIONS.MUNICIPAL_TAXES_READ, group: 'support' },
    { id: 'nfr-ops', label: 'NFR & Lease Management', description: 'Manage non-fuel leases.', icon: Building2, permission: PERMISSIONS.NFR_READ, group: 'support' },
    { id: 'outlets', label: 'Retail Outlets', description: 'Find outlets and manage assignments.', icon: Building2, permission: PERMISSIONS.OUTLETS_READ, group: 'setup' },
    { id: 'pump-infra', label: 'Pump Infrastructure', description: 'Tanks, nozzles, dispensers and calibration.', icon: Wrench, permission: PERMISSIONS.TANKS_READ, group: 'setup' },
    { id: 'products', label: 'Product Catalog', description: 'Maintain product masters.', icon: Layers, permission: PERMISSIONS.PRODUCTS_READ, group: 'setup' },
  ].filter(
    task =>
      hasPermission(task.permission as PermissionCode) &&
      (task.id !== 'dsr-reports' || canViewDaily) &&
      (task.id !== 'fuel-receipts' || (hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ) && canViewDaily))
  );

  const taskCard = (task: (typeof tasks)[number]) => {
    const Icon = task.icon;
    return (
      <button
        key={task.id}
        type="button"
        disabled={!onNavigate}
        onClick={() => onNavigate?.(task.id)}
        data-module={task.id}
        className="group flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 text-left transition-colors hover:border-[#17365D] hover:bg-[#F8FAFC] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#17365D] focus-visible:outline-offset-2"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#17365D] transition-colors group-hover:bg-[#17365D] group-hover:text-white">
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-sm font-semibold text-[#17365D] leading-snug">
            {task.label}
          </strong>
          <span className="mt-0.5 block text-xs text-[#64748B] leading-relaxed">
            {task.description}
          </span>
        </span>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-[#94A3B8] transition-colors group-hover:text-[#17365D] mt-0.5" aria-hidden="true" />
      </button>
    );
  };

  const featuredIds = ['fuel-receipts', 'financials', 'dsr-reports', 'documents', 'pump-infra', 'equipment-ops'];
  const featured = featuredIds.flatMap(id => tasks.filter(task => task.id === id));
  const attention = summary ? commandAttention(summary) : null;
  const attentionTask = attention ? tasks.find(task => task.id === attention.action) : undefined;
  const workflow = summary ? commandWorkflow(summary) : [];
  const completeCount = workflow.filter(s => s.state === 'complete').length;
  const canOpenShift = hasPermission(PERMISSIONS.SHIFTS_OPEN);
  const dailyCta = summary?.shiftsCount === 0 && canOpenShift ? 'Start daily operations' : 'Open shift workspace';
  const localDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(
    new Date(businessDate + 'T00:00:00+05:30')
  );
  const accessText = outletLoading
    ? 'Loading outlets…'
    : outletLoadError
    ? 'Outlet list unavailable'
    : `${accessibleOutlets.length} accessible active ${accessibleOutlets.length === 1 ? 'outlet' : 'outlets'}`;

  const statusCards = summary
    ? [
        { label: 'Operational DSR', status: dsrStatusLabel(getDsrWorkflowStatus(summary).operational), description: 'Fuel reading and stock report', icon: FileText },
        { label: 'Shift closure', status: operationalShiftClosure(summary), description: `${summary.shiftsCount} recorded · ${summary.shifts.filter(x => x.status === 'OPEN').length} open`, icon: LockKeyhole },
        { label: 'Financial reconciliation', status: dsrStatusLabel(getDsrWorkflowStatus(summary).financial), description: 'Payment collections and finance status', icon: Wallet },
      ]
    : [];

  const statusBadgeClass = (statusText: string) => {
    const upper = statusText.toUpperCase();
    if (upper.includes('COMPLET') || upper.includes('CLOSED') || upper.includes('RECONCILED') || upper.includes('LOCKED')) {
      return 'text-emerald-800 bg-emerald-50 border-emerald-200';
    }
    if (upper.includes('PENDING') || upper.includes('PROGRESS') || upper.includes('REVIEW') || upper.includes('BLOCK') || upper.includes('OPEN')) {
      return 'text-amber-800 bg-amber-50 border-amber-200';
    }
    return 'text-slate-700 bg-slate-100 border-slate-200';
  };

  const groupList = [
    { id:'daily', title: 'Daily work', description: 'Shift operations, fuel receipts, CNG, lubricants and collections.', icon: Fuel },
    { id:'reports', title: 'Reports & compliance', description: 'Daily and monthly reports, documentation and due dates.', icon: FileText },
    { id:'support', title: 'Outlet support & maintenance', description: 'Staff, equipment, bills, taxes and leases.', icon: Wrench },
    { id:'setup', title: 'Outlet setup & masters', description: 'Retail outlets, products, tanks and calibration.', icon: Layers },
  ] as const;

  const attentionStyles =
    attention?.tone === 'clear'
      ? { box: 'bg-emerald-50/70 border-emerald-200', icon: 'text-emerald-700', title: 'text-emerald-950', text: 'text-emerald-900', link: 'bg-emerald-800 hover:bg-emerald-900 text-white' }
      : attention?.tone === 'attention'
      ? { box: 'bg-amber-50/80 border-amber-200', icon: 'text-amber-700', title: 'text-amber-950', text: 'text-amber-900', link: 'bg-[#17365D] hover:bg-[#0f2744] text-white' }
      : { box: 'bg-white border-[#E2E8F0]', icon: 'text-[#17365D]', title: 'text-[#17365D]', text: 'text-[#475569]', link: 'bg-[#17365D] hover:bg-[#0f2744] text-white' };

  return (
    <div className="command-dashboard mx-auto max-w-[1440px] pb-10 space-y-5">
      {/* Compact Header */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#E2E8F0]">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-[#17365D] tracking-tight">
            Outlet command centre
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-[#64748B]">
            {outletReady && activeOutlet ? (
              <>
                <span className="font-mono font-semibold text-[#17365D]">{activeOutlet.roCode}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#334155] font-medium truncate max-w-[260px]">{activeOutlet.name}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : (
              <>
                <span>{outletLoading ? 'Loading outlet…' : outletLoadError ? 'Outlet unavailable' : 'No outlet selected'}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap">
              <CalendarDays className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
              {localDate}
            </span>
          </div>
        </div>

        <div className="cc-toolbar flex flex-wrap items-center gap-2 shrink-0">
          {onNavigate && <WorkspaceTaskFinder activeTab="dashboard" onNavigate={onNavigate} compact />}
          {canViewDaily && outletReady && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDailyStatus(null);
                  setRevision(v => v + 1);
                }}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs sm:text-sm font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                title="Refresh today's status"
              >
                <RefreshCw className={`h-4 w-4 ${!currentStatus ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate?.('daily-ops')}
                disabled={!onNavigate}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#17365D] px-4 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#0f2744] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <span>{dailyCta}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Top Priority: Pending Actions & Today's Task Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left: Pending Actions / Attention */}
        <section
          aria-label="Attention centre"
          data-tone={attention?.tone || 'info'}
          className={`lg:col-span-5 flex flex-col rounded-xl border p-5 ${attentionStyles.box}`}
        >
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 shrink-0 ${attentionStyles.icon}`}>
              {attention?.tone === 'clear' ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : attention?.tone === 'attention' ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : (
                <CircleDot className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[#64748B]">Pending actions</p>
              {canViewDaily && outletReady ? (
                !currentStatus ? (
                  <div className="mt-2 space-y-2 animate-pulse" role="status">
                    <span className="sr-only">Loading saved status…</span>
                    <div className="h-5 w-44 rounded bg-slate-200/80" />
                    <div className="h-4 w-full rounded bg-slate-200/70" />
                  </div>
                ) : currentStatus.error ? (
                  <>
                    <h2 className="mt-1 text-lg font-bold text-rose-900">Status unavailable</h2>
                    <p className="mt-1 text-sm text-rose-800" role="alert">{currentStatus.error}</p>
                  </>
                ) : (
                  attention && (
                    <>
                      <h2 className={`mt-1 text-lg font-bold leading-snug ${attentionStyles.title}`}>
                        {attention.title}
                      </h2>
                      <p className={`mt-1 text-sm leading-relaxed ${attentionStyles.text}`}>
                        {attention.detail}
                      </p>
                    </>
                  )
                )
              ) : (
                <>
                  <h2 className="mt-1 text-lg font-bold text-[#17365D]">
                    {outletReady ? 'Your assigned workspaces' : 'No outlet selected'}
                  </h2>
                  <p className="mt-1 text-sm text-[#475569] leading-relaxed">
                    {outletReady
                      ? 'Daily operational status is not part of your assigned role. Use the modules below to continue.'
                      : 'Select an accessible outlet in the top bar to view today’s pending actions and checklist.'}
                  </p>
                </>
              )}
            </div>
          </div>

          {summary && summary.missingFields.length > 0 && (
            <details className="mt-4 rounded-lg border border-amber-200 bg-white/90 px-3 py-2 text-xs text-amber-950">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold">
                <span>Review completion warnings ({summary.missingFields.length})</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-amber-900">
                {summary.missingFields.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </details>
          )}

          <div className="mt-auto pt-4 flex flex-wrap items-center gap-3">
            {attentionTask && (
              <button
                type="button"
                disabled={!onNavigate}
                onClick={() => onNavigate?.(attentionTask.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 ${attentionStyles.link}`}
              >
                <span>{attentionTask.label}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {canViewDaily && outletReady && (
              <button
                type="button"
                onClick={() => {
                  setDailyStatus(null);
                  setRevision(v => v + 1);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#17365D] hover:underline"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh status
              </button>
            )}
          </div>
        </section>

        {/* Right: Today's Task Checklist */}
        <section
          aria-label="Daily workflow"
          className="lg:col-span-7 flex flex-col rounded-xl border border-[#E2E8F0] bg-white p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[#E9EEF5]">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">Today&rsquo;s task checklist</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Saved indicators across recorded shifts for the selected outlet.
              </p>
            </div>
            {summary && (
              <span className="text-xs font-semibold text-[#17365D] tabular-nums whitespace-nowrap">
                {completeCount} / {workflow.length} complete
              </span>
            )}
          </div>

          {!canViewDaily || !outletReady ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 text-center">
              <ClipboardList className="h-8 w-8 text-[#94A3B8] mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-[#334155]">
                {outletReady ? 'Checklist unavailable for your role' : 'Select an outlet to see today’s checklist'}
              </p>
              <p className="text-xs text-[#64748B] mt-1 max-w-sm">
                Use Quick access or All work areas below to open your assigned modules.
              </p>
            </div>
          ) : !currentStatus ? (
            <div className="mt-3 space-y-2.5 animate-pulse" role="status">
              <span className="sr-only">Loading checklist…</span>
              {[0, 1, 2, 3, 4].map(i => (
                <div key={i} className="h-9 rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : !summary ? (
            <p className="py-8 text-center text-sm text-[#64748B]">
              {currentStatus.error || 'No daily summary available yet.'}
            </p>
          ) : (
            <>
              <ol className="divide-y divide-[#E9EEF5] mt-1">
                {workflow.map(item => (
                  <li key={item.label} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.state === 'complete' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                      ) : item.state === 'pending' ? (
                        <Clock3 className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                      ) : (
                        <CircleDot className="h-4 w-4 shrink-0 text-[#94A3B8]" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <strong className="block text-sm font-medium text-[#17365D] leading-snug">
                          {item.label}
                        </strong>
                        <span className="block text-xs text-[#64748B] tabular-nums truncate">
                          {item.detail}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold whitespace-nowrap ${
                        item.state === 'complete'
                          ? 'text-emerald-800'
                          : item.state === 'pending'
                          ? 'text-amber-800'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {item.state === 'complete' ? 'Complete' : item.state === 'pending' ? 'Pending' : 'Not recorded'}
                    </span>
                  </li>
                ))}
              </ol>

              {indicators[2] && (
                <div className="mt-2 pt-2.5 border-t border-[#E9EEF5] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-[#475569] min-w-0">
                    <Droplets className="h-3.5 w-3.5 shrink-0 text-[#17365D]" aria-hidden="true" />
                    <strong className="text-[#17365D] font-semibold">Fuel receipts</strong>
                    <span className="text-[#64748B] truncate">{indicators[2].detail}</span>
                  </span>
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      indicators[2].state === 'complete'
                        ? 'text-emerald-800'
                        : indicators[2].state === 'pending'
                        ? 'text-amber-800'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {indicators[2].state === 'complete'
                      ? 'Complete'
                      : indicators[2].state === 'pending'
                      ? 'Pending'
                      : 'None recorded'}
                  </span>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* 3-Card Status Strip */}
      {canViewDaily && outletReady && summary && (
        <section aria-label="Today's operational status" className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {statusCards.map(card => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-[#E2E8F0] bg-white p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-xs font-medium text-[#64748B]">{card.label}</span>
                  <Icon className="h-4 w-4 shrink-0 text-[#94A3B8]" aria-hidden="true" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(card.status)}`}>
                    {card.status}
                  </span>
                </div>
                <p className="text-xs text-[#64748B] tabular-nums">{card.description}</p>
              </div>
            );
          })}
        </section>
      )}

      {/* Saved Tank Stock Overview */}
      {canMonitorTanks && outletReady && (
        <section aria-label="Saved tank stock overview" className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D] flex items-center gap-2">
                <Gauge className="h-4 w-4 text-[#17365D]" aria-hidden="true" />
                <span>Saved tank stock</span>
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
                {latestShift
                  ? `Shift #${latestShift.shiftNumber} · newest saved reading per tank. Not live stock.`
                  : "Today's business date · selected outlet only. Not live stock."}
              </p>
            </div>
            {tasks.some(t => t.id === 'stock-ops') && (
              <button
                type="button"
                onClick={() => onNavigate?.('stock-ops')}
                disabled={!onNavigate}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
              >
                <span>Fuel &amp; stock</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {!currentStatus ? (
            <p className="text-xs text-[#64748B]" role="status">Loading saved stock status…</p>
          ) : currentStatus.error ? (
            <p className="text-xs text-[#64748B]">Saved stock unavailable while operational status is unavailable.</p>
          ) : !latestShift ? (
            <div className="flex items-center gap-3 rounded-lg border border-[#E9EEF5] bg-[#F8FAFC] p-4">
              <Gauge className="h-6 w-6 shrink-0 text-[#94A3B8]" aria-hidden="true" />
              <div>
                <strong className="block text-sm font-semibold text-[#17365D]">
                  {summary?.shiftsCount ? 'Shift details unavailable' : 'No shift recorded today'}
                </strong>
                <span className="block text-xs text-[#64748B] mt-0.5">
                  Tank stock appears once the current shift has saved readings. Missing readings are never assumed to be zero.
                </span>
              </div>
            </div>
          ) : !savedTanks ? (
            <p role="status" className="text-xs text-[#64748B]">Loading shift tank snapshots…</p>
          ) : savedTanks.error ? (
            <p role="alert" className="text-xs text-rose-800">{savedTanks.error}</p>
          ) : !savedTanks.tanks.length ? (
            <p className="text-xs text-[#64748B]">No tank snapshots recorded for this shift.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {savedTanks.tanks.map(({ snapshot, reading, percentage }) => {
                const unitText = snapshot.productUnit === 'LITRE' ? 'L' : snapshot.productUnit;
                const fillWidth = percentage === null ? 0 : Math.min(100, Math.max(0, percentage));
                const overCapacity = percentage !== null && percentage > 100;
                return (
                  <div key={snapshot.tankId} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                      <span className="font-mono font-semibold text-[#17365D]">{snapshot.productCode}</span>
                      <span className="tabular-nums">Tank #{snapshot.tankNumber}</span>
                    </div>
                    <div>
                      <strong className="block text-lg font-bold text-[#17365D] tabular-nums">
                        {reading
                          ? `${(reading.netProductVolumeMilliunits / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${unitText}`
                          : 'Not recorded'}
                      </strong>
                      <span className="block text-xs text-[#475569] truncate">{snapshot.tankName}</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#E2E8F0] overflow-hidden" aria-hidden="true">
                      <div
                        className={`h-full rounded-full ${overCapacity ? 'bg-rose-700' : 'bg-[#17365D]'}`}
                        style={{ width: `${fillWidth}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] tabular-nums">
                      <span>
                        {Number.isSafeInteger(snapshot.capacityMilliunits) && snapshot.capacityMilliunits > 0
                          ? `Cap ${(snapshot.capacityMilliunits / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${unitText}`
                          : 'Capacity unavailable'}
                      </span>
                      {percentage !== null && (
                        <span className={overCapacity ? 'font-semibold text-rose-800' : ''}>
                          {percentage.toFixed(1)}%{overCapacity ? ' · Above cap' : ''}
                        </span>
                      )}
                    </div>
                    {reading && (
                      <p className="text-[11px] text-[#64748B] tabular-nums pt-1 border-t border-[#E2E8F0]">
                        {reading.readingType.replaceAll('_', ' ')} ·{' '}
                        {new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(
                          new Date(reading.recordedAt)
                        )}{' '}
                        IST
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Quick Access */}
      <section aria-label="Quick actions" className="space-y-3">
        <div>
          <h2 className="text-base font-bold text-[#17365D]">Quick access</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Jump straight to the most-used modules available to your role.
          </p>
        </div>
        {featured.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {featured.map(taskCard)}
          </div>
        ) : (
          <p className="text-xs text-[#64748B]">Explore your assigned modules in the work areas below.</p>
        )}
      </section>

      {/* Quiet Organization Hierarchy Strip */}
      <section aria-label="Organization hierarchy" className="rounded-xl border border-[#E2E8F0] bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#17365D]">
              <GitBranch className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#17365D]">Organization hierarchy</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Primary access: <strong className="text-[#334155] font-semibold">{scopeLabel(userCtx.primaryScope)}</strong> · {accessText}
              </p>
            </div>
          </div>
          {hasPermission(PERMISSIONS.OUTLETS_READ) && (
            <button
              type="button"
              disabled={!onNavigate}
              onClick={() => onNavigate?.('outlets')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
            >
              <span>Browse outlets</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        {outletReady && activeOutlet ? (
          <ol aria-label="Selected outlet hierarchy" className="mt-3 pt-3 border-t border-[#E9EEF5] flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475569]">
            {outletHierarchy(activeOutlet).map((part, i) => (
              <li key={part.label} className="inline-flex items-center gap-2">
                {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#94A3B8]" aria-hidden="true" />}
                <span className={i === 4 ? 'font-semibold text-[#17365D]' : ''}>
                  <span className="text-[#64748B] mr-1">{part.label}:</span>
                  {part.name}
                  {part.code ? ` · ${part.code}` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-3 pt-3 border-t border-[#E9EEF5] text-xs text-[#64748B]" role="status">
            {outletLoading ? 'Loading your accessible outlet…' : outletLoadError ? 'Outlet selection unavailable.' : 'Select an accessible retail outlet in the top bar.'}
          </p>
        )}
        <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[#64748B]">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          All daily figures above refer only to the selected retail outlet.
        </p>
      </section>

      {/* All Work Areas (Collapsible Groups) */}
      <section aria-label="Work areas" className="space-y-2.5">
        <div>
          <h2 className="text-base font-bold text-[#17365D]">All work areas</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Modules grouped by operational responsibility and your permissions.
          </p>
        </div>
        {groupList.map(group => {
          const groupTasks = tasks.filter(task=>task.group===group.id);
          if (!groupTasks.length) return null;
          const Icon = group.icon;
          return (
            <details key={group.id} className="group rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#17365D]">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#17365D]">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block text-sm font-semibold text-[#17365D]">{group.title}</strong>
                  <span className="block text-xs text-[#64748B] truncate">{group.description}</span>
                </span>
                <span className="hidden sm:inline text-xs font-medium text-[#64748B] tabular-nums whitespace-nowrap">
                  {groupTasks.length} {groupTasks.length === 1 ? 'module' : 'modules'}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B] transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 border-t border-[#E9EEF5] bg-[#F8FAFC] p-4">
                {groupTasks.map(taskCard)}
              </div>
            </details>
          );
        })}
      </section>

      {/* Collapsible Access & Governance */}
      <details className="option4-panel group rounded-xl border border-[#E2E8F0] bg-white" onToggle={e => setGovernanceOpen(e.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-5 py-4 hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#17365D]">
          <span className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#17365D]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#17365D]">Access & governance</span>
              <span className="mt-0.5 block text-xs text-[#64748B]">
                Access & security information: role, assigned scopes and system controls
              </span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[#64748B] transition-transform group-open:rotate-90" aria-hidden="true" />
        </summary>
        <div aria-label="At a glance" className="grid grid-cols-2 gap-3 border-t border-[#E9EEF5] p-5 xl:grid-cols-4">
          {[
            { label: 'Accessible outlets', value: loading ? '…' : stats.outletsCount, icon: Building2, tone: 'orange', visible: hasPermission(PERMISSIONS.OUTLETS_READ) },
            { label: 'Scoped users', value: loading ? '…' : stats.usersCount, icon: Users, tone: 'blue', visible: hasPermission(PERMISSIONS.USERS_READ) },
            { label: 'Permissions', value: userCtx.isGlobalAdmin ? 'ALL' : userCtx.permissions.length, icon: ShieldCheck, tone: 'purple', visible: true },
            { label: 'Audit records', value: loading ? '…' : stats.auditLogsCount, icon: Activity, tone: 'green', visible: hasPermission(PERMISSIONS.AUDIT_READ) },
          ]
            .filter(metric => metric.visible)
            .map(metric => (
              <div key={metric.label} data-tone={metric.tone} className="option4-stat rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <p className="text-xs text-[#64748B]">{metric.label}</p>
                <p className="mt-1.5 text-xl font-bold text-[#17365D] tabular-nums">{metric.value ?? 'Unavailable'}</p>
              </div>
            ))}
        </div>
        <div className="grid gap-5 items-start border-t border-[#E9EEF5] p-5 lg:grid-cols-2">
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold text-[#17365D]">Your scope assignments</h3>
            <p className="text-xs text-[#64748B]">
              Role: {userCtx.roles.join(', ')} · Employee code: {userCtx.user.empCode}
            </p>
            {userCtx.scopes.map((scope, i) => (
              <div key={scope.id || i} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#17365D]">{scope.scopeLevel}</span>
                  <span className="text-[#64748B]">Assigned by {scope.createdBy}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[#475569]">
                  {scope.stateName && <span>State: {scope.stateName}</span>}
                  {scope.divisionName && <span>Division: {scope.divisionName}</span>}
                  {scope.salesAreaName && <span>Sales area: {scope.salesAreaName}</span>}
                  {scope.outletName && <span>Outlet: {scope.outletName}</span>}
                  {scope.scopeLevel === 'GLOBAL' && <span>All-India IOCL facilities</span>}
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold text-[#17365D]">System controls</h3>
            {[
              ['Secure authentication', 'Session credentials are handled through server-side security controls.'],
              ['Scope enforcement', 'Backend permissions and scope restrictions remain active.'],
              ['Audit trail', 'System mutations are recorded for review.'],
            ].map(([label, description]) => (
              <div key={label} className="flex items-start gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-[#17365D]">{label}</p>
                  <p className="mt-0.5 text-xs text-[#64748B]">{description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
};

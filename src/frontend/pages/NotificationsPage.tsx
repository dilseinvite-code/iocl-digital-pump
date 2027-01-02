import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  MessageCircle,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Fuel,
  Gauge,
  RefreshCw,
  Search,
  ShieldAlert,
  Wrench,
  Banknote,
  Layers,
  ChevronDown,
  ChevronUp,
  MapPin,
} from 'lucide-react';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useAuth } from '../context/AuthContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import type { DailyFuelSummary, EquipmentHealthSummary } from '../../shared/types';
import {
  buildOutletSnapshot,
  buildPlainTextSummary,
  computeFleetTotals,
  formatFriendlyDateLabel,
  formatLitresCompact,
  getOffsetIstDateIso,
  outletStatusRank,
  runWithConcurrency,
  type BuildOutletPermissions,
  type IssueActionTab,
  type IssueCategory,
  type OutletHealthSnapshot,
} from '../utils/notificationsOverview';

type FilterMode =
  | 'ISSUES'
  | 'ALL'
  | 'CRITICAL'
  | 'SHIFT_READINGS'
  | 'RECEIPTS_STOCK'
  | 'FINANCE_CNG'
  | 'EQUIPMENT'
  | 'NO_ENTRY'
  | 'CLEAR';

type SortMode = 'URGENT' | 'MOST_ISSUES' | 'NAME';

interface NotificationsPageProps {
  onNavigate: (tab: string) => void;
}

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  SHIFT_READINGS: 'Shift & Readings',
  RECEIPTS_STOCK: 'Receipts & Stock',
  FINANCE_CNG: 'Finance & CNG',
  EQUIPMENT: 'Equipment',
  ERROR: 'Connection',
};

const CATEGORY_ICONS: Record<IssueCategory, React.FC<{ className?: string }>> = {
  SHIFT_READINGS: Gauge,
  RECEIPTS_STOCK: Fuel,
  FINANCE_CNG: Banknote,
  EQUIPMENT: Wrench,
  ERROR: ShieldAlert,
};

export const NotificationsPage: React.FC<NotificationsPageProps> = ({ onNavigate }) => {
  const { accessibleOutlets, loading: outletsLoading, outletLoadError, refreshAccessibleOutlets, setActiveOutletId } =
    useActiveOutlet();
  const { hasPermission } = useAuth();
  const { remember } = useShiftWorkbench();

  const todayIso = useMemo(() => getOffsetIstDateIso(0), []);
  const yesterdayIso = useMemo(() => getOffsetIstDateIso(-1), []);

  const [businessDate, setBusinessDate] = useState<string>(todayIso);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [snapshots, setSnapshots] = useState<OutletHealthSnapshot[]>([]);
  const [scanning, setScanning] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const [filterMode, setFilterMode] = useState<FilterMode>('ISSUES');
  const [sortMode, setSortMode] = useState<SortMode>('URGENT');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedOutlets, setExpandedOutlets] = useState<Record<string, boolean>>({});
  const [copiedNotice, setCopiedNotice] = useState<boolean>(false);

  const scanRunRef = useRef<number>(0);

  const perms: BuildOutletPermissions = useMemo(
    () => ({
      canReadShifts: hasPermission(PERMISSIONS.SHIFTS_READ),
      canReadReceipts: hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ),
      canReadStock: hasPermission(PERMISSIONS.TANK_STOCK_READ),
      canReadFinance: hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ),
      canReadCng: hasPermission(PERMISSIONS.CNG_OPERATIONS_READ),
      canReadEquipment: hasPermission(PERMISSIONS.EQUIPMENT_READ),
    }),
    [hasPermission]
  );

  const canScanAnything = perms.canReadShifts || perms.canReadEquipment;

  const runScan = useCallback(async () => {
    const runId = ++scanRunRef.current;
    if (outletsLoading) return;
    if (!canScanAnything || accessibleOutlets.length === 0) {
      setSnapshots([]);
      setScanning(false);
      setProgress({ done: 0, total: 0 });
      return;
    }

    setScanning(true);
    setProgress({ done: 0, total: accessibleOutlets.length });

    let completed = 0;
    const collected = await runWithConcurrency(accessibleOutlets, 4, async (outlet) => {
      let summary: DailyFuelSummary | null = null;
      let equipment: EquipmentHealthSummary | null = null;
      let errorMsg: string | null = null;

      if (scanRunRef.current !== runId) return buildOutletSnapshot(outlet, businessDate, null, null, 'Scan superseded', perms);
      try {
        const res = await apiFetch<{ summary: DailyFuelSummary | null; equipment: EquipmentHealthSummary | null; errors: string[] }>(
          `/api/v1/outlets/${encodeURIComponent(outlet.id)}/notification-status?businessDate=${encodeURIComponent(businessDate)}`,
          { cache: 'no-store', dedupeFreshRead: true }
        );
        if (res.success && res.data) {
          summary = res.data.summary;
          equipment = res.data.equipment;
          errorMsg = res.data.errors.join('; ') || null;
        } else {
          errorMsg = res.error?.message || 'Unable to load outlet status';
        }
      } catch (err: any) {
        errorMsg = err?.message || 'Connection issue while checking this pump';
      }

      const snap = buildOutletSnapshot(outlet, businessDate, summary, equipment, errorMsg, perms);

      completed += 1;
      if (scanRunRef.current === runId) {
        setProgress({ done: completed, total: accessibleOutlets.length });
        setSnapshots((prev) => {
          const idx = prev.findIndex((p) => p.outlet.id === outlet.id);
          if (idx === -1) return [...prev, snap];
          const next = [...prev];
          next[idx] = snap;
          return next;
        });
      }

      return snap;
    });

    if (scanRunRef.current === runId) {
      setSnapshots(collected);
      setScanning(false);
      setLastUpdatedAt(new Date());
    }
  }, [accessibleOutlets, businessDate, canScanAnything, outletsLoading, perms]);

  useEffect(() => {
    setSnapshots([]);
    void runScan();
    return () => { ++scanRunRef.current; };
  }, [runScan, refreshTick]);

  const totals = useMemo(() => computeFleetTotals(snapshots), [snapshots]);

  const filteredOutlets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matchesFilter = (s: OutletHealthSnapshot): boolean => {
      switch (filterMode) {
        case 'ISSUES':
          return s.issues.length > 0;
        case 'ALL':
          return true;
        case 'CRITICAL':
          return s.status === 'CRITICAL' || s.status === 'ERROR';
        case 'SHIFT_READINGS':
          return s.issues.some((i) => i.category === 'SHIFT_READINGS');
        case 'RECEIPTS_STOCK':
          return s.issues.some((i) => i.category === 'RECEIPTS_STOCK');
        case 'FINANCE_CNG':
          return s.issues.some((i) => i.category === 'FINANCE_CNG');
        case 'EQUIPMENT':
          return s.issues.some((i) => i.category === 'EQUIPMENT');
        case 'NO_ENTRY':
          return s.status === 'NO_ENTRY';
        case 'CLEAR':
          return s.status === 'CLEAR';
      }
    };

    const matchesSearch = (s: OutletHealthSnapshot): boolean => {
      if (!q) return true;
      const hay = [
        s.outlet.name,
        s.outlet.roCode,
        s.outlet.district,
        s.outlet.city,
        s.outlet.divisionName,
        s.outlet.salesAreaName,
        ...s.issues.map((i) => `${i.title} ${i.detail}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    };

    const list = snapshots.filter((s) => matchesFilter(s) && matchesSearch(s));

    list.sort((a, b) => {
      if (sortMode === 'NAME') {
        return a.outlet.name.localeCompare(b.outlet.name);
      }
      if (sortMode === 'MOST_ISSUES') {
        if (b.issues.length !== a.issues.length) return b.issues.length - a.issues.length;
        return outletStatusRank(a.status) - outletStatusRank(b.status);
      }
      const rankDiff = outletStatusRank(a.status) - outletStatusRank(b.status);
      if (rankDiff !== 0) return rankDiff;
      if (b.issues.length !== a.issues.length) return b.issues.length - a.issues.length;
      return a.outlet.name.localeCompare(b.outlet.name);
    });

    return list;
  }, [snapshots, filterMode, searchQuery, sortMode]);

  const handleJumpToOutlet = (outletId: string, tab: IssueActionTab, shiftId?: string | null) => {
    setActiveOutletId(outletId);
    remember({
      outletId,
      businessDate,
      shiftId: shiftId ?? null,
    });
    onNavigate(tab);
  };

  const handleCopySummary = async () => {
    try {
      const text = buildPlainTextSummary(businessDate, snapshots);
      await navigator.clipboard.writeText(text);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2500);
    } catch {
      setCopiedNotice(false);
    }
  };

  const filterTabs: Array<{ id: FilterMode; label: string; count: number }> = [
    { id: 'ISSUES', label: 'Needs attention', count: totals.withIssuesCount },
    { id: 'ALL', label: 'All pumps', count: totals.totalOutlets },
    { id: 'CRITICAL', label: 'Critical', count: totals.criticalOutletsCount + totals.errorOutletsCount },
    { id: 'SHIFT_READINGS', label: 'Shift & Readings', count: totals.shiftReadingIssues },
    { id: 'RECEIPTS_STOCK', label: 'Receipts & Stock', count: totals.receiptStockIssues },
    { id: 'FINANCE_CNG', label: 'Finance & CNG', count: totals.financeCngIssues },
    { id: 'EQUIPMENT', label: 'Equipment', count: totals.equipmentIssues },
    { id: 'NO_ENTRY', label: 'No shift yet', count: totals.noEntryOutletsCount },
    { id: 'CLEAR', label: 'All clear', count: totals.clearOutletsCount },
  ];

  const statusMeta = (status: OutletHealthSnapshot['status']) => {
    switch (status) {
      case 'CRITICAL':
        return {
          label: 'Critical',
          icon: ShieldAlert,
          textClass: 'text-red-700',
          borderClass: 'border-red-200',
          rowHeaderClass: 'bg-red-50/60',
        };
      case 'ERROR':
        return {
          label: 'Check failed',
          icon: AlertTriangle,
          textClass: 'text-red-700',
          borderClass: 'border-red-200',
          rowHeaderClass: 'bg-red-50/50',
        };
      case 'WARNING':
        return {
          label: 'Pending work',
          icon: AlertTriangle,
          textClass: 'text-amber-800',
          borderClass: 'border-slate-200',
          rowHeaderClass: 'bg-amber-50/40',
        };
      case 'NO_ENTRY':
        return {
          label: 'No shift yet',
          icon: Clock,
          textClass: 'text-slate-700',
          borderClass: 'border-slate-200',
          rowHeaderClass: 'bg-slate-50',
        };
      case 'CLEAR':
        return {
          label: 'All clear',
          icon: CheckCircle2,
          textClass: 'text-emerald-700',
          borderClass: 'border-slate-200',
          rowHeaderClass: 'bg-emerald-50/40',
        };
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] space-y-5 pb-12 text-[#172B4D]">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#C45E15]">
            <Bell className="h-4 w-4" aria-hidden="true" />
            <span>Notifications &amp; Live Issues</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#17365D] sm:text-[28px]">
            All Pumps — Bird’s-Eye View
          </h1>
          <p className="max-w-2xl text-sm text-slate-600">
            Check every retail outlet in one place — missing shift readings, pending tank dips, fuel receipts, finance, and equipment issues with one-click shortcuts to fix them.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hasPermission(PERMISSIONS.DOCUMENTS_READ) && <button type="button" onClick={() => onNavigate('whatsapp-alerts')} className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-emerald-200 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"><MessageCircle className="h-4 w-4" aria-hidden="true" />WhatsApp Alerts</button>}
          <button
            type="button"
            disabled={snapshots.length === 0 || scanning}
            onClick={handleCopySummary}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {copiedNotice ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Copied report
              </>
            ) : (
              <>
                <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
                Copy summary
              </>
            )}
          </button>

          <button
            type="button"
            disabled={scanning || outletsLoading}
            onClick={() => setRefreshTick((n) => n + 1)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1e4677] disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
            {scanning ? `Checking ${progress.done}/${progress.total}…` : 'Refresh'}
          </button>
        </div>
      </header>

      {/* Date & Status Strip */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-slate-600">Date:</span>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              disabled={scanning}
              onClick={() => setBusinessDate(yesterdayIso)}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                businessDate === yesterdayIso
                  ? 'bg-white text-[#17365D] shadow-xs'
                  : 'text-slate-600 hover:text-[#17365D]'
              }`}
            >
              Yesterday
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => setBusinessDate(todayIso)}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                businessDate === todayIso
                  ? 'bg-white text-[#17365D] shadow-xs'
                  : 'text-slate-600 hover:text-[#17365D]'
              }`}
            >
              Today
            </button>
          </div>

          <input
            type="date"
            aria-label="Select business date"
            disabled={scanning}
            value={businessDate}
            onChange={(e) => {
              if (e.target.value) setBusinessDate(e.target.value);
            }}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-[#172B4D] tabular-nums focus:border-[#17365D] focus:outline-none focus:ring-2 focus:ring-[#17365D]/15"
          />

          <span className="text-xs font-medium text-slate-500">
            {formatFriendlyDateLabel(businessDate)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
          <span>{accessibleOutlets.length} accessible pump{accessibleOutlets.length !== 1 ? 's' : ''}</span>
          {lastUpdatedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Checked {lastUpdatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </>
          )}
        </div>
      </section>

      {/* Live Scan Progress Bar */}
      {scanning && progress.total > 0 && (
        <div role="status" className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#17365D]">
            <span>Checking live data across all locations…</span>
            <span className="tabular-nums">
              {progress.done} / {progress.total} pumps
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#C45E15] transition-all duration-200"
              style={{ width: `${Math.max(4, Math.round((progress.done / progress.total) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Outlet Load Error */}
      {outletLoadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <span>{outletLoadError}</span>
          <button
            type="button"
            onClick={() => void refreshAccessibleOutlets()}
            className="min-h-[38px] rounded-lg bg-red-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-800 whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Permission Guard */}
      {!outletsLoading && !canScanAnything && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-700" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-[#17365D]">No monitoring access assigned</h2>
          <p className="mt-1 text-sm text-slate-600">
            Ask your administrator for Shift Read or Equipment Read permission to view pump notifications.
          </p>
        </div>
      )}

      {/* Bird's-Eye KPI Strip */}
      {canScanAnything && (
        <section aria-label="Fleet health summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            {
              id: 'ALL' as FilterMode,
              label: 'Total pumps',
              value: outletsLoading ? '—' : totals.totalOutlets,
              tone: 'text-[#17365D]',
            },
            {
              id: 'ISSUES' as FilterMode,
              label: 'Need attention',
              value: totals.withIssuesCount,
              tone: totals.withIssuesCount > 0 ? 'text-[#C45E15]' : 'text-emerald-700',
            },
            {
              id: 'CRITICAL' as FilterMode,
              label: 'Critical / error',
              value: totals.criticalOutletsCount + totals.errorOutletsCount,
              tone: totals.criticalOutletsCount + totals.errorOutletsCount > 0 ? 'text-red-700' : 'text-slate-600',
            },
            {
              id: 'SHIFT_READINGS' as FilterMode,
              label: 'Reading issues',
              value: totals.shiftReadingIssues,
              tone: totals.shiftReadingIssues > 0 ? 'text-amber-800' : 'text-slate-600',
            },
            {
              id: 'EQUIPMENT' as FilterMode,
              label: 'Equipment issues',
              value: totals.equipmentIssues,
              tone: totals.equipmentIssues > 0 ? 'text-red-700' : 'text-slate-600',
            },
            {
              id: 'CLEAR' as FilterMode,
              label: 'All clear',
              value: totals.clearOutletsCount,
              tone: 'text-emerald-700',
            },
          ].map((kpi) => {
            const active = filterMode === kpi.id;
            return (
              <button
                key={kpi.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilterMode(kpi.id)}
                className={`rounded-xl border bg-white p-4 text-left transition-colors ${
                  active
                    ? 'border-[#17365D] ring-1 ring-[#17365D]'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${kpi.tone}`}>{kpi.value}</p>
              </button>
            );
          })}
        </section>
      )}

      {/* Filter Tabs + Search + Sort */}
      {canScanAnything && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {filterTabs.map((tab) => {
              const active = filterMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterMode(tab.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#17365D] shadow-xs'
                      : 'text-slate-600 hover:text-[#17365D]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`tabular-nums ${active ? 'text-[#C45E15]' : 'text-slate-500'}`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <span className="sr-only">Search pumps or issues</span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search pump name, RO code, city, or issue…"
                className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-[#172B4D] placeholder:text-slate-400 focus:border-[#17365D] focus:outline-none focus:ring-2 focus:ring-[#17365D]/15"
              />
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span>Sort:</span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-[#172B4D] focus:border-[#17365D] focus:outline-none"
              >
                <option value="URGENT">Most urgent first</option>
                <option value="MOST_ISSUES">Most issues first</option>
                <option value="NAME">Pump name (A–Z)</option>
              </select>
            </label>
          </div>
        </section>
      )}

      {/* Results List */}
      {canScanAnything && (
        <section aria-label="Pump notification list" className="space-y-3">
          {outletsLoading && (
            <div className="space-y-3">
              {[1, 2, 3].map((k) => (
                <div key={k} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
              ))}
            </div>
          )}

          {!outletsLoading && !scanning && snapshots.length > 0 && filteredOutlets.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-700" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-[#17365D]">
                {filterMode === 'ISSUES' && !searchQuery.trim()
                  ? 'All pumps look clear for this date'
                  : 'No pumps match this filter'}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {filterMode === 'ISSUES' && !searchQuery.trim()
                  ? 'No missing readings, pending receipts, or equipment issues were found.'
                  : 'Try clearing your search or switching to All pumps.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilterMode('ALL');
                  setSearchQuery('');
                }}
                className="mt-4 min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
              >
                Show all pumps
              </button>
            </div>
          )}

          {filteredOutlets.map((snap) => {
            const meta = statusMeta(snap.status);
            const StatusIcon = meta.icon;
            const isExpanded = expandedOutlets[snap.outlet.id] ?? snap.issues.length <= 4;
            const visibleIssues = isExpanded ? snap.issues : snap.issues.slice(0, 3);
            const hiddenCount = snap.issues.length - visibleIssues.length;

            return (
              <article
                key={snap.outlet.id}
                className={`overflow-hidden rounded-xl border bg-white ${meta.borderClass}`}
              >
                {/* Outlet Summary Row */}
                <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 ${meta.rowHeaderClass}`}>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-[#17365D]">{snap.outlet.name}</h2>
                      <span className="text-xs font-medium text-slate-500 tabular-nums">
                        RO {snap.outlet.roCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className={`inline-flex items-center gap-1 text-xs font-bold ${meta.textClass}`}>
                        <StatusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        {meta.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                      {(snap.outlet.city || snap.outlet.district || snap.outlet.divisionName) && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-slate-400" aria-hidden="true" />
                          {[snap.outlet.city || snap.outlet.district, snap.outlet.divisionName].filter(Boolean).join(', ')}
                        </span>
                      )}
                      {snap.shiftsCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span>
                            {snap.shiftsCount} shift{snap.shiftsCount > 1 ? 's' : ''}
                            {snap.openShiftsCount > 0 ? ` (${snap.openShiftsCount} open)` : ''}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span>
                            Tanks {snap.openingTankDone}/{snap.closingTankDone} of {snap.expectedTanks}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span>
                            Nozzles {snap.nozzlesDone}/{snap.expectedNozzles}
                          </span>
                          {snap.netSalesL !== null && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="font-semibold text-[#17365D]">
                                Sales {formatLitresCompact(snap.netSalesL)}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {perms.canReadShifts && (
                      <button
                        type="button"
                        onClick={() => handleJumpToOutlet(snap.outlet.id, 'daily-ops', snap.issues[0]?.shiftId)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#17365D] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1e4677] whitespace-nowrap"
                      >
                        Shift &amp; Readings
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    {perms.canReadShifts && (
                      <button
                        type="button"
                        onClick={() => handleJumpToOutlet(snap.outlet.id, 'date-progress')}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        Progress
                      </button>
                    )}
                  </div>
                </div>

                {/* Specific Issue Lines */}
                {snap.issues.length > 0 ? (
                  <div className="divide-y divide-slate-100">
                    {visibleIssues.map((issue) => {
                      const CatIcon = CATEGORY_ICONS[issue.category];
                      const sevText =
                        issue.severity === 'critical'
                          ? 'text-red-700'
                          : issue.severity === 'warning'
                          ? 'text-amber-800'
                          : 'text-slate-600';
                      const sevLabel =
                        issue.severity === 'critical'
                          ? 'Urgent'
                          : issue.severity === 'warning'
                          ? 'Pending'
                          : 'Note';

                      return (
                        <div
                          key={issue.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/70"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <CatIcon className={`mt-0.5 h-4 w-4 shrink-0 ${sevText}`} aria-hidden="true" />
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-[#172B4D]">{issue.title}</span>
                                <span className={`text-xs font-semibold ${sevText}`}>{sevLabel}</span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="text-xs text-slate-500">{CATEGORY_LABELS[issue.category]}</span>
                              </div>
                              <p className="text-xs leading-relaxed text-slate-600">{issue.detail}</p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleJumpToOutlet(snap.outlet.id, issue.actionTab, issue.shiftId)}
                            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#17365D] transition-colors hover:border-[#17365D] hover:bg-slate-50 whitespace-nowrap"
                          >
                            {issue.actionLabel}
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}

                    {snap.issues.length > 4 && (
                      <div className="px-5 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOutlets((prev) => ({
                              ...prev,
                              [snap.outlet.id]: !isExpanded,
                            }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#17365D] hover:underline"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              Show fewer issues
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              Show {hiddenCount} more issue{hiddenCount > 1 ? 's' : ''}
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-5 py-3 text-xs text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>All shifts, tank dips, nozzle meters, receipts, finance, and equipment look clear for {businessDate}.</span>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};

export default NotificationsPage;

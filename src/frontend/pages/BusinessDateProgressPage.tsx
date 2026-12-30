import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  RefreshCw,
} from 'lucide-react';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { useAuth } from '../context/AuthContext';
import { fetchDailyOperationsBootstrap } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import type { DailyOperationsBootstrapResponse, DailyOperationsShiftWorkspace } from '../../shared/types';
import { shiftCompletionWarnings } from '../../shared/dsrWorkflowStatus';
import { shiftProgress, type ProgressStatus, type ProgressTask } from '../utils/businessDateProgress';
import { toWorkbenchSelection } from '../utils/shiftWorkbench';
import { openWorkspaceTask } from '../components/layout/workspaceTaskCatalog';

const IST_OFFSET_MS = 19800000;
const getIstDate = (offsetDays = 0) =>
  new Date(Date.now() + IST_OFFSET_MS + offsetDays * 86400000).toISOString().slice(0, 10);

const shiftDateByDays = (isoDate: string, delta: number) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return getIstDate();
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
};

const formatReadableDate = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const TASK_LABELS: Record<string, string> = {
  opening: 'Opening Tank Dip',
  meters: 'Nozzle Meter Readings',
  receipts: 'Tanker Deliveries',
  closing: 'Closing Tank Dip',
  stock: 'Tank Stock Check',
  cng: 'CNG Readings',
  finance: 'Cash & Accounts',
};

const STATUS_META: Record<
  ProgressStatus,
  { label: string; textClass: string; icon: 'done' | 'pending' | 'review' | 'muted' }
> = {
  COMPLETE: { label: 'Done', textClass: 'text-emerald-700', icon: 'done' },
  CLOSED: { label: 'Closed', textClass: 'text-emerald-700', icon: 'done' },
  PENDING: { label: 'Pending', textClass: 'text-amber-700', icon: 'pending' },
  'REVIEW REQUIRED': { label: 'Needs review', textClass: 'text-red-700', icon: 'review' },
  UNAVAILABLE: { label: 'Not loaded', textClass: 'text-slate-600', icon: 'muted' },
  'READ ONLY': { label: 'History', textClass: 'text-slate-600', icon: 'muted' },
  'NOT APPLICABLE': { label: 'Not needed', textClass: 'text-slate-500', icon: 'muted' },
};

const formatPlainTaskDetail = (task: ProgressTask) => {
  const raw = task.detail || '';
  if (task.id === 'finance') {
    const norm = raw.toUpperCase().replaceAll(' ', '_');
    if (norm === 'COMPLETED') return 'Collections and deposit check completed';
    if (norm === 'NOT_STARTED') return 'Not started yet — enter collections and deposits';
    if (norm === 'PENDING') return 'Cash or deposit check still pending';
    if (norm === 'REVIEW_REQUIRED') return 'Please review saved account totals';
    return 'Check collections, handovers, and deposits';
  }
  if (task.id === 'cng') {
    if (raw === 'LEGACY_MFM') return 'Standard CNG meter reading';
    return raw.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
  }
  if (task.id === 'opening' || task.id === 'closing') {
    return raw.replace('saved', 'tanks saved');
  }
  return raw.replaceAll('_', ' ');
};

const renderStatusIndicator = (status: ProgressStatus) => {
  const meta = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${meta.textClass}`}>
      {meta.icon === 'done' && <CheckCircle2 size={15} aria-hidden="true" />}
      {meta.icon === 'pending' && <Clock size={15} aria-hidden="true" />}
      {meta.icon === 'review' && <AlertTriangle size={15} aria-hidden="true" />}
      {meta.icon === 'muted' && <Info size={14} aria-hidden="true" />}
      <span>{meta.label}</span>
    </span>
  );
};

export function BusinessDateProgressPage({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { activeOutletId, activeOutlet, accessibleOutlets, setActiveOutletId } = useActiveOutlet();
  const { selection, remember } = useShiftWorkbench();
  const { hasPermission } = useAuth();
  const todayStr = getIstDate(0);
  const yesterdayStr = getIstDate(-1);

  const [date, setDate] = useState(() => selection?.businessDate || todayStr);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<DailyOperationsBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'COMPLETE'>('ALL');

  useEffect(() => {
    let live = true;
    setResult(null);
    setError('');
    setLoading(true);
    if (!activeOutletId || !date) {
      setLoading(false);
      return;
    }
    fetchDailyOperationsBootstrap(activeOutletId, date)
      .then((r) => {
        if (!live) return;
        const d = r.data;
        if (
          !r.success ||
          !d ||
          d.outletId !== activeOutletId ||
          d.businessDate !== date ||
          d.dailySummary.outletId !== activeOutletId ||
          d.dailySummary.businessDate !== date ||
          d.shifts.some((w) => w.shift.outletId !== activeOutletId || w.shift.businessDate !== date)
        ) {
          setError(r.error?.message || 'Could not verify records for this outlet and business date.');
          return;
        }
        setResult(d);
      })
      .catch(() => {
        if (live) setError('Could not retrieve saved records. Please try refreshing.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [activeOutletId, date, refresh]);

  const data = !loading && result?.outletId === activeOutletId && result.businessDate === date ? result : null;

  const canOpen = (task: Pick<ProgressTask, 'tab'>) => {
    switch (task.tab) {
      case 'stock-ops':
        return hasPermission(PERMISSIONS.TANK_STOCK_READ);
      case 'fuel-receipts':
      case 'independent-fuel-receipts':
        return hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ);
      case 'financials':
        return hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ);
      case 'cng-ops':
        return hasPermission(PERMISSIONS.CNG_OPERATIONS_READ);
      case 'lube-ops':
        return hasPermission(PERMISSIONS.LUBE_OPERATIONS_READ);
      case 'dsr-reports':
        return hasPermission(PERMISSIONS.REPORTS_READ);
      default:
        return hasPermission(PERMISSIONS.SHIFTS_READ);
    }
  };

  const open = (task: Pick<ProgressTask, 'tab' | 'section'>, ws?: DailyOperationsShiftWorkspace) => {
    if (!data || !activeOutletId || !canOpen(task)) return;
    remember(ws ? toWorkbenchSelection(ws.shift) : { outletId: activeOutletId, businessDate: date, shiftId: null });
    openWorkspaceTask(
      { id: 'date-progress-link', label: '', description: '', keywords: '', tab: task.tab, section: task.section, permissions: [] },
      onNavigate
    );
  };

  // Compute real actionable work items separately from meta closure rows so progress isn't double-counted.
  const shiftCards = (data?.shifts || []).map((ws) => {
    const summaryItem = data?.dailySummary.shifts.find((s) => s.id === ws.shift.id);
    const allTasks = shiftProgress(ws, summaryItem);
    const workTasks = allTasks.filter((t) => t.id !== 'readings' && t.id !== 'overall' && t.status !== 'NOT APPLICABLE');
    const readingsRow = allTasks.find((t) => t.id === 'readings');
    const overallRow = allTasks.find((t) => t.id === 'overall');
    const doneCount = workTasks.filter((t) => t.status === 'COMPLETE' || t.status === 'CLOSED' || t.status === 'READ ONLY').length;
    const pendingCount = workTasks.filter((t) => t.status === 'PENDING').length;
    const reviewCount = workTasks.filter((t) => t.status === 'REVIEW REQUIRED' || t.status === 'UNAVAILABLE').length;

    let shiftStateLabel = 'Open';
    let shiftStateClass = 'text-amber-700';
    if (overallRow?.status === 'REVIEW REQUIRED' || readingsRow?.status === 'REVIEW REQUIRED') {
      shiftStateLabel = 'Needs review';
      shiftStateClass = 'text-red-700';
    } else if (overallRow?.status === 'CLOSED' || overallRow?.status === 'READ ONLY') {
      shiftStateLabel = 'Closed';
      shiftStateClass = 'text-emerald-700';
    } else if (readingsRow?.status === 'CLOSED') {
      shiftStateLabel = 'Readings closed · Pending accounts';
      shiftStateClass = 'text-amber-700';
    }

    return { ws, workTasks, doneCount, pendingCount, reviewCount, shiftStateLabel, shiftStateClass };
  });

  const allWorkTasks = shiftCards.flatMap((c) => c.workTasks);
  const totalDone = allWorkTasks.filter((t) => t.status === 'COMPLETE' || t.status === 'CLOSED' || t.status === 'READ ONLY').length;
  const totalPending = allWorkTasks.filter((t) => t.status === 'PENDING').length;
  const totalReview = allWorkTasks.filter((t) => t.status === 'REVIEW REQUIRED' || t.status === 'UNAVAILABLE').length;

  const isIndependentDay = data?.dailySummary.independentReceiptWorkflow === true;
  const dailyRecon = data?.dailySummary.dailyStockReconciliation;
  const dailyStockDone =
    !isIndependentDay ||
    (dailyRecon?.status === 'CALCULATED' && data?.dailySummary.completion.reconciliationComplete);
  const dailyStockPending = isIndependentDay && !dailyStockDone && dailyRecon?.status === 'PENDING';

  const matchesFilter = (t: ProgressTask) => {
    if (filter === 'ALL') return true;
    if (filter === 'PENDING') return t.status === 'PENDING' || t.status === 'REVIEW REQUIRED' || t.status === 'UNAVAILABLE';
    return t.status === 'COMPLETE' || t.status === 'CLOSED' || t.status === 'READ ONLY';
  };

  // Single unambiguous day verdict combining shifts + Dec 2026+ daily stock status
  const dayVerdict = (() => {
    if (!data || shiftCards.length === 0) {
      return {
        tone: 'neutral' as const,
        title: 'No shift started for this date',
        subtitle: 'Open a shift in Shift & Readings to start entering dips, meters, and accounts.',
      };
    }
    if (totalReview > 0) {
      return {
        tone: 'error' as const,
        title: `${totalReview} ${totalReview === 1 ? 'item needs' : 'items need'} review`,
        subtitle: 'Check the highlighted items below before closing the day.',
      };
    }
    if (totalPending > 0) {
      return {
        tone: 'pending' as const,
        title: `${totalPending} ${totalPending === 1 ? 'step' : 'steps'} still pending`,
        subtitle: 'Click "Open" beside any pending item below to finish it.',
      };
    }
    if (dailyStockPending) {
      return {
        tone: 'pending' as const,
        title: 'Shifts done · Tank stock check pending',
        subtitle: 'All shift entries are finished. Complete the daily fuel receipt & stock check below.',
      };
    }
    if (isIndependentDay && !dailyStockDone) {
      return {
        tone: 'pending' as const,
        title: 'Shifts done · Check daily stock report',
        subtitle: 'Shift entries are saved. Verify the daily stock status in the section below.',
      };
    }
    return {
      tone: 'done' as const,
      title: 'All done for this date',
      subtitle: 'All shift entries and stock checks are complete.',
    };
  })();

  const unusedTemplates = data
    ? data.shiftTemplates.filter((t) => t.status === 'ACTIVE' && !data.shifts.some((w) => w.shift.shiftTemplateId === t.id))
    : [];

  const warnings = data ? shiftCompletionWarnings(data.dailySummary) : [];
  const separateStockWarnings = data?.dailySummary.separateStockReviewWarnings || [];

  const progressPct = allWorkTasks.length > 0 ? Math.round((totalDone / allWorkTasks.length) * 100) : 0;

  return (
    <div className="space-y-5 pb-8 text-[#172B4D] max-w-[1440px] mx-auto">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#C45E15]">Daily Work · Progress</p>
          <h1 className="text-2xl font-bold text-[#17365D] tracking-tight">Business Date Progress</h1>
          <p className="text-sm text-slate-600">See clearly what is done and what is still pending for any pump and date.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canOpen({ tab: 'dsr-reports' }) && data && (
            <button
              type="button"
              onClick={() => open({ tab: 'dsr-reports' })}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
            >
              Open Day Report (DSR)
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefresh((x) => x + 1)}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      {/* Pump & Quick Date Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-end gap-4">
        <label className="flex-1 min-w-[220px] block">
          <span className="text-xs font-semibold text-slate-700">Pump / Retail Outlet</span>
          <select
            className="mt-1 block w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-[#17365D] focus:border-[#17365D] focus:outline-none"
            value={activeOutletId || ''}
            onChange={(e) => setActiveOutletId(e.target.value)}
          >
            {accessibleOutlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.roCode} · {o.name}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-slate-700">Business Date</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDate(shiftDateByDays(date, -1))}
              aria-label="Previous day"
              className="min-h-[42px] w-10 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronLeft size={16} />
            </button>
            <input
              type="date"
              aria-label="Business date"
              value={date}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
              className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-[#17365D] tabular-nums focus:border-[#17365D] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setDate(shiftDateByDays(date, 1))}
              aria-label="Next day"
              className="min-h-[42px] w-10 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              onClick={() => setDate(yesterdayStr)}
              aria-pressed={date === yesterdayStr}
              className={`min-h-[42px] rounded-lg border px-3 text-xs font-semibold whitespace-nowrap ${
                date === yesterdayStr
                  ? 'border-[#17365D] bg-[#17365D] text-white'
                  : 'border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
              }`}
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => setDate(todayStr)}
              aria-pressed={date === todayStr}
              className={`min-h-[42px] rounded-lg border px-3 text-xs font-semibold whitespace-nowrap ${
                date === todayStr
                  ? 'border-[#17365D] bg-[#17365D] text-white'
                  : 'border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
              }`}
            >
              Today
            </button>
          </div>
        </div>
      </section>

      {loading && (
        <div role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Loading saved records for {formatReadableDate(date)}…
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800 flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          {/* Single Clear Day Verdict */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-500">
                  <CalendarDays size={14} className="text-[#17365D]" aria-hidden="true" />
                  <span>{activeOutlet?.name || 'Selected pump'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatReadableDate(date)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {shiftCards.length} {shiftCards.length === 1 ? 'shift' : 'shifts'} recorded
                  </span>
                </div>
                <h2
                  className={`text-xl font-bold ${
                    dayVerdict.tone === 'done'
                      ? 'text-emerald-700'
                      : dayVerdict.tone === 'error'
                      ? 'text-red-700'
                      : dayVerdict.tone === 'pending'
                      ? 'text-amber-700'
                      : 'text-[#17365D]'
                  }`}
                >
                  {dayVerdict.title}
                </h2>
                <p className="text-sm text-slate-600">{dayVerdict.subtitle}</p>
              </div>

              {allWorkTasks.length > 0 && (
                <div className="text-right">
                  <div className="text-2xl font-bold text-[#17365D] tabular-nums">
                    {totalDone} / {allWorkTasks.length}
                  </div>
                  <div className="text-xs text-slate-500">shift tasks done</div>
                </div>
              )}
            </div>

            {allWorkTasks.length > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-label={`${progressPct}% of shift tasks done`}>
                <div
                  className={`h-full transition-all duration-300 ${
                    totalReview > 0 ? 'bg-red-600' : totalPending > 0 ? 'bg-amber-500' : 'bg-emerald-600'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}

            {/* 3 Simple Clickable Counters */}
            {allWorkTasks.length > 0 && (
              <div className="grid grid-cols-3 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setFilter('COMPLETE')}
                  className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    filter === 'COMPLETE' ? 'border-emerald-600 bg-emerald-50/70' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                  }`}
                >
                  <span className="block text-xs font-medium text-slate-600">Done</span>
                  <span className="text-lg font-bold text-emerald-700 tabular-nums">{totalDone}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilter('PENDING')}
                  className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    filter === 'PENDING' ? 'border-amber-600 bg-amber-50/70' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                  }`}
                >
                  <span className="block text-xs font-medium text-slate-600">Pending</span>
                  <span className="text-lg font-bold text-amber-700 tabular-nums">{totalPending}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilter('PENDING')}
                  className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    totalReview > 0 ? 'border-red-200 bg-red-50/50 hover:bg-red-50' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                  }`}
                >
                  <span className="block text-xs font-medium text-slate-600">Needs review</span>
                  <span className={`text-lg font-bold tabular-nums ${totalReview > 0 ? 'text-red-700' : 'text-slate-700'}`}>
                    {totalReview}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* Filter Row */}
          {shiftCards.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter tasks">
                {(
                  [
                    { id: 'ALL', label: `All (${allWorkTasks.length})` },
                    { id: 'PENDING', label: `Pending & review (${totalPending + totalReview})` },
                    { id: 'COMPLETE', label: `Done (${totalDone})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={filter === item.id}
                    onClick={() => setFilter(item.id)}
                    className={`min-h-[38px] rounded-lg border px-3.5 text-xs font-semibold transition-colors tabular-nums ${
                      filter === item.id
                        ? 'border-[#17365D] bg-[#17365D] text-white'
                        : 'border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Empty State */}
          {shiftCards.length === 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
              <p className="text-sm text-slate-600">
                No shift has been opened for {formatReadableDate(date)} yet.
              </p>
              {unusedTemplates.length > 0 && (
                <p className="text-xs text-slate-500">
                  Available shift modes: {unusedTemplates.map((t) => t.name).join(' · ')}
                </p>
              )}
              {canOpen({ tab: 'daily-ops' }) && (
                <button
                  type="button"
                  onClick={() => open({ tab: 'daily-ops' })}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 py-2 text-sm font-semibold text-white hover:bg-[#a94f10]"
                >
                  Open Shift &amp; Readings
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              )}
            </section>
          )}

          {/* Shift Cards */}
          {shiftCards.map(({ ws, workTasks, doneCount, shiftStateLabel, shiftStateClass }) => {
            const visibleTasks = workTasks.filter(matchesFilter);
            return (
              <section key={ws.shift.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#F8FAFC] px-5 py-3.5">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-bold text-[#17365D]">
                      {ws.shiftTemplateName || ws.shiftTemplateCode || 'Shift'}
                    </h2>
                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2">
                      <span className={`font-semibold ${shiftStateClass}`}>{shiftStateLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {doneCount} / {workTasks.length} tasks done
                      </span>
                    </p>
                  </div>
                  {canOpen({ tab: 'daily-ops' }) && (
                    <button
                      type="button"
                      onClick={() => open({ tab: 'daily-ops', section: 'daily-shift-actions' }, ws)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
                    >
                      Open Shift
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </header>

                {visibleTasks.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-slate-500">No items match the selected filter.</p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {visibleTasks.map((t) => {
                      const needsAction = t.status === 'PENDING' || t.status === 'REVIEW REQUIRED';
                      return (
                        <div key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-[#F8FAFC]/70">
                          <div className="min-w-[180px] flex-1">
                            <h3 className="text-sm font-semibold text-[#172B4D]">{TASK_LABELS[t.id] || t.label}</h3>
                            <p className="mt-0.5 text-xs text-slate-500">{formatPlainTaskDetail(t)}</p>
                          </div>
                          <div className="flex items-center gap-3">
                            {renderStatusIndicator(t.status)}
                            {canOpen(t) ? (
                              <button
                                type="button"
                                onClick={() => open(t, ws)}
                                className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                                  needsAction
                                    ? 'bg-[#C45E15] text-white hover:bg-[#a94f10]'
                                    : 'border border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                                }`}
                              >
                                {needsAction ? 'Finish now' : 'View'}
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">No access</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!isIndependentDay && canOpen({ tab: 'independent-fuel-receipts' }) && ws.receipts.length > 0 && (
                  <details open={filter === 'PENDING'} className="border-t border-slate-200 bg-slate-50/70 px-5 py-3">
                    <summary className="cursor-pointer text-xs font-semibold text-[#17365D]">
                      Tanker deliveries ({ws.receipts.length})
                    </summary>
                    <div className="mt-2 divide-y divide-slate-200">
                      {ws.receipts
                        .filter((r) =>
                          filter === 'ALL'
                            ? true
                            : filter === 'PENDING'
                            ? !['COMPLETED', 'CANCELLED'].includes(r.status)
                            : ['COMPLETED', 'CANCELLED'].includes(r.status)
                        )
                        .map((r) => (
                          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                            <div>
                              <span className="font-semibold text-[#172B4D]">{r.ttNumber}</span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-slate-600">Invoice {r.invoiceNumber}</span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-slate-600">{r.status.toLowerCase().replaceAll('_', ' ')}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => open({ tab: 'independent-fuel-receipts' }, ws)}
                              className="font-semibold text-[#17365D] underline underline-offset-2 hover:text-[#C45E15]"
                            >
                              Open
                            </button>
                          </div>
                        ))}
                    </div>
                  </details>
                )}

                {/* Quiet Quick Links Footer */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 px-5 py-3 text-xs">
                  <span className="font-medium text-slate-500">Quick links:</span>
                  {canOpen({ tab: 'financials' }) && (
                    <>
                      <button type="button" onClick={() => open({ tab: 'financials', section: 'collections' }, ws)} className="font-semibold text-[#17365D] hover:text-[#C45E15]">
                        Collections
                      </button>
                      <button type="button" onClick={() => open({ tab: 'financials', section: 'handovers' }, ws)} className="font-semibold text-[#17365D] hover:text-[#C45E15]">
                        Cash handovers
                      </button>
                      <button type="button" onClick={() => open({ tab: 'financials', section: 'deposits' }, ws)} className="font-semibold text-[#17365D] hover:text-[#C45E15]">
                        Bank deposits
                      </button>
                    </>
                  )}
                  {canOpen({ tab: 'lube-ops' }) && (
                    <button type="button" onClick={() => open({ tab: 'lube-ops' }, ws)} className="font-semibold text-[#17365D] hover:text-[#C45E15]">
                      Lube sales
                    </button>
                  )}
                </div>
              </section>
            );
          })}

          {/* Separate Date-Level Tank Stock Check (Dec 2026+) */}
          {isIndependentDay && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-[#17365D]">Daily Fuel Receipts &amp; Stock Check</h2>
                  <p className="text-xs text-slate-500">Checked once per date, separately from shift closing.</p>
                  <p className="text-sm text-slate-700">
                    {dailyStockDone
                      ? 'Tank stock check for this date is complete.'
                      : dailyRecon?.status === 'PENDING'
                      ? dailyRecon.reason
                      : 'Check the daily stock report to confirm tanker deliveries and closing stock.'}
                  </p>
                </div>
                {renderStatusIndicator(
                  dailyStockDone ? 'COMPLETE' : dailyRecon?.status === 'PENDING' ? 'PENDING' : 'UNAVAILABLE'
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canOpen({ tab: 'independent-fuel-receipts' }) && (
                  <button
                    type="button"
                    onClick={() => open({ tab: 'independent-fuel-receipts' })}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap ${
                      !dailyStockDone
                        ? 'bg-[#C45E15] text-white hover:bg-[#a94f10]'
                        : 'border border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                    }`}
                  >
                    Open Fuel Receipt &amp; Decantation
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                )}
                {canOpen({ tab: 'stock-ops' }) && (
                  <button
                    type="button"
                    onClick={() => open({ tab: 'stock-ops', section: 'RECONCILIATION' })}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
                  >
                    Open Tank Stock Check
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                )}
              </div>

              {separateStockWarnings.length > 0 && (
                <details className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                  <summary className="cursor-pointer font-semibold text-[#17365D]">
                    Notes to check ({separateStockWarnings.length})
                  </summary>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    {separateStockWarnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {/* Recorded Warnings (only if any) */}
          {warnings.length > 0 && (
            <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 space-y-2">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <AlertTriangle size={15} aria-hidden="true" />
                Items to double-check
              </h2>
              <ul className="list-disc pl-5 text-xs space-y-1">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Unused Shift Templates — collapsed cleanly when a shift already exists so 24-hour Easy Mode pumps stay uncluttered */}
          {shiftCards.length > 0 && unusedTemplates.length > 0 && (
            <details className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600">
              <summary className="cursor-pointer text-xs font-semibold text-slate-600">
                Other shift modes not used on this date ({unusedTemplates.length})
              </summary>
              <div className="mt-2 space-y-1 text-xs text-slate-500">
                {unusedTemplates.map((t) => (
                  <p key={t.id}>{t.name}</p>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

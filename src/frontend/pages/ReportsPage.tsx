import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FileText,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  Zap,
  Fuel,
  Wrench,
  Users,
  Download,
  Eye,
  Loader2,
  CheckCircle2,
  ArrowUpRight,
  Calendar,
} from 'lucide-react';
import { apiFetch, apiFetchBlob } from '../services/api';
import { MonthlyOperationsReport } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import type { WorkbenchPage } from '../utils/shiftWorkbench';
import { PERMISSIONS } from '../../shared/constants';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { getLocalDateInputValue, getLocalMonthInputValue } from '../../shared/utils/dateUtils';
import './financialReportsModern.css';
import './outletPerformanceCommandCentre.css';

type CutoffMode = 'MONTH_END' | 'SELECTED_DATE' | 'LATEST_DATA';

function shiftYearMonth(ym: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return getLocalMonthInputValue();
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function defaultCutoffDateForMonth(ym: string): string {
  const today = getLocalDateInputValue();
  if (today.startsWith(ym + '-')) return today;
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return today;
  const lastDay = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0));
  const d = String(lastDay.getUTCDate()).padStart(2, '0');
  return `${match[1]}-${match[2]}-${d}`;
}

function formatMonthLabel(ym: string): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return 'Select a month';
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${ym}-01T00:00:00Z`));
}

function formatShortDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatRupeesFromPaise(paise: number): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  return (
    '₹' +
    (safe / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export const ReportsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const { navigate } = useShiftWorkbench();
  const canGeneratePdf = hasPermission(PERMISSIONS.REPORTS_GENERATE);

  const {
    activeOutletId,
    accessibleOutlets: outlets,
    setActiveOutletId,
    loading: loadingOutlets,
  } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;
  const selectedOutlet = outlets.find(o => o.id === selectedOutletId);

  const thisMonth = getLocalMonthInputValue();
  const lastMonth = shiftYearMonth(thisMonth, -1);

  const [selectedMonth, setSelectedMonth] = useState<string>(thisMonth);
  const [cutoffMode, setCutoffMode] = useState<CutoffMode>('MONTH_END');
  const [cutoffDate, setCutoffDate] = useState<string>('');
  const [report, setReport] = useState<MonthlyOperationsReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const requestRef = useRef(0);
  const [loadedSelection, setLoadedSelection] = useState('');
  const selectionKey = JSON.stringify([
    selectedOutletId,
    selectedMonth,
    cutoffMode,
    cutoffMode === 'SELECTED_DATE' ? cutoffDate : '',
  ]);
  const [error, setError] = useState<string | null>(null);

  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setPdfError(null);
  }, [selectedOutletId, selectedMonth, cutoffMode, cutoffDate]);

  const handleCutoffModeChange = (nextMode: CutoffMode) => {
    setCutoffMode(nextMode);
    if (nextMode === 'SELECTED_DATE' && !cutoffDate) {
      setCutoffDate(defaultCutoffDateForMonth(selectedMonth));
    }
  };

  const handleMonthChange = (nextMonth: string) => {
    setSelectedMonth(nextMonth);
    if (cutoffMode === 'SELECTED_DATE' && nextMonth) {
      setCutoffDate(defaultCutoffDateForMonth(nextMonth));
    }
  };

  const buildPdfUrl = useCallback(() => {
    if (!selectedOutlet || !selectedOutletId || !selectedMonth) return null;
    if (cutoffMode === 'SELECTED_DATE' && !cutoffDate) return null;

    const params = new URLSearchParams({
      month: selectedMonth,
      cutoffMode,
    });

    if (cutoffMode === 'SELECTED_DATE' && cutoffDate) {
      params.set('cutoffDate', cutoffDate);
    }

    return `/api/v1/outlets/${selectedOutletId}/reports/monthly-operations/pdf?${params.toString()}`;
  }, [selectedOutlet, selectedOutletId, selectedMonth, cutoffMode, cutoffDate]);

  const fetchReport = useCallback(async () => {
    const request = ++requestRef.current;
    const current = () => request === requestRef.current;
    setLoadedSelection('');
    setReport(null);
    setError(null);
    if (
      !selectedOutlet ||
      !selectedOutletId ||
      !selectedMonth ||
      (cutoffMode === 'SELECTED_DATE' && !cutoffDate)
    ) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({ month: selectedMonth, cutoffMode });
      if (cutoffMode === 'SELECTED_DATE' && cutoffDate) {
        params.set('cutoffDate', cutoffDate);
      }
      const res = await apiFetch<MonthlyOperationsReport>(
        `/api/v1/outlets/${selectedOutletId}/reports/monthly-operations?${params.toString()}`
      );
      if (!current()) return;
      if (res.success && res.data) {
        const data = res.data;
        if (
          data.outletId !== selectedOutletId ||
          data.month !== selectedMonth ||
          data.cutoffMode !== cutoffMode ||
          (cutoffMode === 'SELECTED_DATE' && data.cutoffDate !== cutoffDate)
        ) {
          setError('Returned report does not match the selected pump or month. Please refresh.');
        } else {
          setReport(data);
          setLoadedSelection(selectionKey);
        }
      } else {
        setError(res.error?.message || 'Could not load the monthly performance report.');
      }
    } catch {
      if (current()) {
        setError('Unable to reach the server for this report. Please refresh.');
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [selectedOutlet, selectedOutletId, selectedMonth, cutoffMode, cutoffDate, selectionKey]);

  useEffect(() => {
    void fetchReport();
    return () => {
      requestRef.current++;
    };
  }, [fetchReport]);

  const isPdfDisabled =
    !canGeneratePdf ||
    !selectedOutlet ||
    !selectedOutletId ||
    !selectedMonth ||
    pdfLoading ||
    (cutoffMode === 'SELECTED_DATE' && !cutoffDate);

  const handlePreviewPdf = async () => {
    if (isPdfDisabled) return;
    const pdfEndpoint = buildPdfUrl();
    if (!pdfEndpoint) {
      setPdfError('Please pick a valid cutoff date first.');
      return;
    }

    const previewWindow = window.open('', '_blank');
    if (!previewWindow) {
      setPdfError(
        'Pop-up window was blocked by the browser. Allow pop-ups or click Download PDF.'
      );
      return;
    }

    setPdfLoading(true);
    setPdfError(null);

    try {
      const res = await apiFetchBlob(pdfEndpoint);
      if (!res.success || !res.blob) {
        if (!previewWindow.closed) previewWindow.close();
        setPdfError(res.error?.message || 'Could not generate the PDF report.');
        return;
      }

      const previewUrl = URL.createObjectURL(res.blob);
      if (!previewWindow.closed) {
        previewWindow.opener = null;
        previewWindow.location.href = previewUrl;
      }

      setTimeout(() => {
        URL.revokeObjectURL(previewUrl);
      }, 60000);
    } catch (err: any) {
      if (!previewWindow.closed) previewWindow.close();
      setPdfError(err.message || 'Could not generate the PDF report.');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (isPdfDisabled) return;
    const pdfEndpoint = buildPdfUrl();
    if (!pdfEndpoint) {
      setPdfError('Please pick a valid cutoff date first.');
      return;
    }

    setPdfLoading(true);
    setPdfError(null);

    try {
      const res = await apiFetchBlob(pdfEndpoint);
      if (!res.success || !res.blob) {
        setPdfError(res.error?.message || 'Could not download the PDF report.');
        return;
      }

      const downloadUrl = URL.createObjectURL(res.blob);
      const filename =
        res.filename || `monthly-operations-${selectedOutletId}-${selectedMonth}.pdf`;

      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      showToast(`Downloaded ${filename}`);

      setTimeout(() => {
        URL.revokeObjectURL(downloadUrl);
      }, 1000);
    } catch (err: any) {
      setPdfError(err.message || 'Could not download the PDF report.');
    } finally {
      setPdfLoading(false);
    }
  };

  const verifiedReport =
    selectedOutlet && loadedSelection === selectionKey && report && !loading ? report : null;
  const cutoffLabel =
    cutoffMode === 'MONTH_END'
      ? 'Complete Month'
      : cutoffMode === 'SELECTED_DATE'
      ? 'Up to Date'
      : 'Latest Data';
  const filterReady =
    !!selectedOutlet && !!selectedMonth && (cutoffMode !== 'SELECTED_DATE' || !!cutoffDate);
  const monthLabel = formatMonthLabel(selectedMonth);

  const statusInfo =
    loadingOutlets || loading
      ? {
          tone: 'neutral' as const,
          text: `Loading monthly report for ${monthLabel}…`,
        }
      : !filterReady
      ? {
          tone: 'neutral' as const,
          text: 'Select a pump, month, and cutoff date to view performance.',
        }
      : error
      ? {
          tone: 'error' as const,
          text: 'Could not load this report. Check the message below and try Refresh.',
        }
      : !verifiedReport
      ? {
          tone: 'neutral' as const,
          text: 'Fetching saved monthly summary…',
        }
      : !verifiedReport.latestDataDate
      ? {
          tone: 'warn' as const,
          text: `No fuel shift or generator logs found for ${monthLabel} yet.`,
        }
      : verifiedReport.latestDataDate < verifiedReport.cutoffDate
      ? {
          tone: 'warn' as const,
          text: `Saved data is up to ${formatShortDate(verifiedReport.latestDataDate)} (before ${formatShortDate(verifiedReport.cutoffDate)} cutoff).`,
        }
      : {
          tone: 'ok' as const,
          text: `Monthly summary ready · latest record ${formatShortDate(verifiedReport.latestDataDate)}.`,
        };

  const reportSections =
    verifiedReport && verifiedReport.cutoffDate
      ? [
          {
            key: 'fuel',
            title: 'Fuel & Shifts',
            icon: Fuel,
            accentClass: 'text-[#0F766E] bg-[#F0FDFA]',
            value: String(verifiedReport.fuelSummary.totalShiftsCount),
            unit:
              verifiedReport.fuelSummary.totalShiftsCount === 1
                ? 'Closed shift'
                : 'Closed shifts',
            rows: [
              {
                label: 'Reconciled sales revenue',
                value: formatRupeesFromPaise(verifiedReport.fuelSummary.totalSalesPaise),
                strong: true,
              },
            ],
            note: 'From saved shift reconciliations.',
            actionLabel: 'Open Collections & Finance',
            actionPage: 'financials' as WorkbenchPage,
          },
          {
            key: 'dg',
            title: 'Generator (DG)',
            icon: Zap,
            accentClass: 'text-[#C45E15] bg-[#FFF7ED]',
            value:
              verifiedReport.dgSummary.totalRunningHoursStr ??
              String(verifiedReport.dgSummary.totalRunHours),
            unit: 'Running hours',
            rows: [
              { label: 'Total DG logs', value: String(verifiedReport.dgSummary.totalLogs) },
              {
                label: 'Diesel used',
                value: `${verifiedReport.dgSummary.totalDieselConsumedLitres} L`,
              },
              {
                label: 'Daily average',
                value: `${verifiedReport.dgSummary.averageDailyRunHours} hrs/day`,
              },
            ],
            note: 'Based on recorded DG run logs.',
            actionLabel: 'Open Equipment & DG',
            actionPage: 'equipment-ops' as WorkbenchPage,
          },
          {
            key: 'repairs',
            title: 'Equipment Repairs',
            icon: Wrench,
            accentClass: 'text-[#1D4ED8] bg-[#EFF6FF]',
            value: String(verifiedReport.breakdownSummary.totalTickets),
            unit:
              verifiedReport.breakdownSummary.totalTickets === 1
                ? 'Reported issue'
                : 'Reported issues',
            rows: [
              {
                label: 'Still open',
                value: String(verifiedReport.breakdownSummary.openTickets),
                warn: verifiedReport.breakdownSummary.openTickets > 0,
              },
              {
                label: 'Resolved',
                value: String(verifiedReport.breakdownSummary.resolvedTickets),
              },
            ],
            note: 'Live status from maintenance tickets.',
            actionLabel: 'View Repairs',
            actionPage: 'equipment-ops' as WorkbenchPage,
          },
          {
            key: 'staff',
            title: 'Staff & Attendance',
            icon: Users,
            accentClass: 'text-[#4338CA] bg-[#EEF2FF]',
            value: String(verifiedReport.hrSummary.totalStaff),
            unit: 'Active staff',
            rows: [
              {
                label: 'Attendance logged',
                value: `${verifiedReport.hrSummary.presentDaysCount} man-days`,
              },
            ],
            note: 'Current roster and period attendance.',
            actionLabel: 'Open Staff & HR',
            actionPage: 'hr-workforce' as WorkbenchPage,
          },
        ]
      : [];

  return (
    <div className="reports-modern daily-command performance-command pb-10 max-w-[1360px] mx-auto space-y-5">
      {/* Compact Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-[#17365D]">
            Outlet Performance
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Monthly summary of fuel shifts, generator usage, repairs, and staff attendance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('dsr-reports')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#17365D] hover:bg-slate-50 transition-colors cursor-pointer"
          >
            DSR Reports
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
          <button
            type="button"
            onClick={() => navigate('financials')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#17365D] hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Collections &amp; Finance
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
          <button
            type="button"
            onClick={() => navigate('date-progress')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#17365D] hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Date Progress
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
          <button
            type="button"
            onClick={fetchReport}
            disabled={!filterReady || loading || loadingOutlets || pdfLoading}
            title="Refresh report data"
            aria-label="Refresh report"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#17365D] hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      {/* Filter & Export Panel */}
      <section
        aria-label="Report selection summary"
        className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden"
      >
        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
          {/* Outlet */}
          <div className="lg:col-span-4 min-w-0">
            <label
              htmlFor="performance-outlet"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              Pump / Outlet
            </label>
            <select
              id="performance-outlet"
              value={selectedOutletId}
              disabled={loadingOutlets || pdfLoading}
              onChange={e => setSelectedOutletId(e.target.value)}
              className="w-full h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#17365D] focus:border-[#17365D] focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
            >
              {!selectedOutlet && <option value="">Select outlet...</option>}
              {outlets.map(o => (
                <option key={o.id} value={o.id}>
                  {o.roCode} — {o.name}
                </option>
              ))}
            </select>
          </div>

          {/* Month + quick step */}
          <div className="lg:col-span-4 min-w-0">
            <div className="flex items-center justify-between mb-1.5 gap-2">
              <label
                htmlFor="performance-month"
                className="text-xs font-medium text-slate-600"
              >
                Month
              </label>
              <div className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-slate-50 p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  disabled={pdfLoading}
                  onClick={() => handleMonthChange(thisMonth)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    selectedMonth === thisMonth
                      ? 'bg-white text-[#17365D] shadow-xs'
                      : 'text-slate-600 hover:text-[#17365D]'
                  }`}
                >
                  This Month
                </button>
                <button
                  type="button"
                  disabled={pdfLoading}
                  onClick={() => handleMonthChange(lastMonth)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    selectedMonth === lastMonth
                      ? 'bg-white text-[#17365D] shadow-xs'
                      : 'text-slate-600 hover:text-[#17365D]'
                  }`}
                >
                  Last Month
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pdfLoading}
                onClick={() => handleMonthChange(shiftYearMonth(selectedMonth, -1))}
                aria-label="Previous month"
                title="Previous month"
                className="h-10 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-slate-600 hover:bg-slate-50 hover:text-[#17365D] disabled:opacity-50 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                id="performance-month"
                type="month"
                value={selectedMonth}
                disabled={pdfLoading}
                onChange={e => handleMonthChange(e.target.value)}
                className="flex-1 min-w-0 h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#17365D] tabular-nums focus:border-[#17365D] focus:outline-none disabled:bg-slate-50"
              />
              <button
                type="button"
                disabled={pdfLoading}
                onClick={() => handleMonthChange(shiftYearMonth(selectedMonth, 1))}
                aria-label="Next month"
                title="Next month"
                className="h-10 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-slate-600 hover:bg-slate-50 hover:text-[#17365D] disabled:opacity-50 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Cutoff mode */}
          <div className={cutoffMode === 'SELECTED_DATE' ? 'lg:col-span-2' : 'lg:col-span-4'}>
            <label
              htmlFor="performance-cutoff-mode"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              Period cutoff
            </label>
            <select
              id="performance-cutoff-mode"
              value={cutoffMode}
              disabled={pdfLoading}
              onChange={e => handleCutoffModeChange(e.target.value as CutoffMode)}
              className="w-full h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#17365D] focus:border-[#17365D] focus:outline-none disabled:bg-slate-50"
            >
              <option value="MONTH_END">Complete Month</option>
              <option value="SELECTED_DATE">Selected Date</option>
              <option value="LATEST_DATA">Latest Data</option>
            </select>
          </div>

          {/* Optional cutoff date */}
          {cutoffMode === 'SELECTED_DATE' && (
            <div className="lg:col-span-2">
              <label
                htmlFor="performance-cutoff"
                className="block text-xs font-medium text-slate-600 mb-1.5"
              >
                Cutoff date
              </label>
              <input
                id="performance-cutoff"
                type="date"
                value={cutoffDate}
                disabled={pdfLoading}
                onChange={e => setCutoffDate(e.target.value)}
                className="w-full h-10 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#17365D] tabular-nums focus:border-[#17365D] focus:outline-none disabled:bg-slate-50"
              />
            </div>
          )}
        </div>

        {/* Inline Summary & PDF Actions Bar */}
        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-slate-700 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#17365D]">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
              {monthLabel}
            </span>
            {selectedOutlet && (
              <span className="text-slate-600 truncate">
                {selectedOutlet.name} · <span className="tabular-nums">{selectedOutlet.roCode}</span>
              </span>
            )}
            <span className="text-slate-500">
              Cutoff:{' '}
              <strong className="font-medium text-slate-800 tabular-nums">
                {cutoffLabel}
                {verifiedReport?.cutoffDate
                  ? ` (${formatShortDate(verifiedReport.cutoffDate)})`
                  : cutoffMode === 'SELECTED_DATE' && cutoffDate
                  ? ` (${formatShortDate(cutoffDate)})`
                  : ''}
              </strong>
            </span>
            <span className="text-slate-500">
              Latest data:{' '}
              <strong className="font-medium text-slate-800 tabular-nums">
                {verifiedReport
                  ? verifiedReport.latestDataDate
                    ? formatShortDate(verifiedReport.latestDataDate)
                    : 'No records'
                  : '—'}
              </strong>
            </span>
          </div>

          {canGeneratePdf && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePreviewPdf}
                disabled={isPdfDisabled}
                className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-sm font-medium text-[#17365D] hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {pdfLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
                {pdfLoading ? 'Preparing…' : 'Preview PDF'}
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isPdfDisabled}
                className="inline-flex items-center gap-1.5 h-9 rounded-lg bg-[#C45E15] px-4 text-sm font-medium text-white hover:bg-[#A84E10] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {pdfLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                {pdfLoading ? 'Preparing…' : 'Download PDF'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Calm Status Line */}
      <div
        role="status"
        className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm ${
          statusInfo.tone === 'ok'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : statusInfo.tone === 'warn'
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : statusInfo.tone === 'error'
            ? 'border-red-200 bg-red-50 text-red-900'
            : 'border-[#E2E8F0] bg-white text-slate-700'
        }`}
      >
        {loading || loadingOutlets ? (
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#17365D]" />
        ) : statusInfo.tone === 'ok' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
        ) : statusInfo.tone === 'warn' || statusInfo.tone === 'error' ? (
          <AlertCircle className="w-4 h-4 shrink-0" />
        ) : (
          <FileText className="w-4 h-4 shrink-0 text-slate-500" />
        )}
        <span>{statusInfo.text}</span>
      </div>

      {/* Inline Error Messages */}
      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          <span className="inline-flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={fetchReport}
            className="text-xs font-medium text-red-800 underline hover:text-red-950 shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {pdfError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          <span className="inline-flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>{pdfError}</span>
          </span>
          <button
            type="button"
            onClick={() => setPdfError(null)}
            className="text-xs font-medium text-red-800 underline hover:text-red-950 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Monthly Overview 2x2 Grid */}
      <section aria-label="Outlet performance overview" aria-busy={loading}>
        {reportSections.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reportSections.map(section => {
              const Icon = section.icon;
              return (
                <article
                  key={section.key}
                  className="rounded-xl border border-[#E2E8F0] bg-white p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0 ${section.accentClass}`}
                        >
                          <Icon className="w-4 h-4" aria-hidden="true" />
                        </span>
                        <h2 className="text-base font-semibold text-[#17365D] truncate">
                          {section.title}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(section.actionPage)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#17365D] transition-colors shrink-0 cursor-pointer"
                      >
                        {section.actionLabel}
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="mt-4 flex items-baseline gap-2.5">
                      <strong className="text-3xl font-semibold tracking-tight text-[#17365D] tabular-nums">
                        {section.value}
                      </strong>
                      <span className="text-sm text-slate-500">{section.unit}</span>
                    </div>

                    <dl className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                      {section.rows.map(row => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between gap-3 py-2 text-sm"
                        >
                          <dt className="text-slate-600">{row.label}</dt>
                          <dd
                            className={`tabular-nums ${
                              'warn' in row && row.warn
                                ? 'font-semibold text-amber-700'
                                : 'strong' in row && row.strong
                                ? 'font-semibold text-[#17365D]'
                                : 'font-medium text-slate-900'
                            }`}
                          >
                            {row.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  <p className="text-xs text-slate-500">{section.note}</p>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-[#E2E8F0] bg-white px-6 py-12 text-center">
            <div className="mx-auto w-11 h-11 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
              {loading || loadingOutlets ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#17365D]" />
              ) : (
                <FileText className="w-5 h-5" />
              )}
            </div>
            <h2 className="text-base font-semibold text-[#17365D]">
              {loading || loadingOutlets
                ? 'Loading performance summary'
                : !filterReady
                ? 'Choose pump, month, and cutoff'
                : verifiedReport && !verifiedReport.cutoffDate
                ? 'No records available for this cutoff'
                : 'No performance figures to display'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              {verifiedReport && !verifiedReport.cutoffDate
                ? 'Try picking another month or switching cutoff to Complete Month.'
                : !filterReady
                ? 'Pick a retail outlet, reporting month, and cutoff date above.'
                : 'Numbers appear once saved records are returned for your selection.'}
            </p>
          </div>
        )}
      </section>

      {/* Quiet Footer Note */}
      <p className="text-xs text-slate-500 px-1">
        Need day-wise tank &amp; nozzle details? Check{' '}
        <button
          type="button"
          onClick={() => navigate('dsr-reports')}
          className="font-medium text-[#17365D] underline hover:text-[#C45E15] cursor-pointer"
        >
          DSR Reports
        </button>
        . Need shift cash, UPI, or bank deposit checks? Check{' '}
        <button
          type="button"
          onClick={() => navigate('financials')}
          className="font-medium text-[#17365D] underline hover:text-[#C45E15] cursor-pointer"
        >
          Collections &amp; Finance
        </button>
        .
      </p>

      {/* Download Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-lg bg-[#17365D] px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};

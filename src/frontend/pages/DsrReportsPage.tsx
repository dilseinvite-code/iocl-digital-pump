import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Download,
  Eye,
  FileSearch,
  FileText,
  Info,
  LayoutList,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import type { DailyFuelSummary, OperationalShift } from '../../shared/types';
import { dsrStatusLabel, getDsrWorkflowStatus } from '../../shared/dsrWorkflowStatus';
import { retrieveDsrDays } from '../utils/retrieveDsrDays';
import { getLocalDateInputValue, getLocalMonthInputValue } from '../../shared/utils/dateUtils';
import { ReportFinanceSection } from '../components/ReportFinanceSection';
import { permissibleLossRates, permissibleLossBasisNote, type ReportFinance } from '../../shared/reportFinance';
import { formatPaiseToMoney } from '../../shared/financialUtils';
import { provisionalIndependentDsrRows } from '../utils/dailyReadingPresentation';
import { formatMilliunits } from '../../shared/precision';
import { dsrDates, dsrPeriodProducts, dsrProductColumns, dsrProductValues, type DsrPeriod } from '../utils/dsrReport';
import { consolidateDsr, periodProductCells, periodProductHeaders, periodQuantity, type DsrReportFormat } from '../utils/dsrConsolidated';
import { operationalShiftClosure } from '../utils/dsrReportLayout';
import { DSR_REMARK_MAX_LENGTH, dsrRemarkError, dsrShiftHeader, formatDsrIst, resolveDsrShiftNames } from '../utils/dsrReportMetadata';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';

const inputCls =
  'block w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D] tabular-nums placeholder:text-slate-400 focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15 disabled:bg-slate-100';

const labels: Record<DsrPeriod, string> = {
  DAY: 'Daily',
  WEEK: 'Weekly',
  MONTH: 'Monthly',
  CUSTOM: 'Custom range',
};

const periodChoices = [
  { id: 'DAY' as const, label: 'Daily', icon: Calendar },
  { id: 'WEEK' as const, label: 'Weekly', icon: CalendarDays },
  { id: 'MONTH' as const, label: 'Monthly', icon: LayoutList },
  { id: 'CUSTOM' as const, label: 'Custom', icon: SlidersHorizontal },
];

const today = () => getLocalDateInputValue();
const shiftDateByDays = (base: string, delta: number) => {
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
};
const dateLabel = (date: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(date + 'T00:00:00Z'),
  );
const rangeLabel = (dates: string[]) =>
  dateLabel(dates[0]) + (dates.length > 1 ? ' – ' + dateLabel(dates[dates.length - 1]) : '');
const cellTone = (value: string, variance = false) =>
  value === 'Not recorded'
    ? 'text-slate-400 font-normal'
    : variance && value.startsWith('-')
    ? 'text-red-700 font-semibold'
    : variance && value.startsWith('+')
    ? 'text-emerald-700 font-semibold'
    : 'text-[#17365D]';
const prettyQuantity = (value: number | null, signed = false) =>
  periodQuantity(value, signed).replace(
    /^(\+|-)?(\d+)(\.\d+)$/,
    (_, sign = '', integer, decimal) => sign + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + decimal,
  );

function statusTextColor(label: string): string {
  const upper = label.toUpperCase();
  if (upper.includes('COMPLETE') || upper.includes('CLOSED') || upper.includes('LOCKED')) return 'text-emerald-700';
  if (upper.includes('PENDING') || upper.includes('PARTIAL') || upper.includes('IN PROGRESS') || upper.includes('CLOSING')) return 'text-amber-700';
  if (upper.includes('REVIEW') || upper.includes('BLOCKED')) return 'text-red-700';
  if (upper.includes('OPEN')) return 'text-sky-700';
  return 'text-slate-500';
}

function QuantityTable({
  headers,
  rows,
  label,
  minWidth = 960,
  totalIndices = [],
  numericFrom = 2,
  varianceColumn,
}: {
  headers: readonly string[];
  rows: string[][];
  label: string;
  minWidth?: number;
  totalIndices?: number[];
  numericFrom?: number;
  varianceColumn?: number;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-left text-xs border-collapse" style={{ minWidth }}>
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            {headers.map((h, i) => (
              <th
                scope="col"
                key={h}
                className={`px-3 py-2.5 font-semibold whitespace-nowrap ${i >= numericFrom ? 'text-right' : 'text-left'}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, r) => {
            const isTotal = totalIndices.includes(r);
            return (
              <tr key={r} className={isTotal ? 'bg-slate-50 font-bold' : 'hover:bg-slate-50/70'}>
                {row.map((v, i) => (
                  <td
                    key={i}
                    className={`px-3 py-2.5 whitespace-nowrap ${i >= numericFrom ? 'text-right tabular-nums' : ''} ${
                      i === 0 ? 'font-semibold text-[#17365D]' : cellTone(v, i === varianceColumn)
                    }`}
                  >
                    {v}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RetrievedReport({
  outletId,
  outletName,
  roCode,
  dates,
  period,
  canExport,
  generatedBy,
}: {
  outletId: string;
  outletName: string;
  roCode: string;
  dates: string[];
  period: DsrPeriod;
  canExport: boolean;
  generatedBy: string;
}) {
  const [days, setDays] = useState<DailyFuelSummary[] | null>(null);
  const { hasPermission } = useAuth();
  const canReadFinance = hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ);
  const [finance, setFinance] = useState<ReportFinance|null>(null);
  const [financeUnavailable, setFinanceUnavailable] = useState(false);
  const canConfirmNoDelivery =
    hasPermission(PERMISSIONS.SHIFTS_CLOSE) &&
    hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) &&
    hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ);

  const [noDeliveryReason, setNoDeliveryReason] = useState<Record<string, string>>({});
  const [confirmingDate, setConfirmingDate] = useState('');
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [exporting, setExporting] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const [retrievedAt, setRetrievedAt] = useState('');
  const [shiftNames, setShiftNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [reportFormat, setReportFormat] = useState<DsrReportFormat>(period === 'DAY' ? 'DETAILED' : 'CONSOLIDATED');
  const [operatorRemarks, setOperatorRemarks] = useState<Record<string, string>>({});
  const invalidRemarks = Object.values(operatorRemarks).some((v) => !!dsrRemarkError(v));

  const alive = useRef(true);
  const run = useRef(0);
  const urlRef = useRef('');

  const clearPdf = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = '';
    setPdfUrl('');
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current++;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const retrieve = async () => {
    const token = ++run.current;
    setBusy(true);
    setProgress(0);
    setError('');
    setDays(null);
    setFinance(null);
    setFinanceUnavailable(false);
    setOperatorRemarks({});
    setShiftNames(new Map());
    clearPdf();
    try {
      const current = () => alive.current && token === run.current;
      const base = '/api/v1/outlets/' + encodeURIComponent(outletId) + '/fuel/';
      const result = await retrieveDsrDays(
        outletId,
        dates,
        (batch) => apiFetch<DailyFuelSummary[]>(base + 'daily-summaries?dates=' + encodeURIComponent(batch.join(',')), { cache: 'no-store' }),
        (date) => apiFetch<DailyFuelSummary>(base + 'daily-summary?businessDate=' + encodeURIComponent(date), { cache: 'no-store' }),
        current,
        (count) => {
          if (current()) setProgress(count);
        },
      );
      if (!result || !current()) return;
      const retrieved = new Date().toISOString();
      if (canReadFinance) {
        try {
          const params = new URLSearchParams({from:dates[0],to:dates[dates.length-1]});
          const res = await apiFetch<ReportFinance>('/api/v1/outlets/'+encodeURIComponent(outletId)+'/reports/finance?'+params,{cache:'no-store'});
          if(current()){
            if(res.success&&res.data?.outletId===outletId&&res.data.from===dates[0]&&res.data.to===dates[dates.length-1])setFinance(res.data);
            else setFinanceUnavailable(true);
          }
        }catch{if(current())setFinanceUnavailable(true);}
      }
      const names = await resolveDsrShiftNames(
        result,
        outletId,
        async () => {
          const res = await apiFetch<OperationalShift[]>('/api/v1/outlets/' + encodeURIComponent(outletId) + '/shifts', { cache: 'no-store' });
          return res.success && Array.isArray(res.data) ? res.data : [];
        },
        async (id) => {
          const res = await apiFetch<OperationalShift>('/api/v1/shifts/' + encodeURIComponent(id), { cache: 'no-store' });
          return res.success && res.data ? res.data : null;
        },
        current,
      );
      if (current()) {
        setShiftNames(names);
        setDays(result);
        setRetrievedAt(retrieved);
      }
    } catch (e) {
      if (alive.current && token === run.current) setError(e instanceof Error ? e.message : 'Unable to load DSR report.');
    } finally {
      if (alive.current && token === run.current) setBusy(false);
    }
  };

  const requestConfirmNoDelivery = (date: string) => {
    if (!canConfirmNoDelivery || busy || exporting || confirmingDate) return;
    const reason = (noDeliveryReason[date] || '').trim();
    if (reason.length < 10) return;

    setConfirmConfig({
      title: `Confirm no fuel delivery on ${dateLabel(date)}?`,
      description: `Only confirm this after checking your delivery register for ${outletName}. Shift readings will not change.`,
      confirmLabel: 'Confirm No Delivery',
      tone: 'orange',
      onConfirm: async () => {
        const token = run.current;
        setConfirmingDate(date);
        setError('');
        try {
          const res = await apiFetch<DailyFuelSummary>(
            '/api/v1/outlets/' + encodeURIComponent(outletId) + '/independent-fuel-receipts/confirm-no-delivery',
            { method: 'POST', body: JSON.stringify({ businessDate: date, reason, confirm: true }) },
          );
          if (!alive.current || token !== run.current) return;
          if (!res.success || !res.data || res.data.outletId !== outletId || res.data.businessDate !== date) {
            throw Error(res.error?.message || 'Confirmation not verified. Refresh report.');
          }
          const updated = res.data;
          setConfirmConfig(null);
          setDays((prev) => prev?.map((d) => (d.businessDate === date ? updated : d)) || null);
          setRetrievedAt(new Date().toISOString());
          clearPdf();
          setToast(`No-delivery confirmed for ${dateLabel(date)}.`);
        } catch (e) {
          setConfirmConfig(null);
          if (alive.current && token === run.current) setError(e instanceof Error ? e.message : 'Confirmation failed. Refresh report.');
        } finally {
          if (alive.current) setConfirmingDate('');
        }
      },
    });
  };

  const exportPdf = async (preview: boolean) => {
    if (!days || !canExport || exporting || busy || confirmingDate || invalidRemarks) return;
    const token = run.current;
    setExporting(true);
    setError('');
    try {
      const { generateDsrPdf } = await import('../utils/dsrReportPdf');
      const bytes = await generateDsrPdf({outletName,roCode,days,generatedAt:new Date().toISOString(),generatedBy,periodLabel:labels[period],retrievedAt,shiftNames,operatorRemarks,reportFormat,finance:canReadFinance?finance:undefined,financeUnavailable:canReadFinance&&financeUnavailable});
      if (!alive.current || token !== run.current) return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' }));
      if (preview) {
        clearPdf();
        urlRef.current = url;
        setPdfUrl(url);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download =
          'DSR-' +
          roCode.replace(/[^a-zA-Z0-9_-]/g, '_') +
          '-' +
          dates[0] +
          (dates.length > 1 ? '--' + dates[dates.length - 1] : '') +
          (period === 'DAY' ? '' : '-' + reportFormat.toLowerCase()) +
          '.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        setToast('DSR PDF downloaded.');
      }
    } catch (e) {
      if (alive.current && token === run.current) setError(e instanceof Error ? e.message : 'PDF generation failed.');
    } finally {
      if (alive.current && token === run.current) setExporting(false);
    }
  };

  const totals = useMemo(() => (days ? dsrPeriodProducts(days) : []), [days]);
  const model = useMemo(() => (days ? consolidateDsr(days) : null), [days]);
  const consolidated = model && period !== 'DAY' && reportFormat === 'CONSOLIDATED' ? model : null;
  const complete = model?.complete ?? 0;
  const none = model?.noEntry ?? 0;
  const partial = model?.partial ?? 0;

  return (
    <div className="space-y-4">
      {/* Action Bar: Load, Preview, Download */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4" aria-label="Retrieve and export DSR">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-base font-bold text-[#17365D]">{rangeLabel(dates)}</p>
            <p className="text-xs text-slate-600 tabular-nums">
              {outletName} · RO {roCode} · {dates.length} day{dates.length !== 1 ? 's' : ''}
              {days ? ' · Loaded' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || exporting || !!confirmingDate}
              onClick={retrieve}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${
                days
                  ? 'border border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                  : 'bg-[#C45E15] text-white hover:bg-[#a94f10]'
              }`}
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
              {busy ? `Loading ${progress}/${dates.length}` : days ? 'Refresh Report' : 'Load DSR Report'}
            </button>

            {canExport && (
              <>
                <button
                  type="button"
                  disabled={!days || busy || exporting || invalidRemarks}
                  onClick={() => exportPdf(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  Preview PDF
                </button>
                <button
                  type="button"
                  disabled={!days || busy || exporting || invalidRemarks}
                  onClick={() => exportPdf(false)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 text-xs font-semibold disabled:opacity-50 whitespace-nowrap ${
                    days
                      ? 'bg-[#C45E15] text-white hover:bg-[#a94f10]'
                      : 'border border-slate-300 bg-white text-slate-400'
                  }`}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exporting ? 'Generating…' : 'Download PDF'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Report format choice for multi-day periods */}
        {period !== 'DAY' && canExport && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
            <span className="text-xs font-medium text-slate-600">PDF style:</span>
            <div role="group" aria-label="PDF report format" className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              {(['CONSOLIDATED', 'DETAILED'] as DsrReportFormat[]).map((f) => {
                const isConsolidated = f === 'CONSOLIDATED';
                const label = isConsolidated ? 'Summary (Consolidated)' : 'Full Detail (Day-wise)';
                return (
                  <button
                    key={f}
                    type="button"
                    aria-label={isConsolidated ? 'Consolidated DSR' : 'Detailed DSR'}
                    aria-pressed={reportFormat === f}
                    disabled={busy || exporting || !!confirmingDate}
                    onClick={() => {
                      clearPdf();
                      setReportFormat(f);
                    }}
                    className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                      reportFormat === f ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600 hover:text-[#17365D]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {busy && (
          <div className="space-y-1.5">
            <progress aria-label="DSR retrieval progress" className="w-full h-2 accent-[#17365D]" max={dates.length} value={progress} />
            <p className="text-xs text-slate-600 tabular-nums" role="status">
              Loading {progress} of {dates.length} days…
            </p>
          </div>
        )}

        {!canExport && (
          <p className="flex items-center gap-2 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 text-slate-500" aria-hidden="true" />
            View-only mode. PDF export requires Reports Generate permission.
          </p>
        )}

        {!days && !busy && !error && (
          <p className="flex items-center gap-2 text-xs text-slate-500">
            <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
            Click &quot;Load DSR Report&quot; to view saved fuel sales, stock, and download the PDF.
          </p>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error} {days ? '' : 'No incomplete retrieval will be exported.'}</span>
          </div>
        )}
      </section>

      {/* Loaded Report Body */}
      {days && model && (
        <>
          {/* Report reference rates are not a stock adjustment or a regulatory determination. */}
          <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label="Permissible stock loss">
            <h2 className="text-sm font-bold text-[#17365D]">Permissible stock loss</h2>
            <div className="mt-2 flex flex-wrap gap-4 text-sm">{Object.entries(permissibleLossRates).map(([product,rate])=><strong key={product}>{product}: {rate}</strong>)}</div>
            <p className="mt-2 text-xs text-slate-600">{permissibleLossBasisNote}</p>
          </section>
          {canReadFinance&&<ReportFinanceSection finance={finance} unavailable={financeUnavailable}/>}
          {/* Day Coverage Strip */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label="Report coverage">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#17365D]">Data Status</h2>
              <span className="text-xs text-slate-600 tabular-nums">
                {complete} complete · {partial} partial · {none} no entry (of {days.length} days)
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Total days
                </div>
                <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">{days.length}</div>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Complete
                </div>
                <div className="mt-1 text-xl font-bold text-emerald-800 tabular-nums">{complete}</div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-amber-900">
                  <Clock3 className="h-3.5 w-3.5" aria-hidden="true" /> Partial
                </div>
                <div className="mt-1 text-xl font-bold text-amber-900 tabular-nums">{partial}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <FileSearch className="h-3.5 w-3.5" aria-hidden="true" /> No entry
                </div>
                <div className="mt-1 text-xl font-bold text-slate-700 tabular-nums">{none}</div>
              </div>
            </div>

            {complete !== days.length && (
              <p className="flex items-center gap-2 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                Totals below count saved entries only. Missing readings are shown as &quot;Not recorded&quot; (not zero).
              </p>
            )}
          </section>

          {/* Recorded Quantities Totals */}
          {model.rows
            .filter((r) => r.isTotal)
            .map((row) => (
              <section key={row.key} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label={'Recorded quantities ' + row.unit}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#17365D]">Total Fuel Summary ({row.unit})</h2>
                  <span className="text-xs text-slate-500">Saved readings only</span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {([
                    { key: 'gross', label: 'Gross sales' },
                    { key: 'testing', label: 'Pump testing' },
                    { key: 'net', label: 'Net sales' },
                    { key: 'variance', label: 'Stock difference' },
                  ] as const).map(({ key, label }) => {
                    const m = row.measures[key];
                    const valueColor =
                      key === 'variance' && m.value !== null
                        ? m.value < 0
                          ? 'text-red-700'
                          : m.value > 0
                          ? 'text-emerald-700'
                          : 'text-[#17365D]'
                        : 'text-[#17365D]';
                    return (
                      <div key={key} className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                        <div className="text-xs text-slate-600">{label}</div>
                        <div className={`mt-1 font-bold tabular-nums ${m.value === null ? 'text-sm text-slate-400' : 'text-lg ' + valueColor}`}>
                          {prettyQuantity(m.value, key === 'variance')}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {m.fullDays} of {m.totalDays} complete day{m.totalDays === 1 ? '' : 's'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}

          {/* Inline PDF Preview */}
          {pdfUrl && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h2 className="text-sm font-bold text-[#17365D]">PDF Preview</h2>
                <button
                  type="button"
                  onClick={clearPdf}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Close preview
                </button>
              </div>
              <iframe title="DSR PDF preview" src={pdfUrl} className="w-full h-[640px] border-0" />
            </section>
          )}

          {/* Product-Wise Table */}
          {consolidated ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#17365D]">Product-wise Summary</h2>
                <p className="text-xs text-slate-600">Opening is from the first date; closing is from the last date.</p>
              </div>
              {consolidated.rows.length ? (
                <QuantityTable
                  headers={periodProductHeaders}
                  label="Consolidated product quantities"
                  rows={consolidated.rows.map(periodProductCells)}
                  totalIndices={consolidated.rows.flatMap((r, i) => (r.isTotal ? [i] : []))}
                  varianceColumn={9}
                />
              ) : (
                <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-600">
                  No fuel sales recorded in this period.
                </p>
              )}
            </section>
          ) : (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#17365D]">Product-wise Net Sales</h2>
                <p className="text-xs text-slate-600">Saved readings only. Litres and kg are kept separate.</p>
              </div>
              {totals.length ? (
                <QuantityTable
                  headers={['Product', 'Unit', 'Recorded days', 'Complete days', 'Net sales', 'Status']}
                  label="Product-wise net sales"
                  minWidth={680}
                  rows={totals.map((p) => [
                    p.productCode + ' — ' + p.productName,
                    p.unit,
                    p.recordedDays + '/' + p.totalDays,
                    p.completeDays + '/' + p.totalDays,
                    p.recordedNetMilliunits === null ? 'Not recorded' : formatMilliunits(p.recordedNetMilliunits),
                    p.fullyRecorded ? 'Complete' : 'Partial',
                  ])}
                />
              ) : (
                <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-600">
                  No fuel sales recorded in this period.
                </p>
              )}
            </section>
          )}

          {/* CNG Section if present */}
          {days.some((d) => d.cng) && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#17365D]">CNG Sales (in kg)</h2>
                <p className="text-xs text-slate-600">Only finalized CNG shifts are counted in totals.</p>
              </div>
              <QuantityTable
                headers={['Date', 'Shift', 'Supply', 'Status', 'Sales (kg)', 'Amount (₹)']}
                label="CNG sales"
                minWidth={640}
                numericFrom={4}
                rows={days.flatMap((d) =>
                  d.shifts
                    .filter((s) => s.cngOperations)
                    .map((s) => [
                      d.businessDate,
                      String(s.shiftNumber),
                      s.cngOperations!.supplyMode === 'PIPELINE' ? 'Pipeline' : s.cngOperations!.supplyMode === 'CASCADE' ? 'Cascade' : 'Legacy',
                      s.cngOperations!.status === 'COMPLETED' ? 'Done' : 'Pending',
                      s.cngOperations!.netSalesKgMilliunits === null ? 'Not recorded' : formatMilliunits(s.cngOperations!.netSalesKgMilliunits),
                      s.cngOperations!.revenuePaise === null ? 'Not recorded' : formatPaiseToMoney(s.cngOperations!.revenuePaise),
                    ]),
                )}
              />
            </section>
          )}

          {/* Day-Wise Expandable Details */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label="Day-wise DSR records">
            <div>
              <h2 className="text-sm font-bold text-[#17365D]">Day-wise Details</h2>
              <p className="text-xs text-slate-600">Tap any date to see product stock, sales, warnings, or add remarks for the PDF.</p>
            </div>

            <div className="space-y-2">
              {model.dateGroups.map((g) => {
                const d = g.day;
                const wf = getDsrWorkflowStatus(d);
                const noRecordedShift = g.noEntry && d.shiftsCount === 0 && wf.operational === 'NOT_STARTED' && wf.financial === 'NOT_STARTED';
                const opsLabel = dsrStatusLabel(wf.operational);
                const shiftLabel = operationalShiftClosure(d);
                const finLabel = dsrStatusLabel(wf.financial);

                return (
                  <details key={g.label} className="group rounded-lg border border-slate-200 bg-white overflow-hidden" open={days.length === 1 ? true : undefined}>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <Calendar className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#17365D]">
                            {g.count === 1 ? dateLabel(d.businessDate) : `${dateLabel(d.businessDate)} – ${dateLabel(days[g.index + g.count - 1].businessDate)}`}
                          </p>
                          <p className="text-xs text-slate-500">
                            {g.noEntry ? `${g.count} day${g.count === 1 ? '' : 's'} with no entries` : dsrShiftHeader(d, shiftNames)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        {noRecordedShift ? (
                          <span className="text-slate-500">No entry</span>
                        ) : (
                          <span className="text-slate-500">
                            Ops: <strong className={statusTextColor(opsLabel)}>{opsLabel}</strong>
                            {' · '}Shift: <strong className={statusTextColor(shiftLabel)}>{shiftLabel}</strong>
                            {' · '}Finance: <strong className={statusTextColor(finLabel)}>{finLabel}</strong>
                          </span>
                        )}
                        <ChevronDown className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </div>
                    </summary>

                    <div className="border-t border-slate-200 p-4 space-y-3 bg-slate-50/40">
                      {g.noEntry ? (
                        <p className="text-xs text-slate-600">
                          No entries saved for {g.count === 1 ? 'this date' : `these ${g.count} dates`}.
                        </p>
                      ) : (
                        <>
                          <QuantityTable
                            headers={['Product', 'Unit', 'Status', ...dsrProductColumns]}
                            label={'Product quantities ' + d.businessDate}
                            rows={d.byProduct.map((p) => [
                              p.productCode,
                              p.unit,
                              d.independentIncoming?.includedInDailyTotals && d.dailyStockReconciliation?.status === 'PENDING' ? 'PROVISIONAL' : p.status,
                              ...dsrProductValues(p),
                            ])}
                            minWidth={1080}
                            numericFrom={3}
                            varianceColumn={11}
                          />

                          {d.independentIncoming?.includedInDailyTotals && d.dailyStockReconciliation?.status === 'PENDING' && (
                            <p className="text-xs text-amber-900">
                              Reviewed deliveries are included above. Book closing and gain/loss stay provisional until daily stock check is closed.
                            </p>
                          )}

                          {d.dailyStockReconciliation?.status === 'CALCULATED' && (
                            <p className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                              Daily stock calculated ({d.dailyStockReconciliation.basis.replaceAll('_', ' ').toLowerCase()}).
                            </p>
                          )}

                          {d.dailyStockReconciliation?.status === 'PENDING' && d.dailyStockReconciliation.canConfirmNoDelivery && canConfirmNoDelivery && (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 space-y-2.5">
                              <div>
                                <p className="text-xs font-bold text-amber-950">No tanker delivery received on {dateLabel(d.businessDate)}?</p>
                                <p className="text-xs text-amber-900">Check your delivery register first, then write a short note and confirm to calculate daily stock.</p>
                              </div>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  aria-label={'Register reference for ' + d.businessDate}
                                  className={inputCls}
                                  value={noDeliveryReason[d.businessDate] || ''}
                                  maxLength={500}
                                  placeholder="e.g. Checked register, no tanker arrived (min 10 chars)"
                                  onChange={(e) => setNoDeliveryReason((prev) => ({ ...prev, [d.businessDate]: e.target.value }))}
                                />
                                <button
                                  type="button"
                                  disabled={busy || exporting || !!confirmingDate || (noDeliveryReason[d.businessDate] || '').trim().length < 10}
                                  onClick={() => requestConfirmNoDelivery(d.businessDate)}
                                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50 whitespace-nowrap"
                                >
                                  {confirmingDate === d.businessDate ? 'Confirming…' : 'Confirm No Delivery'}
                                </button>
                              </div>
                            </div>
                          )}

                          {d.missingFields.length > 0 && (
                            <details className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-900">
                              <summary className="cursor-pointer text-xs font-semibold">
                                Pending items ({d.missingFields.length})
                              </summary>
                              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                                {d.missingFields.map((m, i) => (
                                  <li key={i}>{m}</li>
                                ))}
                              </ul>
                            </details>
                          )}

                          {canExport && (
                            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5">
                              <label className="block space-y-1 text-xs font-semibold text-[#17365D]">
                                <span>Remark for PDF (optional)</span>
                                <textarea
                                  aria-label={'Operator remarks for ' + d.businessDate}
                                  className={inputCls}
                                  rows={2}
                                  maxLength={DSR_REMARK_MAX_LENGTH}
                                  disabled={busy || exporting || !!confirmingDate}
                                  value={operatorRemarks[d.businessDate] ?? ''}
                                  onChange={(e) => {
                                    const value = e.target.value;
                                    clearPdf();
                                    setOperatorRemarks((prev) => ({ ...prev, [d.businessDate]: value }));
                                  }}
                                  placeholder="Optional note explaining any stock difference (prints on PDF only)"
                                />
                              </label>
                              <div className="flex justify-between text-xs text-slate-500">
                                <span>English only · Prints on PDF (not saved to shift)</span>
                                <span className="tabular-nums">{(operatorRemarks[d.businessDate] ?? '').length}/{DSR_REMARK_MAX_LENGTH}</span>
                              </div>
                              {dsrRemarkError(operatorRemarks[d.businessDate] ?? '') && (
                                <p role="alert" className="text-xs font-medium text-red-700">
                                  {dsrRemarkError(operatorRemarks[d.businessDate] ?? '')}
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          </section>

          {/* Independent Incoming Fuel & Provisional Gain/Loss */}
          {days.some((d) => d.independentIncoming) && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#17365D]">Fuel Deliveries (Dec 2026+ Register)</h2>
                <p className="text-xs text-slate-600">Reviewed deliveries by actual receipt date (for reference — do not add twice).</p>
              </div>
              <QuantityTable
                label="Independent incoming fuel"
                minWidth={500}
                headers={['Receipt date', 'Product', 'Received (L)']}
                rows={days.flatMap((d) =>
                  d.independentIncoming?.status === 'AVAILABLE'
                    ? d.independentIncoming.byProduct.length
                      ? d.independentIncoming.byProduct.map((p) => [d.businessDate, p.productName, formatMilliunits(p.quantityMilliunits)])
                      : [[d.businessDate, 'No reviewed deliveries', '0.000']]
                    : [[d.businessDate, 'Data unavailable', 'Not recorded']],
                )}
              />
            </section>
          )}

          {provisionalIndependentDsrRows(days).length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#17365D]">Preview Stock Gain / Loss</h2>
                <p className="text-xs text-slate-600">Read-only estimate including reviewed deliveries. Missing readings are skipped.</p>
              </div>
              <QuantityTable
                label="Provisional combined DSR"
                headers={['Date', 'Product', 'Independent (L)', 'Combined receipts (L)', 'Book close (L)', 'Gain / loss (L)', 'Evidence']}
                rows={provisionalIndependentDsrRows(days)}
                varianceColumn={5}
              />
            </section>
          )}

          <p className="flex items-center gap-2 px-1 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            Loaded {formatDsrIst(retrievedAt)} · Read-only report from currently saved data. No data is written.
          </p>
        </>
      )}

      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={!!confirmingDate}
        onClose={() => {
          if (!confirmingDate) setConfirmConfig(null);
        }}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm font-medium text-emerald-900 shadow-lg"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} aria-label="Close message" className="ml-1 rounded p-0.5 text-slate-400 hover:bg-slate-100">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export const DsrReportsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const { activeOutletId, activeOutlet, accessibleOutlets, setActiveOutletId } = useActiveOutlet();
  const { selection, navigate } = useShiftWorkbench();

  const [mode, setMode] = useState<DsrPeriod>('DAY');
  const [anchor, setAnchor] = useState(() => selection?.businessDate || today());
  const [month, setMonth] = useState(getLocalMonthInputValue);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);

  let dates: string[] = [];
  let validation = '';
  try {
    dates = dsrDates(mode, anchor, month, from, to, today());
  } catch (e) {
    validation = e instanceof Error ? e.message : 'Invalid dates.';
  }

  const canRead = hasPermission(PERMISSIONS.REPORTS_READ) && hasPermission(PERMISSIONS.SHIFTS_READ);
  if (!canRead) {
    return (
      <div className="mx-auto max-w-xl my-12 rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
        DSR Reports requires Reports Read and Shifts Read permissions.
      </div>
    );
  }

  return (
    <div className="max-w-[1400px] mx-auto space-y-4 pb-14">
      {/* Compact Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#17365D]">
            <FileText className="h-6 w-6 text-[#C45E15]" aria-hidden="true" />
            <span>DSR Reports</span>
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Daily, weekly, or monthly sales &amp; stock report — view on screen or download PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('daily-ops')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Shift &amp; Readings
          </button>
          <button
            type="button"
            onClick={() => navigate('date-progress')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
          >
            <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Date Progress
          </button>
          {hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ) && (
            <button
              type="button"
              onClick={() => navigate('independent-fuel-receipts')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 whitespace-nowrap"
            >
              <Truck className="h-3.5 w-3.5" aria-hidden="true" />
              Fuel Deliveries
            </button>
          )}
        </div>
      </header>

      {/* Simple Picker Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4" aria-label="Report selection">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Segmented period tabs */}
          <div role="group" aria-label="Report period" className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1 gap-1">
            {periodChoices.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-label={labels[id]}
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === id ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600 hover:text-[#17365D]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          {/* 1-tap quick date shortcuts */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Quick pick:</span>
            <button
              type="button"
              onClick={() => { setMode('DAY'); setAnchor(today()); }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => { setMode('DAY'); setAnchor(shiftDateByDays(today(), -1)); }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => { setMode('WEEK'); setAnchor(today()); }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => { setMode('MONTH'); setMonth(getLocalMonthInputValue()); }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
            >
              This Month
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="block space-y-1 text-xs font-semibold text-slate-700 min-w-0">
            <span>Pump / Outlet</span>
            <select
              className={inputCls}
              value={activeOutletId || ''}
              onChange={(e) => setActiveOutletId(e.target.value)}
            >
              <option value="" disabled>Select outlet</option>
              {accessibleOutlets.map((o) => (
                <option key={o.id} value={o.id}>{o.name} ({o.roCode})</option>
              ))}
            </select>
          </label>

          {(mode === 'DAY' || mode === 'WEEK') && (
            <label className="block space-y-1 text-xs font-semibold text-slate-700 min-w-0">
              <span>{mode === 'DAY' ? 'Date' : 'Any date in week (Mon–Sun)'}</span>
              <input type="date" max={today()} className={inputCls} value={anchor} onChange={(e) => setAnchor(e.target.value)} />
            </label>
          )}

          {mode === 'MONTH' && (
            <label className="block space-y-1 text-xs font-semibold text-slate-700 min-w-0">
              <span>Month</span>
              <input type="month" max={today().slice(0, 7)} className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          )}

          {mode === 'CUSTOM' && (
            <>
              <label className="block space-y-1 text-xs font-semibold text-slate-700 min-w-0">
                <span>From date</span>
                <input type="date" max={today()} className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700 min-w-0">
                <span>To date</span>
                <input type="date" max={today()} className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </>
          )}
        </div>

        {validation && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {validation}
          </p>
        )}
      </section>

      {activeOutlet && dates.length > 0 && !validation ? (
        <RetrievedReport
          key={activeOutlet.id + ':' + mode + ':' + dates.join(',')}
          outletId={activeOutlet.id}
          outletName={activeOutlet.name}
          roCode={activeOutlet.roCode}
          dates={dates}
          period={mode}
          canExport={hasPermission(PERMISSIONS.REPORTS_GENERATE)}
          generatedBy={userCtx?.user.name || 'Authorized user'}
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          Pick a pump and a valid date range above.
        </div>
      )}
    </div>
  );
};

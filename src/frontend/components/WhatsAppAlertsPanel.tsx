import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, ShieldCheck, RefreshCw, Copy, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { apiFetch } from '../services/api';
import { OpenBspPilotPanel } from './OpenBspPilotPanel';
import { PERMISSIONS } from '../../shared/constants';
import type { CocoComplianceMergedItem } from '../../shared/cocoComplianceUtils';
import type { DailyFuelSummary } from '../../shared/types';
import {
  ALERT_LABELS, COMPLIANCE_ACTIONS, OPERATIONS_ACTIONS, OPERATIONS_KINDS, OPERATIONS_LABELS,
  alertAudience, buildOperationalAlertPreview, buildWhatsAppPreview, complianceDeadlineStats,
  compliancePriority, emptyAlertCounts, emptyOperationsCounts, formatDueTiming,
  formatExpandedWhatsAppDraft, isWhatsAppBusinessDate, operationsPriority, previousBusinessDate, todayInIST,
  type AlertKind, type AlertPriority, type OperationsCounts,
} from '../../shared/whatsappAlertPreview';

const OFFICER_ROLES = ['ADMIN', 'STATE_OFFICE', 'DIVISIONAL_OFFICE', 'DIVISIONAL_HEAD', 'DIVISIONAL_MANAGER', 'BUSINESS_MANAGER', 'FIELD_OFFICER'];
const BATCH_SIZE = 10;
type Result = {
  id: string; name: string; roCode: string;
  data: ReturnType<typeof buildWhatsAppPreview> | null;
  operations: OperationsCounts | null;
};
type PreviewState = { key: string; busy: boolean; results: Result[] };
const kinds = Object.keys(ALERT_LABELS) as AlertKind[];
const rank: Record<AlertPriority, number> = { Urgent: 0, Attention: 1, Planned: 2, 'Data review': 3 };
const colors: Record<AlertPriority, string> = {
  Urgent: 'bg-rose-50 text-rose-800', Attention: 'bg-amber-50 text-amber-800',
  Planned: 'bg-blue-50 text-[#17365D]', 'Data review': 'bg-slate-100 text-slate-700',
};
const card = 'rounded-xl border border-[#E2E8F0] bg-white p-4';
const metricCard = 'rounded-xl border border-slate-200 bg-white p-3';
const hasAction = (r: Result) => kinds.some(k => k !== 'review' && (r.data?.counts[k] ?? 0) > 0) ||
  OPERATIONS_KINDS.some(k => k !== 'financeUnknown' && (r.operations?.[k] ?? 0) > 0);

function Priority({ value }: { value: AlertPriority }) {
  return <span className={'inline-block rounded-full px-2 py-1 text-xs font-semibold ' + colors[value]}>{value}</span>;
}

export function WhatsAppAlertsPanel() {
  const { userCtx, hasPermission } = useAuth();
  const { activeOutletId, accessibleOutlets, loading, outletLoadError, setActiveOutletId, refreshAccessibleOutlets } = useActiveOutlet();
  const [mode, setMode] = useState<'outlet' | 'summary'>('outlet');
  const [page, setPage] = useState(0);
  const [includeOperations, setIncludeOperations] = useState(true);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [copied, setCopied] = useState(false);
  const requestId = useRef(0);
  const reportDate = todayInIST();
  const yesterday = previousBusinessDate(reportDate);
  const [businessDate, setBusinessDate] = useState(() => previousBusinessDate(todayInIST()));
  const validBusinessDate = isWhatsAppBusinessDate(businessDate, reportDate);
  const canSummarise = Boolean(userCtx && (userCtx.isGlobalAdmin || (userCtx.primaryScope !== 'OUTLET' && userCtx.roles.some(role => OFFICER_ROLES.includes(role)))));
  const summary = canSummarise && mode === 'summary';
  const canRead = Boolean(userCtx && hasPermission(PERMISSIONS.DOCUMENTS_READ));
  const canReadOperations = Boolean(userCtx && hasPermission(PERMISSIONS.SHIFTS_READ));
  const canReadFinance = Boolean(userCtx && hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ));
  const operationsEnabled = includeOperations && canReadOperations;
  const audience = alertAudience(userCtx?.roles ?? [], summary, Boolean(userCtx?.isGlobalAdmin));
  const outlets = accessibleOutlets.filter(o => o.status === 'ACTIVE' && !o.isArchived && o.lifecycleStatus !== 'ARCHIVED').sort((a,b) => a.roCode.localeCompare(b.roCode));
  const maxPage = Math.max(0, Math.ceil(outlets.length / BATCH_SIZE) - 1);
  const currentPage = Math.min(page, maxPage);
  const selection = summary ? outlets.slice(currentPage * BATCH_SIZE, (currentPage + 1) * BATCH_SIZE) : outlets.filter(o => o.id === activeOutletId);
  const key = JSON.stringify([userCtx?.user.id, userCtx?.roles, userCtx?.permissions, userCtx?.scopes, reportDate, businessDate, summary, operationsEnabled, canReadFinance, selection.map(o => o.id), outlets.map(o => o.id)]);
  const state = preview?.key === key ? preview : null;
  const invalidate = () => { requestId.current++; setPreview(null); setCopied(false); };
  const chooseDate = (date: string) => { invalidate(); setBusinessDate(date); };
  // A scope or date switch or navigation cancels the remaining preview pipeline.
  useEffect(() => () => { requestId.current++; }, [key]);

  async function generate() {
    if (!canRead || loading || outletLoadError || !selection.length || (operationsEnabled && !validBusinessDate)) return;
    const id = ++requestId.current;
    setPreview({ key, busy: true, results: [] });
    const results: Result[] = [];
    // Read-only requests with at most three concurrent outlet pipelines.
    for (let i = 0; i < selection.length; i += 3) {
      if (requestId.current !== id) return;
      const batch = await Promise.all(selection.slice(i, i + 3).map(async outlet => {
        const result: Result = { id: outlet.id, name: outlet.name, roCode: outlet.roCode, data: null, operations: null };
        try {
          const res = await apiFetch<{ outlet: { id: string }; reportDate: string; items: CocoComplianceMergedItem[] }>(
            '/api/v1/documents/compliance/register?outletId=' + encodeURIComponent(outlet.id) + '&reportDate=' + encodeURIComponent(reportDate),
            { cache: 'no-store' }
          );
          if (res.success && res.data?.outlet.id === outlet.id && res.data.reportDate === reportDate && Array.isArray(res.data.items) && res.data.items.length)
            result.data = buildWhatsAppPreview(outlet.id, res.data.items, reportDate);
        } catch { /* Unavailable is not zero. */ }
        if (operationsEnabled && requestId.current === id) {
          try {
            const res = await apiFetch<DailyFuelSummary>('/api/v1/outlets/' + encodeURIComponent(outlet.id) + '/fuel/daily-summary?businessDate=' + encodeURIComponent(businessDate), { cache: 'no-store' });
            if (res.success && res.data) result.operations = buildOperationalAlertPreview(res.data, outlet.id, businessDate, canReadFinance);
          } catch { /* Unknown data is clearly labelled and prevents a complete message draft. */ }
        }
        return result;
      }));
      results.push(...batch);
    }
    if (requestId.current === id) setPreview({ key, busy: false, results });
  }

  if (!canRead) return null;
  const loaded = state?.results.filter(r => r.data !== null) ?? [];
  const opsLoaded = state?.results.filter(r => r.operations !== null) ?? [];
  const complete = !!state && !state.busy && selection.length > 0 && loaded.length === selection.length && (!operationsEnabled || opsLoaded.length === selection.length);
  const counts = emptyAlertCounts(), operations = emptyOperationsCounts();
  const rows = loaded.flatMap(r => r.data?.rows ?? []);
  for (const result of loaded) for (const kind of kinds) counts[kind] += result.data?.counts[kind] ?? 0;
  for (const result of opsLoaded) for (const kind of OPERATIONS_KINDS) operations[kind] += result.operations?.[kind] ?? 0;
  const stats = complianceDeadlineStats(rows, reportDate);
  const affectedOutlets = state?.results.filter(hasAction).length ?? 0;
  const opsKinds = OPERATIONS_KINDS.filter(k => canReadFinance || !k.startsWith('finance'));
  const urgentOps = opsKinds.filter(k => operationsPriority(k) === 'Urgent' && operations[k] > 0).length;
  const priorityRows = (r: Result) => [...(r.data?.rows ?? [])].sort((a,b) => rank[compliancePriority(a, reportDate)] - rank[compliancePriority(b, reportDate)] || (a.dueDate ?? '9999-99-99').localeCompare(b.dueDate ?? '9999-99-99'));

  return (
    <section className="space-y-4" aria-label="WhatsApp alert preview">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap gap-4 items-center justify-between">
        <div className="flex gap-3 items-start">
          <div className="rounded-lg bg-[#EFF6FF] p-2.5 text-[#17365D] shrink-0"><MessageCircle className="h-5 w-5" /></div>
          <div><h1 className="text-xl font-bold text-[#17365D]">WhatsApp Alerts</h1><p className="mt-0.5 text-sm text-slate-600">Actionable compliance and operational exception briefs for your authorised hierarchy.</p></div>
        </div>
        <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">Preview & pilot</span>
      </div>
      <div className="flex gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-[#17365D]">
        <ShieldCheck className="h-5 w-5 shrink-0" /><p>Generating a preview does not send messages or change records. Drafts contain controlled labels, dates and counts only; custom notes, personal data and financial amounts remain in the portal.</p>
      </div>
      <div className={card + ' space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Preview scope · Compliance as of {reportDate} IST</div>
            <p className="mt-1 text-sm font-semibold text-[#17365D]">{summary ? audience + ' · assigned active outlets' : selection[0] ? selection[0].roCode + ' · ' + selection[0].name : 'No active outlet selected'}</p>
            {summary && <p className="mt-1 text-xs text-slate-500">Batch {currentPage + 1} of {maxPage + 1} · {selection.length} of {outlets.length} authorised outlets in this preview</p>}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {canSummarise && <select aria-label="Alert scope" value={mode} onChange={e => { invalidate(); setPage(0); setMode(e.target.value === 'summary' ? 'summary' : 'outlet'); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="outlet">Selected outlet</option><option value="summary">Assigned outlets (batch)</option>
            </select>}
            {summary && <><button type="button" disabled={currentPage === 0} onClick={() => { invalidate(); setPage(currentPage - 1); }} className="rounded-lg border p-2 text-xs disabled:opacity-40">Previous</button><button type="button" disabled={currentPage >= maxPage} onClick={() => { invalidate(); setPage(currentPage + 1); }} className="rounded-lg border p-2 text-xs disabled:opacity-40">Next</button></>}
            <button type="button" disabled={loading || !!outletLoadError || !selection.length || (operationsEnabled && !validBusinessDate) || !!state?.busy} onClick={generate} className="inline-flex items-center gap-2 rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><RefreshCw className={'h-4 w-4 ' + (state?.busy ? 'animate-spin' : '')}/>{state?.busy ? 'Generating…' : 'Generate preview'}</button>
          </div>
        </div>
        {!summary && <label className="block max-w-lg text-sm font-semibold text-[#17365D]">
          Retail outlet
          <select aria-label="WhatsApp retail outlet" value={selection[0]?.id ?? ''} disabled={loading || !!outletLoadError || !outlets.length} onChange={e => { if (outlets.some(o => o.id === e.target.value)) { invalidate(); setActiveOutletId(e.target.value); } }} className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
            {!selection[0] && <option value="">Select an authorised outlet</option>}
            {outlets.map(o => <option key={o.id} value={o.id}>{o.name} · {o.roCode}</option>)}
          </select>
        </label>}
        <div className="border-t border-slate-100 pt-3 text-sm">
          <label className="flex flex-wrap items-center gap-2 font-medium text-[#17365D]">
            <input type="checkbox" checked={operationsEnabled} disabled={!canReadOperations} onChange={e => { invalidate(); setIncludeOperations(e.target.checked); }} />
            Include DSR, shift and stock exceptions
          </label>
          <p className="mt-1 text-xs text-slate-500">{!canReadOperations ? 'Operational read permission required.' : canReadFinance ? 'Includes recorded financial reconciliation status; no amounts.' : 'Finance details excluded by your permissions.'}</p>
          {operationsEnabled && <div className="mt-3 space-y-2">
            <label htmlFor="whatsapp-business-date" className="block text-sm font-semibold text-[#17365D]">Operational business date (IST)</label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button type="button" aria-pressed={businessDate === yesterday} onClick={() => chooseDate(yesterday)} className={'rounded-md px-3 py-2 text-sm font-semibold ' + (businessDate === yesterday ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600')}>Yesterday</button>
                <button type="button" aria-pressed={businessDate === reportDate} onClick={() => chooseDate(reportDate)} className={'rounded-md px-3 py-2 text-sm font-semibold ' + (businessDate === reportDate ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600')}>Today</button>
              </div>
              <input id="whatsapp-business-date" type="date" value={businessDate} max={reportDate} aria-invalid={!validBusinessDate} onChange={e => chooseDate(e.target.value)} className="min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D]" />
            </div>
            {!validBusinessDate ? <p role="alert" className="text-xs text-rose-700">Select a valid date up to today (IST).</p> : businessDate === reportDate ? <p className="text-xs text-amber-800">Today's operations are provisional. Pending work is not necessarily late.</p> : <p className="text-xs text-slate-500">Saved operational records for {businessDate}. Compliance remains as of today; it is not a historical snapshot.</p>}
          </div>}
        </div>
      </div>
      {userCtx?.isGlobalAdmin && userCtx.isGlobalScope && !summary && !loading && !outletLoadError && selection[0] && <OpenBspPilotPanel key={userCtx.user.id + ':' + selection[0].id} outletId={selection[0].id} />}
      {(loading || outletLoadError) && <p role="status" className="text-sm text-slate-600">{loading ? 'Loading authorised outlets…' : 'Outlet access unavailable.'}</p>}
      {outletLoadError && <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => void refreshAccessibleOutlets()}>Retry outlet list</button>}
      {!loading && !outletLoadError && !selection.length && <p className="text-sm text-slate-600">Choose an active, authorised outlet to continue.</p>}
      {!loading && !outletLoadError && state?.busy && <p role="status" className="text-sm text-slate-600">Reading current compliance and selected operational evidence…</p>}
      {!loading && !outletLoadError && state && !state.busy && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className={metricCard}><p className="text-xs font-semibold text-slate-500">Compliance coverage</p><p className="mt-1 text-xl font-bold text-[#17365D]">{loaded.length}/{selection.length}</p></div>
          <div className={metricCard}><p className="text-xs font-semibold text-slate-500">Operations coverage</p><p className="mt-1 text-xl font-bold text-[#17365D]">{operationsEnabled ? opsLoaded.length + '/' + selection.length : 'Not selected'}</p></div>
          <div className={metricCard}><p className="text-xs font-semibold text-slate-500">Outlets with actions</p><p className="mt-1 text-xl font-bold text-[#17365D]">{loaded.length || opsLoaded.length ? affectedOutlets : 'Unavailable'}</p></div>
          <div className={metricCard}><p className="text-xs font-semibold text-slate-500">Urgent compliance items</p><p className="mt-1 text-xl font-bold text-rose-700">{loaded.length ? stats.urgent : 'Unavailable'}</p></div>
        </div>
        {!complete && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Incomplete preview. Unavailable records are not treated as clear compliance or completed operations. No complete message draft is generated.</div>}
        {loaded.length > 0 && <div className={card + ' space-y-3'}>
          <h3 className="font-bold text-[#17365D]">Compliance, payments & approvals</h3>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {kinds.map(k => <div key={k} className={metricCard}><div className="text-xs font-semibold text-slate-500">{ALERT_LABELS[k]}</div><div className={'mt-1 text-2xl font-bold ' + (k === 'expired' || k === 'paymentOverdue' ? 'text-rose-700' : 'text-[#17365D]')}>{counts[k]}</div></div>)}
            <div className={metricCard}><div className="text-xs font-semibold text-slate-500">Upcoming deadlines</div><p className="text-sm mt-2 font-semibold">Today: {stats.dueToday} · Next 7 days: {stats.dueWithin7}</p></div>
          </div>
        </div>}
        {operationsEnabled && opsLoaded.length > 0 && <div className={card + ' space-y-3'}>
          <h3 className="font-bold text-[#17365D]">Daily Operations · {businessDate}</h3>
          <p className="text-xs text-slate-500">{businessDate === reportDate ? 'Today’s progress is provisional; pending work is not necessarily late. ' : ''}Recorded exceptions only. No-entry days may be scheduled non-operating days; no missing financial evidence is treated as zero. {urgentOps} urgent exception types in the loaded scope.</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {opsKinds.map(k => <div key={k} className={metricCard}><div className="text-xs font-medium text-slate-500">{OPERATIONS_LABELS[k]}</div><div className={'mt-1 text-xl font-bold ' + (operationsPriority(k)==='Urgent' && operations[k] ? 'text-rose-700' : 'text-[#17365D]')}>{operations[k]}</div></div>)}
          </div>
        </div>}
        <div className={card + ' space-y-3'}>
          <h3 className="font-bold text-[#17365D]">{summary ? 'Outlet action queue · this batch only' : 'Prioritised action list'}</h3>
          {state.results.map(r => (
            <details key={r.id} className="rounded-lg border border-slate-200 p-3" open={!summary}>
              <summary className="cursor-pointer text-sm font-semibold text-[#17365D]">{r.roCode} · {r.name} {!r.data || (operationsEnabled && !r.operations) ? ' · Incomplete coverage' : hasAction(r) ? ' · Action items' : ' · No matching reminders'}</summary>
              {!r.data && <p className="my-2 text-sm text-amber-800">Compliance register unavailable or empty.</p>}
              {priorityRows(r).map(item => <div key={item.categoryCode + ':' + item.kind} className="mt-3 flex flex-wrap items-start gap-2 border-t border-slate-100 pt-3 text-sm">
                <Priority value={compliancePriority(item, reportDate)} />
                <div className="min-w-0 flex-1"><p className="font-medium text-[#17365D] break-words">{item.categoryName} · {ALERT_LABELS[item.kind]}</p>
                  {item.dueDate && <p className="text-xs text-slate-600">{item.dueDate} · {formatDueTiming(item.dueDate, reportDate)}</p>}
                  <p className="mt-1 text-xs text-slate-600">{COMPLIANCE_ACTIONS[item.kind]}</p></div>
              </div>)}
              {operationsEnabled && !r.operations && <p className="my-2 text-sm text-amber-800">Operations summary unavailable.</p>}
              {r.operations && opsKinds.filter(k => (r.operations?.[k] ?? 0)>0).sort((a,b) => rank[operationsPriority(a)] - rank[operationsPriority(b)]).map(k =>
                <div key={k} className="mt-3 flex flex-wrap items-start gap-2 border-t border-slate-100 pt-3 text-sm"><Priority value={operationsPriority(k)} /><div className="min-w-0 flex-1"><p className="font-medium text-[#17365D]">{OPERATIONS_LABELS[k]}: {r.operations?.[k]}</p><p className="mt-1 text-xs text-slate-600">{OPERATIONS_ACTIONS[k]}</p></div></div>)}
            </details>
          ))}
        </div>
        {complete && affectedOutlets > 0 && (() => {
          const draftText = formatExpandedWhatsAppDraft({ reportDate, businessDate, audience, outlets: selection.length, affectedOutlets, counts, rows, operations: operationsEnabled ? operations : null });
          const handleCopy = async () => {
            try {
              await navigator.clipboard.writeText(draftText);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2500);
            } catch { /* Clipboard permission blocked — user can still select text manually. */ }
          };
          return (
            <div className={card}>
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="font-semibold text-[#17365D]">Example {summary ? audience + ' exception brief' : 'outlet action brief'}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Copyable draft only. Sending uses the separate, approved OpenBSP template and recipient.</p>
                </div>
                <button type="button" onClick={() => void handleCopy()} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#17365D] hover:bg-slate-50 cursor-pointer">
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Draft'}
                </button>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm whitespace-pre-line text-slate-800">{draftText}</div>
            </div>
          );
        })()}
        {complete && affectedOutlets === 0 && <p className="text-sm text-slate-600">No matching actionable reminders in the loaded scope. Review any incomplete or unavailable evidence separately.</p>}
      </>}
    </section>
  );
}

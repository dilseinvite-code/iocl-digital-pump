import React, { useRef, useState } from 'react';
import { MessageCircle, ShieldCheck, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import type { CocoComplianceMergedItem } from '../../shared/cocoComplianceUtils';
import {
  ALERT_LABELS, buildWhatsAppPreview, emptyAlertCounts, formatWhatsAppDraft, todayInIST,
  type AlertCounts, type AlertKind,
} from '../../shared/whatsappAlertPreview';

const OFFICER_ROLES = ['ADMIN', 'STATE_OFFICE', 'DIVISIONAL_OFFICE', 'DIVISIONAL_HEAD', 'DIVISIONAL_MANAGER', 'BUSINESS_MANAGER', 'FIELD_OFFICER'];
const BATCH_SIZE = 10;
type Result = { id: string; name: string; roCode: string; data: ReturnType<typeof buildWhatsAppPreview> | null };
type PreviewState = { key: string; busy: boolean; results: Result[] };
const kinds = Object.keys(ALERT_LABELS) as AlertKind[];

export function WhatsAppAlertsPanel() {
  const { userCtx, hasPermission } = useAuth();
  const { activeOutletId, accessibleOutlets, loading, outletLoadError } = useActiveOutlet();
  const [mode, setMode] = useState<'outlet' | 'summary'>('outlet');
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const requestId = useRef(0);
  const reportDate = todayInIST();
  const canSummarise = Boolean(userCtx && (userCtx.isGlobalAdmin || (userCtx.primaryScope !== 'OUTLET' && userCtx.roles.some(role => OFFICER_ROLES.includes(role)))));
  const summary = canSummarise && mode === 'summary';
  const outlets = accessibleOutlets.filter(o => o.status === 'ACTIVE' && !o.isArchived && o.lifecycleStatus !== 'ARCHIVED').sort((a,b) => a.roCode.localeCompare(b.roCode));
  const maxPage = Math.max(0, Math.ceil(outlets.length / BATCH_SIZE) - 1);
  const currentPage = Math.min(page, maxPage);
  const selection = summary ? outlets.slice(currentPage * BATCH_SIZE, (currentPage + 1) * BATCH_SIZE) : outlets.filter(o => o.id === activeOutletId);
  const key = JSON.stringify([userCtx?.user.id, userCtx?.roles, userCtx?.scopes, reportDate, summary, selection.map(o => o.id), outlets.map(o => o.id)]);
  const state = preview?.key === key ? preview : null;
  const invalidate = () => { requestId.current++; setPreview(null); };
  const canRead = Boolean(userCtx && hasPermission(PERMISSIONS.DOCUMENTS_READ));

  async function generate() {
    if (!canRead || loading || outletLoadError || !selection.length) return;
    const id = ++requestId.current;
    setPreview({ key, busy: true, results: [] });
    const results: Result[] = [];
    // Small, sequential batches avoid overloading existing reporting endpoints.
    for (let i = 0; i < selection.length; i += 3) {
      if (requestId.current !== id) return;
      const batch = await Promise.all(selection.slice(i, i + 3).map(async outlet => {
        const base = { id: outlet.id, name: outlet.name, roCode: outlet.roCode };
        try {
          const res = await apiFetch<{ outlet: { id: string }; reportDate: string; items: CocoComplianceMergedItem[] }>(
            '/api/v1/documents/compliance/register?outletId=' + encodeURIComponent(outlet.id) + '&reportDate=' + encodeURIComponent(reportDate),
            { cache: 'no-store' }
          );
          if (!res.success || res.data?.outlet.id !== outlet.id || res.data.reportDate !== reportDate || !Array.isArray(res.data.items) || !res.data.items.length) return { ...base, data: null };
          return { ...base, data: buildWhatsAppPreview(outlet.id, res.data.items, reportDate) };
        } catch {
          return { ...base, data: null };
        }
      }));
      results.push(...batch);
    }
    if (requestId.current === id) setPreview({ key, busy: false, results });
  }

  if (!canRead) return null;
  const loaded = state?.results.filter(r => r.data !== null) ?? [];
  const complete = !!state && !state.busy && loaded.length === selection.length && selection.length > 0;
  const counts = emptyAlertCounts();
  for (const result of loaded) {
    for (const kind of kinds) counts[kind] += result.data?.counts[kind] ?? 0;
  }
  const actionable = kinds.filter(k => k !== 'review').some(k => counts[k] > 0);
  const card = 'rounded-xl border border-[#E2E8F0] bg-white p-4';
  return (
    <section className="space-y-4" aria-label="WhatsApp alert preview">
      <div className="rounded-2xl bg-[#17365D] p-5 text-white flex flex-wrap gap-4 items-start justify-between">
        <div className="flex gap-3">
          <div className="rounded-xl bg-white/10 p-3 self-start"><MessageCircle className="h-6 w-6" /></div>
          <div><h2 className="text-xl font-bold">WhatsApp Alerts</h2><p className="mt-1 text-sm text-slate-200">Preview compliance, payment and approval reminders from existing records.</p></div>
        </div>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Draft only · Not connected</span>
      </div>
      <div className="flex gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-[#17365D]">
        <ShieldCheck className="h-5 w-5 shrink-0" /><p>No messages are sent. The preview does not access recipient phone numbers, change records or create payment approvals. Data review items are excluded from draft messages.</p>
      </div>
      <div className={card + ' flex flex-wrap items-center justify-between gap-3'}>
        <div><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Preview scope · {reportDate} IST</div>
          <p className="mt-1 text-sm font-semibold text-[#17365D]">{summary ? 'Assigned active outlets' : selection[0] ? selection[0].roCode + ' · ' + selection[0].name : 'No active outlet selected'}</p>
          {summary && <p className="mt-1 text-xs text-slate-500">Batch {currentPage + 1} of {maxPage + 1} · {selection.length} of {outlets.length} authorised outlets in this preview</p>}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {canSummarise && <select aria-label="Alert scope" value={mode} onChange={e => { invalidate(); setPage(0); setMode(e.target.value === 'summary' ? 'summary' : 'outlet'); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="outlet">Selected outlet</option><option value="summary">Assigned outlets (batch)</option>
          </select>}
          {summary && <><button type="button" disabled={currentPage === 0} onClick={() => { invalidate(); setPage(currentPage - 1); }} className="rounded-lg border p-2 text-xs disabled:opacity-40">Previous</button><button type="button" disabled={currentPage >= maxPage} onClick={() => { invalidate(); setPage(currentPage + 1); }} className="rounded-lg border p-2 text-xs disabled:opacity-40">Next</button></>}
          <button type="button" disabled={loading || !!outletLoadError || !selection.length || !!state?.busy} onClick={generate} className="inline-flex items-center gap-2 rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><RefreshCw className={'h-4 w-4 ' + (state?.busy ? 'animate-spin' : '')}/>{state?.busy ? 'Generating…' : 'Generate preview'}</button>
        </div>
      </div>
      {(loading || outletLoadError) && <p role="status" className="text-sm text-slate-600">{loading ? 'Loading authorised outlets…' : 'Outlet access unavailable. Retry after refreshing the outlet list.'}</p>}
      {!loading && !outletLoadError && !selection.length && <p className="text-sm text-slate-600">Choose an active, authorised outlet to continue.</p>}
      {!loading && !outletLoadError && state?.busy && <p role="status" className="text-sm text-slate-600">Reading current compliance records…</p>}
      {!loading && !outletLoadError && state && !state.busy && <>
        {!complete && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Incomplete preview. {loaded.length} of {selection.length} outlets loaded. Unavailable data is never treated as clear compliance; no message draft is generated.</div>}
        {loaded.length > 0 && <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {kinds.map(k => <div key={k} className={card}><div className="text-xs font-semibold text-slate-500">{ALERT_LABELS[k]}</div><div className={'mt-1 text-2xl font-bold ' + (k === 'expired' || k === 'paymentOverdue' ? 'text-rose-700' : 'text-[#17365D]')}>{counts[k]}</div></div>)}
        </div>}
        {summary ? <div className={card + ' overflow-x-auto'}>
          <h3 className="mb-3 font-semibold text-[#17365D]">Outlet status · this batch only</h3>
          <table className="w-full text-left text-xs"><thead className="border-b text-slate-500"><tr><th className="p-2">Outlet</th>{kinds.map(k => <th key={k} className="p-2">{ALERT_LABELS[k]}</th>)}</tr></thead><tbody>
            {state.results.map(r => <tr key={r.id} className="border-b border-slate-100"><th className="p-2 font-semibold text-[#17365D]">{r.roCode} · {r.name}</th>{r.data ? kinds.map(k => <td key={k} className="p-2">{r.data?.counts[k]}</td>) : <td colSpan={kinds.length} className="p-2 text-amber-800">Unavailable / empty register</td>}</tr>)}
          </tbody></table>
        </div> : loaded[0]?.data && <div className={card}>
          <h3 className="mb-3 font-semibold text-[#17365D]">Items to review</h3>
          {loaded[0].data.rows.length ? <div className="divide-y divide-slate-100">{loaded[0].data.rows.map(r => <div key={r.categoryCode + ':' + r.kind} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="font-medium text-[#17365D]">{r.categoryName}</span><span className="text-slate-600">{ALERT_LABELS[r.kind]}{r.dueDate ? ' · ' + r.dueDate : ''}</span></div>)}</div> : <p className="text-sm text-slate-500">No matching alerts in the current register.</p>}
        </div>}
        {complete && actionable && <div className={card}>
          <h3 className="mb-1 font-semibold text-[#17365D]">Example {summary ? 'batch summary' : 'outlet reminder'} message</h3>
          <p className="mb-3 text-xs text-slate-500">Illustrative draft only. Recipient mapping and approved templates are not configured.</p>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm whitespace-pre-line text-slate-800">{formatWhatsAppDraft(counts, reportDate)}</div>
        </div>}
        {complete && !actionable && <p className="text-sm text-slate-600">No payment, approval or validity reminders to draft. Review any incomplete records separately.</p>}
      </>}
    </section>
  );
}

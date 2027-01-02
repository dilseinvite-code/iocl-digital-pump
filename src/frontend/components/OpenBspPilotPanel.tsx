import React, { useState } from 'react';
import { apiFetch } from '../services/api';

type Brief = { reportDate:string; businessDate:string; compliance:number; operations:number };
type Status = { enabled:boolean; recipient?:string; state?:string|null; used?:number; limit?:number; canSend?:boolean; brief?:Brief|null };

export function OpenBspPilotPanel({ outletId }: { outletId:string }) {
  const endpoint = '/api/v1/outlets/'+encodeURIComponent(outletId)+'/whatsapp-pilot';
  const [status,setStatus] = useState<Status|null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function refresh() {
    setBusy(true); setMessage(''); setStatus(null);
    try {
      const r = await apiFetch<Status>(endpoint,{cache:'no-store'});
      if (r.success && r.data) setStatus(r.data);
      else setMessage(r.error?.message ?? 'Pilot status unavailable.');
    } catch { setMessage('Pilot status unavailable.'); }
    finally {setBusy(false);}
  }
  async function send() {
    if (!status?.brief || !status.canSend || busy) return;
    if (!window.confirm('Send one approved WhatsApp reminder to the configured opted-in recipient? Current counts will be verified again.')) return;
    setBusy(true); setMessage(''); setStatus(null);
    try {
      const r = await apiFetch<{state:string}>(endpoint,{method:'POST',body:JSON.stringify(status.brief),timeoutMs:30000});
      setMessage(r.success && r.data?.state==='ACCEPTED' ? 'Accepted by OpenBSP; delivery is not confirmed. Check OpenBSP for final status.' : r.error?.message ?? 'Delivery outcome unknown. Do not retry; review OpenBSP.');
    } catch { setMessage('Send outcome unknown. Do not retry; check OpenBSP before taking action.'); }
    finally {setBusy(false);}
  }
  return <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-semibold text-[#17365D]">OpenBSP · WhatsApp pilot (admin)</h3><p className="text-xs text-slate-600">One manual reminder per outlet per IST day, for the previous business date. Custom date selection is preview-only. No automatic sending.</p></div>
      <button type="button" disabled={busy} onClick={refresh} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">{busy?'Please wait…':'Check pilot & preview'}</button>
    </div>
    {status && !status.enabled && <p className="text-sm text-amber-800">Disabled: pilot outlet, approved template, consent and server credentials must be configured.</p>}
    {status?.enabled && <div className="space-y-2 text-sm">
      <p>Recipient: {status.recipient} · Monthly attempts: {status.used}/{status.limit}</p>
      {status.state && <p>Today's attempt: {status.state === 'ACCEPTED' ? 'Accepted by provider (not delivery confirmed)' : 'Outcome uncertain / reserved — check OpenBSP; no retry today.'}</p>}
      {!status.canSend && !status.state && <p>Monthly attempt limit reached.</p>}
      {status.brief && <><p>Compliance actions ({status.brief.reportDate}): <strong>{status.brief.compliance}</strong> · Operational exception types ({status.brief.businessDate}): <strong>{status.brief.operations}</strong></p>
      <p className="text-xs text-slate-600">No notes, document IDs, financial amounts or no-entry claims are sent. Review data and finance statuses in the portal.</p>
      <button type="button" onClick={send} disabled={busy || !status.canSend || status.brief.compliance+status.brief.operations===0} className="rounded-lg bg-[#17365D] text-white px-4 py-2 font-semibold disabled:opacity-50">Send approved reminder</button></>}
    </div>}
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
  </div>;
}

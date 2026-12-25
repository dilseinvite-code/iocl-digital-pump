import React, { useState } from 'react';
import { apiFetch, generateIdempotencyKey } from '../services/api';
import type { WhatsAppStatus, SandboxTestResult } from '../../worker/services/whatsappCloudApi';

type Result = SandboxTestResult | 'REQUEST_FAILED';
const resultText: Record<Result, string> = {
  DISABLED: 'Test sending is disabled or not configured.',
  UNAVAILABLE: 'The test ledger is unavailable. No message was attempted.',
  ALREADY_ATTEMPTED: 'This test run has already been reserved. Do not repeat it.',
  ACCEPTED: 'Meta accepted the test message. Delivery is not yet confirmed.',
  REJECTED: 'Meta rejected the test request. Review configuration in Meta before authorising a new run.',
  UNKNOWN: 'The outcome is uncertain. Check the recipient and Meta before authorising a new run.',
  REQUEST_FAILED: 'The request outcome is uncertain. Refresh status and check the recipient before authorising a new run.'
};

export function WhatsAppIntegrationPanel() {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingError, setLoadingError] = useState(false);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [confirmation, setConfirmation] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function refresh() {
    setBusy(true); setConfirmation(false); setVerified(null); setLoadingError(false);
    const response = await apiFetch<WhatsAppStatus>('/api/v1/whatsapp/status', { cache: 'no-store' });
    setStatus(response.success ? response.data : null);
    setLoadingError(!response.success);
    setBusy(false);
  }

  async function verify() {
    setBusy(true); setConfirmation(false); setVerified(null);
    const response = await apiFetch<{ verified: boolean }>('/api/v1/whatsapp/verify', { cache: 'no-store' });
    setVerified(response.success && response.data?.verified === true);
    setBusy(false);
  }

  async function submitTest() {
    if (!confirmation || !verified || !status?.testSendEnabled || !status?.ledgerReady || status.testRun || busy || result) return;
    setBusy(true); setConfirmation(false);
    const response = await apiFetch<{ status: SandboxTestResult }>('/api/v1/whatsapp/test', {
      method: 'POST', headers: { 'Idempotency-Key': generateIdempotencyKey() },
      body: JSON.stringify({ confirmation: 'SEND TEST' })
    });
    setResult(response.success && response.data ? response.data.status : 'REQUEST_FAILED');
    const after = await apiFetch<WhatsAppStatus>('/api/v1/whatsapp/status', { cache: 'no-store' });
    setStatus(after.success ? after.data : null);
    setLoadingError(!after.success);
    setBusy(false);
  }

  const ready = Boolean(status?.testSendEnabled && status?.ledgerReady && !status.testRun && verified && !result);
  const button = 'rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-[#17365D] disabled:opacity-40';
  return <section aria-label="WhatsApp Cloud API setup" className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-bold text-[#17365D]">WhatsApp Cloud API · Admin setup</h3>
        <p className="mt-1 text-xs text-slate-600">Sandbox connection only. No operational alerts, scheduling or recipient mapping.</p></div>
      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{status ? status.configured ? 'Sandbox configured' : 'Not configured' : 'Not checked'}</span>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className={button} type="button" disabled={busy} onClick={refresh}>{busy ? 'Working…' : 'Check setup'}</button>
      <button className={button} type="button" disabled={busy || !status?.configured} onClick={verify}>Verify Meta connection</button>
    </div>
    {loadingError && <p role="alert" className="text-sm text-amber-800">API status unavailable. Confirm Worker deployment before continuing.</p>}
    {status && <div className="space-y-2 text-sm">
      <p>Mode: <strong>{status.mode}</strong> · Test recipient: <strong>{status.maskedRecipient ?? 'Not configured'}</strong></p>
      <p>Template: <strong>{status.template}</strong> · Test send: <strong>{status.testSendEnabled ? 'Enabled' : 'Locked'}</strong></p>
      {!!status.missing.length && <p className="text-xs text-amber-800 break-words">Missing or invalid Worker configuration: {status.missing.join(', ')}</p>}
      <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-slate-700">
        <strong>Dry-run preview:</strong> Meta hello_world template to {status.maskedRecipient ?? 'one configured test recipient'}. No outlet records or finance data are included.
      </div>
      {status.testSendEnabled && !status.ledgerReady && <p className="text-amber-800">Test ledger not ready. Sandbox sending remains blocked.</p>}
      {status.testRun && <p>Test run: <strong>{status.testRun.status}</strong> · {status.testRun.started_at}</p>}
      {verified !== null && <p role="status" className={verified ? 'text-emerald-800' : 'text-amber-800'}>{verified ? 'Meta phone-number ID verified. This is not proof of message delivery.' : 'Could not verify the connection. Check the token, permissions and phone-number ID.'}</p>}
      {ready && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
        <label className="flex items-start gap-2"><input type="checkbox" checked={confirmation} onChange={e => setConfirmation(e.target.checked)} /><span>I confirm that the configured Meta test recipient belongs to or has consented to this test. Send one hello_world message only.</span></label>
        <button className={button} type="button" disabled={!confirmation || busy} onClick={submitTest}>Send one test message</button>
      </div>}
    </div>}
    {result && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm">{resultText[result]}</p>}
  </section>;
}

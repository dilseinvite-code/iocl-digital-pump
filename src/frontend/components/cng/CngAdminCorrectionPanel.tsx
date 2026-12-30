import React, { useEffect, useState } from 'react';
import { apiFetch } from '../../services/api';
import type { CngShiftWorkstream } from '../../../shared/cngWorkstream';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../pump/ReceiptConfirmDialog';
import { ShieldAlert, RotateCcw, Trash2, Unlock } from 'lucide-react';

type Action = 'ARCHIVE' | 'REOPEN' | 'RESTORE';
type Preview = {
  revision: number;
  status: string;
  hasEvidence: number;
  eligible: number;
  restoreId: string | null;
  history: {
    id: string;
    action: Action;
    reason: string;
    createdAt: string;
    beforeStatus: string;
    beforeSales: number | null;
  }[];
};

export function CngAdminCorrectionPanel({
  workstream,
  businessDate,
  onSaved,
}: {
  workstream: CngShiftWorkstream;
  businessDate: string;
  onSaved: (w: CngShiftWorkstream) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);
  const endpoint = '/api/v1/shifts/' + encodeURIComponent(workstream.shiftId) + '/cng-admin-correction';

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    setReason('');
    apiFetch<Preview>(endpoint)
      .then((r) => {
        if (!active) return;
        if (r.success && r.data) setPreview(r.data);
        else setError(r.error?.message || 'Correction options unavailable.');
      })
      .catch(() => {
        if (active) setError('Correction options unavailable.');
      });
    return () => {
      active = false;
    };
  }, [endpoint, workstream.revision]);

  const execute = async (action: Action) => {
    if (!preview?.eligible || preview.revision !== workstream.revision || reason.trim().length < 5 || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<CngShiftWorkstream>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          confirm: true,
          outletId: workstream.outletId,
          businessDate,
          revision: preview.revision,
          reason,
          action,
          sourceId: action === 'RESTORE' ? preview.restoreId : null,
        }),
      });
      if (!r.success || !r.data) {
        setError(r.error?.message || 'Correction could not be saved.');
        return;
      }
      setConfirmConfig(null);
      onSaved(r.data);
    } catch {
      setError('Correction could not be confirmed. Refresh before retrying.');
    } finally {
      setBusy(false);
    }
  };

  const requestAction = (action: Action) => {
    if (!preview?.eligible || reason.trim().length < 5 || busy) return;
    const details =
      action === 'ARCHIVE'
        ? {
            title: 'Remove saved CNG readings?',
            description: `This removes the saved CNG readings for ${businessDate} from active totals and keeps an archive copy. Petrol/diesel readings and collections stay untouched.`,
            confirmLabel: 'Remove & Archive',
            tone: 'danger' as const,
          }
        : action === 'REOPEN'
        ? {
            title: 'Reopen CNG readings for editing?',
            description: `This unlocks CNG readings for ${businessDate} so you can fix them. The previous entry is kept in history.`,
            confirmLabel: 'Reopen CNG',
            tone: 'orange' as const,
          }
        : {
            title: 'Restore previous CNG readings?',
            description: `This restores the last archived CNG readings for ${businessDate}.`,
            confirmLabel: 'Restore',
            tone: 'emerald' as const,
          };

    setConfirmConfig({
      ...details,
      onConfirm: async () => {
        await execute(action);
      },
    });
  };

  const disabled = busy || !preview?.eligible || preview.revision !== workstream.revision || reason.trim().length < 5;

  return (
    <>
      <details className="group rounded-xl border border-amber-200 bg-amber-50/70 overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-3 text-xs font-semibold text-amber-950 hover:bg-amber-50">
          <span className="inline-flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <span>Admin Corrections &amp; Restore</span>
          </span>
          <span className="text-xs font-medium text-amber-800 group-open:hidden">Open</span>
          <span className="hidden text-xs font-medium text-amber-800 group-open:inline">Hide</span>
        </summary>

        <div className="border-t border-amber-200 bg-white p-5 space-y-4 text-xs text-slate-700">
          <p className="text-slate-600">
            All changes are recorded in history. Corrections work only before accounts are finalized and when no newer CNG shift exists.
          </p>

          {!preview && !error && <p className="text-slate-500">Checking saved records…</p>}
          {preview && !preview.eligible && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-900">
              Locked because accounts are finalized, shift is locked, or a later CNG shift already has readings.
            </p>
          )}

          {preview?.eligible && (
            <>
              <label className="block space-y-1.5 font-semibold text-slate-700">
                <span>Reason for correction (minimum 5 characters)</span>
                <textarea
                  rows={2}
                  className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-[#17365D] focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15"
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={busy}
                  placeholder="Write briefly why this reading needs to be corrected"
                />
              </label>

              <div className="flex flex-wrap gap-2">
                {preview.status === 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => requestAction('REOPEN')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    Reopen for edit
                  </button>
                )}
                {!!preview.hasEvidence && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => requestAction('ARCHIVE')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-red-700 px-3.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove readings
                  </button>
                )}
                {preview.restoreId && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => requestAction('RESTORE')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Restore previous
                  </button>
                )}
              </div>
            </>
          )}

          {!!preview?.history.length && (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <h3 className="font-semibold text-[#17365D]">Previous corrections</h3>
              {preview.history.map((h) => (
                <div key={h.id} className="border-t border-slate-100 pt-2 text-xs text-slate-600">
                  <div className="font-semibold text-[#17365D]">
                    {h.action === 'ARCHIVE' ? 'Removed' : h.action === 'REOPEN' ? 'Reopened' : 'Restored'}
                    <span className="font-normal text-slate-500"> · {new Date(h.createdAt).toLocaleString()}</span>
                  </div>
                  <p>{h.reason}</p>
                  <p className="text-slate-500 tabular-nums">
                    Before: {h.beforeStatus === 'COMPLETED' ? 'Finalized' : 'Pending'}
                    {h.beforeSales === null ? '' : ` · ${(h.beforeSales / 1000).toFixed(3)} kg`}
                  </p>
                </div>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {error}
            </p>
          )}
        </div>
      </details>

      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={busy}
        onClose={() => {
          if (!busy) setConfirmConfig(null);
        }}
      />
    </>
  );
}

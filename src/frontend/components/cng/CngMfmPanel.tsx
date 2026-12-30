import React, { useState, useEffect } from 'react';
import { CngShiftLog, OperationalShift } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { Scale, CheckCircle2, AlertTriangle, Save, Lock } from 'lucide-react';

interface CngMfmPanelProps {
  shiftId: string;
  shiftStatus: OperationalShift['status'];
  log: CngShiftLog | null;
  canWrite: boolean;
  onLogSaved: (savedLog: CngShiftLog) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const DECIMAL_RE = /^\d+(\.\d{1,3})?$/;

function formatVarianceText(raw: string | null | undefined): { label: string; sub: string; tone: 'neutral' | 'ok' | 'warn' } {
  if (raw == null || raw === '') {
    return { label: '—', sub: 'Enter gas received to compare', tone: 'neutral' };
  }
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return { label: `${raw} kg`, sub: 'Check saved value', tone: 'neutral' };
  if (n === 0) return { label: 'Balanced (0 kg)', sub: 'Gas received matches sales', tone: 'ok' };
  const abs = Math.abs(n).toFixed(3);
  return n > 0
    ? { label: `Excess +${abs} kg`, sub: 'Received more than sold', tone: 'warn' }
    : { label: `Shortage −${abs} kg`, sub: 'Sold more than received', tone: 'warn' };
}

export const CngMfmPanel: React.FC<CngMfmPanelProps> = ({
  shiftId,
  shiftStatus,
  log,
  canWrite,
  onLogSaved,
  onError,
  onSuccess,
}) => {
  const [openingKg, setOpeningKg] = useState('');
  const [closingKg, setClosingKg] = useState('');
  const [gridIntakeKg, setGridIntakeKg] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  useEffect(() => {
    if (log) {
      setOpeningKg(log.mfmOpeningKg ?? '');
      setClosingKg(log.mfmClosingKg ?? '');
      setGridIntakeKg(log.gridIntakeKg ?? '');
      setNotes(log.notes ?? '');
    } else {
      setOpeningKg('');
      setClosingKg('');
      setGridIntakeKg('');
      setNotes('');
    }
    setClientError(null);
  }, [log, shiftId]);

  const isEditable = canWrite && shiftStatus === 'OPEN';

  // Live preview of sales as the operator types
  const previewSales = (() => {
    const o = openingKg.trim();
    const c = closingKg.trim();
    if (!DECIMAL_RE.test(o) || !DECIMAL_RE.test(c)) return null;
    const diff = parseFloat(c) - parseFloat(o);
    return diff >= 0 ? diff.toFixed(3) : null;
  })();

  const closingBelowOpening = (() => {
    const o = openingKg.trim();
    const c = closingKg.trim();
    if (!DECIMAL_RE.test(o) || !DECIMAL_RE.test(c)) return false;
    return parseFloat(c) < parseFloat(o);
  })();

  const validateInputs = (): boolean => {
    setClientError(null);

    const trimmedOpening = openingKg.trim();
    const trimmedClosing = closingKg.trim();
    const trimmedGrid = gridIntakeKg.trim();

    if (!trimmedOpening) {
      setClientError('Please enter the Opening meter reading (kg).');
      return false;
    }
    if (!trimmedClosing) {
      setClientError('Please enter the Closing meter reading (kg).');
      return false;
    }
    if (!DECIMAL_RE.test(trimmedOpening)) {
      setClientError('Opening reading must be a number with up to 3 decimal places.');
      return false;
    }
    if (!DECIMAL_RE.test(trimmedClosing)) {
      setClientError('Closing reading must be a number with up to 3 decimal places.');
      return false;
    }
    if (trimmedGrid && !DECIMAL_RE.test(trimmedGrid)) {
      setClientError('Gas received must be a number with up to 3 decimal places.');
      return false;
    }
    if (parseFloat(trimmedClosing) < parseFloat(trimmedOpening)) {
      setClientError('Closing meter reading must be greater than or equal to opening reading.');
      return false;
    }
    return true;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditable || submitting) return;
    if (!validateInputs()) return;

    setSubmitting(true);
    try {
      const payload = {
        mfmOpeningKg: openingKg.trim(),
        mfmClosingKg: closingKg.trim(),
        gridIntakeKg: gridIntakeKg.trim() ? gridIntakeKg.trim() : null,
        notes: notes.trim() ? notes.trim() : null,
      };

      const res = await apiFetch<CngShiftLog>(`/api/v1/shifts/${shiftId}/cng-log`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      if (res.success && res.data) {
        onSuccess('CNG meter readings saved.');
        onLogSaved(res.data);
      } else {
        const code = res.error?.code;
        let msg = res.error?.message || 'Could not save CNG meter readings.';
        if (code === 'SHIFT_CLOSED') {
          msg = 'This shift is closed or locked, so readings cannot be changed.';
        } else if (code === 'CNG_NOT_AVAILABLE_AT_OUTLET') {
          msg = 'CNG is not enabled for this outlet.';
        } else if (code === 'VALIDATION_ERROR') {
          msg = res.error?.message || 'Please check the numbers entered.';
        }
        onError(msg);
      }
    } catch (err: any) {
      onError(err.message || 'Network error while saving CNG readings.');
    } finally {
      setSubmitting(false);
    }
  };

  const variance = formatVarianceText(log?.gridSalesVarianceKg);

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-[#C45E15]">
            <Scale className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#17365D]">1. CNG Meter Readings (kg)</h2>
            <p className="text-xs text-slate-600">
              Enter opening and closing meter values · Gas received is optional
            </p>
          </div>
        </div>

        {!isEditable ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Read-only
          </span>
        ) : log ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Saved
          </span>
        ) : null}
      </div>

      <div className="p-5 space-y-5">
        {clientError && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{clientError}</span>
          </div>
        )}

        {/* Clear 3-Metric Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">Gas sold (Closing − Opening)</div>
            <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
              {log ? (
                `${log.netSalesKg} kg`
              ) : previewSales !== null ? (
                <span>
                  {previewSales} kg <span className="text-xs font-normal text-slate-500">(unsaved)</span>
                </span>
              ) : (
                <span className="text-base font-normal text-slate-400">Not recorded</span>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">Gas received (pipeline)</div>
            <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
              {log?.gridIntakeKg != null ? (
                `${log.gridIntakeKg} kg`
              ) : (
                <span className="text-base font-normal text-slate-400">Not entered</span>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">Received vs sold check</div>
            <div
              className={`mt-1 text-lg font-bold tabular-nums ${
                variance.tone === 'ok'
                  ? 'text-emerald-700'
                  : variance.tone === 'warn'
                  ? 'text-amber-700'
                  : 'text-slate-400 font-normal text-base'
              }`}
            >
              {variance.label}
            </div>
            <div className="text-xs text-slate-500">{variance.sub}</div>
          </div>
        </div>

        {/* Simple Entry Form */}
        <form onSubmit={handleSave} className="border-t border-slate-200 pt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label htmlFor="cng-mfm-opening" className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                Opening meter (kg) <span className="text-[#C45E15]">*</span>
              </span>
              <input
                type="text"
                inputMode="decimal"
                id="cng-mfm-opening"
                value={openingKg}
                onChange={(e) => setOpeningKg(e.target.value)}
                disabled={!isEditable || submitting}
                placeholder={isEditable ? 'e.g. 10500.000' : 'Not recorded'}
                className="cng-input font-mono tabular-nums"
              />
              <span className="block text-xs font-normal text-slate-500">Reading at start of shift</span>
            </label>

            <label htmlFor="cng-mfm-closing" className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                Closing meter (kg) <span className="text-[#C45E15]">*</span>
              </span>
              <input
                type="text"
                inputMode="decimal"
                id="cng-mfm-closing"
                value={closingKg}
                onChange={(e) => setClosingKg(e.target.value)}
                disabled={!isEditable || submitting}
                placeholder={isEditable ? 'e.g. 11250.500' : 'Not recorded'}
                className={`cng-input font-mono tabular-nums ${closingBelowOpening ? '!border-red-500' : ''}`}
              />
              <span className={`block text-xs font-normal ${closingBelowOpening ? 'text-red-700 font-medium' : 'text-slate-500'}`}>
                {closingBelowOpening ? 'Must be ≥ Opening reading' : 'Reading at end of shift'}
              </span>
            </label>

            <label htmlFor="cng-grid-intake" className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                Gas received (kg) <span className="font-normal text-slate-500">· Optional</span>
              </span>
              <input
                type="text"
                inputMode="decimal"
                id="cng-grid-intake"
                value={gridIntakeKg}
                onChange={(e) => setGridIntakeKg(e.target.value)}
                disabled={!isEditable || submitting}
                placeholder={isEditable ? 'e.g. 750.500' : 'Not recorded'}
                className="cng-input font-mono tabular-nums"
              />
              <span className="block text-xs font-normal text-slate-500">Leave blank if not measured</span>
            </label>
          </div>

          <label htmlFor="cng-notes" className="block space-y-1.5 text-xs font-semibold text-slate-700">
            <span>
              Notes <span className="font-normal text-slate-500">· Optional</span>
            </span>
            <textarea
              id="cng-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={!isEditable || submitting}
              rows={2}
              placeholder={isEditable ? 'e.g. Power cut at 2:00 PM, meter reading verified' : 'No notes recorded'}
              className="cng-input"
            />
          </label>

          {isEditable && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-600 tabular-nums">
                {previewSales !== null ? (
                  <>
                    Estimated gas sold: <strong className="text-[#17365D]">{previewSales} kg</strong>
                  </>
                ) : (
                  'Fill opening and closing readings to save.'
                )}
              </div>
              <button
                type="submit"
                disabled={submitting || closingBelowOpening}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#C45E15] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#a94f10] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'Saving…' : log ? 'Update CNG Readings' : 'Save CNG Readings'}</span>
              </button>
            </div>
          )}
        </form>
      </div>
    </section>
  );
};

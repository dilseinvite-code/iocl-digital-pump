import React, { useState, useEffect } from 'react';
import { CngPressureReading } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { X, Gauge, AlertTriangle, Save } from 'lucide-react';

interface CngPressureModalProps {
  isOpen: boolean;
  shiftId: string;
  initialData: CngPressureReading | null;
  onClose: () => void;
  onSaved: (reading: CngPressureReading) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const COMMON_UNITS = ['bar', 'kg/cm²', 'psi'];

function toLocalDatetimeInputString(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseLocalInputToIso(localStr: string): string {
  const d = new Date(localStr);
  if (isNaN(d.getTime())) throw new Error('Invalid date');
  return d.toISOString();
}

function isoToLocalDatetimeInputString(isoStr: string | null | undefined): string {
  if (!isoStr) return toLocalDatetimeInputString();
  const d = new Date(isoStr);
  return isNaN(d.getTime()) ? toLocalDatetimeInputString() : toLocalDatetimeInputString(d);
}

const fieldClass =
  'block w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D] tabular-nums placeholder:text-slate-400 focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15';

export const CngPressureModal: React.FC<CngPressureModalProps> = ({
  isOpen,
  shiftId,
  initialData,
  onClose,
  onSaved,
  onSuccess,
}) => {
  const [recordedAtLocal, setRecordedAtLocal] = useState(toLocalDatetimeInputString());
  const [pressureUnit, setPressureUnit] = useState('bar');
  const [suctionPressure, setSuctionPressure] = useState('');
  const [dischargePressure, setDischargePressure] = useState('');
  const [cascadePressure, setCascadePressure] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  useEffect(() => {
    if (initialData) {
      setRecordedAtLocal(isoToLocalDatetimeInputString(initialData.recordedAt));
      setPressureUnit(initialData.pressureUnit ?? 'bar');
      setSuctionPressure(initialData.suctionPressure ?? '');
      setDischargePressure(initialData.dischargePressure ?? '');
      setCascadePressure(initialData.cascadePressure ?? '');
      setNotes(initialData.notes ?? '');
    } else {
      setRecordedAtLocal(toLocalDatetimeInputString());
      setPressureUnit('bar');
      setSuctionPressure('');
      setDischargePressure('');
      setCascadePressure('');
      setNotes('');
    }
    setClientError(null);
  }, [initialData, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const validate = (): boolean => {
    setClientError(null);
    if (!recordedAtLocal || !recordedAtLocal.trim()) {
      setClientError('Please select the date and time of the reading.');
      return false;
    }
    if (isNaN(new Date(recordedAtLocal.trim()).getTime())) {
      setClientError('Date and time is not valid.');
      return false;
    }
    if (!pressureUnit.trim()) {
      setClientError('Please pick or enter a pressure unit (bar, kg/cm², or psi).');
      return false;
    }

    const decimalRegex = /^\d+(\.\d{1,3})?$/;
    const hasSuction = suctionPressure.trim() !== '';
    const hasDischarge = dischargePressure.trim() !== '';
    const hasCascade = cascadePressure.trim() !== '';

    if (!hasSuction && !hasDischarge && !hasCascade) {
      setClientError('Enter at least one value: Suction, Discharge, or Cascade pressure.');
      return false;
    }
    if (hasSuction && !decimalRegex.test(suctionPressure.trim())) {
      setClientError('Suction pressure must be a number with up to 3 decimal places.');
      return false;
    }
    if (hasDischarge && !decimalRegex.test(dischargePressure.trim())) {
      setClientError('Discharge pressure must be a number with up to 3 decimal places.');
      return false;
    }
    if (hasCascade && !decimalRegex.test(cascadePressure.trim())) {
      setClientError('Cascade pressure must be a number with up to 3 decimal places.');
      return false;
    }
    return true;
  };

  const mapBackendError = (code?: string, defaultMsg?: string): string => {
    if (code === 'SHIFT_CLOSED') return 'This shift is closed, so pressure readings cannot be changed.';
    if (code === 'CNG_NOT_AVAILABLE_AT_OUTLET') return 'CNG is not enabled for this outlet.';
    if (code === 'NOT_FOUND') return 'This pressure reading no longer exists.';
    if (code === 'VALIDATION_ERROR') return defaultMsg || 'Please check the entered values.';
    return defaultMsg || 'Could not save pressure reading.';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !validate()) return;

    setSubmitting(true);
    try {
      const payload = {
        recordedAt: parseLocalInputToIso(recordedAtLocal),
        pressureUnit: pressureUnit.trim(),
        suctionPressure: suctionPressure.trim() ? suctionPressure.trim() : null,
        dischargePressure: dischargePressure.trim() ? dischargePressure.trim() : null,
        cascadePressure: cascadePressure.trim() ? cascadePressure.trim() : null,
        notes: notes.trim() ? notes.trim() : null,
      };

      const url = initialData
        ? `/api/v1/cng-pressure-readings/${initialData.id}`
        : `/api/v1/shifts/${shiftId}/cng-pressure-readings`;
      const method = initialData ? 'PUT' : 'POST';

      const res = await apiFetch<CngPressureReading>(url, {
        method,
        body: JSON.stringify(payload),
      });

      if (res.success && res.data) {
        onSuccess(initialData ? 'Pressure reading updated.' : 'Pressure reading added.');
        onSaved(res.data);
        onClose();
      } else {
        setClientError(mapBackendError(res.error?.code, res.error?.message));
      }
    } catch (err: any) {
      setClientError(err.message || 'Network error saving pressure reading.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="cng-pressure-modal-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
              <Gauge className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="cng-pressure-modal-title" className="text-base font-bold text-[#17365D]">
                {initialData ? 'Edit Pressure Reading' : 'Add Pressure Reading'}
              </h2>
              <p className="text-xs text-slate-600">Enter at least one pressure value below</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close pressure reading dialog"
            onClick={onClose}
            disabled={submitting}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {clientError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{clientError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                Time recorded <span className="text-[#C45E15]">*</span>
              </span>
              <input
                type="datetime-local"
                value={recordedAtLocal}
                onChange={(e) => setRecordedAtLocal(e.target.value)}
                required
                className={fieldClass}
              />
            </label>

            <div className="space-y-1.5">
              <label htmlFor="cng-pressure-unit" className="block text-xs font-semibold text-slate-700">
                Unit <span className="text-[#C45E15]">*</span>
              </label>
              <div className="flex items-center gap-1.5">
                {COMMON_UNITS.map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setPressureUnit(unit)}
                    className={`min-h-[42px] flex-1 rounded-lg border px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      pressureUnit === unit
                        ? 'border-[#17365D] bg-[#17365D] text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {unit}
                  </button>
                ))}
              </div>
              <input
                id="cng-pressure-unit"
                type="text"
                value={pressureUnit}
                onChange={(e) => setPressureUnit(e.target.value)}
                required
                placeholder="Or type unit"
                className={`${fieldClass} text-xs`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>Suction</span>
              <input
                type="text"
                inputMode="decimal"
                value={suctionPressure}
                onChange={(e) => setSuctionPressure(e.target.value)}
                placeholder="e.g. 16.5"
                className={fieldClass}
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>Discharge</span>
              <input
                type="text"
                inputMode="decimal"
                value={dischargePressure}
                onChange={(e) => setDischargePressure(e.target.value)}
                placeholder="e.g. 245"
                className={fieldClass}
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>Cascade</span>
              <input
                type="text"
                inputMode="decimal"
                value={cascadePressure}
                onChange={(e) => setCascadePressure(e.target.value)}
                placeholder="e.g. 210"
                className={fieldClass}
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
            <span>
              Notes <span className="font-normal text-slate-500">· Optional</span>
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Compressor running normal"
              className={fieldClass}
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-5 py-2 text-sm font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? 'Saving…' : initialData ? 'Update Reading' : 'Save Reading'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

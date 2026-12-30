import React, { useState, useEffect } from 'react';
import { HrManpowerSanction, HrDesignation } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { canSubmitHrManpowerSanction, getHrErrorMessage, getLocalDateInputValue } from './hrUi';
import { X, Layers, Edit, AlertCircle, Loader2 } from 'lucide-react';

export interface HrManpowerSanctionModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  outletId: string;
  sanction: HrManpowerSanction | null;
  designations: HrDesignation[];
  existingSanctions: HrManpowerSanction[];
  initialDesignationId?: string | null;
  onClose: () => void;
  onSuccess: (saved: HrManpowerSanction) => void;
}

export const HrManpowerSanctionModal: React.FC<HrManpowerSanctionModalProps> = ({
  isOpen,
  mode,
  outletId,
  sanction,
  designations,
  existingSanctions,
  initialDesignationId,
  onClose,
  onSuccess,
}) => {
  const isEdit = mode === 'edit' && !!sanction;

  const [designationId, setDesignationId] = useState('');
  const [sanctionedCount, setSanctionedCount] = useState<number | string>('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [notes, setNotes] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (isEdit && sanction) {
        setDesignationId(sanction.designationId || '');
        setSanctionedCount(sanction.sanctionedCount ?? '');
        setEffectiveFrom(sanction.effectiveFrom ? sanction.effectiveFrom.slice(0, 10) : '');
        setNotes(sanction.notes || '');
      } else {
        setDesignationId(initialDesignationId || '');
        setSanctionedCount('');
        setEffectiveFrom(getLocalDateInputValue());
        setNotes('');
      }
    }
  }, [isOpen, isEdit, sanction, initialDesignationId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const existingSanctionedIds = new Set(existingSanctions.map((s) => s.designationId));
  const availableDesignations = designations.filter((d) => {
    if (isEdit) return d.id === sanction?.designationId;
    return !existingSanctionedIds.has(d.id);
  });

  const canSubmit = canSubmitHrManpowerSanction(
    { designationId, sanctionedCount, effectiveFrom },
    isEdit
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    setSubmitting(true);
    setError(null);

    const countNumber = parseInt(String(sanctionedCount), 10);

    try {
      if (isEdit && sanction) {
        const payload = {
          sanctionedCount: countNumber,
          effectiveFrom,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrManpowerSanction>(
          `/api/v1/hr/manpower-sanctions/${sanction.id}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );

        if (res.success && res.data) {
          onSuccess(res.data);
          onClose();
        } else {
          setError(getHrErrorMessage(res.error));
        }
      } else {
        const payload = {
          designationId,
          sanctionedCount: countNumber,
          effectiveFrom,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrManpowerSanction>(
          `/api/v1/outlets/${outletId}/hr/manpower-sanctions`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );

        if (res.success && res.data) {
          onSuccess(res.data);
          onClose();
        } else {
          setError(getHrErrorMessage(res.error));
        }
      }
    } catch (err: any) {
      setError(getHrErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedDesignation = designations.find(
    (d) => d.id === (isEdit ? sanction?.designationId : designationId)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sanction-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden my-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-[#C45E15]">
              {isEdit ? <Edit className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
            </div>
            <div>
              <h3 id="sanction-modal-title" className="text-base font-bold text-[#17365D]">
                {isEdit ? 'Update Manpower Sanction' : 'Set Manpower Sanction'}
              </h3>
              <p className="text-xs text-slate-600">
                {isEdit
                  ? `Adjust target for ${
                      selectedDesignation?.name || sanction?.designationName || 'role'
                    }`
                  : 'Set approved headcount for a job role'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/70 transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2 text-xs text-rose-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Designation Role <span className="text-rose-600">*</span>
            </label>
            {isEdit ? (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-sm font-semibold text-[#17365D]">
                {selectedDesignation?.name || sanction?.designationName || '—'}
                <span className="text-slate-500 tabular-nums font-medium ml-2">
                  ({selectedDesignation?.code || sanction?.designationCode || '—'})
                </span>
              </div>
            ) : (
              <select
                value={designationId}
                onChange={(e) => setDesignationId(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                required
              >
                <option value="">Select designation…</option>
                {availableDesignations.map((d) => {
                  const hasExisting = existingSanctions.some((s) => s.designationId === d.id);
                  return (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code}) {hasExisting ? '• [Already Sanctioned]' : ''}{' '}
                      {d.status === 'INACTIVE' ? '[Inactive]' : ''}
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Sanctioned Headcount <span className="text-rose-600">*</span>
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                value={sanctionedCount}
                onChange={(e) => setSanctionedCount(e.target.value)}
                placeholder="0"
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                required
              />
              <p className="text-[11px] text-slate-500 mt-1">Whole number from 0 to 10,000.</p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Effective From <span className="text-rose-600">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setEffectiveFrom(getLocalDateInputValue())}
                  className="text-[11px] font-semibold text-[#17365D] hover:underline"
                >
                  Today
                </button>
              </div>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Approved under Regional Office circular."
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] resize-none"
            />
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit || submitting}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isEdit ? 'Update Sanction' : 'Save Sanction'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

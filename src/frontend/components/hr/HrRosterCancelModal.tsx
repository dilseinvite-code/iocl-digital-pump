import React, { useEffect, useState } from 'react';
import { HrRosterAssignment } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { getHrErrorMessage, formatDisplayDate } from './hrUi';
import { X, AlertTriangle, Loader2 } from 'lucide-react';

export interface HrRosterCancelModalProps {
  isOpen: boolean;
  roster: HrRosterAssignment | null;
  onClose: () => void;
  onSuccess: (updated: HrRosterAssignment) => void;
}

export const HrRosterCancelModal: React.FC<HrRosterCancelModalProps> = ({
  isOpen,
  roster,
  onClose,
  onSuccess,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || !roster) return null;

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);

    try {
      const res = await apiFetch<HrRosterAssignment>(`/api/v1/hr/roster/${roster.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'CANCELLED' }),
      });

      if (res.success && res.data) {
        onSuccess(res.data);
        onClose();
      } else {
        setError(getHrErrorMessage(res.error));
      }
    } catch (err: any) {
      setError(getHrErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-cancel-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden my-8"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 id="roster-cancel-title" className="text-base font-bold text-[#17365D]">
                Cancel Shift Assignment
              </h3>
              <p className="text-xs text-slate-600">Revoke planned roster entry</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close dialog"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/70 transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        {/* Content */}
        <div className="p-6 space-y-4 text-sm text-slate-700">
          <p>
            Cancel the scheduled shift for{' '}
            <strong className="text-[#17365D]">{roster.staffName || roster.employeeCode}</strong> on{' '}
            <strong className="text-[#17365D] tabular-nums">
              {formatDisplayDate(roster.rosterDate)}
            </strong>
            ?
          </p>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Shift</span>
              <span className="text-[#17365D] font-semibold">
                {roster.shiftTemplateName || roster.shiftTemplateCode}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Timings</span>
              <span className="tabular-nums text-slate-800 font-medium">
                {roster.shiftStartTime} – {roster.shiftEndTime}
              </span>
            </div>
          </div>

          <p className="text-xs text-slate-500">
            This record will stay in roster history as Cancelled.
          </p>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              Keep Scheduled
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={submitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Cancel Assignment</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

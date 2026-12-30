import React, { useEffect, useState } from 'react';
import { X, Fuel, AlertCircle, ShieldCheck, Loader2 } from 'lucide-react';
import { HrRosterAssignment, Nozzle } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { formatDisplayDate, getHrErrorMessage } from './hrUi';

interface HrNozzleAssignmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  outletId: string;
  scheduledRosters: HrRosterAssignment[];
  nozzles: Nozzle[];
  onSuccess: () => void;
  showFeedback: (type: 'success' | 'error', message: string) => void;
}

export const HrNozzleAssignmentModal: React.FC<HrNozzleAssignmentModalProps> = ({
  isOpen,
  onClose,
  outletId,
  scheduledRosters,
  nozzles,
  onSuccess,
  showFeedback,
}) => {
  const [selectedRosterId, setSelectedRosterId] = useState<string>('');
  const [selectedNozzleId, setSelectedNozzleId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedRosterId('');
      setSelectedNozzleId('');
      setNotes('');
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const activeNozzles = nozzles.filter((n) => n.status === 'ACTIVE');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedRosterId) {
      setError('Please select a scheduled roster assignment.');
      return;
    }
    if (!selectedNozzleId) {
      setError('Please select an active nozzle.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiFetch(`/api/v1/outlets/${outletId}/hr/nozzle-assignments`, {
        method: 'POST',
        body: JSON.stringify({
          rosterAssignmentId: selectedRosterId,
          nozzleId: selectedNozzleId,
          notes: notes.trim() || undefined,
        }),
      });

      if (res.success) {
        showFeedback('success', 'Nozzle assignment created successfully.');
        onSuccess();
        onClose();
      } else {
        setError(getHrErrorMessage(res.error));
      }
    } catch (err: any) {
      setError(getHrErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nozzle-assign-modal-title"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="relative w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 flex items-center justify-between border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Fuel className="w-5 h-5" />
            </div>
            <div>
              <h3 id="nozzle-assign-modal-title" className="text-base font-bold text-[#17365D]">
                Assign Nozzle
              </h3>
              <p className="text-xs text-slate-600">
                Link a scheduled staff member to an active nozzle
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/70 transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Scheduled Roster Assignment <span className="text-rose-600">*</span>
            </label>
            {scheduledRosters.length === 0 ? (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                No scheduled roster assignments available.
              </div>
            ) : (
              <select
                required
                value={selectedRosterId}
                onChange={(e) => setSelectedRosterId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
              >
                <option value="">Select staff shift…</option>
                {scheduledRosters.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.staffName || r.staffId} • {formatDisplayDate(r.rosterDate)} •{' '}
                    {r.shiftTemplateName || 'Shift'}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Active Nozzle <span className="text-rose-600">*</span>
            </label>
            {activeNozzles.length === 0 ? (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                No active nozzles found for this outlet.
              </div>
            ) : (
              <select
                required
                value={selectedNozzleId}
                onChange={(e) => setSelectedNozzleId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
              >
                <option value="">Select operational nozzle…</option>
                {activeNozzles.map((n) => (
                  <option key={n.id} value={n.id}>
                    Dispenser {n.dispenserNumber || '—'} • Nozzle {n.nozzleNumber} •{' '}
                    {n.productCode || n.productId}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add any assignment notes…"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || scheduledRosters.length === 0 || activeNozzles.length === 0}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm flex items-center gap-2 transition disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Assigning…' : 'Assign Nozzle'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

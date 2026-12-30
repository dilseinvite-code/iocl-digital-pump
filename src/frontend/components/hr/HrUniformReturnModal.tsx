import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, AlertCircle, Info } from 'lucide-react';
import type { HrUniformIssue, HrUniformCondition } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  canSubmitUniformReturn,
  getUniformErrorMessage,
  formatUniformCondition,
  formatDisplayDate,
} from './hrUniformUi';

interface HrUniformReturnModalProps {
  isOpen: boolean;
  outletId: string;
  issue: HrUniformIssue | null;
  onClose: () => void;
  onSuccess: (updatedIssue: HrUniformIssue) => void;
}

const CONDITIONS: HrUniformCondition[] = ['NEW', 'GOOD', 'FAIR', 'DAMAGED', 'LOST'];

export const HrUniformReturnModal: React.FC<HrUniformReturnModalProps> = ({
  isOpen,
  outletId,
  issue,
  onClose,
  onSuccess,
}) => {
  const [condition, setCondition] = useState<HrUniformCondition>('GOOD');
  const [returnToStock, setReturnToStock] = useState<boolean>(true);
  const [notes, setNotes] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && issue) {
      setCondition('GOOD');
      setReturnToStock(true);
      setNotes('');
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, issue, outletId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen || !issue) return null;

  const handleConditionChange = (newCondition: HrUniformCondition) => {
    setCondition(newCondition);
    if (newCondition === 'DAMAGED' || newCondition === 'LOST') {
      setReturnToStock(false);
    }
    setFormError(null);
  };

  const isRestockProhibited = condition === 'DAMAGED' || condition === 'LOST';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const validation = canSubmitUniformReturn({
      condition,
      returnToStock,
    });

    if (!validation.isValid) {
      setFormError(validation.error);
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      const payload = {
        condition,
        returnToStock,
        notes: notes.trim() ? notes.trim() : null,
      };

      const res = await apiFetch<HrUniformIssue>(
        `/api/v1/outlets/${outletId}/hr/uniform/issues/${issue.id}/return`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      if (!res.success || !res.data) {
        setFormError(getUniformErrorMessage(res.error));
        setIsSubmitting(false);
        return;
      }

      onSuccess(res.data);
    } catch (err) {
      setFormError(getUniformErrorMessage(err));
      setIsSubmitting(false);
    }
  };

  const issueConditionStyle = formatUniformCondition(issue.conditionAtIssue);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[2px]"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Process Uniform Return</h3>
              <p className="text-xs text-slate-500">
                Receive returned uniform and close active issue record
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
          {formError && (
            <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Original Issue Summary (Read-Only) */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
            <div className="font-semibold text-[#17365D]">Original Issue Details</div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-slate-500">Staff: </span>
                <span className="text-slate-900 font-semibold">{issue.staffName || 'Staff Member'}</span>
                <span className="text-slate-500 font-mono ml-1">
                  ({issue.employeeCode || '—'})
                </span>
              </div>
              <div>
                <span className="text-slate-500">Item: </span>
                <span className="text-slate-900 font-semibold">
                  {issue.itemName || issue.itemCode || 'Uniform Item'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Size: </span>
                <span className="text-amber-800 font-bold">{issue.sizeLabel || '—'}</span>{' '}
                <span className="text-slate-600 tabular-nums">({issue.quantity} unit)</span>
              </div>
              <div>
                <span className="text-slate-500">Issued Date: </span>
                <span className="text-slate-800 tabular-nums">
                  {formatDisplayDate(issue.issuedAt)}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500">Issued Condition: </span>
                <span
                  className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${issueConditionStyle.bgClass} ${issueConditionStyle.textClass} ${issueConditionStyle.borderClass}`}
                >
                  {issueConditionStyle.label}
                </span>
              </div>
            </div>
          </div>

          {/* Condition on Return */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Condition on Return <span className="text-[#C45E15]">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CONDITIONS.map(c => {
                const active = condition === c;
                return (
                  <button
                    key={c}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleConditionChange(c)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                      active
                        ? c === 'DAMAGED' || c === 'LOST'
                          ? 'bg-rose-700 text-white border-rose-700'
                          : 'bg-[#17365D] text-white border-[#17365D]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {formatUniformCondition(c).label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Return to Usable Stock Checkbox */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <label
              className={`flex items-start gap-2.5 text-xs ${
                isRestockProhibited ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={returnToStock}
                onChange={e => setReturnToStock(e.target.checked)}
                disabled={isSubmitting || isRestockProhibited}
                className="mt-0.5 rounded border-slate-300 text-[#C45E15] focus:ring-[#C45E15] disabled:opacity-50"
              />
              <div>
                <span className="font-semibold text-[#17365D]">Return to Usable Stock</span>
                <p className="text-xs text-slate-600 mt-0.5">
                  Automatically add {issue.quantity} unit back into available uniform stock.
                </p>
              </div>
            </label>

            {isRestockProhibited && (
              <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>Damaged or lost uniforms cannot be returned to usable stock.</span>
              </div>
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Return Notes <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g. Employee separation return, size upgrade turnover"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60 resize-none"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition shadow-sm disabled:opacity-50 flex items-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Processing Return...</span>
                </>
              ) : (
                <span>Confirm Return</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

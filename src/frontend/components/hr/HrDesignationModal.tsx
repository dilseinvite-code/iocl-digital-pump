import React, { useState, useEffect } from 'react';
import { HrDesignation, HrDesignationStatus, HrSkillCategory } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { canSubmitHrDesignation, getHrErrorMessage } from './hrUi';
import { X, Tag, Edit, AlertCircle, Loader2 } from 'lucide-react';

export interface HrDesignationModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  outletId: string;
  designation: HrDesignation | null;
  onClose: () => void;
  onSuccess: (saved: HrDesignation) => void;
}

export const HrDesignationModal: React.FC<HrDesignationModalProps> = ({
  isOpen,
  mode,
  outletId,
  designation,
  onClose,
  onSuccess,
}) => {
  const isEdit = mode === 'edit' && !!designation;

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [skillCategory, setSkillCategory] = useState<HrSkillCategory | ''>('');
  const [status, setStatus] = useState<HrDesignationStatus>('ACTIVE');
  const [notes, setNotes] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (isEdit && designation) {
        setCode(designation.code || '');
        setName(designation.name || '');
        setSkillCategory(designation.skillCategory || '');
        setStatus(designation.status || 'ACTIVE');
        setNotes(designation.notes || '');
      } else {
        setCode('');
        setName('');
        setSkillCategory('');
        setStatus('ACTIVE');
        setNotes('');
      }
    }
  }, [isOpen, isEdit, designation]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const isLegacyUnclassified = isEdit && !designation?.skillCategory;
  const canSubmit = canSubmitHrDesignation(
    { code, name, status, skillCategory: skillCategory || null },
    isEdit,
    isLegacyUnclassified
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    setSubmitting(true);
    setError(null);

    try {
      if (isEdit && designation) {
        const payload = {
          name: name.trim(),
          status,
          skillCategory: skillCategory as HrSkillCategory,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrDesignation>(`/api/v1/hr/designations/${designation.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });

        if (res.success && res.data) {
          onSuccess(res.data);
          onClose();
        } else {
          setError(getHrErrorMessage(res.error));
        }
      } else {
        const payload = {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          skillCategory: skillCategory as HrSkillCategory,
          status,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrDesignation>('/api/v1/hr/designations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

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

  void outletId;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="designation-modal-title"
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
              {isEdit ? <Edit className="w-5 h-5" /> : <Tag className="w-5 h-5" />}
            </div>
            <div>
              <h3 id="designation-modal-title" className="text-base font-bold text-[#17365D]">
                {isEdit ? 'Edit Designation' : 'Create Designation'}
              </h3>
              <p className="text-xs text-slate-600">
                {isEdit
                  ? `Update ${designation?.name} (${designation?.code})`
                  : 'Define a new job role for the workforce'}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Designation Code <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                disabled={isEdit}
                placeholder="e.g. DSM"
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-500"
                required
              />
              {isEdit && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Code cannot be changed after creation.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Status <span className="text-rose-600">*</span>
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as HrDesignationStatus)}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                required
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Designation Name <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Driveway Sales Master / Pump Attendant"
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Skill Category <span className="text-rose-600">*</span>
            </label>
            <select
              value={skillCategory}
              onChange={(e) => setSkillCategory(e.target.value as HrSkillCategory)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
              required
            >
              <option value="">Select skill category…</option>
              <option value="HIGHLY_SKILLED">Highly Skilled</option>
              <option value="SKILLED">Skilled</option>
              <option value="SEMI_SKILLED">Semi-Skilled</option>
              <option value="UNSKILLED">Unskilled</option>
            </select>
            {isLegacyUnclassified && (
              <p className="text-xs text-amber-800 mt-1">
                Legacy role: please choose a skill category before saving.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Description / Notes (Optional)
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Frontline fuel dispenser operations and customer service."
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
              <span>{isEdit ? 'Update Designation' : 'Create Designation'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

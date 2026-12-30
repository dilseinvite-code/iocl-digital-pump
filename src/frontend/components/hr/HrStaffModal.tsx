import React, { useState, useEffect } from 'react';
import {
  HrStaff,
  HrDesignation,
  HrEmploymentStatus,
} from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  canSubmitHrStaff,
  getHrErrorMessage,
  getEligibleStaffDesignations,
  getLocalDateInputValue,
  formatHrSkillCategory,
} from './hrUi';
import { HrDocumentPicker } from './HrDocumentPicker';
import { X, UserPlus, Edit, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';

export interface HrStaffModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  outletId: string;
  staff: HrStaff | null;
  designations: HrDesignation[];
  onClose: () => void;
  onSuccess: (savedStaff: HrStaff) => void;
}

export const HrStaffModal: React.FC<HrStaffModalProps> = ({
  isOpen,
  mode,
  outletId,
  staff,
  designations,
  onClose,
  onSuccess,
}) => {
  const isEdit = mode === 'edit' && !!staff;

  const [employeeCode, setEmployeeCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [designationId, setDesignationId] = useState('');
  const [aadhaarLast4, setAadhaarLast4] = useState('');
  const [aadhaarDocumentId, setAadhaarDocumentId] = useState<string | null>(null);
  const [photoDocumentId, setPhotoDocumentId] = useState<string | null>(null);
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState<HrEmploymentStatus>('ACTIVE');
  const [exitDate, setExitDate] = useState('');
  const [notes, setNotes] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (isEdit && staff) {
        setEmployeeCode(staff.employeeCode || '');
        setFullName(staff.fullName || '');
        setDesignationId(staff.designationId || '');
        setAadhaarLast4(staff.aadhaarLast4 || '');
        setAadhaarDocumentId(staff.aadhaarDocumentId || null);
        setPhotoDocumentId(staff.photoDocumentId || null);
        setEmergencyContactName(staff.emergencyContactName || '');
        setEmergencyContactPhone(staff.emergencyContactPhone || '');
        setJoiningDate(staff.joiningDate ? staff.joiningDate.slice(0, 10) : '');
        setEmploymentStatus(staff.employmentStatus || 'ACTIVE');
        setExitDate(staff.exitDate ? staff.exitDate.slice(0, 10) : '');
        setNotes(staff.notes || '');
      } else {
        setEmployeeCode('');
        setFullName('');
        setDesignationId('');
        setAadhaarLast4('');
        setAadhaarDocumentId(null);
        setPhotoDocumentId(null);
        setEmergencyContactName('');
        setEmergencyContactPhone('');
        setJoiningDate(getLocalDateInputValue());
        setEmploymentStatus('ACTIVE');
        setExitDate('');
        setNotes('');
      }
    }
  }, [isOpen, isEdit, staff]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const eligibleDesignations = getEligibleStaffDesignations(
    designations,
    isEdit && staff ? staff.designationId : null,
    outletId
  );

  const handleStatusChange = (newStatus: HrEmploymentStatus) => {
    setEmploymentStatus(newStatus);
    if (newStatus !== 'EXITED') {
      setExitDate('');
    }
  };

  const handleAadhaarChange = (val: string) => {
    const cleaned = val.replace(/\D/g, '').slice(0, 4);
    setAadhaarLast4(cleaned);
  };

  const formPayload = {
    employeeCode,
    fullName,
    designationId,
    aadhaarLast4,
    emergencyContactName,
    emergencyContactPhone,
    joiningDate,
    employmentStatus,
    exitDate: employmentStatus === 'EXITED' ? exitDate : null,
  };

  const canSubmit = canSubmitHrStaff(formPayload, isEdit);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    setSubmitting(true);
    setError(null);

    try {
      if (isEdit && staff) {
        const payload = {
          fullName: fullName.trim(),
          designationId,
          aadhaarLast4,
          aadhaarDocumentId: aadhaarDocumentId || null,
          photoDocumentId: photoDocumentId || null,
          emergencyContactName: emergencyContactName.trim(),
          emergencyContactPhone: emergencyContactPhone.trim(),
          joiningDate,
          employmentStatus,
          exitDate: employmentStatus === 'EXITED' ? exitDate || null : null,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrStaff>(`/api/v1/hr/staff/${staff.id}`, {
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
          employeeCode: employeeCode.trim().toUpperCase(),
          fullName: fullName.trim(),
          designationId,
          aadhaarLast4,
          aadhaarDocumentId: aadhaarDocumentId || null,
          photoDocumentId: photoDocumentId || null,
          emergencyContactName: emergencyContactName.trim(),
          emergencyContactPhone: emergencyContactPhone.trim(),
          joiningDate,
          employmentStatus,
          exitDate: employmentStatus === 'EXITED' ? exitDate || null : null,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrStaff>(`/api/v1/outlets/${outletId}/hr/staff`, {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="staff-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-2xl max-h-[92dvh] overflow-y-auto my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 rounded-t-2xl sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-[#C45E15]">
              {isEdit ? <Edit className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
            </div>
            <div>
              <h3 id="staff-modal-title" className="text-base font-bold text-[#17365D]">
                {isEdit ? 'Edit Staff Member' : 'Add Staff Member'}
              </h3>
              <p className="text-xs text-slate-600">
                {isEdit
                  ? `Update profile for ${staff?.fullName} (${staff?.employeeCode})`
                  : 'Enroll a new employee into this outlet'}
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

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Basic Details */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <h4 className="text-xs font-bold text-[#17365D]">Basic Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Employee Code <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value.toUpperCase())}
                  disabled={isEdit}
                  placeholder="e.g. EMP-101"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-500"
                  required
                />
                {isEdit && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Employee code cannot be changed after enrollment.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ramesh Kumar"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Designation <span className="text-rose-600">*</span>
                </label>
                <select
                  value={designationId}
                  onChange={(e) => setDesignationId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                >
                  <option value="">Select designation…</option>
                  {eligibleDesignations.map((d) => {
                    const skillLabel = formatHrSkillCategory(d.skillCategory).label;
                    return (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code}) • {skillLabel}{' '}
                        {d.status === 'INACTIVE' ? '[Inactive]' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Aadhaar Last 4 Digits <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={aadhaarLast4}
                    onChange={(e) => handleAadhaarChange(e.target.value)}
                    placeholder="1234"
                    className="w-full min-h-[40px] px-3 pr-9 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 tabular-nums tracking-widest focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                    required
                  />
                  <ShieldCheck className="w-4 h-4 text-emerald-700 absolute right-3 top-3" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Enter only the last 4 digits — never the full Aadhaar number.
                </p>
              </div>
            </div>
          </div>

          {/* Emergency Contact */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <h4 className="text-xs font-bold text-[#17365D]">Emergency Contact</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Contact Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  placeholder="e.g. Sunita Devi (Spouse)"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Contact Phone <span className="text-rose-600">*</span>
                </label>
                <input
                  type="tel"
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  placeholder="e.g. +91 98765 43210"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                />
              </div>
            </div>
          </div>

          {/* Joining & Status */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <h4 className="text-xs font-bold text-[#17365D]">Joining &amp; Employment Status</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Joining Date <span className="text-rose-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setJoiningDate(getLocalDateInputValue())}
                    className="text-[11px] font-semibold text-[#17365D] hover:underline"
                  >
                    Today
                  </button>
                </div>
                <input
                  type="date"
                  value={joiningDate}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Status <span className="text-rose-600">*</span>
                </label>
                <select
                  value={employmentStatus}
                  onChange={(e) => handleStatusChange(e.target.value as HrEmploymentStatus)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  required
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                  <option value="EXITED">Exited</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Exit Date {employmentStatus === 'EXITED' && <span className="text-rose-600">*</span>}
                </label>
                <input
                  type="date"
                  value={exitDate}
                  onChange={(e) => setExitDate(e.target.value)}
                  disabled={employmentStatus !== 'EXITED'}
                  min={joiningDate || undefined}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-400"
                  required={employmentStatus === 'EXITED'}
                />
                {employmentStatus === 'EXITED' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Must be on or after joining date.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Document Vault Attachments */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <h4 className="text-xs font-bold text-[#17365D]">
              Documents &amp; Notes (Optional)
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <HrDocumentPicker
                outletId={outletId}
                selectedDocumentId={aadhaarDocumentId}
                onSelectDocument={setAadhaarDocumentId}
                label="Aadhaar / Identity Proof Document"
                mode="document"
                helperText="Optional PDF, PNG, or JPEG stored in Document Vault."
              />

              <HrDocumentPicker
                outletId={outletId}
                selectedDocumentId={photoDocumentId}
                onSelectDocument={setPhotoDocumentId}
                label="Staff Photo Document"
                mode="photo"
                helperText="Optional PNG or JPEG photo stored in Document Vault."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Notes (Optional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="e.g. Uniform size L, prior outlet experience."
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] resize-none"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-sm font-semibold transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit || submitting}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-sm font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isEdit ? 'Update Staff Member' : 'Save Staff Member'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

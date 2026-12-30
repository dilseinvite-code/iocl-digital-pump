import React, { useState, useEffect } from 'react';
import { HrStaff, Document } from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../services/api';
import { PERMISSIONS } from '../../../shared/constants';
import {
  formatDisplayDate,
  formatDisplayDateTime,
  formatFileSize,
  formatHrEmploymentStatus,
  formatHrSkillCategory,
  getHrErrorMessage,
  getInitials,
  resolveHrDocument,
} from './hrUi';
import {
  X,
  Edit,
  Phone,
  Calendar,
  Shield,
  FileText,
  Image as ImageIcon,
  Clock,
  Loader2,
  AlertCircle,
  Briefcase,
  StickyNote,
} from 'lucide-react';

export interface HrStaffDetailPanelProps {
  staffId: string;
  outletId: string;
  refreshKey: number;
  onClose: () => void;
  onEdit?: (staff: HrStaff) => void;
  canEditStaff: boolean;
}

export const HrStaffDetailPanel: React.FC<HrStaffDetailPanelProps> = ({
  staffId,
  outletId,
  refreshKey,
  onClose,
  onEdit,
  canEditStaff,
}) => {
  const { hasPermission } = useAuth();
  const canReadDocs = hasPermission(PERMISSIONS.DOCUMENTS_READ);

  const [staff, setStaff] = useState<HrStaff | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    setIsLoading(true);
    setError(null);

    const fetchDetail = async () => {
      try {
        const staffPromise = apiFetch<HrStaff>(`/api/v1/hr/staff/${staffId}`);
        const docsPromise = canReadDocs
          ? apiFetch<Document[]>('/api/v1/documents')
          : Promise.resolve({ success: false, data: [] });

        const [staffRes, docsRes] = await Promise.allSettled([staffPromise, docsPromise]);

        if (isCancelled) return;

        if (staffRes.status === 'fulfilled' && staffRes.value.success && staffRes.value.data) {
          if (staffRes.value.data.outletId !== outletId) {
            setError('Staff member does not belong to the selected outlet.');
            setStaff(null);
          } else {
            setStaff(staffRes.value.data);
          }
        } else {
          const err =
            staffRes.status === 'fulfilled' ? staffRes.value.error : (staffRes as any).reason;
          setError(getHrErrorMessage(err));
          setStaff(null);
        }

        if (
          docsRes.status === 'fulfilled' &&
          docsRes.value.success &&
          Array.isArray(docsRes.value.data)
        ) {
          setDocuments(docsRes.value.data.filter((d: Document) => d.outletId === outletId));
        } else {
          setDocuments([]);
        }
      } catch (err: any) {
        if (!isCancelled) {
          setError(getHrErrorMessage(err));
          setStaff(null);
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchDetail();

    return () => {
      isCancelled = true;
    };
  }, [staffId, outletId, refreshKey, canReadDocs]);

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Loader2 className="w-4 h-4 text-[#C45E15] animate-spin" />
          <span>Loading staff details…</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    );
  }

  if (error || !staff) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#17365D]">Staff Member Details</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error || 'Unable to load staff details.'}</span>
        </div>
      </div>
    );
  }

  const statusDisplay = formatHrEmploymentStatus(staff.employmentStatus);
  const aadhaarDoc = resolveHrDocument(documents, staff.aadhaarDocumentId, outletId);
  const photoDoc = resolveHrDocument(documents, staff.photoDocumentId, outletId);

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      {/* Header Banner */}
      <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-lg shrink-0">
            {getInitials(staff.fullName)}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-[#17365D]">{staff.fullName}</h3>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusDisplay.badgeClass}`}
              >
                {statusDisplay.label}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-600 mt-0.5 flex-wrap">
              <span className="tabular-nums">{staff.employeeCode}</span>
              <span>•</span>
              <span>{staff.designationName || 'Staff Member'}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canEditStaff && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(staff)}
              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 transition flex items-center gap-1 text-xs font-semibold"
            >
              <Edit className="w-3.5 h-3.5 text-[#C45E15]" />
              <span>Edit</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/70 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="p-5 space-y-4 text-xs">
        {/* Identity & Employment Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Shield className="w-3.5 h-3.5 text-emerald-700" />
              <span>Identity (Aadhaar)</span>
            </div>
            <div className="tabular-nums text-sm font-bold text-[#17365D] tracking-wider">
              {staff.maskedAadhaar || `XXXX XXXX ${staff.aadhaarLast4}`}
            </div>
            <div className="text-[11px] text-slate-500">Masked privacy-safe view</div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Briefcase className="w-3.5 h-3.5 text-[#C45E15]" />
              <span>Designation</span>
            </div>
            <div className="text-sm font-bold text-[#17365D]">
              {staff.designationName || '—'}
            </div>
            <div className="text-[11px] text-slate-600 flex items-center gap-1.5 flex-wrap">
              <span className="tabular-nums">Code: {staff.designationCode || '—'}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                  formatHrSkillCategory(staff.designationSkillCategory).badgeClass
                }`}
              >
                {formatHrSkillCategory(staff.designationSkillCategory).label}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Calendar className="w-3.5 h-3.5 text-sky-700" />
              <span>Joining Date</span>
            </div>
            <div className="text-sm font-bold text-[#17365D] tabular-nums">
              {formatDisplayDate(staff.joiningDate)}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Clock className="w-3.5 h-3.5 text-rose-700" />
              <span>Exit Date</span>
            </div>
            <div className="text-sm font-bold text-[#17365D] tabular-nums">
              {staff.exitDate ? formatDisplayDate(staff.exitDate) : 'Active in service'}
            </div>
          </div>
        </div>

        {/* Emergency Contact */}
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
            <Phone className="w-3.5 h-3.5 text-emerald-700" />
            <span>Emergency Contact</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-sm text-[#17365D]">
              {staff.emergencyContactName}
            </span>
            <a
              href={`tel:${staff.emergencyContactPhone}`}
              className="tabular-nums font-semibold text-[#17365D] bg-white hover:bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-300 transition"
            >
              {staff.emergencyContactPhone}
            </a>
          </div>
        </div>

        {/* Notes */}
        {staff.notes && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <StickyNote className="w-3.5 h-3.5 text-amber-700" />
              <span>Notes</span>
            </div>
            <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
              {staff.notes}
            </p>
          </div>
        )}

        {/* Document Vault Attachments */}
        <div className="pt-2 border-t border-slate-200 space-y-2.5">
          <h4 className="text-xs font-bold text-[#17365D]">Document Vault Attachments</h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2.5">
              <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15] shrink-0 mt-0.5">
                <FileText className="w-4 h-4" />
              </div>
              <div className="truncate">
                <div className="font-semibold text-slate-800 text-xs truncate">
                  ID Proof Attachment
                </div>
                {staff.aadhaarDocumentId ? (
                  canReadDocs && aadhaarDoc ? (
                    <div className="text-[11px] text-slate-600 space-y-0.5 mt-0.5">
                      <div className="font-medium text-slate-800 truncate">{aadhaarDoc.name}</div>
                      <div>
                        {formatFileSize(aadhaarDoc.sizeBytes)} • {aadhaarDoc.mimeType || 'Document'}
                      </div>
                      <div className="text-emerald-700 font-semibold">Stored in vault</div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                      Stored in vault
                    </div>
                  )
                ) : (
                  <div className="text-[11px] text-slate-500 mt-0.5">No document attached</div>
                )}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2.5">
              <div className="p-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 shrink-0 mt-0.5">
                <ImageIcon className="w-4 h-4" />
              </div>
              <div className="truncate">
                <div className="font-semibold text-slate-800 text-xs truncate">
                  Staff Photo Attachment
                </div>
                {staff.photoDocumentId ? (
                  canReadDocs && photoDoc ? (
                    <div className="text-[11px] text-slate-600 space-y-0.5 mt-0.5">
                      <div className="font-medium text-slate-800 truncate">{photoDoc.name}</div>
                      <div>
                        {formatFileSize(photoDoc.sizeBytes)} • {photoDoc.mimeType || 'Image'}
                      </div>
                      <div className="text-sky-700 font-semibold">Stored in vault</div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-sky-700 font-semibold mt-0.5">
                      Stored in vault
                    </div>
                  )
                ) : (
                  <div className="text-[11px] text-slate-500 mt-0.5">No photo attached</div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>Enrolled: {formatDisplayDateTime(staff.createdAt)}</span>
          <span>Updated: {formatDisplayDateTime(staff.updatedAt)}</span>
        </div>
      </div>
    </div>
  );
};

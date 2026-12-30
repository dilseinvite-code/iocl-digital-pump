import React, { useState, useEffect } from 'react';
import { HrRosterAssignment } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  formatDisplayDate,
  formatDisplayDateTime,
  formatHrRosterStatus,
  getHrErrorMessage,
  getInitials,
} from './hrUi';
import {
  X,
  Edit,
  Calendar,
  Clock,
  AlertCircle,
  StickyNote,
  AlertTriangle,
  Loader2,
} from 'lucide-react';

export interface HrRosterDetailPanelProps {
  rosterId: string;
  outletId: string;
  refreshKey: number;
  onClose: () => void;
  onEdit?: (roster: HrRosterAssignment) => void;
  onCancelAssignment?: (roster: HrRosterAssignment) => void;
  canEditRoster: boolean;
}

export const HrRosterDetailPanel: React.FC<HrRosterDetailPanelProps> = ({
  rosterId,
  outletId,
  refreshKey,
  onClose,
  onEdit,
  onCancelAssignment,
  canEditRoster,
}) => {
  const [roster, setRoster] = useState<HrRosterAssignment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    setIsLoading(true);
    setError(null);

    const fetchDetail = async () => {
      try {
        const res = await apiFetch<HrRosterAssignment>(`/api/v1/hr/roster/${rosterId}`);
        if (isCancelled) return;

        if (res.success && res.data) {
          if (res.data.outletId !== outletId) {
            setError('Roster assignment belongs to a different outlet.');
            setRoster(null);
          } else {
            setRoster(res.data);
          }
        } else {
          setError(getHrErrorMessage(res.error));
          setRoster(null);
        }
      } catch (err: any) {
        if (!isCancelled) {
          setError(getHrErrorMessage(err));
          setRoster(null);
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
  }, [rosterId, outletId, refreshKey]);

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 text-[#C45E15] animate-spin" />
            <span>Loading shift details…</span>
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
      </div>
    );
  }

  if (error || !roster) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#17365D]">Roster Details</h3>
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
          <span>{error || 'Unable to load roster assignment details.'}</span>
        </div>
      </div>
    );
  }

  const statusDisplay = formatHrRosterStatus(roster.status);
  const isScheduled = roster.status === 'SCHEDULED';

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-base shrink-0">
            {getInitials(roster.staffName)}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-[#17365D]">
                {roster.staffName || 'Staff Member'}
              </h3>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusDisplay.badgeClass}`}
              >
                {statusDisplay.label}
              </span>
            </div>
            <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
              {roster.employeeCode || '—'} • {roster.designationName || '—'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canEditRoster && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(roster)}
              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 transition flex items-center gap-1 text-xs font-semibold"
            >
              <Edit className="w-3.5 h-3.5 text-[#C45E15]" />
              <span>Edit</span>
            </button>
          )}
          {canEditRoster && isScheduled && onCancelAssignment && (
            <button
              type="button"
              onClick={() => onCancelAssignment(roster)}
              className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 transition flex items-center gap-1 text-xs font-semibold"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Cancel</span>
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

      {/* Body Details */}
      <div className="p-5 space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Calendar className="w-3.5 h-3.5 text-sky-700" />
              <span>Roster Date</span>
            </div>
            <div className="text-sm font-bold text-[#17365D] tabular-nums">
              {formatDisplayDate(roster.rosterDate)}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <Clock className="w-3.5 h-3.5 text-[#C45E15]" />
              <span>Shift Timing</span>
            </div>
            <div className="text-sm font-bold text-[#17365D]">
              {roster.shiftTemplateName || roster.shiftTemplateCode || 'Shift'}
            </div>
            <div className="text-xs tabular-nums text-slate-600">
              {roster.shiftStartTime && roster.shiftEndTime
                ? `${roster.shiftStartTime} – ${roster.shiftEndTime}`
                : 'Standard Timings'}
            </div>
          </div>
        </div>

        {roster.notes && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-semibold">
              <StickyNote className="w-3.5 h-3.5 text-amber-700" />
              <span>Shift &amp; Duty Notes</span>
            </div>
            <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
              {roster.notes}
            </p>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>Scheduled: {formatDisplayDateTime(roster.createdAt)}</span>
          <span>Updated: {formatDisplayDateTime(roster.updatedAt)}</span>
        </div>
      </div>
    </div>
  );
};

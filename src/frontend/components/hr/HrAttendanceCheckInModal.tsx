import React, { useEffect, useState } from 'react';
import { X, MapPin, Crosshair, AlertCircle, ShieldCheck, Loader2 } from 'lucide-react';
import { HrRosterAssignment, HrAttendanceRecord } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { formatDisplayDate, formatGeolocationError, getHrErrorMessage } from './hrUi';

interface HrAttendanceCheckInModalProps {
  isOpen: boolean;
  onClose: () => void;
  outletId: string;
  mode: 'check-in' | 'check-out';
  attendanceRecord?: HrAttendanceRecord | null;
  scheduledRosters: HrRosterAssignment[];
  onSuccess: () => void;
  showFeedback: (type: 'success' | 'error', message: string) => void;
}

export const HrAttendanceCheckInModal: React.FC<HrAttendanceCheckInModalProps> = ({
  isOpen,
  onClose,
  outletId,
  mode,
  attendanceRecord,
  scheduledRosters,
  onSuccess,
  showFeedback,
}) => {
  const [selectedRosterId, setSelectedRosterId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isAcquiring, setIsAcquiring] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedRosterId('');
      setNotes('');
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isAcquiring) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isAcquiring, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'check-in' && !selectedRosterId) {
      setError('Please select a scheduled roster assignment.');
      return;
    }

    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser.');
      return;
    }

    setIsAcquiring(true);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;
        const accuracyMetres = position.coords.accuracy;

        try {
          let res: any;
          if (mode === 'check-in') {
            res = await apiFetch(`/api/v1/outlets/${outletId}/hr/attendance/check-in`, {
              method: 'POST',
              body: JSON.stringify({
                rosterAssignmentId: selectedRosterId,
                latitude,
                longitude,
                accuracyMetres,
                notes: notes.trim() || undefined,
              }),
            });
          } else if (attendanceRecord) {
            res = await apiFetch(
              `/api/v1/outlets/${outletId}/hr/attendance/${attendanceRecord.id}/check-out`,
              {
                method: 'POST',
                body: JSON.stringify({
                  latitude,
                  longitude,
                  accuracyMetres,
                  notes: notes.trim() || undefined,
                }),
              }
            );
          }

          if (res && res.success) {
            showFeedback(
              'success',
              mode === 'check-in'
                ? 'Attendance checked in successfully.'
                : 'Attendance checked out successfully.'
            );
            onSuccess();
            onClose();
          } else {
            const errCode = res?.error?.code || res?.error;
            setError(getHrErrorMessage(errCode));
          }
        } catch (err: any) {
          setError(getHrErrorMessage(err));
        } finally {
          setIsAcquiring(false);
        }
      },
      (geoErr) => {
        setIsAcquiring(false);
        setError(formatGeolocationError(geoErr));
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-modal-title"
      onClick={() => {
        if (!isAcquiring) onClose();
      }}
    >
      <div
        className="relative w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 flex items-center justify-between border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Crosshair className="w-5 h-5" />
            </div>
            <div>
              <h3 id="attendance-modal-title" className="text-base font-bold text-[#17365D]">
                {mode === 'check-in' ? 'Staff Check-In' : 'Staff Check-Out'}
              </h3>
              <p className="text-xs text-slate-600">
                {mode === 'check-in'
                  ? 'Capture GPS location and verify geofence'
                  : 'Record check-out location and time'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isAcquiring}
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

          {mode === 'check-in' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Scheduled Roster Assignment <span className="text-rose-600">*</span>
              </label>
              {scheduledRosters.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  No scheduled roster assignments available for check-in at this outlet.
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
                      {r.staffName || r.staffId} ({r.employeeCode || 'EMP'}) •{' '}
                      {formatDisplayDate(r.rosterDate)} •{' '}
                      {r.shiftTemplateName || r.shiftTemplateCode || 'Shift'}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {mode === 'check-out' && attendanceRecord && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Staff</span>
                <span className="font-semibold text-[#17365D]">
                  {attendanceRecord.staffName || attendanceRecord.staffId}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Date</span>
                <span className="font-medium text-slate-800 tabular-nums">
                  {formatDisplayDate(attendanceRecord.attendanceDate)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Check-In Time</span>
                <span className="font-medium text-slate-800 tabular-nums">
                  {new Date(attendanceRecord.checkInAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add any remarks or observations…"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] resize-none"
            />
          </div>

          <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start gap-2.5">
            <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-sky-700" />
            <span>
              Your browser will ask for GPS location permission to verify you are at the outlet.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isAcquiring}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                isAcquiring ||
                (mode === 'check-in' && (!selectedRosterId || scheduledRosters.length === 0))
              }
              className="min-h-[40px] px-5 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm flex items-center gap-2 transition disabled:opacity-50"
            >
              {isAcquiring ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Getting GPS…</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {mode === 'check-in'
                      ? 'Capture Location & Check In'
                      : 'Capture Location & Check Out'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

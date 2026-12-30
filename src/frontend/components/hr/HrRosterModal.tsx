import React, { useState, useEffect } from 'react';
import {
  HrRosterAssignment,
  HrStaff,
  ShiftTemplate,
  HrRosterStatus,
  Nozzle,
} from '../../../shared/types';
import { dutyTypes, dutyDates, getSuggestedDuty } from '../../../shared/dutyRange';
import { apiFetch } from '../../services/api';
import {
  canSubmitHrRoster,
  getHrErrorMessage,
  getEligibleRosterStaff,
  getEligibleRosterShiftTemplates,
  getLocalDateInputValue,
  formatDisplayDate,
} from './hrUi';
import {
  X,
  Calendar,
  Edit,
  AlertCircle,
  Loader2,
  AlertTriangle,
  Plus,
  Check,
} from 'lucide-react';

export interface HrRosterModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  outletId: string;
  roster: HrRosterAssignment | null;
  staffList: HrStaff[];
  shiftTemplates: ShiftTemplate[];
  canReadShiftTemplates: boolean;
  existingRosterList?: HrRosterAssignment[];
  onClose: () => void;
  onSuccess: (saved: HrRosterAssignment) => void;
  canAssignNozzles?: boolean;
  onRangeSuccess?: (days: number) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function addDays(base: Date, days: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

export const HrRosterModal: React.FC<HrRosterModalProps> = ({
  isOpen,
  mode,
  outletId,
  roster,
  staffList,
  shiftTemplates,
  canReadShiftTemplates,
  existingRosterList = [],
  onClose,
  onSuccess,
  canAssignNozzles = false,
  onRangeSuccess,
}) => {
  const isEdit = mode === 'edit' && !!roster;

  const [toDate, setToDate] = useState('');
  const [dutyType, setDutyType] = useState<(typeof dutyTypes)[number]>('Other Duties');
  const [dutyLocation, setDutyLocation] = useState('');
  const [nozzles, setNozzles] = useState<Nozzle[]>([]);
  const [nozzleIds, setNozzleIds] = useState<string[]>([]);
  const [excludedWeekdays, setExcludedWeekdays] = useState<number[]>([]);
  const [excludedDatesList, setExcludedDatesList] = useState<string[]>([]);
  const [pendingOffDate, setPendingOffDate] = useState('');
  const [nozzleError, setNozzleError] = useState('');
  const [staffId, setStaffId] = useState('');
  const [rosterDate, setRosterDate] = useState('');
  const [shiftTemplateId, setShiftTemplateId] = useState('');
  const [status, setStatus] = useState<HrRosterStatus>('SCHEDULED');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || isEdit || !canAssignNozzles) return;
    let live = true;
    setNozzles([]);
    setNozzleError('');
    apiFetch<Nozzle[]>('/api/v1/outlets/' + outletId + '/nozzles')
      .then((r) => {
        if (live) {
          if (r.success && r.data) setNozzles(r.data.filter((n) => n.status === 'ACTIVE'));
          else setNozzleError('Could not load nozzles.');
        }
      })
      .catch(() => {
        if (live) setNozzleError('Could not load nozzles.');
      });
    return () => {
      live = false;
    };
  }, [isOpen, isEdit, canAssignNozzles, outletId]);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (isEdit && roster) {
        setStaffId(roster.staffId || '');
        setRosterDate(roster.rosterDate ? roster.rosterDate.slice(0, 10) : '');
        setShiftTemplateId(roster.shiftTemplateId || '');
        setStatus(roster.status || 'SCHEDULED');
        setNotes(roster.notes || '');
      } else {
        const today = getLocalDateInputValue();
        setStaffId('');
        setRosterDate(today);
        setToDate(today);
        setDutyType('Other Duties');
        setDutyLocation('');
        setNozzleIds([]);
        setExcludedWeekdays([]);
        setExcludedDatesList([]);
        setPendingOffDate('');
        setShiftTemplateId('');
        setStatus('SCHEDULED');
        setNotes('');
      }
    }
  }, [isOpen, isEdit, roster]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const eligibleStaff = getEligibleRosterStaff(
    staffList,
    isEdit && roster ? roster.staffId : null,
    outletId
  );

  const eligibleShiftTemplates = getEligibleRosterShiftTemplates(
    shiftTemplates,
    isEdit && roster ? roster.shiftTemplateId : null,
    outletId
  );

  const hasPotentialConflict =
    staffId &&
    rosterDate &&
    existingRosterList.some(
      (r) =>
        r.staffId === staffId &&
        r.rosterDate.slice(0, 10) === rosterDate &&
        (!isEdit || r.id !== roster?.id)
    );

  let rangeDays: string[] = [];
  let rangeError = '';
  if (!isEdit) {
    try {
      rangeDays = dutyDates(rosterDate, toDate, excludedWeekdays, excludedDatesList);
    } catch (e) {
      rangeError = (e as Error).message;
    }
  }

  const canSubmit =
    canReadShiftTemplates &&
    (isEdit ||
      (!rangeError &&
        (dutyType === 'Fuel Dispensing'
          ? canAssignNozzles && nozzleIds.length > 0 && nozzleIds.length <= 12
          : !!dutyLocation.trim()))) &&
    canSubmitHrRoster({ staffId, rosterDate, shiftTemplateId, status }, isEdit);

  const applyRangeShortcut = (preset: 'today' | 'tomorrow' | 'week' | 'month') => {
    const now = new Date();
    if (preset === 'today') {
      const d = getLocalDateInputValue(now);
      setRosterDate(d);
      setToDate(d);
    } else if (preset === 'tomorrow') {
      const d = getLocalDateInputValue(addDays(now, 1));
      setRosterDate(d);
      setToDate(d);
    } else if (preset === 'week') {
      setRosterDate(getLocalDateInputValue(now));
      setToDate(getLocalDateInputValue(addDays(now, 6)));
    } else {
      const start = getLocalDateInputValue(now);
      const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setRosterDate(start);
      setToDate(getLocalDateInputValue(endOfMonth));
    }
  };

  const handleAddOffDate = () => {
    if (!pendingOffDate) return;
    if (!excludedDatesList.includes(pendingOffDate)) {
      setExcludedDatesList((prev) => [...prev, pendingOffDate].sort());
    }
    setPendingOffDate('');
  };

  const handleSelectAllNozzles = () => {
    setNozzleIds(nozzles.slice(0, 12).map((n) => n.id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;

    setSubmitting(true);
    setError(null);

    try {
      if (isEdit && roster) {
        const payload = {
          staffId,
          rosterDate,
          shiftTemplateId,
          status,
          notes: notes.trim() ? notes.trim() : null,
        };

        const res = await apiFetch<HrRosterAssignment>(`/api/v1/hr/roster/${roster.id}`, {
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
        const res = await apiFetch<{ createdDays: number }>(
          '/api/v1/outlets/' + outletId + '/hr/roster/range',
          {
            method: 'POST',
            body: JSON.stringify({
              staffId,
              fromDate: rosterDate,
              toDate,
              shiftTemplateId,
              dutyType,
              dutyLocation: dutyLocation.trim(),
              nozzleIds: dutyType === 'Fuel Dispensing' ? nozzleIds : [],
              excludedWeekdays,
              excludedDates: excludedDatesList,
              notes: notes.trim() || null,
            }),
          }
        );
        if (res.success && res.data) {
          onRangeSuccess?.(res.data.createdDays);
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
      aria-labelledby="roster-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl shadow-2xl max-h-[92dvh] overflow-y-auto my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 rounded-t-2xl sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-50 border border-orange-200 text-[#C45E15]">
              {isEdit ? <Edit className="w-5 h-5" /> : <Calendar className="w-5 h-5" />}
            </div>
            <div>
              <h3 id="roster-modal-title" className="text-base font-bold text-[#17365D]">
                {isEdit ? 'Edit Shift Assignment' : 'Assign Duty / Shift'}
              </h3>
              <p className="text-xs text-slate-600">
                {isEdit
                  ? `Update schedule for ${roster?.staffName || 'employee'}`
                  : 'Quickly schedule one day or a full date range'}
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

        {/* Warning if no shift-template access */}
        {!canReadShiftTemplates && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Shift template access is required to assign or change roster shifts.</span>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Step 1: Staff & Shift */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Staff Member <span className="text-rose-600">*</span>
              </label>
              <select
                value={staffId}
                onChange={(e) => {
                  const id = e.target.value;
                  setStaffId(id);
                  if (!isEdit) {
                    const selected = eligibleStaff.find((s) => s.id === id);
                    setDutyType(getSuggestedDuty(selected));
                    setNozzleIds([]);
                    setDutyLocation('');
                    setError(null);
                  }
                }}
                disabled={!canReadShiftTemplates}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-500"
                required
              >
                <option value="">Select staff member…</option>
                {eligibleStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.employeeCode}) • {s.designationName || 'Staff'}{' '}
                    {s.employmentStatus !== 'ACTIVE' ? `[${s.employmentStatus}]` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Shift Template <span className="text-rose-600">*</span>
              </label>
              <select
                value={shiftTemplateId}
                onChange={(e) => setShiftTemplateId(e.target.value)}
                disabled={!canReadShiftTemplates}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-500"
                required
              >
                <option value="">Select shift…</option>
                {eligibleShiftTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.code}) • {t.startTime}–{t.endTime}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Step 2: Dates */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#17365D]">
                {isEdit ? 'Roster Date' : 'Duty Dates'}
              </span>
              {!isEdit && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyRangeShortcut('today')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRangeShortcut('tomorrow')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
                  >
                    Tomorrow
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRangeShortcut('week')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
                  >
                    Next 7 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRangeShortcut('month')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
                  >
                    This Month
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {isEdit ? 'Date' : 'From Date'} <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={rosterDate}
                  onChange={(e) => {
                    setRosterDate(e.target.value);
                    if (!isEdit && toDate < e.target.value) setToDate(e.target.value);
                  }}
                  disabled={!canReadShiftTemplates}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100"
                  required
                />
              </div>

              {!isEdit && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    To Date <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="date"
                    value={toDate}
                    min={rosterDate}
                    onChange={(e) => setToDate(e.target.value)}
                    disabled={!canReadShiftTemplates}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100"
                    required
                  />
                </div>
              )}
            </div>

            {/* Weekly Off & Excluded Off Dates (create mode) */}
            {!isEdit && (
              <div className="pt-2 border-t border-slate-200 space-y-3">
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-2">Weekly off (optional)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((dayLabel, i) => {
                      const active = excludedWeekdays.includes(i);
                      return (
                        <button
                          key={dayLabel}
                          type="button"
                          onClick={() =>
                            setExcludedWeekdays((old) =>
                              old.includes(i) ? old.filter((x) => x !== i) : [...old, i]
                            )
                          }
                          aria-pressed={active}
                          className={`min-w-[46px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition flex items-center justify-center gap-1 ${
                            active
                              ? 'bg-[#17365D] border-[#17365D] text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {active && <Check className="w-3 h-3" />}
                          {dayLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">
                    Specific off / holiday dates (optional)
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={pendingOffDate}
                      min={rosterDate || undefined}
                      max={toDate || undefined}
                      onChange={(e) => setPendingOffDate(e.target.value)}
                      className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                    />
                    <button
                      type="button"
                      onClick={handleAddOffDate}
                      disabled={!pendingOffDate}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-[#17365D] transition flex items-center gap-1 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Off Date
                    </button>
                  </div>
                  {excludedDatesList.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {excludedDatesList.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium tabular-nums"
                        >
                          {formatDisplayDate(d)}
                          <button
                            type="button"
                            onClick={() =>
                              setExcludedDatesList((prev) => prev.filter((x) => x !== d))
                            }
                            aria-label={`Remove ${d}`}
                            className="hover:text-amber-950 transition"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step 3: Duty Type & Location / Nozzles (create mode) */}
          {!isEdit && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Duty Type <span className="text-rose-600">*</span>
                </label>
                <select
                  value={dutyType}
                  onChange={(e) => {
                    setDutyType(e.target.value as (typeof dutyTypes)[number]);
                    setNozzleIds([]);
                    setDutyLocation('');
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                >
                  {dutyTypes.map((x) => (
                    <option key={x} value={x} disabled={x === 'Fuel Dispensing' && !canAssignNozzles}>
                      {x}
                    </option>
                  ))}
                </select>
                {staffId && (
                  <p className="text-xs text-slate-500 mt-1">
                    Suggested automatically from the employee&apos;s designation. Change it if needed.
                  </p>
                )}
              </div>

              {dutyType === 'Fuel Dispensing' && !canAssignNozzles ? (
                <p
                  role="alert"
                  className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800"
                >
                  Fuel dispensing requires nozzle assignment and read permissions. Ask an authorized user to assign fuel duty, or choose a different duty.
                </p>
              ) : dutyType === 'Fuel Dispensing' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Select Nozzles ({nozzleIds.length} / max 12)
                    </span>
                    {nozzles.length > 0 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSelectAllNozzles}
                          className="text-xs font-semibold text-[#17365D] hover:underline"
                        >
                          Select All
                        </button>
                        {nozzleIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setNozzleIds([])}
                            className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {nozzleError && (
                    <p role="alert" className="text-xs text-rose-700">
                      {nozzleError}
                    </p>
                  )}
                  {!nozzleError && nozzles.length === 0 && (
                    <p className="text-xs text-slate-500">
                      No active nozzles available yet. Check outlet configuration or reload.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-auto pr-1">
                    {nozzles.map((n) => {
                      const checked = nozzleIds.includes(n.id);
                      const disabled = !checked && nozzleIds.length >= 12;
                      return (
                        <label
                          key={n.id}
                          className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition ${
                            checked
                              ? 'bg-orange-50 border-orange-300 text-[#17365D]'
                              : disabled
                              ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={(e) =>
                              setNozzleIds((old) =>
                                e.target.checked ? [...old, n.id] : old.filter((id) => id !== n.id)
                              )
                            }
                            className="h-4 w-4 rounded border-slate-300 text-[#C45E15] focus:ring-[#C45E15]"
                          />
                          <span className="tabular-nums">
                            DU {n.dispenserNumber || '—'} / N{n.nozzleNumber} · {n.productCode || 'Fuel'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Duty Station / Area <span className="text-rose-600">*</span>
                  </label>
                  <input
                    required
                    value={dutyLocation}
                    maxLength={300}
                    onChange={(e) => setDutyLocation(e.target.value)}
                    placeholder={
                      dutyType === 'Housekeeping & Cleaning'
                        ? 'e.g. Toilets, office, forecourt'
                        : dutyType === 'Air Pump / Air Tower'
                        ? 'e.g. Air Pump 1'
                        : 'Enter duty station or area'
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                  />
                </div>
              )}

              {/* Live Summary Strip */}
              <div
                className={`rounded-lg px-3 py-2 text-xs font-medium border ${
                  rangeError
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
                }`}
              >
                {rangeError ? (
                  rangeError
                ) : (
                  <span className="tabular-nums">
                    <strong>{rangeDays.length}</strong> duty day{rangeDays.length === 1 ? '' : 's'}
                    {dutyType === 'Fuel Dispensing' && (
                      <>
                        {' '}
                        · <strong>{nozzleIds.length}</strong> nozzle
                        {nozzleIds.length === 1 ? '' : 's'} selected
                      </>
                    )}
                    . Existing duties and approved leave are protected.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Potential collision warning */}
          {hasPotentialConflict && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>A shift is already scheduled for this staff member on this date.</span>
            </div>
          )}

          {/* Status (Edit only) */}
          {isEdit && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Assignment Status <span className="text-rose-600">*</span>
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as HrRosterStatus)}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                required
              >
                <option value="SCHEDULED">Scheduled</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <p className="text-xs text-slate-500 mt-1">
                Cancelled indicates a revoked shift plan (does not mark attendance).
              </p>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Notes (Optional)
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Assigned to Island 1 & 2 fuel dispensers."
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] resize-none"
            />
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
              <span>{isEdit ? 'Update Assignment' : 'Save Duty Range'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

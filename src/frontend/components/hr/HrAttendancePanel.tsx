import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertCircle,
  LogOut,
  Loader2,
  X,
} from 'lucide-react';
import {
  HrAttendanceRecord,
  HrRosterAssignment,
  ShiftTemplate,
  HrStaff,
} from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  buildHrAttendanceQueryParams,
  formatDisplayDate,
  formatHrAttendanceStatus,
  getHrErrorMessage,
  getLocalDateInputValue,
  validateHrAttendanceDateRange,
} from './hrUi';
import { HrAttendanceCheckInModal } from './HrAttendanceCheckInModal';

interface HrAttendancePanelProps {
  outletId: string;
  canWriteAttendance: boolean;
  staffList: HrStaff[];
  shiftTemplates: ShiftTemplate[];
  showFeedback: (type: 'success' | 'error', message: string) => void;
  attendanceRefreshKey?: number;
}

export const HrAttendancePanel: React.FC<HrAttendancePanelProps> = ({
  outletId,
  canWriteAttendance,
  staffList,
  shiftTemplates,
  showFeedback,
  attendanceRefreshKey,
}) => {
  const [attendanceRecords, setAttendanceRecords] = useState<HrAttendanceRecord[]>([]);
  const [scheduledRosters, setScheduledRosters] = useState<HrRosterAssignment[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Filters
  const [dateFilter, setDateFilter] = useState<string>('');
  const [fromDateFilter, setFromDateFilter] = useState<string>('');
  const [toDateFilter, setToDateFilter] = useState<string>('');
  const [staffFilter, setStaffFilter] = useState<string>('');
  const [shiftFilter, setShiftFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Modals
  const [checkInModalOpen, setCheckInModalOpen] = useState<boolean>(false);
  const [checkOutModalOpen, setCheckOutModalOpen] = useState<boolean>(false);
  const [selectedRecordForCheckout, setSelectedRecordForCheckout] =
    useState<HrAttendanceRecord | null>(null);

  useEffect(() => {
    setCheckInModalOpen(false);
    setCheckOutModalOpen(false);
    setSelectedRecordForCheckout(null);
    setDateFilter('');
    setFromDateFilter('');
    setToDateFilter('');
    setStaffFilter('');
    setShiftFilter('');
    setStatusFilter('');
    setAttendanceRecords([]);
    setScheduledRosters([]);
  }, [outletId]);

  const fetchData = useCallback(
    async (isRefresh = false) => {
      if (!outletId) return;

      const dateVal = validateHrAttendanceDateRange(fromDateFilter, toDateFilter);
      if (!dateVal.valid) {
        showFeedback('error', dateVal.error || 'Invalid date range.');
        return;
      }

      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);

      try {
        const queryParams = buildHrAttendanceQueryParams({
          date: dateFilter,
          fromDate: fromDateFilter,
          toDate: toDateFilter,
          staffId: staffFilter,
          shiftTemplateId: shiftFilter,
          status: statusFilter,
        });

        const [attRes, rosterRes] = await Promise.all([
          apiFetch<HrAttendanceRecord[]>(`/api/v1/outlets/${outletId}/hr/attendance${queryParams}`),
          apiFetch<HrRosterAssignment[]>(`/api/v1/outlets/${outletId}/hr/roster?status=SCHEDULED`),
        ]);

        if (attRes.success && Array.isArray(attRes.data)) {
          setAttendanceRecords(attRes.data);
        } else {
          setAttendanceRecords([]);
          if (attRes.error) showFeedback('error', getHrErrorMessage(attRes.error));
        }

        if (rosterRes.success && Array.isArray(rosterRes.data)) {
          setScheduledRosters(rosterRes.data);
        } else {
          setScheduledRosters([]);
          if (rosterRes.error && !attRes.error) {
            showFeedback('error', getHrErrorMessage(rosterRes.error));
          }
        }
      } catch (err: any) {
        showFeedback('error', getHrErrorMessage(err));
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [
      outletId,
      dateFilter,
      fromDateFilter,
      toDateFilter,
      staffFilter,
      shiftFilter,
      statusFilter,
      showFeedback,
    ]
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (attendanceRefreshKey && attendanceRefreshKey > 0 && outletId) {
      fetchData(true);
    }
  }, [attendanceRefreshKey, outletId, fetchData]);

  const handleClearFilters = () => {
    setDateFilter('');
    setFromDateFilter('');
    setToDateFilter('');
    setStaffFilter('');
    setShiftFilter('');
    setStatusFilter('');
  };

  const today = getLocalDateInputValue();
  const hasFilters = Boolean(
    dateFilter || fromDateFilter || toDateFilter || staffFilter || shiftFilter || statusFilter
  );

  return (
    <div className="space-y-4">
      {/* Header & Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Staff Attendance</h3>
              <p className="text-xs text-slate-600">
                Track shift check-ins, check-outs, and GPS verification ({attendanceRecords.length}{' '}
                shown)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fetchData(true)}
              disabled={isRefreshing}
              className="min-h-[40px] px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg border border-slate-300 flex items-center gap-1.5 transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#17365D] ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>

            {canWriteAttendance && (
              <button
                type="button"
                onClick={() => setCheckInModalOpen(true)}
                className="min-h-[40px] px-4 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg shadow-sm flex items-center gap-1.5 transition"
              >
                <Plus className="w-4 h-4" />
                <span>Check In Staff</span>
              </button>
            )}
          </div>
        </div>

        {/* Quick Shortcuts */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1">Quick Date:</span>
            <button
              type="button"
              onClick={() => {
                setFromDateFilter('');
                setToDateFilter('');
                setDateFilter(dateFilter === today ? '' : today);
              }}
              className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                dateFilter === today
                  ? 'bg-[#17365D] border-[#17365D] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Today
            </button>
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-600 transition"
              >
                All Dates
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { value: '', label: 'All' },
              { value: 'CHECKED_IN', label: 'Checked In' },
              { value: 'CHECKED_OUT', label: 'Checked Out' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ] as const).map((chip) => {
              const active = statusFilter === chip.value;
              return (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => setStatusFilter(chip.value)}
                  className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                    active
                      ? 'bg-[#17365D] border-[#17365D] text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Filter Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Exact Date</label>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={fromDateFilter}
              onChange={(e) => setFromDateFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={toDateFilter}
              onChange={(e) => setToDateFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Staff Member</label>
            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            >
              <option value="">All Staff</option>
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.employeeCode})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Shift</label>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            >
              <option value="">All Shifts</option>
              {shiftTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name || t.code}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            {hasFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear Filters</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Attendance Table / Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading attendance records…</span>
        </div>
      ) : attendanceRecords.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2 shadow-sm">
          <h4 className="text-sm font-bold text-[#17365D]">
            {hasFilters ? 'No matching attendance records' : 'No attendance recorded yet'}
          </h4>
          <p className="text-xs text-slate-600">
            {hasFilters
              ? 'Try clearing or widening your filters.'
              : 'Use Check In Staff to log GPS-verified shift attendance.'}
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Date &amp; Shift</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Check-In</th>
                  <th className="py-3 px-4">Check-Out</th>
                  <th className="py-3 px-4">Geofence</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {attendanceRecords.map((rec) => {
                  const statusInfo = formatHrAttendanceStatus(rec.status);
                  const isInside = rec.checkInInsideGeofence === 1;

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#17365D]">
                          {rec.staffName || 'Staff Member'}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {rec.employeeCode || '—'} • {rec.designationName || 'Staff'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 tabular-nums">
                          {formatDisplayDate(rec.attendanceDate)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {rec.shiftTemplateName || rec.shiftTemplateCode || 'Shift'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusInfo.badgeClass}`}
                        >
                          {statusInfo.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <div className="font-medium text-slate-800">
                          {new Date(rec.checkInAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          ±{Math.round(rec.checkInAccuracyMetres)}m
                        </div>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {rec.checkOutAt ? (
                          <>
                            <div className="font-medium text-slate-800">
                              {new Date(rec.checkOutAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {rec.checkOutAccuracyMetres
                                ? `±${Math.round(rec.checkOutAccuracyMetres)}m`
                                : '—'}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        {isInside ? (
                          <span className="inline-flex items-center gap-1 text-emerald-800 font-medium text-xs">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" /> Inside (
                            {Math.round(rec.checkInDistanceMetres)}m)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-800 font-medium text-xs">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-700" /> Outside (
                            {Math.round(rec.checkInDistanceMetres)}m)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {rec.status === 'CHECKED_IN' && canWriteAttendance && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRecordForCheckout(rec);
                              setCheckOutModalOpen(true);
                            }}
                            className="px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-[#C45E15] font-semibold rounded-lg border border-orange-200 text-xs inline-flex items-center gap-1.5 transition"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Check Out</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {attendanceRecords.map((rec) => {
              const statusInfo = formatHrAttendanceStatus(rec.status);
              const isInside = rec.checkInInsideGeofence === 1;
              return (
                <div key={rec.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#17365D] text-sm">
                        {rec.staffName || 'Staff Member'}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {rec.employeeCode || '—'} • {formatDisplayDate(rec.attendanceDate)} •{' '}
                        {rec.shiftTemplateName || rec.shiftTemplateCode || 'Shift'}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${statusInfo.badgeClass}`}
                    >
                      {statusInfo.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200 tabular-nums">
                    <div>
                      <span className="text-[11px] text-slate-500 block">Check-In</span>
                      <span className="font-semibold text-slate-800">
                        {new Date(rec.checkInAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        (±{Math.round(rec.checkInAccuracyMetres)}m)
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Check-Out</span>
                      <span className="font-semibold text-slate-800">
                        {rec.checkOutAt
                          ? new Date(rec.checkOutAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums ${
                        isInside ? 'text-emerald-800' : 'text-amber-800'
                      }`}
                    >
                      {isInside ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5" />
                      )}
                      {isInside ? 'Inside' : 'Outside'} ({Math.round(rec.checkInDistanceMetres)}m)
                    </span>
                    {rec.status === 'CHECKED_IN' && canWriteAttendance && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRecordForCheckout(rec);
                          setCheckOutModalOpen(true);
                        }}
                        className="min-h-[34px] px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-[#C45E15] font-semibold rounded-lg border border-orange-200 text-xs inline-flex items-center gap-1.5"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Check Out</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Check-In Modal */}
      <HrAttendanceCheckInModal
        isOpen={checkInModalOpen}
        onClose={() => setCheckInModalOpen(false)}
        outletId={outletId}
        mode="check-in"
        scheduledRosters={scheduledRosters}
        onSuccess={() => fetchData(true)}
        showFeedback={showFeedback}
      />

      {/* Check-Out Modal */}
      <HrAttendanceCheckInModal
        isOpen={checkOutModalOpen}
        onClose={() => {
          setCheckOutModalOpen(false);
          setSelectedRecordForCheckout(null);
        }}
        outletId={outletId}
        mode="check-out"
        attendanceRecord={selectedRecordForCheckout}
        scheduledRosters={[]}
        onSuccess={() => fetchData(true)}
        showFeedback={showFeedback}
      />
    </div>
  );
};

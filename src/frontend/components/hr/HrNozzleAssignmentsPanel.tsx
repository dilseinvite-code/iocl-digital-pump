import React, { useState, useEffect, useCallback } from 'react';
import {
  Fuel,
  RefreshCw,
  Plus,
  Ban,
  Loader2,
  X,
} from 'lucide-react';
import {
  HrNozzleAssignment,
  HrRosterAssignment,
  Nozzle,
  ShiftTemplate,
  HrStaff,
} from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  buildHrNozzleAssignmentQueryParams,
  formatDisplayDate,
  formatHrNozzleStatus,
  getHrErrorMessage,
  getLocalDateInputValue,
  validateHrNozzleDateRange,
} from './hrUi';
import { HrNozzleAssignmentModal } from './HrNozzleAssignmentModal';
import {
  ReceiptConfirmDialog,
  type ReceiptConfirmConfig,
} from '../pump/ReceiptConfirmDialog';

interface HrNozzleAssignmentsPanelProps {
  outletId: string;
  canWriteNozzleAssignment: boolean;
  staffList: HrStaff[];
  shiftTemplates: ShiftTemplate[];
  showFeedback: (type: 'success' | 'error', message: string) => void;
  nozzleAssignmentRefreshKey?: number;
}

export const HrNozzleAssignmentsPanel: React.FC<HrNozzleAssignmentsPanelProps> = ({
  outletId,
  canWriteNozzleAssignment,
  staffList,
  shiftTemplates,
  showFeedback,
  nozzleAssignmentRefreshKey,
}) => {
  const [assignments, setAssignments] = useState<HrNozzleAssignment[]>([]);
  const [scheduledRosters, setScheduledRosters] = useState<HrRosterAssignment[]>([]);
  const [nozzles, setNozzles] = useState<Nozzle[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);

  // Filters
  const [dateFilter, setDateFilter] = useState<string>('');
  const [fromDateFilter, setFromDateFilter] = useState<string>('');
  const [toDateFilter, setToDateFilter] = useState<string>('');
  const [staffFilter, setStaffFilter] = useState<string>('');
  const [nozzleFilter, setNozzleFilter] = useState<string>('');
  const [shiftFilter, setShiftFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Modal
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);

  useEffect(() => {
    setIsModalOpen(false);
    setConfirmConfig(null);
    setDateFilter('');
    setFromDateFilter('');
    setToDateFilter('');
    setStaffFilter('');
    setNozzleFilter('');
    setShiftFilter('');
    setStatusFilter('');
    setAssignments([]);
    setScheduledRosters([]);
    setNozzles([]);
  }, [outletId]);

  const fetchData = useCallback(
    async (isRefresh = false) => {
      if (!outletId) return;

      const dateVal = validateHrNozzleDateRange(fromDateFilter, toDateFilter);
      if (!dateVal.valid) {
        showFeedback('error', dateVal.error || 'Invalid date range.');
        return;
      }

      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);

      try {
        const queryParams = buildHrNozzleAssignmentQueryParams({
          date: dateFilter,
          fromDate: fromDateFilter,
          toDate: toDateFilter,
          staffId: staffFilter,
          nozzleId: nozzleFilter,
          shiftTemplateId: shiftFilter,
          status: statusFilter,
        });

        const [assignRes, rosterRes, nozzleRes] = await Promise.all([
          apiFetch<HrNozzleAssignment[]>(
            `/api/v1/outlets/${outletId}/hr/nozzle-assignments${queryParams}`
          ),
          apiFetch<HrRosterAssignment[]>(`/api/v1/outlets/${outletId}/hr/roster?status=SCHEDULED`),
          apiFetch<Nozzle[]>(`/api/v1/outlets/${outletId}/nozzles`),
        ]);

        if (assignRes.success && Array.isArray(assignRes.data)) {
          setAssignments(assignRes.data);
        } else {
          setAssignments([]);
          if (assignRes.error) showFeedback('error', getHrErrorMessage(assignRes.error));
        }

        if (rosterRes.success && Array.isArray(rosterRes.data)) {
          setScheduledRosters(rosterRes.data);
        } else {
          setScheduledRosters([]);
          if (rosterRes.error && !assignRes.error) {
            showFeedback('error', getHrErrorMessage(rosterRes.error));
          }
        }

        if (nozzleRes.success && Array.isArray(nozzleRes.data)) {
          setNozzles(nozzleRes.data);
        } else {
          setNozzles([]);
          if (nozzleRes.error && !assignRes.error && !rosterRes.error) {
            showFeedback('error', getHrErrorMessage(nozzleRes.error));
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
      nozzleFilter,
      shiftFilter,
      statusFilter,
      showFeedback,
    ]
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (nozzleAssignmentRefreshKey && nozzleAssignmentRefreshKey > 0 && outletId) {
      fetchData(true);
    }
  }, [nozzleAssignmentRefreshKey, outletId, fetchData]);

  const requestCancelAssignment = (assn: HrNozzleAssignment) => {
    setConfirmConfig({
      title: 'Cancel Nozzle Assignment',
      description: `Cancel Nozzle #${assn.nozzleNumber || '—'} assignment for ${
        assn.staffName || 'this staff member'
      } on ${formatDisplayDate(assn.assignmentDate)}?`,
      confirmLabel: 'Cancel Assignment',
      cancelLabel: 'Keep Assigned',
      tone: 'danger',
      onConfirm: async () => {
        setIsCancelling(true);
        try {
          const res = await apiFetch(
            `/api/v1/outlets/${outletId}/hr/nozzle-assignments/${assn.id}/cancel`,
            { method: 'PATCH' }
          );
          if (res.success) {
            showFeedback('success', 'Nozzle assignment cancelled successfully.');
            setConfirmConfig(null);
            fetchData(true);
          } else {
            showFeedback('error', getHrErrorMessage(res.error));
          }
        } catch (err: any) {
          showFeedback('error', getHrErrorMessage(err));
        } finally {
          setIsCancelling(false);
        }
      },
    });
  };

  const handleClearFilters = () => {
    setDateFilter('');
    setFromDateFilter('');
    setToDateFilter('');
    setStaffFilter('');
    setNozzleFilter('');
    setShiftFilter('');
    setStatusFilter('');
  };

  const today = getLocalDateInputValue();
  const hasFilters = Boolean(
    dateFilter ||
      fromDateFilter ||
      toDateFilter ||
      staffFilter ||
      nozzleFilter ||
      shiftFilter ||
      statusFilter
  );

  return (
    <div className="space-y-4">
      {/* Header & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Fuel className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Nozzle Assignments</h3>
              <p className="text-xs text-slate-600">
                Assign scheduled staff to operational nozzles ({assignments.length} shown)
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

            {canWriteNozzleAssignment && (
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="min-h-[40px] px-4 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg shadow-sm flex items-center gap-1.5 transition"
              >
                <Plus className="w-4 h-4" />
                <span>Assign Nozzle</span>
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
              { value: 'ASSIGNED', label: 'Assigned' },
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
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
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Nozzle</label>
            <select
              value={nozzleFilter}
              onChange={(e) => setNozzleFilter(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            >
              <option value="">All Nozzles</option>
              {nozzles.map((n) => (
                <option key={n.id} value={n.id}>
                  Nozzle {n.nozzleNumber} ({n.productCode || 'Fuel'})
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
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Assignments Table / Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading nozzle assignments…</span>
        </div>
      ) : assignments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2 shadow-sm">
          <h4 className="text-sm font-bold text-[#17365D]">
            {hasFilters ? 'No matching nozzle assignments' : 'No nozzles assigned yet'}
          </h4>
          <p className="text-xs text-slate-600">
            {hasFilters
              ? 'Try changing or clearing your filters.'
              : 'Use Assign Nozzle to link scheduled staff to forecourt nozzles.'}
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
                  <th className="py-3 px-4">Nozzle / Dispenser</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {assignments.map((assn) => {
                  const statusInfo = formatHrNozzleStatus(assn.status);
                  return (
                    <tr key={assn.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#17365D]">
                          {assn.staffName || 'Staff Member'}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {assn.employeeCode || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 tabular-nums">
                          {formatDisplayDate(assn.assignmentDate)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {assn.shiftTemplateName || 'Shift'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-[#17365D] font-bold tabular-nums">
                          Nozzle #{assn.nozzleNumber || '—'}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {assn.productName || 'Fuel'} • {assn.dispenserName || 'Dispenser'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusInfo.badgeClass}`}
                        >
                          {statusInfo.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                        {assn.notes || '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {assn.status === 'ASSIGNED' && canWriteNozzleAssignment && (
                          <button
                            type="button"
                            onClick={() => requestCancelAssignment(assn)}
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold rounded-lg border border-rose-200 text-xs inline-flex items-center gap-1.5 transition"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Cancel</span>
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
            {assignments.map((assn) => {
              const statusInfo = formatHrNozzleStatus(assn.status);
              return (
                <div key={assn.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#17365D] text-sm">
                        {assn.staffName || 'Staff Member'}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {assn.employeeCode || '—'} • {formatDisplayDate(assn.assignmentDate)} •{' '}
                        {assn.shiftTemplateName || 'Shift'}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${statusInfo.badgeClass}`}
                    >
                      {statusInfo.label}
                    </span>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs flex items-center justify-between">
                    <span className="font-bold text-[#17365D] tabular-nums">
                      Nozzle #{assn.nozzleNumber || '—'}
                    </span>
                    <span className="text-slate-600">
                      {assn.productName || 'Fuel'} • {assn.dispenserName || 'Dispenser'}
                    </span>
                  </div>

                  {assn.notes && <p className="text-xs text-slate-600">{assn.notes}</p>}

                  {assn.status === 'ASSIGNED' && canWriteNozzleAssignment && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => requestCancelAssignment(assn)}
                        className="min-h-[34px] px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold rounded-lg border border-rose-200 text-xs inline-flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Assignment Modal */}
      <HrNozzleAssignmentModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        outletId={outletId}
        scheduledRosters={scheduledRosters}
        nozzles={nozzles}
        onSuccess={() => fetchData(true)}
        showFeedback={showFeedback}
      />

      {/* Cancel Confirm Dialog (replaces browser confirm()) */}
      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={isCancelling}
        onClose={() => {
          if (!isCancelling) setConfirmConfig(null);
        }}
      />
    </div>
  );
};

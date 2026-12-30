import React from 'react';
import {
  HrRosterAssignment,
  HrStaff,
  HrDesignation,
  ShiftTemplate,
} from '../../../shared/types';
import {
  formatDisplayDate,
  formatHrRosterStatus,
  getInitials,
  getLocalDateInputValue,
} from './hrUi';
import {
  Calendar,
  Plus,
  X,
  Eye,
  Edit,
  AlertTriangle,
  Loader2,
} from 'lucide-react';

export interface HrRosterPanelProps {
  rosterList: HrRosterAssignment[];
  staffList: HrStaff[];
  designations: HrDesignation[];
  shiftTemplates: ShiftTemplate[];
  isLoading: boolean;
  canWriteRoster: boolean;
  canReadShiftTemplates: boolean;
  filters: {
    staffId: string;
    designationId: string;
    shiftTemplateId: string;
    status: string;
    fromDate: string;
    toDate: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  dateRangeError?: string | null;
  onAddRoster: () => void;
  onViewRoster: (roster: HrRosterAssignment) => void;
  onEditRoster: (roster: HrRosterAssignment) => void;
  onCancelRoster: (roster: HrRosterAssignment) => void;
  selectedRosterId?: string | null;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

export const HrRosterPanel: React.FC<HrRosterPanelProps> = ({
  rosterList,
  staffList,
  designations,
  shiftTemplates,
  isLoading,
  canWriteRoster,
  canReadShiftTemplates,
  filters,
  onFilterChange,
  onClearFilters,
  dateRangeError,
  onAddRoster,
  onViewRoster,
  onEditRoster,
  onCancelRoster,
  selectedRosterId,
}) => {
  const dutyRanges = React.useMemo(() => {
    const grouped = new Map<
      string,
      { staff: string; shift: string; description: string; dates: string[] }
    >();
    for (const r of rosterList) {
      if (r.status !== 'SCHEDULED' || !r.notes?.startsWith('Duty: ')) continue;
      const key = JSON.stringify([r.staffId, r.shiftTemplateId, r.notes]);
      const group = grouped.get(key) || {
        staff: r.staffName || r.employeeCode || r.staffId,
        shift: r.shiftTemplateName || r.shiftTemplateCode || 'Shift',
        description: r.notes.split('\n').slice(0, 2).join(' · '),
        dates: [],
      };
      group.dates.push(r.rosterDate);
      grouped.set(key, group);
    }
    return [...grouped.values()]
      .map((g) => ({ ...g, dates: [...new Set(g.dates)].sort() }))
      .sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
  }, [rosterList]);

  const hasActiveFilters = Boolean(
    filters.staffId ||
      filters.designationId ||
      filters.shiftTemplateId ||
      filters.status ||
      filters.fromDate ||
      filters.toDate
  );

  const today = getLocalDateInputValue();
  const tomorrow = getLocalDateInputValue(addDays(new Date(), 1));
  const weekEnd = getLocalDateInputValue(addDays(new Date(), 6));

  const setDateShortcut = (from: string, to: string) => {
    onFilterChange('fromDate', from);
    onFilterChange('toDate', to);
  };

  return (
    <div className="space-y-4">
      {/* Duty Range Summary */}
      {!isLoading && dutyRanges.length > 0 && (
        <section
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
          aria-label="Duty range summary"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-bold text-sm text-[#17365D]">Duty Range Summary</h3>
            <span className="text-xs text-slate-500">
              {dutyRanges.length} active plan{dutyRanges.length === 1 ? '' : 's'} in current view
            </span>
          </div>
          <p className="text-xs text-slate-600">
            First and last scheduled dates within current filters. Duty days exclude gaps. Check daily nozzle assignments for live allocations.
          </p>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[600px] text-left text-xs text-slate-700">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">From</th>
                  <th className="py-2.5 px-3">To</th>
                  <th className="py-2.5 px-3">Shift</th>
                  <th className="py-2.5 px-3">Planned Duty</th>
                  <th className="py-2.5 px-3 text-right">Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {dutyRanges.map((g, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-semibold text-[#17365D]">{g.staff}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatDisplayDate(g.dates[0])}</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {formatDisplayDate(g.dates[g.dates.length - 1])}
                    </td>
                    <td className="py-2.5 px-3">{g.shift}</td>
                    <td className="py-2.5 px-3 text-slate-600">{g.description}</td>
                    <td className="py-2.5 px-3 text-right font-bold tabular-nums text-[#17365D]">
                      {g.dates.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Control Bar: Filters & Assign Shift */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Shift Roster Schedule</h3>
              <p className="text-xs text-slate-600">
                Plan and track shift assignments ({rosterList.length} shown)
              </p>
            </div>
          </div>

          {canWriteRoster && (
            <button
              type="button"
              onClick={onAddRoster}
              disabled={!canReadShiftTemplates}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Assign Shift</span>
            </button>
          )}
        </div>

        {/* Warning if no shift template read access */}
        {!canReadShiftTemplates && canWriteRoster && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Shift template access is required to assign or change roster shifts.</span>
          </div>
        )}

        {/* Quick Date & Status Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1">Dates:</span>
            <button
              type="button"
              onClick={() => setDateShortcut(today, today)}
              className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                filters.fromDate === today && filters.toDate === today
                  ? 'bg-[#17365D] border-[#17365D] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setDateShortcut(tomorrow, tomorrow)}
              className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                filters.fromDate === tomorrow && filters.toDate === tomorrow
                  ? 'bg-[#17365D] border-[#17365D] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Tomorrow
            </button>
            <button
              type="button"
              onClick={() => setDateShortcut(today, weekEnd)}
              className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition ${
                filters.fromDate === today && filters.toDate === weekEnd
                  ? 'bg-[#17365D] border-[#17365D] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Next 7 Days
            </button>
            {(filters.fromDate || filters.toDate) && (
              <button
                type="button"
                onClick={() => setDateShortcut('', '')}
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-600 transition"
              >
                All Dates
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { value: '', label: 'All' },
              { value: 'SCHEDULED', label: 'Scheduled' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ] as const).map((chip) => {
              const active = filters.status === chip.value;
              return (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => onFilterChange('status', chip.value)}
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

        {/* Filter Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            value={filters.staffId}
            onChange={(e) => onFilterChange('staffId', e.target.value)}
            aria-label="Filter by staff"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
          >
            <option value="">All Staff Members</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName} ({s.employeeCode})
              </option>
            ))}
          </select>

          <select
            value={filters.designationId}
            onChange={(e) => onFilterChange('designationId', e.target.value)}
            aria-label="Filter by designation"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
          >
            <option value="">All Designations</option>
            {designations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <select
            value={filters.shiftTemplateId}
            onChange={(e) => onFilterChange('shiftTemplateId', e.target.value)}
            aria-label="Filter by shift"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
          >
            <option value="">All Shifts</option>
            {shiftTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.code})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              title="From Date"
              aria-label="From date"
              value={filters.fromDate}
              onChange={(e) => onFilterChange('fromDate', e.target.value)}
              className="w-full min-h-[38px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
            <span className="text-slate-500 text-xs shrink-0">to</span>
            <input
              type="date"
              title="To Date"
              aria-label="To date"
              value={filters.toDate}
              onChange={(e) => onFilterChange('toDate', e.target.value)}
              className="w-full min-h-[38px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
          </div>

          <div className="flex items-center">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={onClearFilters}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 transition flex items-center justify-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear Filters</span>
              </button>
            )}
          </div>
        </div>

        {/* Date range warning */}
        {dateRangeError && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-xs text-rose-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{dateRangeError}</span>
          </div>
        )}
      </div>

      {/* Roster List Table / Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading roster schedule…</span>
        </div>
      ) : rosterList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500 mx-auto">
            <Calendar className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D]">
            {hasActiveFilters ? 'No matching roster assignments' : 'No shift roster scheduled yet'}
          </h4>
          <p className="text-xs text-slate-600 max-w-sm mx-auto">
            {hasActiveFilters
              ? 'Try changing your filters or date range.'
              : 'Assign staff members to shift templates for daily forecourt operations.'}
          </p>
          {canWriteRoster && canReadShiftTemplates && !hasActiveFilters && (
            <button
              type="button"
              onClick={onAddRoster}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold transition"
            >
              Assign First Shift
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Designation</th>
                  <th className="py-3 px-4">Shift &amp; Duty</th>
                  <th className="py-3 px-4">Timings</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rosterList.map((r) => {
                  const isSelected = r.id === selectedRosterId;
                  const statusDisplay = formatHrRosterStatus(r.status);
                  const isScheduled = r.status === 'SCHEDULED';

                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-slate-50 transition ${
                        isSelected ? 'bg-orange-50/70' : ''
                      }`}
                    >
                      <td className="py-3 px-4 font-semibold text-[#17365D] tabular-nums whitespace-nowrap">
                        {formatDisplayDate(r.rosterDate)}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-[11px] shrink-0">
                            {getInitials(r.staffName)}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">
                              {r.staffName || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {r.employeeCode || '—'}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4 text-slate-700">
                        {r.designationName || '—'}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {r.shiftTemplateName || r.shiftTemplateCode || 'Shift'}
                        </div>
                        {r.notes?.startsWith('Duty: ') && (
                          <div className="mt-0.5 text-[11px] whitespace-pre-line text-slate-600">
                            {r.notes}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 tabular-nums text-slate-600 whitespace-nowrap">
                        {r.shiftStartTime && r.shiftEndTime
                          ? `${r.shiftStartTime} – ${r.shiftEndTime}`
                          : '—'}
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusDisplay.badgeClass}`}
                        >
                          {statusDisplay.label}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewRoster(r)}
                            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-[#17365D] transition"
                            title="View details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canWriteRoster && (
                            <button
                              type="button"
                              onClick={() => onEditRoster(r)}
                              className="p-1.5 rounded-lg bg-white hover:bg-orange-50 border border-slate-200 text-slate-600 hover:text-[#C45E15] transition"
                              title="Edit shift"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canWriteRoster && isScheduled && (
                            <button
                              type="button"
                              onClick={() => onCancelRoster(r)}
                              className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 text-slate-500 hover:text-rose-700 transition"
                              title="Cancel shift"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards View */}
          <div className="md:hidden divide-y divide-slate-200">
            {rosterList.map((r) => {
              const statusDisplay = formatHrRosterStatus(r.status);
              const isScheduled = r.status === 'SCHEDULED';
              return (
                <div key={r.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-xs shrink-0">
                        {getInitials(r.staffName)}
                      </div>
                      <div>
                        <div className="font-bold text-[#17365D] text-sm">
                          {r.staffName || 'Staff Member'}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {r.employeeCode || '—'} • {r.designationName || '—'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusDisplay.badgeClass} shrink-0`}
                    >
                      {statusDisplay.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                    <div>
                      <span className="text-[11px] text-slate-500 block">Date</span>
                      <span className="font-bold text-[#17365D] tabular-nums">
                        {formatDisplayDate(r.rosterDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Shift</span>
                      <span className="text-slate-800 font-semibold truncate block">
                        {r.shiftTemplateName || r.shiftTemplateCode}{' '}
                        {r.shiftStartTime && r.shiftEndTime
                          ? `(${r.shiftStartTime}–${r.shiftEndTime})`
                          : ''}
                      </span>
                    </div>
                  </div>

                  {r.notes?.startsWith('Duty: ') && (
                    <p className="text-xs whitespace-pre-line text-slate-600">{r.notes}</p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onViewRoster(r)}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View</span>
                    </button>
                    {canWriteRoster && (
                      <button
                        type="button"
                        onClick={() => onEditRoster(r)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15] text-xs font-semibold flex items-center gap-1"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    {canWriteRoster && isScheduled && (
                      <button
                        type="button"
                        onClick={() => onCancelRoster(r)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 text-xs font-semibold flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

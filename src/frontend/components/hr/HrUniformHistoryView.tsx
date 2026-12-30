import React from 'react';
import {
  History,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import type { HrUniformIssue, HrStaff } from '../../../shared/types';
import {
  formatUniformIssueStatus,
  formatUniformCondition,
  formatUniformReplacementReason,
  formatDisplayDate,
  validateUniformDateRange,
} from './hrUniformUi';

interface HrUniformHistoryViewProps {
  history: HrUniformIssue[];
  staffList: HrStaff[];
  isLoading: boolean;
  filters: {
    staffId: string;
    fromDate: string;
    toDate: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
}

export const HrUniformHistoryView: React.FC<HrUniformHistoryViewProps> = ({
  history,
  staffList,
  isLoading,
  filters,
  onFilterChange,
  onClearFilters,
}) => {
  const dateValidation = validateUniformDateRange(filters.fromDate, filters.toDate);

  const staffMap = new Map<string, HrStaff>();
  staffList.forEach(s => staffMap.set(s.id, s));

  const sortedHistory = [...history].sort(
    (a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime()
  );

  const hasActiveFilters = Boolean(filters.staffId || filters.fromDate || filters.toDate);

  return (
    <div className="space-y-5">
      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Staff Member</label>
            <select
              value={filters.staffId}
              onChange={e => onFilterChange('staffId', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Staff Members</option>
              {staffList.map(s => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.employeeCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={filters.fromDate}
              onChange={e => onFilterChange('fromDate', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={filters.toDate}
              onChange={e => onFilterChange('toDate', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            />
          </div>
        </div>

        {dateValidation.error && (
          <div className="flex items-center gap-2 text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{dateValidation.error}</span>
          </div>
        )}

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="text-slate-500">History filters active</span>
            <button
              type="button"
              onClick={onClearFilters}
              className="text-[#C45E15] hover:underline font-semibold transition"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      {/* History Table Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Staff Issuance Chronology</h3>
              <p className="text-xs text-slate-500">
                Complete uniform issue, return, and replacement track record
              </p>
            </div>
          </div>
          <span className="self-start sm:self-auto px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
            {sortedHistory.length} Logged Events
          </span>
        </div>

        {isLoading ? (
          <div className="h-44 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
            Loading uniform history...
          </div>
        ) : sortedHistory.length === 0 ? (
          <div className="py-10 text-center rounded-xl bg-slate-50 border border-slate-200">
            <History className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#17365D]">No uniform history recorded</p>
            <p className="text-xs text-slate-500 mt-1">
              No staff uniform issue history found for the selected criteria.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3.5">Staff Member</th>
                    <th className="py-2.5 px-3.5">Uniform Item</th>
                    <th className="py-2.5 px-3.5">Size</th>
                    <th className="py-2.5 px-3.5 text-center">Qty</th>
                    <th className="py-2.5 px-3.5">Issued Date</th>
                    <th className="py-2.5 px-3.5 text-center">Status</th>
                    <th className="py-2.5 px-3.5 text-center">Issue State</th>
                    <th className="py-2.5 px-3.5 text-center">Close State</th>
                    <th className="py-2.5 px-3.5">Replacement Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {sortedHistory.map(record => {
                    const statusStyle = formatUniformIssueStatus(record.status);
                    const issueConditionStyle = formatUniformCondition(record.conditionAtIssue);
                    const closeConditionStyle = record.conditionOnClose
                      ? formatUniformCondition(record.conditionOnClose)
                      : null;
                    const staff = staffMap.get(record.staffId);
                    const staffName = record.staffName || staff?.fullName || 'Staff Member';
                    const empCode = record.employeeCode || staff?.employeeCode || '—';

                    return (
                      <tr key={record.id} className="hover:bg-slate-50 transition bg-white">
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-[#17365D]">{staffName}</div>
                          <div className="font-mono text-xs text-slate-500">{empCode}</div>
                        </td>
                        <td className="py-2.5 px-3.5 font-medium text-slate-900">
                          {record.itemName || 'Uniform Item'}
                        </td>
                        <td className="py-2.5 px-3.5 font-bold text-amber-800">
                          {record.sizeLabel || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-bold text-[#17365D] tabular-nums">
                          {record.quantity}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap tabular-nums">
                          {formatDisplayDate(record.issuedAt)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                          >
                            {record.status === 'ISSUED' && <Clock className="w-3 h-3" />}
                            {record.status === 'RETURNED' && <CheckCircle2 className="w-3 h-3" />}
                            {record.status === 'REPLACED' && <RefreshCw className="w-3 h-3" />}
                            {statusStyle.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${issueConditionStyle.bgClass} ${issueConditionStyle.textClass} ${issueConditionStyle.borderClass}`}
                          >
                            {issueConditionStyle.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          {closeConditionStyle ? (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${closeConditionStyle.bgClass} ${closeConditionStyle.textClass} ${closeConditionStyle.borderClass}`}
                            >
                              {closeConditionStyle.label}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700">
                          {record.replacementReason ? (
                            <span className="font-medium text-purple-800 text-xs">
                              {formatUniformReplacementReason(record.replacementReason).label}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {sortedHistory.map(record => {
                const statusStyle = formatUniformIssueStatus(record.status);
                const issueConditionStyle = formatUniformCondition(record.conditionAtIssue);
                const closeConditionStyle = record.conditionOnClose
                  ? formatUniformCondition(record.conditionOnClose)
                  : null;
                const staff = staffMap.get(record.staffId);
                const staffName = record.staffName || staff?.fullName || 'Staff Member';
                const empCode = record.employeeCode || staff?.employeeCode || '—';

                return (
                  <div
                    key={record.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">{staffName}</div>
                        <div className="text-xs text-slate-500 font-mono">{empCode}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-700">
                      <span className="font-semibold">{record.itemName || 'Uniform Item'}</span> · Size{' '}
                      <span className="font-semibold text-amber-800">{record.sizeLabel || '—'}</span> · Qty{' '}
                      <span className="font-bold tabular-nums">{record.quantity}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="tabular-nums">Issued: {formatDisplayDate(record.issuedAt)}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border ${issueConditionStyle.bgClass} ${issueConditionStyle.textClass} ${issueConditionStyle.borderClass}`}
                      >
                        {issueConditionStyle.label}
                      </span>
                      {closeConditionStyle && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium border ${closeConditionStyle.bgClass} ${closeConditionStyle.textClass} ${closeConditionStyle.borderClass}`}
                        >
                          Close: {closeConditionStyle.label}
                        </span>
                      )}
                      {record.replacementReason && (
                        <span className="text-purple-800 font-medium">
                          {formatUniformReplacementReason(record.replacementReason).label}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

import React from 'react';
import {
  Shirt,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  Clock,
  Plus,
} from 'lucide-react';
import type {
  HrUniformIssue,
  HrStaff,
  HrUniformItem,
  HrUniformVariant,
} from '../../../shared/types';
import {
  formatUniformIssueStatus,
  formatUniformCondition,
  formatUniformReplacementReason,
  formatDisplayDate,
  validateUniformDateRange,
} from './hrUniformUi';

interface HrUniformIssuesViewProps {
  issues: HrUniformIssue[];
  staffList: HrStaff[];
  items: HrUniformItem[];
  variants: HrUniformVariant[];
  isLoading: boolean;
  filters: {
    staffId: string;
    itemId: string;
    variantId: string;
    status: string;
    fromDate: string;
    toDate: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  canWriteIssue?: boolean;
  onIssueUniform?: () => void;
  onReturnUniform?: (issue: HrUniformIssue) => void;
  onReplaceUniform?: (issue: HrUniformIssue) => void;
}

const STATUS_CHIPS = [
  { value: '', label: 'All Statuses' },
  { value: 'ISSUED', label: 'Issued' },
  { value: 'RETURNED', label: 'Returned' },
  { value: 'REPLACED', label: 'Replaced' },
];

export const HrUniformIssuesView: React.FC<HrUniformIssuesViewProps> = ({
  issues,
  staffList,
  items,
  variants,
  isLoading,
  filters,
  onFilterChange,
  onClearFilters,
  canWriteIssue = false,
  onIssueUniform,
  onReturnUniform,
  onReplaceUniform,
}) => {
  const dateValidation = validateUniformDateRange(filters.fromDate, filters.toDate);

  const staffMap = new Map<string, HrStaff>();
  staffList.forEach(s => staffMap.set(s.id, s));

  const filteredVariants = filters.itemId
    ? variants.filter(v => v.uniformItemId === filters.itemId)
    : variants;

  const hasActiveFilters = Boolean(
    filters.staffId ||
      filters.itemId ||
      filters.variantId ||
      filters.status ||
      filters.fromDate ||
      filters.toDate
  );

  return (
    <div className="space-y-5">
      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Staff Filter */}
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

          {/* Item Filter */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Uniform Item</label>
            <select
              value={filters.itemId}
              onChange={e => {
                onFilterChange('itemId', e.target.value);
                if (e.target.value && filters.variantId) {
                  const matches = variants.some(
                    v => v.id === filters.variantId && v.uniformItemId === e.target.value
                  );
                  if (!matches) onFilterChange('variantId', '');
                }
              }}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Items</option>
              {items.map(item => (
                <option key={item.id} value={item.id}>
                  {item.itemName} ({item.itemCode})
                </option>
              ))}
            </select>
          </div>

          {/* Variant Filter */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Size</label>
            <select
              value={filters.variantId}
              onChange={e => onFilterChange('variantId', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Sizes</option>
              {filteredVariants.map(v => (
                <option key={v.id} value={v.id}>
                  Size {v.sizeLabel}
                </option>
              ))}
            </select>
          </div>

          {/* From Date */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={filters.fromDate}
              onChange={e => onFilterChange('fromDate', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            />
          </div>

          {/* To Date */}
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

        {/* Quick Status Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_CHIPS.map(chip => {
              const active = filters.status === chip.value;
              return (
                <button
                  key={chip.value || 'ALL'}
                  type="button"
                  onClick={() => onFilterChange('status', chip.value)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium border transition ${
                    active
                      ? 'bg-[#17365D] text-white border-[#17365D]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="text-[#C45E15] hover:underline font-semibold text-xs transition"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Issues Table Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700 shrink-0">
              <Shirt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Staff Uniform Issues</h3>
              <p className="text-xs text-slate-500">
                Active issues, return processing, and replacement records
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
              {issues.length} Records
            </span>
            {canWriteIssue && onIssueUniform && (
              <button
                type="button"
                onClick={onIssueUniform}
                className="px-3.5 py-1.5 rounded-xl bg-[#C45E15] hover:bg-[#a84f11] text-white text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Issue Uniform</span>
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="h-44 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
            Loading uniform issues...
          </div>
        ) : issues.length === 0 ? (
          <div className="py-10 text-center rounded-xl bg-slate-50 border border-slate-200">
            <Shirt className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#17365D]">No staff uniform issues found</p>
            <p className="text-xs text-slate-500 mt-1">
              No issuance records match your active filter criteria.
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
                    <th className="py-2.5 px-3.5">Item & Size</th>
                    <th className="py-2.5 px-3.5 text-center">Qty</th>
                    <th className="py-2.5 px-3.5">Issued Date</th>
                    <th className="py-2.5 px-3.5 text-center">Condition</th>
                    <th className="py-2.5 px-3.5 text-center">Status</th>
                    <th className="py-2.5 px-3.5">Closed / Notes</th>
                    {canWriteIssue && (
                      <th className="py-2.5 px-3.5 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {issues.map(issue => {
                    const statusStyle = formatUniformIssueStatus(issue.status);
                    const issueConditionStyle = formatUniformCondition(issue.conditionAtIssue);
                    const staff = staffMap.get(issue.staffId);
                    const staffName = issue.staffName || staff?.fullName || 'Staff Member';
                    const empCode = issue.employeeCode || staff?.employeeCode || '—';

                    return (
                      <tr key={issue.id} className="hover:bg-slate-50 transition bg-white">
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-[#17365D]">{staffName}</div>
                          <div className="font-mono text-xs text-slate-500">{empCode}</div>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="text-slate-900 font-medium">
                            {issue.itemName || 'Uniform Item'}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-semibold text-amber-800 text-xs">
                              Size {issue.sizeLabel || '—'}
                            </span>
                            {issue.replacesIssueId && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs font-medium bg-purple-50 text-purple-800 border border-purple-200">
                                <RefreshCw className="w-2.5 h-2.5" />
                                Replacement
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-bold text-[#17365D] tabular-nums">
                          {issue.quantity}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap tabular-nums">
                          {formatDisplayDate(issue.issuedAt)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${issueConditionStyle.bgClass} ${issueConditionStyle.textClass} ${issueConditionStyle.borderClass}`}
                          >
                            {issueConditionStyle.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                          >
                            {issue.status === 'ISSUED' && <Clock className="w-3 h-3" />}
                            {issue.status === 'RETURNED' && <CheckCircle2 className="w-3 h-3" />}
                            {issue.status === 'REPLACED' && <RefreshCw className="w-3 h-3" />}
                            {statusStyle.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600">
                          {issue.closedAt ? (
                            <div className="space-y-0.5 text-xs">
                              <div className="text-slate-700 tabular-nums">
                                Closed: {formatDisplayDate(issue.closedAt)}
                              </div>
                              {issue.conditionOnClose && (
                                <div>
                                  Return state:{' '}
                                  <span className="font-semibold text-slate-800">
                                    {formatUniformCondition(issue.conditionOnClose).label}
                                  </span>
                                </div>
                              )}
                              {issue.replacementReason && (
                                <div className="text-purple-800 font-medium">
                                  Reason:{' '}
                                  {formatUniformReplacementReason(issue.replacementReason).label}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500 text-xs">Active issue</span>
                          )}
                          {issue.notes && (
                            <div className="text-xs text-slate-500 mt-1 truncate max-w-xs">
                              {issue.notes}
                            </div>
                          )}
                        </td>
                        {canWriteIssue && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            {issue.status === 'ISSUED' ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onReturnUniform?.(issue)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-medium transition inline-flex items-center gap-1"
                                  title="Process return"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Return</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onReplaceUniform?.(issue)}
                                  className="px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-medium transition inline-flex items-center gap-1"
                                  title="Process replacement"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Replace</span>
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {issues.map(issue => {
                const statusStyle = formatUniformIssueStatus(issue.status);
                const issueConditionStyle = formatUniformCondition(issue.conditionAtIssue);
                const staff = staffMap.get(issue.staffId);
                const staffName = issue.staffName || staff?.fullName || 'Staff Member';
                const empCode = issue.employeeCode || staff?.employeeCode || '—';

                return (
                  <div
                    key={issue.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">{staffName}</div>
                        <div className="text-xs text-slate-500 font-mono">{empCode}</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>

                    <div className="text-xs text-slate-700 space-y-1">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {issue.itemName || 'Uniform Item'}
                        </span>{' '}
                        · Size <span className="font-semibold text-amber-800">{issue.sizeLabel || '—'}</span>{' '}
                        · Qty <span className="font-bold tabular-nums">{issue.quantity}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-slate-500">
                        <span className="tabular-nums">Issued: {formatDisplayDate(issue.issuedAt)}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium border ${issueConditionStyle.bgClass} ${issueConditionStyle.textClass} ${issueConditionStyle.borderClass}`}
                        >
                          {issueConditionStyle.label}
                        </span>
                      </div>
                      {issue.notes && <p className="text-slate-600">{issue.notes}</p>}
                    </div>

                    {canWriteIssue && issue.status === 'ISSUED' && (
                      <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onReturnUniform?.(issue)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Return</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onReplaceUniform?.(issue)}
                          className="px-3 py-1.5 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Replace</span>
                        </button>
                      </div>
                    )}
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

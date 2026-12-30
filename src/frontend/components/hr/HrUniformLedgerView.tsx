import React from 'react';
import {
  FileText,
  ArrowUpRight,
  ArrowDownLeft,
  AlertCircle,
  Plus,
} from 'lucide-react';
import type {
  HrUniformStockTransaction,
  HrUniformVariant,
  HrUniformItem,
} from '../../../shared/types';
import {
  formatUniformTransactionType,
  formatDisplayDateTime,
  validateUniformDateRange,
} from './hrUniformUi';

export interface HrUniformLedgerViewProps {
  transactions: HrUniformStockTransaction[];
  variants: HrUniformVariant[];
  items: HrUniformItem[];
  isLoading: boolean;
  filters: {
    variantId: string;
    transactionType: string;
    fromDate: string;
    toDate: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  canWriteInventory?: boolean;
  onRecordStock?: () => void;
}

const TRANSACTION_TYPES = [
  'OPENING_BALANCE',
  'RECEIPT',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'ISSUE_OUT',
  'RETURN_IN',
];

export const HrUniformLedgerView: React.FC<HrUniformLedgerViewProps> = ({
  transactions,
  variants,
  items,
  isLoading,
  filters,
  onFilterChange,
  onClearFilters,
  canWriteInventory,
  onRecordStock,
}) => {
  const dateValidation = validateUniformDateRange(filters.fromDate, filters.toDate);

  const variantMap = new Map<string, HrUniformVariant>();
  variants.forEach(v => variantMap.set(v.id, v));

  const itemMap = new Map<string, HrUniformItem>();
  items.forEach(i => itemMap.set(i.id, i));

  const hasActiveFilters = Boolean(
    filters.variantId || filters.transactionType || filters.fromDate || filters.toDate
  );

  return (
    <div className="space-y-5">
      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Size / Variant</label>
            <select
              value={filters.variantId}
              onChange={e => onFilterChange('variantId', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Sizes / Variants</option>
              {variants.map(v => {
                const item = itemMap.get(v.uniformItemId);
                return (
                  <option key={v.id} value={v.id}>
                    {item ? `${item.itemName} - ` : ''}Size {v.sizeLabel}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Movement Type</label>
            <select
              value={filters.transactionType}
              onChange={e => onFilterChange('transactionType', e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Transaction Types</option>
              {TRANSACTION_TYPES.map(type => (
                <option key={type} value={type}>
                  {formatUniformTransactionType(type).label}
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
            <span className="text-slate-500">Ledger filters active</span>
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

      {/* Transactions Table Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-800 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Stock Movement Ledger</h3>
              <p className="text-xs text-slate-500">
                Audited stock receipts, issues, adjustments, and restock entries
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
              {transactions.length} Records
            </span>
            {canWriteInventory && onRecordStock && (
              <button
                type="button"
                onClick={onRecordStock}
                className="px-3.5 py-1.5 rounded-xl bg-[#C45E15] hover:bg-[#a84f11] text-white text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Stock</span>
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="h-44 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
            Loading stock movements...
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center rounded-xl bg-slate-50 border border-slate-200">
            <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#17365D]">No stock transactions found</p>
            <p className="text-xs text-slate-500 mt-1">
              No inventory movements match your active filter criteria.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3.5">Date / Time</th>
                    <th className="py-2.5 px-3.5">Item</th>
                    <th className="py-2.5 px-3.5">Size</th>
                    <th className="py-2.5 px-3.5">Transaction Type</th>
                    <th className="py-2.5 px-3.5 text-right">Quantity</th>
                    <th className="py-2.5 px-3.5">Reference</th>
                    <th className="py-2.5 px-3.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {transactions.map(tx => {
                    const txType = formatUniformTransactionType(tx.transactionType);
                    const variant = variantMap.get(tx.variantId);
                    const item = variant ? itemMap.get(variant.uniformItemId) : null;
                    const itemName = tx.itemName || item?.itemName || '—';
                    const sizeLabel = tx.sizeLabel || variant?.sizeLabel || '—';

                    return (
                      <tr key={tx.id} className="hover:bg-slate-50 transition bg-white">
                        <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap tabular-nums">
                          {formatDisplayDateTime(tx.occurredAt)}
                        </td>
                        <td className="py-2.5 px-3.5 font-semibold text-[#17365D]">
                          {itemName}
                        </td>
                        <td className="py-2.5 px-3.5 font-bold text-amber-800">
                          {sizeLabel}
                        </td>
                        <td className="py-2.5 px-3.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${txType.badgeClass}`}
                          >
                            {txType.isInflow ? (
                              <ArrowDownLeft className="w-3 h-3 shrink-0" />
                            ) : (
                              <ArrowUpRight className="w-3 h-3 shrink-0" />
                            )}
                            {txType.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-bold tabular-nums">
                          <span
                            className={
                              txType.isInflow ? 'text-emerald-700' : 'text-amber-800'
                            }
                          >
                            {txType.isInflow ? `+${tx.quantity}` : `-${tx.quantity}`}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600">
                          {tx.referenceType ? (
                            <span className="font-mono text-xs text-slate-600">
                              {tx.referenceType}
                              {tx.referenceId && ` #${tx.referenceId.slice(-6)}`}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 max-w-xs truncate">
                          {tx.notes || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {transactions.map(tx => {
                const txType = formatUniformTransactionType(tx.transactionType);
                const variant = variantMap.get(tx.variantId);
                const item = variant ? itemMap.get(variant.uniformItemId) : null;
                const itemName = tx.itemName || item?.itemName || '—';
                const sizeLabel = tx.sizeLabel || variant?.sizeLabel || '—';

                return (
                  <div
                    key={tx.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">
                          {itemName} · <span className="text-amber-800">Size {sizeLabel}</span>
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {formatDisplayDateTime(tx.occurredAt)}
                        </div>
                      </div>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          txType.isInflow ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {txType.isInflow ? `+${tx.quantity}` : `-${tx.quantity}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${txType.badgeClass}`}
                      >
                        {txType.isInflow ? (
                          <ArrowDownLeft className="w-3 h-3 shrink-0" />
                        ) : (
                          <ArrowUpRight className="w-3 h-3 shrink-0" />
                        )}
                        {txType.label}
                      </span>
                      {tx.notes && <span className="text-xs text-slate-600">{tx.notes}</span>}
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

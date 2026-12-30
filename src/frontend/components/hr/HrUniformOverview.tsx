import React from 'react';
import {
  Package,
  Layers,
  Boxes,
  AlertTriangle,
  Shirt,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import type { HrUniformReportSummary, HrUniformStockSummary } from '../../../shared/types';
import { formatUniformCategory, formatUniformItemStatus } from './hrUniformUi';

interface HrUniformOverviewProps {
  summary: HrUniformReportSummary | null;
  stockSummary: HrUniformStockSummary[];
  isLoading: boolean;
}

export const HrUniformOverview: React.FC<HrUniformOverviewProps> = ({
  summary,
  stockSummary,
  isLoading,
}) => {
  if (isLoading) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-24 bg-white rounded-xl border border-slate-200 p-3.5 flex flex-col justify-between">
              <div className="h-3 w-14 bg-slate-100 rounded" />
              <div className="h-7 w-10 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
        <div className="h-44 bg-white rounded-2xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
          Loading uniform summary...
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div
        role="status"
        className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600"
      >
        Uniform inventory summary unavailable. Refresh to retrieve saved records.
      </div>
    );
  }

  const lowStockVariants = stockSummary
    .filter(s => s.isLowStock)
    .sort((a, b) => {
      if (a.currentStock !== b.currentStock) {
        return a.currentStock - b.currentStock;
      }
      return a.itemCode.localeCompare(b.itemCode);
    });

  const lowStockCount = summary?.lowStockVariantCount ?? lowStockVariants.length;

  return (
    <div className="space-y-5">
      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Items</span>
            <Package className="w-4 h-4 text-[#C45E15]" />
          </div>
          <div>
            <div className="text-2xl font-bold text-[#17365D] tabular-nums">
              {summary?.totalActiveItems ?? 0}
            </div>
            <div className="text-xs text-slate-500">Active catalog items</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Sizes</span>
            <Layers className="w-4 h-4 text-amber-700" />
          </div>
          <div>
            <div className="text-2xl font-bold text-[#17365D] tabular-nums">
              {summary?.totalActiveVariants ?? 0}
            </div>
            <div className="text-xs text-slate-500">Active variants</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Available</span>
            <Boxes className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <div className="text-2xl font-bold text-emerald-700 tabular-nums">
              {summary?.totalAvailableStock ?? 0}
            </div>
            <div className="text-xs text-slate-500">Units in stock</div>
          </div>
        </div>

        <div
          className={`rounded-xl p-3.5 flex flex-col justify-between border ${
            lowStockCount > 0
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-white border-slate-200 text-slate-600'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium">Low Stock</span>
            <AlertTriangle
              className={`w-4 h-4 ${lowStockCount > 0 ? 'text-rose-700' : 'text-slate-400'}`}
            />
          </div>
          <div>
            <div
              className={`text-2xl font-bold tabular-nums ${
                lowStockCount > 0 ? 'text-rose-800' : 'text-[#17365D]'
              }`}
            >
              {lowStockCount}
            </div>
            <div className={`text-xs ${lowStockCount > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
              Below reorder level
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Issued</span>
            <Shirt className="w-4 h-4 text-sky-700" />
          </div>
          <div>
            <div className="text-2xl font-bold text-sky-700 tabular-nums">
              {summary?.totalIssued ?? 0}
            </div>
            <div className="text-xs text-slate-500">Active with staff</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Returned</span>
            <RotateCcw className="w-4 h-4 text-teal-700" />
          </div>
          <div>
            <div className="text-2xl font-bold text-teal-700 tabular-nums">
              {summary?.totalReturned ?? 0}
            </div>
            <div className="text-xs text-slate-500">Returned uniforms</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 mb-2">
            <span className="text-xs font-medium">Replaced</span>
            <RefreshCw className="w-4 h-4 text-purple-700" />
          </div>
          <div>
            <div className="text-2xl font-bold text-purple-700 tabular-nums">
              {summary?.totalReplaced ?? 0}
            </div>
            <div className="text-xs text-slate-500">Exchanged uniforms</div>
          </div>
        </div>
      </div>

      {/* Low Stock Attention Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Low Stock Attention</h3>
              <p className="text-xs text-slate-500">
                Sizes currently at or below their minimum reorder level
              </p>
            </div>
          </div>
          {lowStockVariants.length > 0 && (
            <span className="self-start sm:self-auto px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200 tabular-nums">
              {lowStockVariants.length} Need Restock
            </span>
          )}
        </div>

        {lowStockVariants.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-xl bg-slate-50 border border-slate-200 flex flex-col items-center justify-center">
            <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mb-2.5">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#17365D]">
              {stockSummary.length === 0
                ? 'No uniform inventory configured'
                : 'No low-stock variants recorded'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              {stockSummary.length === 0
                ? 'Add uniform items and sizes in Inventory Master before reviewing stock levels.'
                : 'Every size is above its configured minimum reorder threshold.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3.5">Item</th>
                    <th className="py-2.5 px-3.5">Item Code</th>
                    <th className="py-2.5 px-3.5">Category</th>
                    <th className="py-2.5 px-3.5">Size</th>
                    <th className="py-2.5 px-3.5 text-right">Current Stock</th>
                    <th className="py-2.5 px-3.5 text-right">Reorder Level</th>
                    <th className="py-2.5 px-3.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {lowStockVariants.map(variant => {
                    const statusStyle = formatUniformItemStatus(variant.status);
                    return (
                      <tr key={variant.variantId} className="hover:bg-slate-50 transition bg-white">
                        <td className="py-2.5 px-3.5 font-semibold text-[#17365D]">
                          {variant.itemName}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-slate-600">
                          {variant.itemCode}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600">
                          {formatUniformCategory(variant.category)}
                        </td>
                        <td className="py-2.5 px-3.5 font-semibold text-amber-800">
                          {variant.sizeLabel}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-bold text-rose-700 tabular-nums">
                          {variant.currentStock}
                        </td>
                        <td className="py-2.5 px-3.5 text-right text-slate-600 tabular-nums">
                          {variant.reorderLevel}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                          >
                            {statusStyle.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {lowStockVariants.map(variant => {
                const statusStyle = formatUniformItemStatus(variant.status);
                return (
                  <div
                    key={variant.variantId}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">{variant.itemName}</div>
                        <div className="text-xs text-slate-500">
                          {variant.itemCode} · {formatUniformCategory(variant.category)} · Size{' '}
                          <span className="font-semibold text-amber-800">{variant.sizeLabel}</span>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-xs pt-1 border-t border-slate-200">
                      <div>
                        <span className="text-slate-500">Stock: </span>
                        <span className="font-bold text-rose-700 tabular-nums">{variant.currentStock}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Reorder at: </span>
                        <span className="font-semibold text-slate-700 tabular-nums">{variant.reorderLevel}</span>
                      </div>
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

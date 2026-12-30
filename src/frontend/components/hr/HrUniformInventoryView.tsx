import React from 'react';
import {
  Package,
  Layers,
  Search,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Edit2,
  PlusCircle,
  X,
} from 'lucide-react';
import type {
  HrUniformItem,
  HrUniformVariant,
  HrUniformStockSummary,
} from '../../../shared/types';
import { formatUniformCategory, formatUniformItemStatus } from './hrUniformUi';

export interface HrUniformInventoryViewProps {
  items: HrUniformItem[];
  variants: HrUniformVariant[];
  stockSummary: HrUniformStockSummary[];
  isLoading: boolean;
  filters: {
    category: string;
    status: string;
    search: string;
    selectedItemId: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  canWriteInventory: boolean;
  onAddItem?: () => void;
  onEditItem?: (item: HrUniformItem) => void;
  onAddVariant?: (initialItemId?: string) => void;
  onEditVariant?: (variant: HrUniformVariant) => void;
  onRecordStock?: (variantId?: string) => void;
}

const CATEGORIES = [
  'SHIRT',
  'TROUSER',
  'JACKET',
  'T_SHIRT',
  'CAP',
  'SHOES',
  'BELT',
  'OTHER',
];

const STATUS_CHIPS = [
  { value: '', label: 'All Statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
];

export const HrUniformInventoryView: React.FC<HrUniformInventoryViewProps> = ({
  items,
  variants,
  stockSummary,
  isLoading,
  filters,
  onFilterChange,
  onClearFilters,
  canWriteInventory,
  onAddItem,
  onEditItem,
  onAddVariant,
  onEditVariant,
  onRecordStock,
}) => {
  const stockMap = new Map<string, HrUniformStockSummary>();
  stockSummary.forEach(s => stockMap.set(s.variantId, s));

  const variantCountMap = new Map<string, number>();
  stockSummary.forEach(s => {
    variantCountMap.set(s.itemId, (variantCountMap.get(s.itemId) || 0) + 1);
  });

  const displayVariants = variants;
  const hasActiveFilters = Boolean(
    filters.search || filters.category || filters.status || filters.selectedItemId
  );

  return (
    <div className="space-y-5">
      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search code or item name..."
              value={filters.search}
              onChange={e => onFilterChange('search', e.target.value)}
              className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => onFilterChange('search', '')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Category */}
          <div>
            <select
              value={filters.category}
              onChange={e => onFilterChange('category', e.target.value)}
              aria-label="Filter by category"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat}>
                  {formatUniformCategory(cat)}
                </option>
              ))}
            </select>
          </div>

          {/* Item Selector for Variants Filter */}
          <div>
            <select
              value={filters.selectedItemId}
              onChange={e => onFilterChange('selectedItemId', e.target.value)}
              aria-label="Filter sizes by uniform item"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 cursor-pointer"
            >
              <option value="">All Uniform Items</option>
              {items.map(item => (
                <option key={item.id} value={item.id}>
                  {item.itemName} ({item.itemCode})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick Status Chips & Clear */}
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

      {/* Item Master Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Uniform Master Items</h3>
              <p className="text-xs text-slate-500">
                Tap an item row to filter its sizes and stock below
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
              {items.length} Items
            </span>
            {canWriteInventory && onAddItem && (
              <button
                type="button"
                onClick={onAddItem}
                className="px-3.5 py-1.5 rounded-xl bg-[#C45E15] hover:bg-[#a84f11] text-white text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="h-36 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
            Loading uniform catalog...
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center rounded-xl bg-slate-50 border border-slate-200">
            <Package className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#17365D]">No uniform items found</p>
            <p className="text-xs text-slate-500 mt-1">
              No items match your active filters or none are registered yet.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3.5">Item Code</th>
                    <th className="py-2.5 px-3.5">Item Name</th>
                    <th className="py-2.5 px-3.5">Category</th>
                    <th className="py-2.5 px-3.5">Description</th>
                    <th className="py-2.5 px-3.5 text-center">Sizes</th>
                    <th className="py-2.5 px-3.5 text-center">Status</th>
                    {canWriteInventory && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {items.map(item => {
                    const statusStyle = formatUniformItemStatus(item.status);
                    const count = variantCountMap.get(item.id) || 0;
                    const isSelected = filters.selectedItemId === item.id;
                    return (
                      <tr
                        key={item.id}
                        onClick={() =>
                          onFilterChange('selectedItemId', isSelected ? '' : item.id)
                        }
                        className={`cursor-pointer transition ${
                          isSelected
                            ? 'bg-orange-50/70'
                            : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3.5 font-mono font-semibold text-[#C45E15]">
                          {item.itemCode}
                        </td>
                        <td className="py-2.5 px-3.5 font-semibold text-[#17365D]">
                          {item.itemName}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600">
                          {formatUniformCategory(item.category)}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-500 truncate max-w-xs">
                          {item.description || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-semibold text-slate-700 tabular-nums">
                          {count}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                          >
                            {statusStyle.label}
                          </span>
                        </td>
                        {canWriteInventory && (
                          <td
                            className="py-2.5 px-3.5 text-right"
                            onClick={e => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onEditItem?.(item)}
                              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition inline-flex items-center gap-1 text-xs font-medium"
                              title="Edit Item"
                            >
                              <Edit2 className="w-3 h-3 text-[#C45E15]" />
                              <span>Edit</span>
                            </button>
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
              {items.map(item => {
                const statusStyle = formatUniformItemStatus(item.status);
                const count = variantCountMap.get(item.id) || 0;
                const isSelected = filters.selectedItemId === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() =>
                      onFilterChange('selectedItemId', isSelected ? '' : item.id)
                    }
                    className={`rounded-xl border p-3.5 space-y-2 transition cursor-pointer ${
                      isSelected
                        ? 'border-[#C45E15] bg-orange-50/50'
                        : 'border-slate-200 bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">{item.itemName}</div>
                        <div className="text-xs text-slate-500">
                          <span className="font-mono font-semibold text-[#C45E15]">{item.itemCode}</span> ·{' '}
                          {formatUniformCategory(item.category)} · {count} sizes
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>
                    {item.description && (
                      <p className="text-xs text-slate-600">{item.description}</p>
                    )}
                    {canWriteInventory && (
                      <div className="pt-2 border-t border-slate-200 flex justify-end">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onEditItem?.(item);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-[#C45E15]" />
                          <span>Edit Item</span>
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

      {/* Variant & Stock Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800 shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Size Variants & Available Stock</h3>
              <p className="text-xs text-slate-500">
                Sizes, live stock balance, and minimum reorder levels
                {filters.selectedItemId && ' (filtered by selected item)'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
              {displayVariants.length} Sizes
            </span>
            {canWriteInventory && onAddVariant && (
              <button
                type="button"
                onClick={() => onAddVariant(filters.selectedItemId || undefined)}
                className="px-3.5 py-1.5 rounded-xl bg-[#17365D] hover:bg-[#102642] text-white text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Variant</span>
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="h-36 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-center text-sm text-slate-500">
            Loading size stock...
          </div>
        ) : displayVariants.length === 0 ? (
          <div className="py-10 text-center rounded-xl bg-slate-50 border border-slate-200">
            <Layers className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#17365D]">No size variants found</p>
            <p className="text-xs text-slate-500 mt-1">
              No sizes are registered under this uniform item yet.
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
                    <th className="py-2.5 px-3.5">Size</th>
                    <th className="py-2.5 px-3.5 text-right">Current Stock</th>
                    <th className="py-2.5 px-3.5 text-right">Reorder Level</th>
                    <th className="py-2.5 px-3.5 text-center">Stock Alert</th>
                    <th className="py-2.5 px-3.5 text-center">Status</th>
                    {canWriteInventory && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {displayVariants.map(variant => {
                    const stock = stockMap.get(variant.id);
                    const currentStock = stock?.currentStock ?? 0;
                    const isLow = stock?.isLowStock ?? (currentStock <= variant.reorderLevel);
                    const statusStyle = formatUniformItemStatus(variant.status);
                    const item = items.find(i => i.id === variant.uniformItemId);

                    return (
                      <tr key={variant.id} className="hover:bg-slate-50 transition bg-white">
                        <td className="py-2.5 px-3.5 font-semibold text-[#17365D]">
                          {item?.itemName || variant.itemName || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-slate-500">
                          {item?.itemCode || variant.itemCode || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 font-bold text-amber-800">
                          {variant.sizeLabel}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-bold text-sm tabular-nums">
                          <span className={isLow ? 'text-rose-700' : 'text-emerald-700'}>
                            {currentStock}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-right text-slate-600 tabular-nums">
                          {variant.reorderLevel}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          {isLow ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200">
                              <AlertTriangle className="w-3 h-3" />
                              Low Stock
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3" />
                              Adequate
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                          >
                            {statusStyle.label}
                          </span>
                        </td>
                        {canWriteInventory && (
                          <td className="py-2.5 px-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onRecordStock?.(variant.id)}
                                className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 transition inline-flex items-center gap-1 text-xs font-medium"
                                title="Record Stock Movement"
                              >
                                <PlusCircle className="w-3 h-3" />
                                <span>Stock</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onEditVariant?.(variant)}
                                className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition inline-flex items-center gap-1 text-xs font-medium"
                                title="Edit Variant"
                              >
                                <Edit2 className="w-3 h-3 text-amber-700" />
                                <span>Edit</span>
                              </button>
                            </div>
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
              {displayVariants.map(variant => {
                const stock = stockMap.get(variant.id);
                const currentStock = stock?.currentStock ?? 0;
                const isLow = stock?.isLowStock ?? (currentStock <= variant.reorderLevel);
                const statusStyle = formatUniformItemStatus(variant.status);
                const item = items.find(i => i.id === variant.uniformItemId);

                return (
                  <div
                    key={variant.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#17365D]">
                          {item?.itemName || variant.itemName || '—'} ·{' '}
                          <span className="text-amber-800">Size {variant.sizeLabel}</span>
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          {item?.itemCode || variant.itemCode || '—'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${statusStyle.bgClass} ${statusStyle.textClass} ${statusStyle.borderClass}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-4">
                        <div>
                          <span className="text-slate-500">Stock: </span>
                          <span className={`font-bold tabular-nums ${isLow ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {currentStock}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Reorder: </span>
                          <span className="font-semibold text-slate-700 tabular-nums">{variant.reorderLevel}</span>
                        </div>
                      </div>
                      {isLow ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          Low Stock
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          Adequate
                        </span>
                      )}
                    </div>

                    {canWriteInventory && (
                      <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onRecordStock?.(variant.id)}
                          className="px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Update Stock</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditVariant?.(variant)}
                          className="px-3 py-1.5 rounded-lg bg-white text-slate-700 border border-slate-300 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-amber-700" />
                          <span>Edit</span>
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

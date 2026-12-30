import React from 'react';
import { HrDesignation } from '../../../shared/types';
import { formatHrDesignationStatus, formatHrSkillCategory } from './hrUi';
import {
  Tag,
  Search,
  X,
  Edit,
  Plus,
  Loader2,
} from 'lucide-react';

export interface HrDesignationsPanelProps {
  designations: HrDesignation[];
  isLoading: boolean;
  canWriteDesignation: boolean;
  filters: {
    search: string;
    status: string;
    skillCategory?: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  onAddDesignation: () => void;
  onEditDesignation: (designation: HrDesignation) => void;
}

export const HrDesignationsPanel: React.FC<HrDesignationsPanelProps> = ({
  designations,
  isLoading,
  canWriteDesignation,
  filters,
  onFilterChange,
  onClearFilters,
  onAddDesignation,
  onEditDesignation,
}) => {
  const hasActiveFilters = Boolean(filters.search || filters.status || filters.skillCategory);

  return (
    <div className="space-y-4">
      {/* Control Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Designations Master</h3>
              <p className="text-xs text-slate-600">
                Job roles and skill categories ({designations.length} shown)
              </p>
            </div>
          </div>

          {canWriteDesignation && (
            <button
              type="button"
              onClick={onAddDesignation}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm transition flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create Designation</span>
            </button>
          )}
        </div>

        {/* Quick Status Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-200">
          <span className="text-xs font-medium text-slate-500 mr-1">Status:</span>
          {([
            { value: '', label: 'All' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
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

        {/* Filter Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search code or name…"
              value={filters.search}
              onChange={(e) => onFilterChange('search', e.target.value)}
              className="w-full min-h-[38px] pl-9 pr-8 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => onFilterChange('search', '')}
                aria-label="Clear search"
                className="p-1 text-slate-400 hover:text-slate-700 absolute right-2 top-1.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={filters.skillCategory || ''}
            onChange={(e) => onFilterChange('skillCategory', e.target.value)}
            aria-label="Filter by skill category"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
          >
            <option value="">All Skill Categories</option>
            <option value="HIGHLY_SKILLED">Highly Skilled</option>
            <option value="SKILLED">Skilled</option>
            <option value="SEMI_SKILLED">Semi-Skilled</option>
            <option value="UNSKILLED">Unskilled</option>
          </select>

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
      </div>

      {/* Designation List */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading designations…</span>
        </div>
      ) : designations.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500 mx-auto">
            <Tag className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D]">
            {hasActiveFilters ? 'No matching designations found' : 'No designations created yet'}
          </h4>
          <p className="text-xs text-slate-600 max-w-sm mx-auto">
            {hasActiveFilters
              ? 'Try changing your search or filters.'
              : 'Create roles like DSM, Cashier, or Manager to assign to your staff.'}
          </p>
          {canWriteDesignation && !hasActiveFilters && (
            <button
              type="button"
              onClick={onAddDesignation}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold transition"
            >
              Create First Designation
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 w-28">Code</th>
                  <th className="py-3 px-4">Designation Name</th>
                  <th className="py-3 px-4">Skill Category</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {designations.map((d) => {
                  const statusDisplay = formatHrDesignationStatus(d.status);
                  const skillCategoryDisplay = formatHrSkillCategory(d.skillCategory);
                  return (
                    <tr key={d.id} className="hover:bg-slate-50 transition">
                      <td className="py-3 px-4 font-bold text-[#C45E15] tabular-nums">{d.code}</td>
                      <td className="py-3 px-4 font-semibold text-[#17365D]">{d.name}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${skillCategoryDisplay.badgeClass}`}
                        >
                          {skillCategoryDisplay.label}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusDisplay.badgeClass}`}
                        >
                          {statusDisplay.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                        {d.notes || '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {canWriteDesignation && (
                          <button
                            type="button"
                            onClick={() => onEditDesignation(d)}
                            className="p-1.5 rounded-lg bg-white hover:bg-orange-50 border border-slate-200 text-slate-600 hover:text-[#C45E15] transition"
                            title="Edit designation"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {designations.map((d) => {
              const statusDisplay = formatHrDesignationStatus(d.status);
              const skillCategoryDisplay = formatHrSkillCategory(d.skillCategory);
              return (
                <div key={d.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-[#C45E15] text-xs tabular-nums">
                          {d.code}
                        </span>
                        <span className="text-[#17365D] font-bold text-sm">{d.name}</span>
                      </div>
                      <div className="mt-1">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${skillCategoryDisplay.badgeClass}`}
                        >
                          {skillCategoryDisplay.label}
                        </span>
                      </div>
                      {d.notes && <p className="text-xs text-slate-600 mt-1">{d.notes}</p>}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusDisplay.badgeClass} shrink-0`}
                    >
                      {statusDisplay.label}
                    </span>
                  </div>

                  {canWriteDesignation && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onEditDesignation(d)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15] text-xs font-semibold flex items-center gap-1"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

import React from 'react';
import { HrStaff, HrDesignation } from '../../../shared/types';
import {
  formatDisplayDate,
  formatHrEmploymentStatus,
  formatHrSkillCategory,
  getInitials,
} from './hrUi';
import {
  UserPlus,
  Search,
  X,
  Eye,
  Edit,
  FileText,
  Image as ImageIcon,
  Users,
  AlertTriangle,
  Loader2,
  Trash2,
} from 'lucide-react';

export interface HrStaffPanelProps {
  staffList: HrStaff[];
  designations: HrDesignation[];
  isLoading: boolean;
  canWriteStaff: boolean;
  canCreateStaff?: boolean;
  filters: {
    designationId: string;
    skillCategory?: string;
    employmentStatus: string;
    search: string;
    joinedFrom: string;
    joinedTo: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  dateRangeError?: string | null;
  onAddStaff: () => void;
  onViewStaff: (staff: HrStaff) => void;
  onEditStaff: (staff: HrStaff) => void;
  selectedStaffId?: string | null;
  onDeleteStaff?: (staff: HrStaff) => void;
}

export const HrStaffPanel: React.FC<HrStaffPanelProps> = ({
  staffList,
  designations,
  isLoading,
  canWriteStaff,
  canCreateStaff = canWriteStaff,
  filters,
  onFilterChange,
  onClearFilters,
  dateRangeError,
  onAddStaff,
  onViewStaff,
  onEditStaff,
  selectedStaffId,
  onDeleteStaff,
}) => {
  const hasActiveFilters = Boolean(
    filters.search ||
      filters.designationId ||
      filters.skillCategory ||
      filters.employmentStatus ||
      filters.joinedFrom ||
      filters.joinedTo
  );

  return (
    <div className="space-y-4">
      {/* Control Bar: Search, Filters & Add Staff */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#17365D]">Staff Directory</h3>
              <p className="text-xs text-slate-600">
                Manage outlet employee profiles ({staffList.length} shown)
              </p>
            </div>
          </div>

          {canCreateStaff && (
            <button
              type="button"
              onClick={onAddStaff}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm transition flex items-center justify-center gap-1.5 shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add Staff Member</span>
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
            { value: 'EXITED', label: 'Exited' },
          ] as const).map((chip) => {
            const active = filters.employmentStatus === chip.value;
            return (
              <button
                key={chip.label}
                type="button"
                onClick={() => onFilterChange('employmentStatus', chip.value)}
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {/* Search Input */}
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

          {/* Designation Dropdown */}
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

          {/* Skill Category Dropdown */}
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

          {/* Joined Date Range */}
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              title="Joined From"
              aria-label="Joined from"
              value={filters.joinedFrom}
              onChange={(e) => onFilterChange('joinedFrom', e.target.value)}
              className="w-full min-h-[38px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
            <span className="text-slate-500 text-xs shrink-0">to</span>
            <input
              type="date"
              title="Joined To"
              aria-label="Joined to"
              value={filters.joinedTo}
              onChange={(e) => onFilterChange('joinedTo', e.target.value)}
              className="w-full min-h-[38px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
            />
          </div>

          {/* Clear Filters Button */}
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

      {/* Staff List Table / Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading staff directory…</span>
        </div>
      ) : staffList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500 mx-auto">
            <Users className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D]">
            {hasActiveFilters ? 'No matching staff found' : 'No staff members added yet'}
          </h4>
          <p className="text-xs text-slate-600 max-w-sm mx-auto">
            {hasActiveFilters
              ? 'Try changing your search, status, or date filters.'
              : 'Add employees and forecourt attendants to begin shift rostering and attendance.'}
          </p>
          {canCreateStaff && !hasActiveFilters && (
            <button
              type="button"
              onClick={onAddStaff}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold transition"
            >
              Add First Staff Member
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
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Designation &amp; Skill</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Joined</th>
                  <th className="py-3 px-4">Emergency Contact</th>
                  <th className="py-3 px-4 text-center">Docs</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {staffList.map((staff) => {
                  const isSelected = staff.id === selectedStaffId;
                  const statusDisplay = formatHrEmploymentStatus(staff.employmentStatus);
                  const skillDisplay = formatHrSkillCategory(staff.designationSkillCategory);
                  return (
                    <tr
                      key={staff.id}
                      className={`hover:bg-slate-50 transition ${
                        isSelected ? 'bg-orange-50/70' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-xs shrink-0">
                            {getInitials(staff.fullName)}
                          </div>
                          <div>
                            <div className="font-semibold text-[#17365D]">{staff.fullName}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {staff.employeeCode}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800">
                          {staff.designationName || '—'}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {staff.designationCode || '—'}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${skillDisplay.badgeClass}`}
                          >
                            {skillDisplay.label}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${statusDisplay.badgeClass}`}
                        >
                          {statusDisplay.label}
                        </span>
                      </td>

                      <td className="py-3 px-4 tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDisplayDate(staff.joiningDate)}
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium">
                          {staff.emergencyContactName}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {staff.emergencyContactPhone}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {staff.aadhaarDocumentId ? (
                            <span
                              title="Identity proof attached"
                              className="p-1 rounded bg-orange-50 border border-orange-200 text-[#C45E15]"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                          {staff.photoDocumentId ? (
                            <span
                              title="Photo attached"
                              className="p-1 rounded bg-sky-50 border border-sky-200 text-sky-700"
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewStaff(staff)}
                            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-[#17365D] transition"
                            title="View staff details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canWriteStaff && (
                            <button
                              type="button"
                              onClick={() => onEditStaff(staff)}
                              className="p-1.5 rounded-lg bg-white hover:bg-orange-50 border border-slate-200 text-slate-600 hover:text-[#C45E15] transition"
                              title="Edit staff member"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteStaff && (
                            <button
                              type="button"
                              onClick={() => onDeleteStaff(staff)}
                              title="Delete Employee"
                              aria-label="Delete Employee"
                              className="p-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
            {staffList.map((staff) => {
              const statusDisplay = formatHrEmploymentStatus(staff.employmentStatus);
              const skillDisplay = formatHrSkillCategory(staff.designationSkillCategory);
              return (
                <div key={staff.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] font-bold text-xs shrink-0">
                        {getInitials(staff.fullName)}
                      </div>
                      <div>
                        <div className="font-bold text-[#17365D] text-sm">{staff.fullName}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {staff.employeeCode} • {staff.designationName || '—'}
                        </div>
                        <div className="mt-1">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${skillDisplay.badgeClass}`}
                          >
                            {skillDisplay.label}
                          </span>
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
                      <span className="text-[11px] text-slate-500 block">Joining Date</span>
                      <span className="tabular-nums font-medium text-slate-800">
                        {formatDisplayDate(staff.joiningDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Emergency</span>
                      <span className="text-slate-800 truncate block">
                        {staff.emergencyContactName}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      {staff.aadhaarDocumentId && (
                        <span className="flex items-center gap-1 text-[#C45E15] font-medium">
                          <FileText className="w-3.5 h-3.5" /> ID
                        </span>
                      )}
                      {staff.photoDocumentId && (
                        <span className="flex items-center gap-1 text-sky-700 font-medium">
                          <ImageIcon className="w-3.5 h-3.5" /> Photo
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onViewStaff(staff)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>
                      {canWriteStaff && (
                        <button
                          type="button"
                          onClick={() => onEditStaff(staff)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15] text-xs font-semibold flex items-center gap-1"
                        >
                          <Edit className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      )}
                      {onDeleteStaff && (
                        <button
                          type="button"
                          onClick={() => onDeleteStaff(staff)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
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

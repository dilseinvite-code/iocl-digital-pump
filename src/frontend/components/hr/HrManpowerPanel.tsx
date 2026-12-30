import React from 'react';
import {
  HrManpowerSummary,
  HrManpowerSanction,
  HrDesignation,
} from '../../../shared/types';
import { formatDisplayDate, formatHrSkillCategory } from './hrUi';
import {
  Layers,
  Plus,
  Edit,
  Loader2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

export interface HrManpowerPanelProps {
  summary: HrManpowerSummary | null;
  sanctions: HrManpowerSanction[];
  designations: HrDesignation[];
  isLoading: boolean;
  canWriteManpower: boolean;
  onAddSanction: () => void;
  onEditSanction: (sanction: HrManpowerSanction) => void;
  onSetSanctionForDesignation: (designationId: string) => void;
}

export const HrManpowerPanel: React.FC<HrManpowerPanelProps> = ({
  summary,
  sanctions,
  designations,
  isLoading,
  canWriteManpower,
  onAddSanction,
  onEditSanction,
  onSetSanctionForDesignation,
}) => {
  void designations;
  const designationSummaries = summary?.byDesignation || [];

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#17365D]">Manpower Allocation</h3>
            <p className="text-xs text-slate-600">
              Approved headcount compared with active staff by role
            </p>
          </div>
        </div>

        {canWriteManpower && (
          <button
            type="button"
            onClick={onAddSanction}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold shadow-sm transition flex items-center justify-center gap-1.5 shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Set Sanction</span>
          </button>
        )}
      </div>

      {/* Table / Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading manpower data…</span>
        </div>
      ) : designationSummaries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500 mx-auto">
            <Layers className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D]">No manpower data yet</h4>
          <p className="text-xs text-slate-600 max-w-sm mx-auto">
            Create designations and set approved sanctions to track staffing shortages or surplus.
          </p>
          {canWriteManpower && (
            <button
              type="button"
              onClick={onAddSanction}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold transition"
            >
              Set First Sanction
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
                  <th className="py-3 px-4">Designation &amp; Skill</th>
                  <th className="py-3 px-4 text-center">Sanctioned</th>
                  <th className="py-3 px-4 text-center">Active</th>
                  <th className="py-3 px-4 text-center">Variance</th>
                  <th className="py-3 px-4 text-center">Shortage</th>
                  <th className="py-3 px-4 text-center">Excess</th>
                  <th className="py-3 px-4">Effective From</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {designationSummaries.map((item) => {
                  const sanction = sanctions.find((s) => s.designationId === item.designationId);
                  const skillCategory =
                    item.skillCategory ?? sanction?.designationSkillCategory ?? null;
                  const skillDisplay = formatHrSkillCategory(skillCategory);

                  return (
                    <tr key={item.designationId} className="hover:bg-slate-50 transition">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#17365D]">{item.designationName}</div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {item.designationCode}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${skillDisplay.badgeClass}`}
                          >
                            {skillDisplay.label}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center tabular-nums font-bold text-slate-900">
                        {item.sanctionedCount}
                      </td>

                      <td className="py-3 px-4 text-center tabular-nums font-bold text-emerald-700">
                        {item.actualCount}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-block tabular-nums font-bold px-2 py-0.5 rounded-md text-[11px] border ${
                            item.varianceCount < 0
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : item.varianceCount > 0
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {item.varianceCount > 0 ? `+${item.varianceCount}` : item.varianceCount}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-center tabular-nums">
                        {item.shortageCount > 0 ? (
                          <span className="font-bold text-rose-700 inline-flex items-center gap-1">
                            <TrendingDown className="w-3.5 h-3.5" />
                            <span>{item.shortageCount}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center tabular-nums">
                        {item.excessCount > 0 ? (
                          <span className="font-bold text-sky-700 inline-flex items-center gap-1">
                            <TrendingUp className="w-3.5 h-3.5" />
                            <span>{item.excessCount}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>

                      <td className="py-3 px-4 tabular-nums text-slate-600 whitespace-nowrap">
                        {sanction?.effectiveFrom ? formatDisplayDate(sanction.effectiveFrom) : '—'}
                      </td>

                      <td className="py-3 px-4 text-right">
                        {canWriteManpower &&
                          (sanction ? (
                            <button
                              type="button"
                              onClick={() => onEditSanction(sanction)}
                              className="px-2.5 py-1.5 rounded-lg bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[#C45E15] text-xs font-semibold inline-flex items-center gap-1 transition"
                              title="Edit sanction"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSetSanctionForDesignation(item.designationId)}
                              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[#17365D] text-xs font-semibold inline-flex items-center gap-1 transition"
                              title="Set sanction"
                            >
                              <Plus className="w-3.5 h-3.5 text-[#C45E15]" />
                              <span>Set</span>
                            </button>
                          ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {designationSummaries.map((item) => {
              const sanction = sanctions.find((s) => s.designationId === item.designationId);
              const skillCategory =
                item.skillCategory ?? sanction?.designationSkillCategory ?? null;
              const skillDisplay = formatHrSkillCategory(skillCategory);

              return (
                <div key={item.designationId} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#17365D] text-sm">{item.designationName}</div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="text-xs text-slate-500 tabular-nums">
                          {item.designationCode}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${skillDisplay.badgeClass}`}
                        >
                          {skillDisplay.label}
                        </span>
                      </div>
                    </div>
                    {sanction?.effectiveFrom && (
                      <span className="text-[11px] text-slate-600 tabular-nums bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                        Eff: {formatDisplayDate(sanction.effectiveFrom)}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
                    <div>
                      <div className="text-[11px] text-slate-500">Sanctioned</div>
                      <div className="tabular-nums font-bold text-[#17365D] text-sm">
                        {item.sanctionedCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Active</div>
                      <div className="tabular-nums font-bold text-emerald-700 text-sm">
                        {item.actualCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Variance</div>
                      <div
                        className={`tabular-nums font-bold text-sm ${
                          item.varianceCount < 0
                            ? 'text-rose-700'
                            : item.varianceCount > 0
                            ? 'text-sky-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {item.varianceCount > 0 ? `+${item.varianceCount}` : item.varianceCount}
                      </div>
                    </div>
                  </div>

                  {canWriteManpower && (
                    <div className="flex justify-end">
                      {sanction ? (
                        <button
                          type="button"
                          onClick={() => onEditSanction(sanction)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15] text-xs font-semibold flex items-center gap-1"
                        >
                          <Edit className="w-3.5 h-3.5" />
                          <span>Edit Sanction</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSetSanctionForDesignation(item.designationId)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[#17365D] text-xs font-semibold flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#C45E15]" />
                          <span>Set Sanction</span>
                        </button>
                      )}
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

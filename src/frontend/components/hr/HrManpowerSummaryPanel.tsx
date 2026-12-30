import React from 'react';
import { HrManpowerSummary } from '../../../shared/types';
import { formatHrSkillCategory } from './hrUi';
import { Users, UserCheck, UserMinus, UserPlus, Layers, Loader2 } from 'lucide-react';

export interface HrManpowerSummaryPanelProps {
  summary: HrManpowerSummary | null;
  isLoading: boolean;
}

export const HrManpowerSummaryPanel: React.FC<HrManpowerSummaryPanelProps> = ({
  summary,
  isLoading,
}) => {
  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 flex items-center justify-center gap-2 text-xs text-slate-600 shadow-sm">
        <Loader2 className="w-4 h-4 text-[#C45E15] animate-spin" />
        <span>Loading manpower summary…</span>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-600">
        No manpower summary available.
      </div>
    );
  }

  const {
    totalSanctionedCount,
    totalActualCount,
    totalShortageCount,
    totalExcessCount,
    bySkillCategory,
  } = summary;

  const hasShortage = totalShortageCount > 0;
  const hasExcess = totalExcessCount > 0;

  return (
    <div className="space-y-4">
      {/* Section Heading */}
      <div className="flex items-center gap-2">
        <div className="p-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
          <Users className="w-4 h-4" />
        </div>
        <h3 className="text-sm font-bold text-[#17365D]">Employee Strength &amp; Skill Mix</h3>
      </div>

      {/* 4 Overview Stat Cards */}
      <div className="workspace-command-metrics grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Total Sanctioned</span>
            <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-[#17365D]">
              {totalSanctionedCount}
            </span>
            <span className="text-xs text-slate-500">approved posts</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">Authorized manpower target</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Active Actual</span>
            <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">
              <UserCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-emerald-700">
              {totalActualCount}
            </span>
            <span className="text-xs text-slate-500">active staff</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">Currently employed</div>
        </div>

        <div
          className={`rounded-xl border p-4 shadow-sm ${
            hasShortage ? 'bg-rose-50/40 border-rose-200' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-xs font-semibold ${
                hasShortage ? 'text-rose-800' : 'text-slate-600'
              }`}
            >
              Total Shortage
            </span>
            <div
              className={`p-2 rounded-lg border ${
                hasShortage
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              <UserMinus className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold tabular-nums ${
                hasShortage ? 'text-rose-700' : 'text-slate-600'
              }`}
            >
              {totalShortageCount}
            </span>
            <span className="text-xs text-slate-500">deficit</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {hasShortage ? 'Below sanctioned strength' : 'No staffing deficit'}
          </div>
        </div>

        <div
          className={`rounded-xl border p-4 shadow-sm ${
            hasExcess ? 'bg-sky-50/40 border-sky-200' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-xs font-semibold ${
                hasExcess ? 'text-sky-800' : 'text-slate-600'
              }`}
            >
              Total Excess
            </span>
            <div
              className={`p-2 rounded-lg border ${
                hasExcess
                  ? 'bg-sky-50 border-sky-200 text-sky-700'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              <UserPlus className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold tabular-nums ${
                hasExcess ? 'text-sky-700' : 'text-slate-600'
              }`}
            >
              {totalExcessCount}
            </span>
            <span className="text-xs text-slate-500">above sanction</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {hasExcess ? 'Staff surplus' : 'Within sanctioned count'}
          </div>
        </div>
      </div>

      {/* Breakdown by Skill Category */}
      {bySkillCategory && bySkillCategory.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <Layers className="w-4 h-4" />
            </div>
            <h4 className="text-xs font-bold text-[#17365D]">Strength by Skill Category</h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {bySkillCategory.map((item) => {
              const skillDisplay = formatHrSkillCategory(item.skillCategory);
              return (
                <div
                  key={item.skillCategory ?? 'unclassified'}
                  className="bg-slate-50 rounded-lg p-3 border border-slate-200 space-y-2"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${skillDisplay.badgeClass}`}
                    >
                      {skillDisplay.label}
                    </span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {item.designationCount} {item.designationCount === 1 ? 'role' : 'roles'}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1 pt-2 border-t border-slate-200 text-center">
                    <div>
                      <div className="text-[10px] text-slate-500">Sanc</div>
                      <div className="text-xs font-bold tabular-nums text-[#17365D]">
                        {item.sanctionedCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Act</div>
                      <div className="text-xs font-bold tabular-nums text-emerald-700">
                        {item.actualCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Short</div>
                      <div
                        className={`text-xs font-bold tabular-nums ${
                          item.shortageCount > 0 ? 'text-rose-700' : 'text-slate-500'
                        }`}
                      >
                        {item.shortageCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Exc</div>
                      <div
                        className={`text-xs font-bold tabular-nums ${
                          item.excessCount > 0 ? 'text-sky-700' : 'text-slate-500'
                        }`}
                      >
                        {item.excessCount}
                      </div>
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

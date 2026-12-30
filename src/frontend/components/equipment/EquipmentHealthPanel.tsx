import React from 'react';
import { EquipmentHealthSummary } from '../../../shared/types';
import {
  AlertTriangle,
  Siren,
  ClipboardCheck,
  Wrench,
  Activity,
  Layers,
  CheckCircle2,
} from 'lucide-react';
import { formatEquipmentType, formatTicketStatus, getStatusBadgeClass } from './equipmentUi';

interface EquipmentHealthPanelProps {
  summary: EquipmentHealthSummary | null;
  loading: boolean;
  activeStatus?: string;
  activePriority?: string;
  activeEquipmentType?: string;
  onSelectStatus?: (status: string) => void;
  onSelectPriority?: (priority: string) => void;
  onSelectEquipmentType?: (equipmentType: string) => void;
  onResetFilters?: () => void;
}

export const EquipmentHealthPanel: React.FC<EquipmentHealthPanelProps> = ({
  summary,
  loading,
  activeStatus = '',
  activePriority = '',
  activeEquipmentType = '',
  onSelectStatus,
  onSelectPriority,
  onSelectEquipmentType,
  onResetFilters,
}) => {
  if (loading && !summary) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-24 rounded-xl bg-white border border-[#E2E8F0] p-4 flex flex-col justify-between"
          >
            <div className="h-3.5 bg-slate-100 rounded w-1/2" />
            <div className="h-7 bg-slate-100 rounded w-1/3" />
          </div>
        ))}
      </div>
    );
  }

  const activeTickets = summary?.activeTicketCount ?? 0;
  const criticalTickets = summary?.criticalActiveCount ?? 0;
  const awaitingSignoff = summary?.resolvedAwaitingSignoffCount ?? 0;
  const currentlyDown = summary?.currentlyDownTargetCount ?? 0;

  const statusEntries = Object.entries(summary?.countsByStatus || {}).filter(([_, count]) => count > 0);
  const typeEntries = Object.entries(summary?.countsByEquipmentType || {}).filter(([_, count]) => count > 0);

  const isAllActive = !activeStatus && !activePriority && !activeEquipmentType;
  const isCriticalActive = activePriority === 'CRITICAL';
  const isSignoffActive = activeStatus === 'RESOLVED';

  return (
    <div className="space-y-3.5 mb-5">
      {/* 4 Key Clickable KPI Cards */}
      <div className="workspace-command-metrics grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Active Breakdowns */}
        <button
          type="button"
          onClick={() => onResetFilters?.()}
          className={`text-left rounded-xl bg-white border p-4 transition-colors cursor-pointer ${
            isAllActive && activeTickets > 0
              ? 'border-[#17365D] ring-1 ring-[#17365D]/15'
              : 'border-[#E2E8F0] hover:border-[#94A3B8]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">Active Breakdowns</span>
            <div className="p-2 rounded-lg bg-orange-50 text-[#C45E15] border border-orange-200">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#17365D] tabular-nums">{activeTickets}</span>
            <span className="text-xs text-[#64748B]">
              {activeTickets === 1 ? 'ticket pending' : 'tickets pending'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#C45E15]" />
            <span>Open, assigned, or in repair</span>
          </div>
        </button>

        {/* Critical Active */}
        <button
          type="button"
          onClick={() => onSelectPriority?.(isCriticalActive ? '' : 'CRITICAL')}
          className={`text-left rounded-xl bg-white border p-4 transition-colors cursor-pointer ${
            isCriticalActive
              ? 'border-rose-400 ring-1 ring-rose-300 bg-rose-50/30'
              : criticalTickets > 0
                ? 'border-rose-200 hover:border-rose-300'
                : 'border-[#E2E8F0] hover:border-[#94A3B8]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${criticalTickets > 0 ? 'text-rose-800' : 'text-[#475569]'}`}>
              Critical Priority
            </span>
            <div
              className={`p-2 rounded-lg border ${
                criticalTickets > 0
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              <Siren className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className={`text-2xl font-bold tabular-nums ${criticalTickets > 0 ? 'text-rose-700' : 'text-[#17365D]'}`}>
              {criticalTickets}
            </span>
            <span className="text-xs text-[#64748B]">
              {criticalTickets === 1 ? 'emergency ticket' : 'emergency tickets'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${criticalTickets > 0 ? 'bg-rose-600' : 'bg-emerald-500'}`} />
            <span>{criticalTickets > 0 ? 'Immediate response needed' : 'No critical emergencies'}</span>
          </div>
        </button>

        {/* Awaiting Sign-off */}
        <button
          type="button"
          onClick={() => onSelectStatus?.(isSignoffActive ? '' : 'RESOLVED')}
          className={`text-left rounded-xl bg-white border p-4 transition-colors cursor-pointer ${
            isSignoffActive
              ? 'border-amber-400 ring-1 ring-amber-300 bg-amber-50/30'
              : awaitingSignoff > 0
                ? 'border-amber-200 hover:border-amber-300'
                : 'border-[#E2E8F0] hover:border-[#94A3B8]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-semibold ${awaitingSignoff > 0 ? 'text-amber-800' : 'text-[#475569]'}`}>
              Awaiting Sign-off
            </span>
            <div
              className={`p-2 rounded-lg border ${
                awaitingSignoff > 0
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className={`text-2xl font-bold tabular-nums ${awaitingSignoff > 0 ? 'text-amber-700' : 'text-[#17365D]'}`}>
              {awaitingSignoff}
            </span>
            <span className="text-xs text-[#64748B]">resolved tickets</span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] flex items-center gap-1.5">
            <CheckCircle2 className={`w-3.5 h-3.5 ${awaitingSignoff > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
            <span>{awaitingSignoff > 0 ? 'Click to review & close' : 'All sign-offs clear'}</span>
          </div>
        </button>

        {/* Equipment Currently Down */}
        <button
          type="button"
          onClick={() => onResetFilters?.()}
          className={`text-left rounded-xl bg-white border p-4 transition-colors cursor-pointer ${
            currentlyDown > 0
              ? 'border-rose-200 hover:border-rose-300'
              : 'border-[#E2E8F0] hover:border-[#94A3B8]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">Equipment Down</span>
            <div
              className={`p-2 rounded-lg border ${
                currentlyDown > 0
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              <Wrench className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className={`text-2xl font-bold tabular-nums ${currentlyDown > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {currentlyDown}
            </span>
            <span className="text-xs text-[#64748B]">
              {currentlyDown === 1 ? 'unit offline' : 'units offline'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#64748B]" />
            <span>Dispensers & auxiliary units</span>
          </div>
        </button>
      </div>

      {/* Clickable Breakdown by Status & Equipment Type */}
      {(statusEntries.length > 0 || typeEntries.length > 0) && (
        <div className="px-4 py-3 rounded-xl bg-white border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 text-xs">
          {statusEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[#64748B] font-semibold mr-0.5">By status:</span>
              {statusEntries.map(([status, count]) => {
                const selected = activeStatus === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => onSelectStatus?.(selected ? '' : status)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${getStatusBadgeClass(
                      status
                    )} ${selected ? 'ring-2 ring-[#17365D]/30' : 'hover:opacity-90'}`}
                  >
                    <span>{formatTicketStatus(status)}</span>
                    <span className="font-bold tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {typeEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[#64748B] font-semibold mr-0.5">By equipment:</span>
              {typeEntries.map(([eqType, count]) => {
                const selected = activeEquipmentType === eqType;
                return (
                  <button
                    key={eqType}
                    type="button"
                    onClick={() => onSelectEquipmentType?.(selected ? '' : eqType)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#17365D] text-white border-[#17365D]'
                        : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <span>{formatEquipmentType(eqType)}</span>
                    <span className={`font-bold tabular-nums ${selected ? 'text-amber-300' : 'text-[#C45E15]'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

import React from 'react';
import { EquipmentBreakdownEvent } from '../../../shared/types';
import {
  FilePlus,
  UserCheck,
  UserCog,
  Wrench,
  CheckCircle2,
  ShieldCheck,
  XCircle,
  Clock,
  ArrowRight,
  User,
  Activity,
} from 'lucide-react';
import { formatEventType, formatTicketStatus, getStatusBadgeClass } from './equipmentUi';

interface EquipmentEventTimelineProps {
  events: EquipmentBreakdownEvent[];
  loading?: boolean;
}

export const EquipmentEventTimeline: React.FC<EquipmentEventTimelineProps> = ({
  events,
  loading,
}) => {
  if (loading) {
    return (
      <div className="space-y-3 py-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex gap-3">
            <div className="w-7 h-7 rounded-full bg-slate-100 shrink-0" />
            <div className="flex-1 space-y-2 py-1">
              <div className="h-3.5 bg-slate-100 rounded w-1/3" />
              <div className="h-3 bg-slate-100 rounded w-1/2" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!events || events.length === 0) {
    return (
      <div className="p-6 text-center rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#64748B]">
        <Activity className="w-5 h-5 mx-auto mb-2 text-[#94A3B8]" />
        <p className="text-xs">No audit events recorded for this ticket yet.</p>
      </div>
    );
  }

  const getEventIcon = (type: string) => {
    switch (type) {
      case 'CREATED':
        return <FilePlus className="w-3.5 h-3.5 text-[#C45E15]" />;
      case 'ASSIGNED':
        return <UserCheck className="w-3.5 h-3.5 text-indigo-700" />;
      case 'REASSIGNED':
        return <UserCog className="w-3.5 h-3.5 text-amber-700" />;
      case 'WORK_STARTED':
        return <Wrench className="w-3.5 h-3.5 text-blue-700" />;
      case 'RESOLVED':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />;
      case 'SIGNED_OFF':
        return <ShieldCheck className="w-3.5 h-3.5 text-emerald-800" />;
      case 'CANCELLED':
        return <XCircle className="w-3.5 h-3.5 text-rose-700" />;
      default:
        return <Activity className="w-3.5 h-3.5 text-[#64748B]" />;
    }
  };

  const getIconContainerClass = (type: string) => {
    switch (type) {
      case 'CREATED':
        return 'bg-orange-50 border-orange-200';
      case 'ASSIGNED':
        return 'bg-indigo-50 border-indigo-200';
      case 'REASSIGNED':
        return 'bg-amber-50 border-amber-200';
      case 'WORK_STARTED':
        return 'bg-blue-50 border-blue-200';
      case 'RESOLVED':
      case 'SIGNED_OFF':
        return 'bg-emerald-50 border-emerald-200';
      case 'CANCELLED':
        return 'bg-rose-50 border-rose-200';
      default:
        return 'bg-slate-100 border-slate-200';
    }
  };

  return (
    <div className="relative pl-6 space-y-4 before:absolute before:left-3 before:top-3 before:bottom-3 before:w-0.5 before:bg-[#E2E8F0]">
      {events.map((ev, index) => {
        const formattedDate = new Date(ev.createdAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        });

        return (
          <div key={ev.id || index} className="relative">
            <div
              className={`absolute -left-6 top-1 w-6 h-6 rounded-full border flex items-center justify-center -translate-x-1/2 ring-4 ring-white ${getIconContainerClass(
                ev.eventType
              )}`}
            >
              {getEventIcon(ev.eventType)}
            </div>

            <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-[#17365D]">
                    {formatEventType(ev.eventType)}
                  </span>
                  {ev.fromStatus && ev.toStatus && (
                    <div className="inline-flex items-center gap-1 text-[11px]">
                      <span className={`px-1.5 py-0.5 rounded font-medium ${getStatusBadgeClass(ev.fromStatus)}`}>
                        {formatTicketStatus(ev.fromStatus)}
                      </span>
                      <ArrowRight className="w-3 h-3 text-[#64748B]" />
                      <span className={`px-1.5 py-0.5 rounded font-medium ${getStatusBadgeClass(ev.toStatus)}`}>
                        {formatTicketStatus(ev.toStatus)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 text-[11px] text-[#64748B] tabular-nums">
                  <Clock className="w-3 h-3" />
                  <span>{formattedDate}</span>
                </div>
              </div>

              {ev.notes && (
                <div className="mt-2 p-2.5 rounded-md bg-white border border-[#E2E8F0] text-xs text-[#334155] whitespace-pre-wrap leading-relaxed">
                  {ev.notes}
                </div>
              )}

              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <User className="w-3 h-3" />
                <span>Actor: {ev.actorUserId}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

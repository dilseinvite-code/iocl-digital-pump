import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Wrench,
  User,
  Phone,
  Calendar,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  XCircle,
  Play,
  UserCheck,
  UserCog,
  RefreshCw,
  Loader2,
  Activity,
} from 'lucide-react';
import {
  EquipmentBreakdownTicket,
  EquipmentBreakdownEvent,
} from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  formatDowntime,
  formatEquipmentType,
  formatFailureCategory,
  formatPriority,
  formatTicketStatus,
  getPriorityBadgeClass,
  getStatusBadgeClass,
  getAvailableTicketActions,
  getEquipmentErrorMessage,
} from './equipmentUi';
import { EquipmentEventTimeline } from './EquipmentEventTimeline';
import {
  EquipmentTicketActionModal,
  TicketActionType,
} from './EquipmentTicketActionModal';

interface EquipmentTicketDetailPanelProps {
  isOpen: boolean;
  onClose: () => void;
  ticketId: string | null;
  canManage: boolean;
  canSignoff: boolean;
  onTicketUpdated: () => void;
}

const NEXT_STEP_HINTS: Record<string, string> = {
  OPEN: 'Next step: Assign a technician to investigate this breakdown.',
  ASSIGNED: 'Next step: Start repair work once the technician begins on-site.',
  IN_PROGRESS: 'Next step: Mark as resolved with repair notes when equipment is back in service.',
  RESOLVED: 'Next step: Officer verifies repair and signs off to close the ticket.',
};

export const EquipmentTicketDetailPanel: React.FC<EquipmentTicketDetailPanelProps> = ({
  isOpen,
  onClose,
  ticketId,
  canManage,
  canSignoff,
  onTicketUpdated,
}) => {
  const [ticket, setTicket] = useState<EquipmentBreakdownTicket | null>(null);
  const [events, setEvents] = useState<EquipmentBreakdownEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [activeActionModal, setActiveActionModal] = useState<TicketActionType | null>(null);

  const fetchTicketDetails = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const [ticketRes, eventsRes] = await Promise.allSettled([
        apiFetch<EquipmentBreakdownTicket>(`/api/v1/equipment/tickets/${id}`),
        apiFetch<EquipmentBreakdownEvent[]>(`/api/v1/equipment/tickets/${id}/events`),
      ]);

      if (ticketRes.status === 'fulfilled' && ticketRes.value.success && ticketRes.value.data) {
        setTicket(ticketRes.value.data);
      } else if (ticketRes.status === 'fulfilled' && !ticketRes.value.success) {
        setError(getEquipmentErrorMessage(ticketRes.value.error?.code || ticketRes.value.error?.message));
      } else {
        setError('Failed to load breakdown ticket details.');
      }

      if (eventsRes.status === 'fulfilled' && eventsRes.value.success && eventsRes.value.data) {
        setEvents(eventsRes.value.data);
      } else {
        setEvents([]);
      }
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && ticketId) {
      fetchTicketDetails(ticketId);
    } else {
      setTicket(null);
      setEvents([]);
      setError(null);
    }
  }, [isOpen, ticketId, fetchTicketDetails]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeActionModal && !actionLoading) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, activeActionModal, actionLoading, onClose]);

  if (!isOpen) return null;

  const handleStartWork = async () => {
    if (!ticket) return;
    setActionLoading(true);
    setError(null);
    try {
      const res = await apiFetch<EquipmentBreakdownTicket>(`/api/v1/equipment/tickets/${ticket.id}/start`, {
        method: 'POST',
      });
      if (res.success) {
        await fetchTicketDetails(ticket.id);
        onTicketUpdated();
      } else {
        if (
          res.error?.code === 'INVALID_EQUIPMENT_TICKET_TRANSITION' ||
          res.error?.code === 'EQUIPMENT_TICKET_STATE_CHANGED'
        ) {
          setError(getEquipmentErrorMessage(res.error.code));
          await fetchTicketDetails(ticket.id);
          onTicketUpdated();
        } else {
          setError(getEquipmentErrorMessage(res.error?.code || res.error?.message));
        }
      }
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err));
      await fetchTicketDetails(ticket.id);
      onTicketUpdated();
    } finally {
      setActionLoading(false);
    }
  };

  const handleActionModalSubmit = async (payload: any) => {
    if (!ticket || !activeActionModal) return;
    let endpoint = '';
    switch (activeActionModal) {
      case 'assign':
      case 'reassign':
        endpoint = `/api/v1/equipment/tickets/${ticket.id}/assign`;
        break;
      case 'resolve':
        endpoint = `/api/v1/equipment/tickets/${ticket.id}/resolve`;
        break;
      case 'signoff':
        endpoint = `/api/v1/equipment/tickets/${ticket.id}/signoff`;
        break;
      case 'cancel':
        endpoint = `/api/v1/equipment/tickets/${ticket.id}/cancel`;
        break;
    }

    const res = await apiFetch<EquipmentBreakdownTicket>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (res.success) {
      await fetchTicketDetails(ticket.id);
      onTicketUpdated();
    } else {
      if (
        res.error?.code === 'INVALID_EQUIPMENT_TICKET_TRANSITION' ||
        res.error?.code === 'EQUIPMENT_TICKET_STATE_CHANGED'
      ) {
        await fetchTicketDetails(ticket.id);
        onTicketUpdated();
        throw new Error('EQUIPMENT_TICKET_STATE_CHANGED');
      }
      throw new Error(res.error?.code || res.error?.message || 'Operation failed');
    }
  };

  const actions = ticket
    ? getAvailableTicketActions(ticket.status, { canManage, canSignoff })
    : {
        canAssign: false,
        canReassign: false,
        canStart: false,
        canResolve: false,
        canSignoff: false,
        canCancel: false,
      };

  const hasActions =
    actions.canAssign ||
    actions.canReassign ||
    actions.canStart ||
    actions.canResolve ||
    actions.canSignoff ||
    actions.canCancel;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/45 backdrop-blur-xs"
      onClick={() => {
        if (!activeActionModal && !actionLoading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl bg-white border-l border-[#E2E8F0] h-full shadow-2xl flex flex-col text-[#1E293B]"
      >
        {/* Header */}
        <div className="p-5 border-b border-[#E2E8F0] flex items-start justify-between bg-white sticky top-0 z-10">
          <div className="min-w-0 pr-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#C45E15]">Breakdown Ticket</span>
              {ticket && (
                <span className="text-[#64748B] tabular-nums">#{ticket.id.slice(0, 8)}</span>
              )}
            </div>
            <h2 className="text-lg font-bold text-[#17365D] mt-0.5 truncate">
              {ticket ? ticket.equipmentLabelSnapshot : 'Loading Ticket...'}
            </h2>
            {ticket && (
              <p className="text-xs text-[#64748B] mt-0.5">
                {formatEquipmentType(ticket.equipmentTypeSnapshot)} · {formatFailureCategory(ticket.failureCategory)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => ticketId && fetchTicketDetails(ticketId)}
              disabled={loading || actionLoading}
              title="Refresh Ticket"
              aria-label="Refresh ticket"
              className="p-2 text-[#475569] hover:text-[#17365D] rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close ticket drawer"
              className="p-2 text-[#475569] hover:text-[#17365D] rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="mx-5 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">{error}</div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#F8FAFC]">
          {loading && !ticket ? (
            <div className="flex flex-col items-center justify-center py-20 text-[#64748B]">
              <Loader2 className="w-7 h-7 animate-spin text-[#17365D] mb-3" />
              <p className="text-xs">Loading ticket details and audit history...</p>
            </div>
          ) : ticket ? (
            <>
              {/* Status Summary */}
              <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#64748B]">Status</div>
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getStatusBadgeClass(ticket.status)}`}>
                    {formatTicketStatus(ticket.status)}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#64748B]">Priority</div>
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getPriorityBadgeClass(ticket.priority)}`}>
                    {formatPriority(ticket.priority)}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#64748B]">Reported At</div>
                  <div className="text-xs font-semibold text-[#17365D] flex items-center gap-1.5 tabular-nums">
                    <Calendar className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                    <span>
                      {new Date(ticket.breakdownAt).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#64748B]">Downtime</div>
                  <div className="text-xs font-bold text-[#C45E15] tabular-nums">
                    {formatDowntime(ticket.downtimeSeconds)}
                  </div>
                </div>
              </div>

              {/* Next Step & Available Actions */}
              {hasActions && (
                <div className="p-4 rounded-xl bg-white border border-[#CBD5E1] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#17365D] flex items-center gap-1.5">
                      <Wrench className="w-4 h-4 text-[#C45E15]" />
                      <span>Actions</span>
                    </div>
                    {NEXT_STEP_HINTS[ticket.status] && (
                      <span className="text-[11px] text-[#475569]">{NEXT_STEP_HINTS[ticket.status]}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {actions.canAssign && (
                      <button
                        type="button"
                        onClick={() => setActiveActionModal('assign')}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>Assign Technician</span>
                      </button>
                    )}

                    {actions.canReassign && (
                      <button
                        type="button"
                        onClick={() => setActiveActionModal('reassign')}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#C45E15] hover:bg-[#A64F11] text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <UserCog className="w-4 h-4" />
                        <span>Reassign Technician</span>
                      </button>
                    )}

                    {actions.canStart && (
                      <button
                        type="button"
                        onClick={handleStartWork}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#17365D] hover:bg-[#102642] text-white flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                        <span>Start Repair Work</span>
                      </button>
                    )}

                    {actions.canResolve && (
                      <button
                        type="button"
                        onClick={() => setActiveActionModal('resolve')}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Resolve Breakdown</span>
                      </button>
                    )}

                    {actions.canSignoff && (
                      <button
                        type="button"
                        onClick={() => setActiveActionModal('signoff')}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>Sign Off & Close</span>
                      </button>
                    )}

                    {actions.canCancel && (
                      <button
                        type="button"
                        onClick={() => setActiveActionModal('cancel')}
                        disabled={actionLoading}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 flex items-center gap-1.5 transition-colors ml-auto cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Cancel Ticket</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Fault Description */}
              <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] space-y-2">
                <h4 className="text-xs font-bold text-[#17365D]">Fault Description</h4>
                <div className="text-sm text-[#334155] leading-relaxed whitespace-pre-wrap">
                  {ticket.description}
                </div>
              </div>

              {/* Technician Assignment */}
              <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] space-y-3">
                <h4 className="text-xs font-bold text-[#17365D] flex items-center gap-2">
                  <User className="w-4 h-4 text-indigo-700" />
                  <span>Technician & Assignment</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-[#64748B]">Assigned Technician</span>
                    <p className="font-semibold text-[#17365D] mt-0.5">
                      {ticket.technicianName || 'Not assigned yet'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Contact Phone</span>
                    <p className="font-semibold text-[#17365D] mt-0.5 tabular-nums">
                      {ticket.technicianPhone ? (
                        <a
                          href={`tel:${ticket.technicianPhone}`}
                          className="inline-flex items-center gap-1.5 text-[#2563EB] hover:underline"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>{ticket.technicianPhone}</span>
                        </a>
                      ) : (
                        '—'
                      )}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Assigned At</span>
                    <p className="text-[#334155] mt-0.5 tabular-nums">
                      {ticket.assignedAt ? new Date(ticket.assignedAt).toLocaleString() : '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Assigned By</span>
                    <p className="text-[#334155] mt-0.5 truncate" title={ticket.assignedByUserId || ''}>
                      {ticket.assignedByUserId || '—'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Resolution / Sign-off / Cancel Notes */}
              {(ticket.resolutionNotes || ticket.signoffNotes || ticket.cancelReason) && (
                <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] space-y-4">
                  {ticket.resolutionNotes && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                          <span>Resolution Notes</span>
                        </span>
                        {ticket.resolvedAt && (
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            {new Date(ticket.resolvedAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="p-3 rounded-lg bg-emerald-50/50 border border-emerald-200 text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {ticket.resolutionNotes}
                      </div>
                    </div>
                  )}

                  {ticket.signoffNotes && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#17365D] flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-emerald-700" />
                          <span>Officer Sign-off Remarks</span>
                        </span>
                        {ticket.signedOffAt && (
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            {new Date(ticket.signedOffAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {ticket.signoffNotes}
                      </div>
                    </div>
                  )}

                  {ticket.cancelReason && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
                          <XCircle className="w-4 h-4 text-rose-700" />
                          <span>Cancellation Reason</span>
                        </span>
                        {ticket.cancelledAt && (
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            {new Date(ticket.cancelledAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 whitespace-pre-wrap leading-relaxed">
                        {ticket.cancelReason}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Audit Timeline */}
              <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-[#17365D] flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#C45E15]" />
                    <span>Activity History ({events.length})</span>
                  </h4>
                  <span className="text-[11px] text-[#64748B]">Read-only audit trail</span>
                </div>
                <EquipmentEventTimeline events={events} loading={loading} />
              </div>
            </>
          ) : null}
        </div>

        {ticket && activeActionModal && (
          <EquipmentTicketActionModal
            isOpen={!!activeActionModal}
            onClose={() => setActiveActionModal(null)}
            ticket={ticket}
            actionType={activeActionModal}
            onSubmit={handleActionModalSubmit}
          />
        )}
      </div>
    </div>
  );
};

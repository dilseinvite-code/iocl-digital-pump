import React, { useEffect, useState } from 'react';
import {
  X,
  UserCheck,
  UserCog,
  CheckCircle2,
  ShieldCheck,
  XCircle,
  AlertCircle,
  Loader2,
  Phone,
  User,
  Calendar,
} from 'lucide-react';
import { EquipmentBreakdownTicket } from '../../../shared/types';
import { getLocalDateTimeInputValue } from '../../../shared/utils/dateUtils';
import { getEquipmentErrorMessage } from './equipmentUi';

export type TicketActionType = 'assign' | 'reassign' | 'resolve' | 'signoff' | 'cancel';

interface EquipmentTicketActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  ticket: EquipmentBreakdownTicket;
  actionType: TicketActionType;
  onSubmit: (payload: any) => Promise<void>;
}

export const EquipmentTicketActionModal: React.FC<EquipmentTicketActionModalProps> = ({
  isOpen,
  onClose,
  ticket,
  actionType,
  onSubmit,
}) => {
  const [technicianName, setTechnicianName] = useState(ticket.technicianName || '');
  const [technicianPhone, setTechnicianPhone] = useState(ticket.technicianPhone || '');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [resolvedAtLocal, setResolvedAtLocal] = useState('');
  const [signoffNotes, setSignoffNotes] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTechnicianName(ticket.technicianName || '');
      setTechnicianPhone(ticket.technicianPhone || '');
      setResolutionNotes('');
      setResolvedAtLocal('');
      setSignoffNotes('');
      setCancelReason('');
      setConfirmCancel(false);
      setError(null);
    }
  }, [isOpen, ticket.id, ticket.technicianName, ticket.technicianPhone, actionType]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let payload: Record<string, any> = {};

    if (actionType === 'assign' || actionType === 'reassign') {
      if (!technicianName.trim()) {
        setError('Technician name is required.');
        return;
      }
      payload = {
        technicianName: technicianName.trim(),
        technicianPhone: technicianPhone.trim() ? technicianPhone.trim() : null,
      };
    } else if (actionType === 'resolve') {
      if (!resolutionNotes.trim()) {
        setError('Resolution notes are required.');
        return;
      }
      let resolvedAtIso: string | undefined;
      if (resolvedAtLocal) {
        const dateObj = new Date(resolvedAtLocal);
        if (isNaN(dateObj.getTime())) {
          setError('Invalid resolution timestamp.');
          return;
        }
        if (dateObj.getTime() < new Date(ticket.breakdownAt).getTime()) {
          setError('Resolution time cannot be earlier than the breakdown time.');
          return;
        }
        resolvedAtIso = dateObj.toISOString();
      }
      payload = {
        resolutionNotes: resolutionNotes.trim(),
        ...(resolvedAtIso ? { resolvedAt: resolvedAtIso } : {}),
      };
    } else if (actionType === 'signoff') {
      payload = {
        signoffNotes: signoffNotes.trim() ? signoffNotes.trim() : null,
      };
    } else if (actionType === 'cancel') {
      if (!cancelReason.trim()) {
        setError('A cancellation reason is required.');
        return;
      }
      if (!confirmCancel) {
        setError('Please confirm the cancellation checkbox.');
        return;
      }
      payload = {
        reason: cancelReason.trim(),
      };
    }

    try {
      setLoading(true);
      await onSubmit(payload);
      onClose();
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  const getModalConfig = () => {
    switch (actionType) {
      case 'assign':
        return {
          title: 'Assign Technician',
          subtitle: `Assign a technician to handle ${ticket.equipmentLabelSnapshot}`,
          icon: <UserCheck className="w-5 h-5 text-indigo-700" />,
          iconBox: 'bg-indigo-50 border-indigo-200',
          submitText: 'Assign Technician',
          submitBtnClass: 'bg-indigo-700 hover:bg-indigo-800 text-white',
        };
      case 'reassign':
        return {
          title: 'Reassign Technician',
          subtitle: `Update the assigned technician for ${ticket.equipmentLabelSnapshot}`,
          icon: <UserCog className="w-5 h-5 text-amber-700" />,
          iconBox: 'bg-amber-50 border-amber-200',
          submitText: 'Save Reassignment',
          submitBtnClass: 'bg-[#C45E15] hover:bg-[#A64F11] text-white',
        };
      case 'resolve':
        return {
          title: 'Resolve Breakdown',
          subtitle: `Record repair notes and finish time for ${ticket.equipmentLabelSnapshot}`,
          icon: <CheckCircle2 className="w-5 h-5 text-emerald-700" />,
          iconBox: 'bg-emerald-50 border-emerald-200',
          submitText: 'Mark Resolved',
          submitBtnClass: 'bg-emerald-700 hover:bg-emerald-800 text-white',
        };
      case 'signoff':
        return {
          title: 'Officer Sign-Off & Close',
          subtitle: `Verify repair and close ticket for ${ticket.equipmentLabelSnapshot}`,
          icon: <ShieldCheck className="w-5 h-5 text-emerald-700" />,
          iconBox: 'bg-emerald-50 border-emerald-200',
          submitText: 'Sign Off & Close',
          submitBtnClass: 'bg-emerald-700 hover:bg-emerald-800 text-white',
        };
      case 'cancel':
        return {
          title: 'Cancel Breakdown Ticket',
          subtitle: `Cancel this ticket for ${ticket.equipmentLabelSnapshot}`,
          icon: <XCircle className="w-5 h-5 text-rose-700" />,
          iconBox: 'bg-rose-50 border-rose-200',
          submitText: 'Confirm Cancellation',
          submitBtnClass: 'bg-rose-700 hover:bg-rose-800 text-white',
        };
    }
  };

  const config = getModalConfig();
  const inputClass =
    'w-full px-3.5 py-2.5 bg-white border border-[#CBD5E1] rounded-lg text-sm text-[#17365D] placeholder-[#94A3B8] focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 transition-colors';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto"
      onClick={() => {
        if (!loading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg rounded-xl bg-white border border-[#E2E8F0] shadow-xl p-6 text-[#1E293B]"
      >
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-lg border ${config.iconBox}`}>
              {config.icon}
            </div>
            <div>
              <h3 className="text-base font-bold text-[#17365D]">{config.title}</h3>
              <p className="text-xs text-[#64748B] mt-0.5">{config.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close modal"
            className="p-1.5 text-[#64748B] hover:text-[#17365D] rounded-lg hover:bg-[#F1F5F9] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">{error}</div>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {(actionType === 'assign' || actionType === 'reassign') && (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Technician Name <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ramesh Kumar (OEM Vendor)"
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                    className={`${inputClass} pl-9`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Contact Phone <span className="text-[#64748B] font-normal">(optional)</span>
                </label>
                <div className="relative">
                  <Phone className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
                  <input
                    type="tel"
                    placeholder="e.g. +91 98765 43210"
                    value={technicianPhone}
                    onChange={(e) => setTechnicianPhone(e.target.value)}
                    className={`${inputClass} pl-9 tabular-nums`}
                  />
                </div>
              </div>
            </>
          )}

          {actionType === 'resolve' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Resolution Notes <span className="text-rose-600">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Describe repair work done, replaced parts, and test checks..."
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  className={`${inputClass} resize-none`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Resolved At <span className="text-[#64748B] font-normal">(blank uses current time)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setResolvedAtLocal(getLocalDateTimeInputValue())}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    Set to now
                  </button>
                </div>
                <div className="relative">
                  <Calendar className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
                  <input
                    type="datetime-local"
                    value={resolvedAtLocal}
                    onChange={(e) => setResolvedAtLocal(e.target.value)}
                    className={`${inputClass} pl-9 tabular-nums`}
                  />
                </div>
                <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                  Breakdown reported at {new Date(ticket.breakdownAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Downtime is calculated automatically.
                </p>
              </div>
            </>
          )}

          {actionType === 'signoff' && (
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                Officer Sign-off Notes <span className="text-[#64748B] font-normal">(optional)</span>
              </label>
              <textarea
                rows={3}
                placeholder="Inspection remarks, operational readiness verification, compliance notes..."
                value={signoffNotes}
                onChange={(e) => setSignoffNotes(e.target.value)}
                className={`${inputClass} resize-none`}
              />
              <p className="text-[11px] text-[#64748B] mt-1.5">
                Signing off moves this ticket permanently to <span className="font-semibold text-emerald-700">Closed</span> status.
              </p>
            </div>
          )}

          {actionType === 'cancel' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Cancellation Reason <span className="text-rose-600">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Why is this ticket being cancelled (e.g. duplicate report, false alarm, wrong unit)..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className={`${inputClass} resize-none`}
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmCancel}
                  onChange={(e) => setConfirmCancel(e.target.checked)}
                  className="mt-0.5 rounded border-rose-300 text-rose-700 focus:ring-rose-500"
                />
                <span className="text-xs text-rose-900">
                  I confirm this breakdown ticket should be permanently cancelled.
                </span>
              </label>
            </>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#E2E8F0]">
            <button
              type="button"
              disabled={loading}
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${config.submitBtnClass}`}
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{config.submitText}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

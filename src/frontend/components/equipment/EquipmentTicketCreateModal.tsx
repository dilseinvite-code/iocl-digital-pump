import React, { useState, useEffect } from 'react';
import {
  X,
  AlertTriangle,
  Calendar,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import {
  EquipmentTarget,
  EquipmentTicketPriority,
  EquipmentFailureCategory,
  EquipmentBreakdownTicket,
} from '../../../shared/types';
import { getLocalDateTimeInputValue } from '../../../shared/utils/dateUtils';
import { apiFetch } from '../../services/api';
import {
  formatEquipmentType,
  formatFailureCategory,
  formatPriority,
  isTargetEligibleForTicket,
  getEquipmentErrorMessage,
} from './equipmentUi';

interface EquipmentTicketCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  outletId: string;
  targets: EquipmentTarget[];
  onTicketCreated: (ticket?: EquipmentBreakdownTicket) => void;
}

export const EquipmentTicketCreateModal: React.FC<EquipmentTicketCreateModalProps> = ({
  isOpen,
  onClose,
  outletId,
  targets,
  onTicketCreated,
}) => {
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');
  const [priority, setPriority] = useState<EquipmentTicketPriority>('HIGH');
  const [failureCategory, setFailureCategory] = useState<EquipmentFailureCategory>('MECHANICAL');
  const [description, setDescription] = useState('');
  const [breakdownAtLocal, setBreakdownAtLocal] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setBreakdownAtLocal(getLocalDateTimeInputValue());
      setError(null);
      setDescription('');
      setSelectedTargetKey('');
      setPriority('HIGH');
      setFailureCategory('MECHANICAL');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const eligibleTargets = targets.filter((t) => isTargetEligibleForTicket(t.status));
  const dispenserTargets = eligibleTargets.filter((t) => t.targetType === 'DISPENSER');
  const assetTargets = eligibleTargets.filter((t) => t.targetType === 'ASSET');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedTargetKey) {
      setError('Please select a target equipment or dispenser.');
      return;
    }

    if (!description.trim()) {
      setError('Fault description is required.');
      return;
    }

    if (!breakdownAtLocal) {
      setError('Breakdown occurrence timestamp is required.');
      return;
    }

    const dateObj = new Date(breakdownAtLocal);
    if (isNaN(dateObj.getTime())) {
      setError('Invalid breakdown timestamp.');
      return;
    }

    const [targetType, targetId] = selectedTargetKey.split('::');

    const payload: Record<string, any> = {
      priority,
      failureCategory,
      description: description.trim(),
      breakdownAt: dateObj.toISOString(),
    };

    if (targetType === 'DISPENSER') {
      payload.dispenserId = targetId;
    } else if (targetType === 'ASSET') {
      payload.equipmentAssetId = targetId;
    } else {
      setError('Invalid target selection.');
      return;
    }

    try {
      setLoading(true);
      const res = await apiFetch<EquipmentBreakdownTicket>(
        `/api/v1/outlets/${outletId}/equipment/tickets`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      if (res.success) {
        onTicketCreated(res.data || undefined);
        onClose();
      } else {
        setError(getEquipmentErrorMessage(res.error?.code || res.error?.message));
      }
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const priorityOptions: EquipmentTicketPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

  const failureCategories: EquipmentFailureCategory[] = [
    'MECHANICAL',
    'ELECTRICAL',
    'ELECTRONICS',
    'COMMUNICATION',
    'CALIBRATION',
    'PRESSURE',
    'LEAKAGE',
    'POWER',
    'SOFTWARE',
    'OTHER',
  ];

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
        aria-labelledby="create-breakdown-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl rounded-xl bg-white border border-[#E2E8F0] shadow-xl p-6 text-[#1E293B]"
      >
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 id="create-breakdown-title" className="text-base font-bold text-[#17365D]">
                Report Equipment Breakdown
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Log a breakdown ticket for a fuel dispenser or auxiliary asset
              </p>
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
          <div>
            <label className="block text-xs font-semibold text-[#334155] mb-1.5">
              Select Equipment / Dispenser <span className="text-rose-600">*</span>
            </label>
            <select
              required
              value={selectedTargetKey}
              onChange={(e) => setSelectedTargetKey(e.target.value)}
              className={inputClass}
            >
              <option value="">Select equipment...</option>

              {dispenserTargets.length > 0 && (
                <optgroup label="Fuel Dispensers">
                  {dispenserTargets.map((t) => (
                    <option key={`DISPENSER::${t.targetId}`} value={`DISPENSER::${t.targetId}`}>
                      {t.label} ({t.status})
                    </option>
                  ))}
                </optgroup>
              )}

              {assetTargets.length > 0 && (
                <optgroup label="Auxiliary Equipment Assets">
                  {assetTargets.map((t) => (
                    <option key={`ASSET::${t.targetId}`} value={`ASSET::${t.targetId}`}>
                      {t.label} — {formatEquipmentType(t.equipmentType)} ({t.status})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {eligibleTargets.length === 0 ? (
              <p className="text-[11px] text-amber-800 mt-1">
                No active or maintenance equipment targets found at this outlet.
              </p>
            ) : (
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                {eligibleTargets.length} eligible {eligibleTargets.length === 1 ? 'unit' : 'units'} available ({dispenserTargets.length} dispensers, {assetTargets.length} auxiliary assets)
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                Priority Level <span className="text-rose-600">*</span>
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as EquipmentTicketPriority)}
                className={inputClass}
              >
                {priorityOptions.map((p) => (
                  <option key={p} value={p}>
                    {formatPriority(p)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                Failure Category <span className="text-rose-600">*</span>
              </label>
              <select
                value={failureCategory}
                onChange={(e) => setFailureCategory(e.target.value as EquipmentFailureCategory)}
                className={inputClass}
              >
                {failureCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {formatFailureCategory(cat)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-[#334155]">
                Breakdown Occurred At <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => setBreakdownAtLocal(getLocalDateTimeInputValue())}
                className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Set to now
              </button>
            </div>
            <div className="relative">
              <Calendar className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
              <input
                type="datetime-local"
                required
                value={breakdownAtLocal}
                onChange={(e) => setBreakdownAtLocal(e.target.value)}
                className={`${inputClass} pl-9 tabular-nums`}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#334155] mb-1.5">
              Fault Description & Symptoms <span className="text-rose-600">*</span>
            </label>
            <textarea
              required
              rows={3}
              placeholder="Describe what happened — error code, noise, nozzle issue, flow drop, leak, or power fault..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={`${inputClass} resize-none`}
            />
          </div>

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
              disabled={loading || eligibleTargets.length === 0}
              className="px-5 py-2 rounded-lg text-xs font-semibold text-white bg-[#C45E15] hover:bg-[#A64F11] flex items-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Report Breakdown</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ReceiptConfirmConfig {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'emerald' | 'orange';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  defaultReason?: string;
  minReasonLength?: number;
  maxReasonLength?: number;
  onConfirm: (reason: string) => void | Promise<void>;
}

interface Props {
  config: ReceiptConfirmConfig | null;
  busy?: boolean;
  onClose: () => void;
}

export const ReceiptConfirmDialog: React.FC<Props> = ({ config, busy = false, onClose }) => {
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    setReason(config?.defaultReason || '');
    setLocalError('');
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [config, busy, onClose]);

  if (!config) return null;

  const minLen = config.minReasonLength ?? 5;
  const maxLen = config.maxReasonLength ?? 500;
  const confirmClass =
    config.tone === 'danger'
      ? 'bg-red-700 hover:bg-red-800 text-white'
      : config.tone === 'emerald'
      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
      : config.tone === 'orange'
      ? 'bg-[#C45E15] hover:bg-[#a94f10] text-white'
      : 'bg-[#17365D] hover:bg-[#1e4677] text-white';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (config.requireReason && trimmed.length < minLen) {
      setLocalError(`Please enter at least ${minLen} characters.`);
      return;
    }
    if (config.requireReason && trimmed.length > maxLen) {
      setLocalError(`Please keep the explanation under ${maxLen} characters.`);
      return;
    }
    setLocalError('');
    void config.onConfirm(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-confirm-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-2.5">
            {config.tone === 'danger' && (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
            )}
            <h3 id="receipt-confirm-title" className="text-base font-bold text-[#172B4D]">
              {config.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
            className="rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <p className="text-sm leading-relaxed text-slate-600">{config.description}</p>

          {config.requireReason && (
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{config.reasonLabel || 'Reason'}</span>
              <textarea
                rows={3}
                maxLength={maxLen}
                autoFocus
                disabled={busy}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (localError) setLocalError('');
                }}
                placeholder={config.reasonPlaceholder || 'Briefly explain why this change is needed…'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-[#17365D] focus:outline-none focus:ring-2 focus:ring-[#17365D]/15"
              />
              <span className="flex items-center justify-between text-xs font-normal text-slate-500">
                <span>Minimum {minLen} characters</span>
                <span className="tabular-nums">{reason.trim().length} / {maxLen}</span>
              </span>
              {localError && <span className="block text-xs font-medium text-red-700">{localError}</span>}
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {config.cancelLabel || 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={busy}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${confirmClass}`}
          >
            {busy ? 'Working…' : config.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};

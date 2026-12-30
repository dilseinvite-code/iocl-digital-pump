import React, { useState, useEffect } from 'react';
import { X, Layers, AlertCircle } from 'lucide-react';
import type { HrUniformVariant, HrUniformItem, HrUniformStatus } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  canSubmitUniformVariant,
  getUniformErrorMessage,
  resolveInitialVariantItemId,
} from './hrUniformUi';

interface HrUniformVariantModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  outletId: string;
  variant?: HrUniformVariant | null;
  items: HrUniformItem[];
  initialItemId?: string;
  onClose: () => void;
  onSuccess: (savedVariant: HrUniformVariant, mode: 'create' | 'edit') => void;
}

const QUICK_SIZES = ['S', 'M', 'L', 'XL', 'XXL', '30', '32', '34', '36', '38', '40'];

export const HrUniformVariantModal: React.FC<HrUniformVariantModalProps> = ({
  isOpen,
  mode,
  outletId,
  variant,
  items,
  initialItemId,
  onClose,
  onSuccess,
}) => {
  const [uniformItemId, setUniformItemId] = useState('');
  const [sizeLabel, setSizeLabel] = useState('');
  const [sizeSortOrder, setSizeSortOrder] = useState<number | string>(0);
  const [reorderLevel, setReorderLevel] = useState<number | string>(0);
  const [status, setStatus] = useState<HrUniformStatus>('ACTIVE');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (mode === 'edit' && variant) {
        setUniformItemId(variant.uniformItemId);
        setSizeLabel(variant.sizeLabel);
        setSizeSortOrder(variant.sizeSortOrder);
        setReorderLevel(variant.reorderLevel);
        setStatus(variant.status);
      } else {
        const defaultItemId = resolveInitialVariantItemId(items, initialItemId);
        setUniformItemId(defaultItemId);
        setSizeLabel('');
        setSizeSortOrder(0);
        setReorderLevel(5);
        setStatus('ACTIVE');
      }
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, mode, variant, items, initialItemId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const selectableItems =
    mode === 'edit' ? items : items.filter(item => item.status === 'ACTIVE');

  const selectedItem = items.find(i => i.id === uniformItemId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const validation = canSubmitUniformVariant(
      {
        uniformItemId,
        sizeLabel,
        sizeSortOrder,
        reorderLevel,
        status,
      },
      mode
    );

    if (!validation.isValid) {
      setFormError(validation.error);
      return;
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      if (mode === 'create') {
        const payload = {
          uniformItemId,
          sizeLabel: sizeLabel.trim(),
          sizeSortOrder: Number(sizeSortOrder),
          reorderLevel: Number(reorderLevel),
          status,
        };

        const res = await apiFetch<HrUniformVariant>(
          `/api/v1/outlets/${outletId}/hr/uniform/variants`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );

        if (!res.success || !res.data) {
          setFormError(getUniformErrorMessage(res.error));
          setIsSubmitting(false);
          return;
        }

        onSuccess(res.data, 'create');
      } else {
        if (!variant) throw new Error('Missing variant to edit');

        // Never send uniformItemId or sizeLabel during update
        const payload = {
          sizeSortOrder: Number(sizeSortOrder),
          reorderLevel: Number(reorderLevel),
          status,
        };

        const res = await apiFetch<HrUniformVariant>(
          `/api/v1/outlets/${outletId}/hr/uniform/variants/${variant.id}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );

        if (!res.success || !res.data) {
          setFormError(getUniformErrorMessage(res.error));
          setIsSubmitting(false);
          return;
        }

        onSuccess(res.data, 'edit');
      }
    } catch (err) {
      setFormError(getUniformErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[2px] overflow-y-auto"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden my-8"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#17365D]">
                {mode === 'create' ? 'Add Size Variant' : 'Edit Size Variant'}
              </h2>
              <p className="text-xs text-slate-500">
                {mode === 'create'
                  ? 'Add a new size option for an active uniform item'
                  : `Update reorder level or display order for size ${variant?.sizeLabel || ''}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-200/70 transition disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {formError && (
            <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Uniform Item */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Uniform Item <span className="text-[#C45E15]">*</span>
            </label>
            {mode === 'create' ? (
              <select
                value={uniformItemId}
                onChange={e => setUniformItemId(e.target.value)}
                disabled={isSubmitting}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60 cursor-pointer"
              >
                <option value="">Select Item...</option>
                {selectableItems.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.itemName} ({item.itemCode})
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800">
                <div className="font-semibold">
                  {selectedItem
                    ? `${selectedItem.itemName} (${selectedItem.itemCode})`
                    : variant?.itemName
                    ? `${variant.itemName} (${variant.itemCode || ''})`
                    : uniformItemId}
                </div>
                <span className="text-xs text-slate-500 block mt-0.5">
                  Item link cannot be changed.
                </span>
              </div>
            )}
          </div>

          {/* Size Label */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Size Label <span className="text-[#C45E15]">*</span>
            </label>
            {mode === 'create' ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={sizeLabel}
                  onChange={e => setSizeLabel(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="e.g. M, L, XL, 32, 34, 40"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 font-mono focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60"
                />
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_SIZES.map((sz, idx) => (
                    <button
                      key={sz}
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setSizeLabel(sz);
                        setSizeSortOrder(idx + 1);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                        sizeLabel === sz
                          ? 'bg-[#17365D] text-white border-[#17365D]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono font-bold text-amber-800">
                {sizeLabel}
                <span className="text-xs text-slate-500 font-sans font-normal block mt-0.5">
                  Size label cannot be changed once created.
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Size Sort Order */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Sort Order <span className="text-[#C45E15]">*</span>
              </label>
              <input
                type="number"
                inputMode="numeric"
                step="1"
                value={sizeSortOrder}
                onChange={e => setSizeSortOrder(e.target.value)}
                disabled={isSubmitting}
                placeholder="0"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60"
              />
              <p className="text-xs text-slate-500 mt-1">Display order in size lists</p>
            </div>

            {/* Reorder Level */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Reorder Level <span className="text-[#C45E15]">*</span>
              </label>
              <input
                type="number"
                inputMode="numeric"
                step="1"
                min="0"
                value={reorderLevel}
                onChange={e => setReorderLevel(e.target.value)}
                disabled={isSubmitting}
                placeholder="5"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60"
              />
              <p className="text-xs text-slate-500 mt-1">Shows Low Stock alert at or below this</p>
            </div>
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Status <span className="text-[#C45E15]">*</span>
            </label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value as HrUniformStatus)}
              disabled={isSubmitting}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 disabled:opacity-60 cursor-pointer"
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold rounded-xl transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 bg-[#C45E15] hover:bg-[#a84f11] text-white text-xs font-semibold rounded-xl shadow-sm transition disabled:opacity-50 flex items-center gap-2"
            >
              {isSubmitting && (
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              )}
              <span>{mode === 'create' ? 'Create Variant' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

import React, { useState, useEffect } from 'react';
import { X, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { EquipmentAsset, EquipmentAssetType, EquipmentAssetStatus } from '../../../shared/types';
import { getLocalDateInputValue } from '../../../shared/utils/dateUtils';
import { getEquipmentErrorMessage } from './equipmentUi';

interface EquipmentAssetModalProps {
  isOpen: boolean;
  onClose: () => void;
  outletId: string;
  assetToEdit?: EquipmentAsset | null;
  onAssetSaved: (asset: EquipmentAsset) => void;
}

const ASSET_TYPES: { value: EquipmentAssetType; label: string }[] = [
  { value: 'ATG', label: 'Automatic Tank Gauge (ATG)' },
  { value: 'AIR_COMPRESSOR', label: 'Air Compressor' },
  { value: 'CNG_COMPRESSOR', label: 'CNG Compressor' },
  { value: 'DG_SET', label: 'Diesel Generator Set (DG Set)' },
  { value: 'OTHER', label: 'Other Equipment' },
];

const ASSET_STATUSES: { value: EquipmentAssetStatus; label: string }[] = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'MAINTENANCE', label: 'Maintenance' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'DECOMMISSIONED', label: 'Decommissioned' },
];

export const EquipmentAssetModal: React.FC<EquipmentAssetModalProps> = ({
  isOpen,
  onClose,
  outletId,
  assetToEdit,
  onAssetSaved,
}) => {
  const isEditing = !!assetToEdit;

  const [assetCode, setAssetCode] = useState('');
  const [equipmentType, setEquipmentType] = useState<EquipmentAssetType>('ATG');
  const [name, setName] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerial] = useState('');
  const [status, setStatus] = useState<EquipmentAssetStatus>('ACTIVE');
  const [commissionedDate, setCommissionedDate] = useState('');
  const [notes, setNotes] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      return;
    }

    if (assetToEdit) {
      setAssetCode(assetToEdit.assetCode);
      setEquipmentType(assetToEdit.equipmentType as EquipmentAssetType);
      setName(assetToEdit.name);
      setManufacturer(assetToEdit.manufacturer || '');
      setModel(assetToEdit.model || '');
      setSerial(assetToEdit.serialNumber || '');
      setStatus(assetToEdit.status);
      if (assetToEdit.commissionedAt) {
        const d = new Date(assetToEdit.commissionedAt);
        setCommissionedDate(!isNaN(d.getTime()) ? getLocalDateInputValue(d) : '');
      } else {
        setCommissionedDate('');
      }
      setNotes(assetToEdit.notes || '');
    } else {
      setAssetCode('');
      setEquipmentType('ATG');
      setName('');
      setManufacturer('');
      setModel('');
      setSerial('');
      setStatus('ACTIVE');
      setCommissionedDate('');
      setNotes('');
    }
    setError(null);
  }, [isOpen, assetToEdit]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isEditing && !assetCode.trim()) {
      setError('Asset code is required.');
      return;
    }
    if (!name.trim()) {
      setError('Asset name is required.');
      return;
    }

    let commissionedAtIso: string | undefined = undefined;
    if (commissionedDate) {
      const parsed = new Date(commissionedDate + 'T00:00:00Z');
      if (isNaN(parsed.getTime())) {
        setError('Invalid commissioned date.');
        return;
      }
      commissionedAtIso = parsed.toISOString();
    }

    setIsSubmitting(true);

    try {
      if (isEditing && assetToEdit) {
        const payload: Record<string, any> = {
          name: name.trim(),
          manufacturer: manufacturer.trim() || undefined,
          model: model.trim() || undefined,
          serialNumber: serialNumber.trim() || undefined,
          status,
          commissionedAt: commissionedAtIso,
          notes: notes.trim() || undefined,
        };

        const res = await apiFetch<EquipmentAsset>(`/api/v1/equipment/assets/${assetToEdit.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });

        if (res.success && res.data) {
          onAssetSaved(res.data);
          onClose();
        } else {
          setError(getEquipmentErrorMessage(res.error || 'Failed to update equipment asset.'));
        }
      } else {
        const payload: Record<string, any> = {
          assetCode: assetCode.trim().toUpperCase(),
          equipmentType,
          name: name.trim(),
          manufacturer: manufacturer.trim() || undefined,
          model: model.trim() || undefined,
          serialNumber: serialNumber.trim() || undefined,
          status,
          commissionedAt: commissionedAtIso,
          notes: notes.trim() || undefined,
        };

        const res = await apiFetch<EquipmentAsset>(`/api/v1/outlets/${outletId}/equipment/assets`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        if (res.success && res.data) {
          onAssetSaved(res.data);
          onClose();
        } else {
          setError(getEquipmentErrorMessage(res.error || 'Failed to register equipment asset.'));
        }
      }
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const inputClass =
    'w-full px-3.5 py-2 bg-white border border-[#CBD5E1] rounded-lg text-sm text-[#17365D] placeholder-[#94A3B8] focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10 transition-colors';
  const disabledClass =
    'w-full px-3.5 py-2 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg text-sm text-[#64748B] cursor-not-allowed';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-2xl overflow-hidden shadow-xl my-8"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0]">
          <div>
            <h2 className="text-base font-bold text-[#17365D]">
              {isEditing ? 'Edit Auxiliary Asset' : 'Register Auxiliary Asset'}
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isEditing
                ? `Updating ${assetToEdit?.assetCode}`
                : 'Add ATG, Air Compressor, DG Set, CNG Compressor, or other outlet equipment'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="p-1.5 text-[#64748B] hover:text-[#17365D] rounded-lg hover:bg-[#F1F5F9] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Asset Code <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                disabled={isEditing}
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value.toUpperCase())}
                placeholder="e.g. EQ-ATG-01"
                className={`${isEditing ? disabledClass : inputClass} tabular-nums`}
              />
              {isEditing && (
                <p className="text-[11px] text-[#64748B] mt-1">Fixed after creation.</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Equipment Type <span className="text-rose-600">*</span>
              </label>
              <select
                disabled={isEditing}
                value={equipmentType}
                onChange={(e) => setEquipmentType(e.target.value as EquipmentAssetType)}
                className={isEditing ? disabledClass : inputClass}
              >
                {ASSET_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              {isEditing && (
                <p className="text-[11px] text-[#64748B] mt-1">Fixed after creation.</p>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Asset Name <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Forecourt Veeder-Root ATG Console"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">Manufacturer</label>
              <input
                type="text"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="e.g. Veeder-Root / Kirloskar"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">Model</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. TLS-450 Plus"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">Serial Number</label>
              <input
                type="text"
                value={serialNumber}
                onChange={(e) => setSerial(e.target.value)}
                placeholder="e.g. VR-88921-X"
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Operational Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as EquipmentAssetStatus)}
                className={inputClass}
              >
                {ASSET_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Commissioned Date
              </label>
              <input
                type="date"
                value={commissionedDate}
                onChange={(e) => setCommissionedDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Notes / Location
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Located inside Manager Cabin electrical rack."
                className={`${inputClass} resize-none`}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] border border-[#CBD5E1] rounded-lg text-xs font-semibold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 bg-[#C45E15] hover:bg-[#A64F11] text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isEditing ? 'Update Asset' : 'Register Asset'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

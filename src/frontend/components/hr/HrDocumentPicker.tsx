import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../services/api';
import { PERMISSIONS } from '../../../shared/constants';
import { Document } from '../../../shared/types';
import {
  formatFileSize,
  formatDisplayDate,
  getHrDocumentUploadErrorMessage,
  validateHrUploadFile,
  isHrDocumentCompatibleWithMode,
} from './hrUi';
import {
  FileText,
  Upload,
  X,
  AlertCircle,
  Loader2,
  Lock,
  Image as ImageIcon,
  RefreshCw,
} from 'lucide-react';

export interface HrDocumentPickerProps {
  outletId: string;
  selectedDocumentId?: string | null;
  onSelectDocument: (docId: string | null) => void;
  label?: string;
  required?: boolean;
  helperText?: string;
  mode?: 'document' | 'photo';
}

export const HrDocumentPicker: React.FC<HrDocumentPickerProps> = ({
  outletId,
  selectedDocumentId = null,
  onSelectDocument,
  label = 'Document Attachment',
  required = false,
  helperText,
  mode = 'document',
}) => {
  const { hasPermission } = useAuth();
  const canReadDocs = hasPermission(PERMISSIONS.DOCUMENTS_READ);
  const canWriteDocs = hasPermission(PERMISSIONS.DOCUMENTS_WRITE);

  const [vaultDocs, setVaultDocs] = useState<Document[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastFailedFile, setLastFailedFile] = useState<File | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Fetch outlet documents if user has read permission
  useEffect(() => {
    if (!canReadDocs || !outletId) {
      setVaultDocs([]);
      return;
    }

    let isMounted = true;
    setLoadingDocs(true);

    apiFetch<Document[]>('/api/v1/documents')
      .then(res => {
        if (isMounted && res.success && Array.isArray(res.data)) {
          const outletDocs = res.data.filter(
            d => d.outletId === outletId && isHrDocumentCompatibleWithMode(d, mode)
          );

          setVaultDocs(prev => {
            const merged = [...prev];
            for (const doc of outletDocs) {
              if (!merged.some(existing => existing.id === doc.id)) {
                merged.push(doc);
              }
            }
            return merged;
          });
        }
      })
      .catch(() => {
        if (isMounted) {
          setVaultDocs(prev => prev);
        }
      })
      .finally(() => {
        if (isMounted) setLoadingDocs(false);
      });

    return () => {
      isMounted = false;
    };
  }, [outletId, canReadDocs, mode]);

  const uploadFileToVault = async (file: File) => {
    setLastFailedFile(file);

    if (!outletId || !outletId.trim()) {
      setUploadError('Please select a valid retail outlet before uploading documents.');
      return;
    }

    const validation = validateHrUploadFile(file, mode);
    if (!validation.valid) {
      setUploadError(validation.error || 'Invalid file selected for upload.');
      return;
    }

    setUploading(true);
    setUploadError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('outletId', outletId);

      // Do not manually set Content-Type for multipart uploads; apiFetch lets browser set boundary
      const res = await apiFetch<Document>('/api/v1/documents', {
        method: 'POST',
        body: formData,
      });

      if (res.success && res.data?.id) {
        if (!isHrDocumentCompatibleWithMode(res.data, mode)) {
          setUploadError(
            mode === 'photo'
              ? 'Only PNG and JPEG photos are allowed.'
              : 'Only PDF, PNG, and JPEG documents are allowed.'
          );
          return;
        }

        const uploadedDoc = res.data;
        setLastFailedFile(null);
        setUploadError(null);
        setVaultDocs(prev => [uploadedDoc, ...prev.filter(d => d.id !== uploadedDoc.id)]);
        onSelectDocument(uploadedDoc.id);
      } else {
        const errMsg = getHrDocumentUploadErrorMessage(res.error);
        setUploadError(errMsg);
      }
    } catch (err: any) {
      const errMsg = getHrDocumentUploadErrorMessage(err);
      setUploadError(errMsg);
    } finally {
      setUploading(false);
    }
  };

  // Handle direct file upload to Document Vault
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input immediately so selecting the same file again triggers onChange
    if (fileInputRef.current) fileInputRef.current.value = '';

    await uploadFileToVault(file);
  };

  const handleRetryUpload = async () => {
    if (uploading) return;
    setUploadError(null);
    if (lastFailedFile && validateHrUploadFile(lastFailedFile, mode).valid) {
      await uploadFileToVault(lastFailedFile);
    } else {
      fileInputRef.current?.click();
    }
  };

  const selectedDoc = vaultDocs.find(d => d.id === selectedDocumentId);

  // If user has neither read nor write permission on documents
  if (!canReadDocs && !canWriteDocs) {
    return (
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-slate-700">
          {label} {required && <span className="text-rose-600">*</span>}
        </label>
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2.5 text-xs text-slate-600">
          <Lock className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            {required
              ? 'A document is required for this action, but Document Vault access is not available for your current role.'
              : 'Document Vault access is not available for your role. This optional attachment may be left blank.'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-semibold text-slate-700">
          {label} {required && <span className="text-rose-600">*</span>}
        </label>
        {uploading && (
          <span className="text-[11px] text-[#C45E15] flex items-center gap-1 font-medium">
            <Loader2 className="w-3 h-3 animate-spin" /> Uploading…
          </span>
        )}
      </div>

      {/* Selector and Upload Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {/* Document Vault Dropdown */}
        <div className="sm:col-span-2">
          <select
            value={selectedDocumentId || ''}
            onChange={e => onSelectDocument(e.target.value || null)}
            disabled={loadingDocs || !canReadDocs}
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D] disabled:bg-slate-100 disabled:text-slate-500"
          >
            <option value="">
              {mode === 'photo'
                ? 'Select photo from vault…'
                : 'Select document from vault…'}
            </option>
            {vaultDocs.map(doc => (
              <option key={doc.id} value={doc.id}>
                {doc.name} ({formatFileSize(doc.sizeBytes)})
              </option>
            ))}
          </select>
        </div>

        {/* Upload Button */}
        {canWriteDocs && (
          <div>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept={
                mode === 'photo'
                  ? '.png,.jpg,.jpeg,image/png,image/jpeg'
                  : '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'
              }
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-[#17365D] transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-[#C45E15]" />
              <span>Upload</span>
            </button>
          </div>
        )}
      </div>

      {/* Error Display Directly Beneath Upload Control with Retry Option */}
      {uploadError && (
        <div
          role="alert"
          className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-2 text-xs text-rose-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canWriteDocs && (
              <button
                type="button"
                onClick={handleRetryUpload}
                disabled={uploading}
                className="px-2 py-1 rounded-md bg-white hover:bg-rose-100 border border-rose-300 text-[11px] font-semibold text-rose-800 flex items-center gap-1 transition disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setUploadError(null)}
              className="p-1 text-rose-600 hover:text-rose-900 transition"
              title="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Selected Document Details Card */}
      {selectedDoc && (
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 overflow-hidden">
            <div className="p-1.5 rounded-md bg-orange-50 border border-orange-200 text-[#C45E15] shrink-0">
              {mode === 'photo' ? (
                <ImageIcon className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </div>
            <div className="truncate">
              <div className="font-semibold text-slate-800 truncate">{selectedDoc.name}</div>
              <div className="text-[11px] text-slate-500">
                {formatFileSize(selectedDoc.sizeBytes)} • Uploaded{' '}
                {formatDisplayDate(selectedDoc.createdAt)}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectDocument(null)}
            className="p-1 text-slate-500 hover:text-rose-700 transition ml-2 shrink-0"
            title="Remove attachment"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {helperText && !selectedDoc && (
        <p className="text-[11px] text-slate-500">{helperText}</p>
      )}
    </div>
  );
};

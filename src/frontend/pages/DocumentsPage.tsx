import { outletTypeDisplay } from '../../shared/outletTypeDisplay';
import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './adminModern.css';
import { documentRecordSource, documentRecordGroup, assetInspectionCategory } from './documentRecordSources';
import { WhatsAppAlertsPanel } from '../components/WhatsAppAlertsPanel';
import { CocoDocumentationMastersPanel } from '../components/CocoDocumentationMastersPanel';
import {DealerExcelLeaseSourcesPanel} from '../components/DealerExcelLeaseSourcesPanel';
import type {DealerDraftRow} from '../../shared/dealerMasterDraft';
import {DealerLeaseSourceReviewPanel} from '../components/DealerLeaseSourceReviewPanel';
import {buildDealerExcelSourceTables} from '../../shared/dealerExcelReportSource';
import type {DealerExcelReportSource} from '../../shared/dealerExcelReportSource';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { apiFetch, apiFetchBlob } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import { getLocalDateInputValue } from '../../shared/utils/dateUtils';
import type { WorkbenchPage } from '../utils/shiftWorkbench';
import {
  CocoAttachmentInfo,
  CocoAuthoritativeSource,
  CocoComplianceMergedItem,
  CocoComplianceStatus,
  CocoDueDatesAndActionsSummary,
  CocoOnePagerReport,
  CocoPaymentStatus,
  CocoStatusYesNo,
  formatComplianceDateDisplay,
  formatIndianCurrencyFromPaise,
  STANDARD_COCO_CATEGORIES,
  BIOMETRIC_ATTENDANCE_CODE,
  getCocoReportStatus,
} from '../../shared/cocoComplianceUtils';
import {
  FileText,
  Upload,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Building2,
  FileImage,
  File,
  Calendar,
  Search,
  Plus,
  Edit3,
  Eye,
  Download,
  Clock,
  IndianRupee,
  Wrench,
  ShieldCheck,
  Filter,
  RefreshCw,
  X,
  Link2,
  ClipboardCheck,
  MessageCircle,
  ArrowUpRight,
} from 'lucide-react';

interface VaultDocumentRecord {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  outletId: string | null;
  uploadedByUserId: string;
  createdAt: string;
}


interface SectionWisePreview {
  outletId: string;
  outletName: string;
  roCode: string;
  reportDate: string;
  sections: Array<{
    title: string;
    subtitle: string;
    noteTitle: string;
    note: string;
    tables: Array<{
      title: string;
      source: string;
      headers: string[];
      rows: string[][];
    }>;
  }>;
}

type ActiveTab = 'REGISTER' | 'ONE_PAGER' | 'DUE_DATES' | 'SECTION_WISE' | 'MASTERS' | 'WHATSAPP_ALERTS' | 'FILES' | 'DEALER_MASTER';
type ExpiryHorizon = 30 | 60 | 90;
interface DealerComplianceReference {
  roCode:string;storageReady:boolean;draft:DealerExcelReportSource|null;
  land:{landStatus:string|null;landOwner:string|null;sourceArea:string|null;sourceAreaUnit:string|null}|null;
  leases:{id:string;orderNumber:string|null;startDate:string|null;endDate:string|null;rentMonthlySource:string|null;gstChargesSource:string|null;linked:boolean}[];
}

const STATUS_BADGE_STYLES: Record<
  CocoComplianceStatus,
  { label: string; className: string }
> = {
  VALID: {
    label: 'Valid',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  EXPIRING_SOON: {
    label: 'Expiring Soon',
    className: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  EXPIRED: {
    label: 'Expired',
    className: 'bg-red-50 text-red-800 border-red-200',
  },
  PAYMENT_PENDING: {
    label: 'Payment Pending',
    className: 'bg-orange-50 text-orange-900 border-orange-200',
  },
  ACTION_REQUIRED: {
    label: 'Action Required',
    className: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  NOT_RECORDED: {
    label: 'Not Recorded',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  NOT_APPLICABLE: {
    label: 'Not Applicable',
    className: 'bg-slate-50 text-slate-500 border-slate-200',
  },
};

const PAYMENT_BADGE_STYLES: Record<
  CocoPaymentStatus,
  { label: string; className: string }
> = {
  PAID: {
    label: 'Paid',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  PENDING: {
    label: 'Pending',
    className: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  OVERDUE: {
    label: 'Overdue',
    className: 'bg-red-50 text-red-800 border-red-200',
  },
  NOT_APPLICABLE: {
    label: 'N/A',
    className: 'bg-slate-50 text-slate-500 border-slate-200',
  },
  NOT_RECORDED: {
    label: 'Not Recorded',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

const SOURCE_LABELS: Record<CocoAuthoritativeSource, string> = {
  MANUAL: 'Manual Register',
  MUNICIPAL_TAX_MODULE: 'Municipal Tax Module',
  NFR_LEASE_RENT_MODULE: 'NFR Lease & Rent Module',
  UTILITY_BILLS_MODULE: 'Utility Bills Module',
  AGREEMENTS_REGISTER: 'Agreements Register',
  CLAIMS_REGISTER: 'Claims Register',
  ASSET_INSPECTIONS: 'Asset Inspections',
  NONE: 'Not Recorded',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];
const ALLOWED_UPLOAD_EXT = /\.(pdf|png|jpe?g)$/i;

function validateUploadFile(file: File): string | null {
  if (file.size === 0) return 'Selected file is empty. Please choose a valid PDF, JPG, or PNG file.';
  if (file.size > MAX_UPLOAD_BYTES) return 'File size exceeds 5 MB limit. Please upload a smaller file.';
  const validMime = file.type ? ALLOWED_UPLOAD_TYPES.includes(file.type) : false;
  const validExt = ALLOWED_UPLOAD_EXT.test(file.name || '');
  if (!validMime && !validExt) return 'Only PDF, JPG, and PNG files are allowed.';
  return null;
}

const SOURCE_MODULE_LINK: Partial<Record<CocoAuthoritativeSource, { label: string; page: WorkbenchPage }>> = {
  MUNICIPAL_TAX_MODULE: { label: 'Open Municipal Taxes', page: 'municipal-taxes' },
  NFR_LEASE_RENT_MODULE: { label: 'Open NFR & Lease', page: 'nfr-ops' },
  UTILITY_BILLS_MODULE: { label: 'Open Utility Bills', page: 'utilities-ops' },
};

export const DocumentsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const { navigate } = useShiftWorkbench();
  const canReadDealerReference = hasPermission(PERMISSIONS.OUTLETS_READ) && hasPermission(PERMISSIONS.DOCUMENTS_READ);
  const canManageDealerMaster = canReadDealerReference && !!userCtx?.isGlobalScope && userCtx.roles.includes('ADMIN');
  const canRead = hasPermission(PERMISSIONS.DOCUMENTS_READ);
  const canWrite = hasPermission(PERMISSIONS.DOCUMENTS_WRITE);

  const [recordGroup, setRecordGroup] = useState('All');
  const [activeTab, setActiveTab] = useState<ActiveTab>('REGISTER');
  const [dealerMasterSourceRows,setDealerMasterSourceRows]=useState<DealerDraftRow[]>([]);
  const [masterEditor, setMasterEditor] = useState<'agreements' | 'claims' | 'inspections'>('agreements');
  // Increment on every explicit click, even if this RO is already selected.
  const [registeredAgreementNavigation, setRegisteredAgreementNavigation] = useState(0);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [masterPreset, setMasterPreset] = useState<'LAND_LEASE' | 'SERVICE_PROVIDER' | 'WAGES_INCENTIVES_MISC' | null>(null);
  const { activeOutletId, activeOutlet: selectedOutlet, accessibleOutlets: outlets, setActiveOutletId: setSelectedOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const [dealerReference,setDealerReference]=useState<{outletId:string;data:DealerComplianceReference}|null>(null);
  const [dealerReferenceError,setDealerReferenceError]=useState('');
  const [showStructuredReview,setShowStructuredReview]=useState(false);
  const reference = dealerReference?.outletId===selectedOutletId ? dealerReference.data : null;
  const needsDealerReference=activeTab==='REGISTER'||activeTab==='MASTERS'||activeTab==='DEALER_MASTER';
  useEffect(()=>{
    let cancelled=false;
    setDealerReference(null);setDealerReferenceError('');
    if(!selectedOutletId||!canReadDealerReference||!needsDealerReference)return;
    void apiFetch<DealerComplianceReference>('/api/v1/outlets/'+encodeURIComponent(selectedOutletId)+'/dealer-compliance-reference')
      .then(result=>{
        if(cancelled)return;
        if(result.success&&result.data)setDealerReference({outletId:selectedOutletId,data:result.data});
        else setDealerReferenceError('Excel reference unavailable. Refresh to retry.');
      }).catch(()=>{if(!cancelled)setDealerReferenceError('Excel reference unavailable. Refresh to retry.');});
    return ()=>{cancelled=true;};
  },[selectedOutletId,canReadDealerReference,needsDealerReference,refreshRevision]);
  useEffect(()=>{setShowStructuredReview(false);},[selectedOutletId,activeTab]);
  useEffect(()=>{if(!canManageDealerMaster&&activeTab==='DEALER_MASTER')setActiveTab('REGISTER');},[canManageDealerMaster,activeTab]);
  const [showCocoOnly, setShowCocoOnly] = useState<boolean>(true);
  const viewRegisteredAgreements = (outletId: string) => {
    if (!outlets.some(outlet => outlet.id === outletId)) {
      setBannerError('This outlet is not available in your accessible registered directory. Refresh the page.');
      return;
    }
    setBannerError(null);
    setSelectedOutletId(outletId);
    setMasterPreset(null);
    setMasterEditor('agreements');
    setActiveTab('MASTERS');
    setRegisteredAgreementNavigation(request => request + 1);
  };
  const [reportDate, setReportDate] = useState<string>(() => getLocalDateInputValue());

  // Register & One-Pager state
  const [registerItems, setRegisterItems] = useState<CocoComplianceMergedItem[]>([]);
  const [dueDatesAndActions, setDueDatesAndActions] =
    useState<CocoDueDatesAndActionsSummary>({
      expired: [],
      expiringWithin30Days: [],
      expiringWithin60Days: [],
      expiringWithin90Days: [],
      paymentsPending: [],
      serviceActionsPending: [],
      notRecorded: [],
    });
  const EMPTY_SUMMARY: CocoOnePagerReport['summary'] = {
    totalCategories: STANDARD_COCO_CATEGORIES.length,
    validCount: 0,
    expiringSoonCount: 0,
    expiredCount: 0,
    paymentPendingCount: 0,
    pendingApprovalCount: 0,
    actionRequiredCount: 0,
    notRecordedCount: 0,
    notApplicableCount: 0,
    discrepancyCount: 0,
  };
  const [summary, setSummary] = useState<CocoOnePagerReport['summary']>(EMPTY_SUMMARY);
  const [registerReady, setRegisterReady] = useState(false);
  const requestRef = useRef(0);
  const scopeRef = useRef({outletId:selectedOutletId,date:reportDate});
  scopeRef.current = {outletId:selectedOutletId,date:reportDate};
  useEffect(() => () => { requestRef.current++; }, []);
  const [onePagerReport, setOnePagerReport] = useState<CocoOnePagerReport | null>(null);
  const [sectionWiseReport, setSectionWiseReport] = useState<SectionWisePreview | null>(null);
  const [isSectionWiseLoading, setIsSectionWiseLoading] = useState(false);
  const [isGeneratingSectionPdf, setIsGeneratingSectionPdf] = useState(false);
  const [vaultDocs, setVaultDocs] = useState<VaultDocumentRecord[]>([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [discrepancyOnly, setDiscrepancyOnly] = useState<boolean>(false);
  const [vaultSearch, setVaultSearch] = useState<string>('');
  const [expiryHorizon, setExpiryHorizon] = useState<ExpiryHorizon>(30);

  // Loading & notification state
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [vaultUploadError, setVaultUploadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  // Add/Edit Record Modal state
  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [editingItem, setEditingItem] = useState<CocoComplianceMergedItem | null>(null);
  const [isCustomCategoryMode, setIsCustomCategoryMode] = useState<boolean>(false);
  const [formCategoryCode, setFormCategoryCode] = useState<string>('PESO_LICENCE');
  const [formCustomCategoryName, setFormCustomCategoryName] = useState<string>('');
  const [formDocumentTitle, setFormDocumentTitle] = useState<string>('');
  const [formReferenceNumber, setFormReferenceNumber] = useState<string>('');
  const [formIssueDate, setFormIssueDate] = useState<string>('');
  const [formValidityDueDate, setFormValidityDueDate] = useState<string>('');
  const [formLastServiceDate, setFormLastServiceDate] = useState<string>('');
  const [formAmountRupees, setFormAmountRupees] = useState<string>('');
  const [formFrequency, setFormFrequency] = useState<string>('');
  const [formPaymentStatus, setFormPaymentStatus] = useState<CocoPaymentStatus>('NOT_RECORDED');
  const [formPaymentDate, setFormPaymentDate] = useState<string>('');
  const [formStatusYesNo, setFormStatusYesNo] = useState<CocoStatusYesNo>('YES');
  const [formResponsiblePerson, setFormResponsiblePerson] = useState<string>('');
  const [formRemarks, setFormRemarks] = useState<string>('');
  const [formActionRequired, setFormActionRequired] = useState<string>('');
  const [formAttachmentIds, setFormAttachmentIds] = useState<string[]>([]);
  const [isSavingRecord, setIsSavingRecord] = useState<boolean>(false);
  const [modalUploadingFile, setModalUploadingFile] = useState<boolean>(false);

  // Standalone Vault Upload Modal state
  const [isVaultUploadOpen, setIsVaultUploadOpen] = useState<boolean>(false);
  const [vaultFile, setVaultFile] = useState<File | null>(null);
  const [isVaultUploading, setIsVaultUploading] = useState<boolean>(false);

  // Attachment Preview Modal state
  const [previewAttachment, setPreviewAttachment] = useState<CocoAttachmentInfo | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);

  // Prioritization only reorders options; it never hides or changes the active outlet.
  const displayedOutlets = useMemo(() => {
    if (!showCocoOnly) return outlets;
    const isCoco = (o: typeof outlets[number]) => o.outletType === 'COCO' || /coco/i.test(o.name);
    return [...outlets].sort((a,b)=>Number(isCoco(b))-Number(isCoco(a)));
  }, [outlets, showCocoOnly]);

  // Load compliance register, One-Pager preview, and outlet R2 documents whenever outlet or reportDate changes
  const fetchOutletComplianceData = async (outletId: string, dateStr: string) => {
    if (!outletId || !canRead || scopeRef.current.outletId!==outletId || scopeRef.current.date!==dateStr) return;
    const request = ++requestRef.current;
    const current = () => requestRef.current===request && scopeRef.current.outletId===outletId && scopeRef.current.date===dateStr;
    setRegisterReady(false);
    setIsLoading(true);
    setBannerError(null);
    try {
      const [regRes, docsRes] = await Promise.all([
        apiFetch<{
          items: CocoComplianceMergedItem[];
          dueDatesAndActions: CocoDueDatesAndActionsSummary;
          summary: CocoOnePagerReport['summary'];
        }>(
          `/api/v1/documents/compliance/register?outletId=${encodeURIComponent(
            outletId
          )}&reportDate=${encodeURIComponent(dateStr)}`
        ),
        apiFetch<VaultDocumentRecord[]>(
          `/api/v1/documents?outletId=${encodeURIComponent(outletId)}`
        ),
      ]);

      if (!current()) return;
      if (regRes.success && regRes.data) {
        setRegisterReady(true);
        setRegisterItems(regRes.data.items || []);
        setDueDatesAndActions(
          regRes.data.dueDatesAndActions || {
            expired: [],
            expiringWithin30Days: [],
            expiringWithin60Days: [],
            expiringWithin90Days: [],
            paymentsPending: [],
            serviceActionsPending: [],
            notRecorded: [],
          }
        );
        if (regRes.data.summary) {
          setSummary(regRes.data.summary);
        }
      } else {
        setRegisterItems([]); setSummary(EMPTY_SUMMARY);
        setBannerError(regRes.error?.message || 'Failed to load compliance register.');
      }

      if (docsRes.success && Array.isArray(docsRes.data)) {
        setVaultDocs(docsRes.data);
      } else {
        setVaultDocs([]);
        if(regRes.success) setBannerError(docsRes.error?.message || 'Failed to load supporting files.');
      }
    } catch (err: any) {
      if(current()) setBannerError(err?.message || 'Network error while loading COCO compliance data.');
    } finally {
      if(current()) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedOutletId) {
      fetchOutletComplianceData(selectedOutletId, reportDate);
    }
  }, [selectedOutletId, reportDate]);


  // Legacy report is fetched only when explicitly opened.
  useEffect(() => {
    if (activeTab !== 'ONE_PAGER' || !selectedOutletId || !canRead) return;
    let cancelled = false;
    setOnePagerReport(null);
    apiFetch<CocoOnePagerReport>('/api/v1/documents/compliance/one-pager?outletId=' + encodeURIComponent(selectedOutletId) + '&reportDate=' + encodeURIComponent(reportDate))
      .then(res => { if (!cancelled) { if (res.success && res.data) setOnePagerReport(res.data); else setBannerError(res.error?.message || 'Unable to load legacy report.'); } })
      .catch(err => { if (!cancelled) setBannerError(err?.message || 'Unable to load legacy report.'); });
    return () => { cancelled = true; };
  }, [activeTab, selectedOutletId, reportDate, canRead, refreshRevision]);

  // The section-wise preview and PDF are projections of the same saved source records.
  useEffect(() => {
    if (activeTab !== 'SECTION_WISE' || !selectedOutletId || !canRead) return;
    let cancelled = false;
    setIsSectionWiseLoading(true);
    setSectionWiseReport(null);
    apiFetch<SectionWisePreview>(
      '/api/v1/documents/compliance/section-wise?outletId='
        + encodeURIComponent(selectedOutletId)
        + '&reportDate=' + encodeURIComponent(reportDate)
    ).then((res) => {
      if (cancelled) return;
      if (res.success && res.data) setSectionWiseReport(res.data);
      else setBannerError(res.error?.message || 'Unable to load section-wise report.');
    }).catch((err: any) => {
      if (!cancelled) setBannerError(err?.message || 'Network error loading section-wise report.');
    }).finally(() => {
      if (!cancelled) setIsSectionWiseLoading(false);
    });
    return () => { cancelled = true; };
  }, [activeTab, selectedOutletId, reportDate, canRead, refreshRevision]);

  // Clean up blob URL when closing attachment preview modal
  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  // Escape key closes active modal cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewAttachment) {
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        setPreviewBlobUrl(null);
        setPreviewAttachment(null);
      } else if (isVaultUploadOpen && !isVaultUploading) {
        setVaultUploadError(null);
        setIsVaultUploadOpen(false);
      } else if (isEditorOpen && !isSavingRecord && !modalUploadingFile) {
        setEditorError(null);
        setIsEditorOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewAttachment, previewBlobUrl, isVaultUploadOpen, isVaultUploading, isEditorOpen, isSavingRecord, modalUploadingFile]);

  // Client-side filtered items for Tab 1 Document Register
  const filteredRegisterItems = useMemo(() => {
    return registerItems.filter((item) => {
      if (discrepancyOnly && !item.hasDiscrepancy) {
        return false;
      }
      if (recordGroup !== 'All' && documentRecordGroup(item.categoryCode) !== recordGroup) return false;
      if (categoryFilter !== 'ALL' && item.categoryCode !== categoryFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && item.complianceStatus !== statusFilter) {
        return false;
      }
      if (searchQuery.trim() !== '') {
        const q = searchQuery.trim().toLowerCase();
        const matches =
          item.categoryName.toLowerCase().includes(q) ||
          item.categoryCode.toLowerCase().includes(q) ||
          (item.documentTitle && item.documentTitle.toLowerCase().includes(q)) ||
          (item.referenceNumber && item.referenceNumber.toLowerCase().includes(q)) ||
          (item.remarks && item.remarks.toLowerCase().includes(q)) ||
          (item.actionRequired && item.actionRequired.toLowerCase().includes(q)) ||
          (item.responsiblePerson && item.responsiblePerson.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [registerItems, categoryFilter, statusFilter, discrepancyOnly, searchQuery, recordGroup]);

  const canOpenRecord = (item: CocoComplianceMergedItem) => {
    const source = documentRecordSource(item);
    return source ? (!source.permission || hasPermission(source.permission as Parameters<typeof hasPermission>[0])) : canWrite;
  };

  // Source rows always open the owning register, even if a legacy manual record exists.
  const openRecordEditor = (item?: CocoComplianceMergedItem | null, customMode = false, manualOnly = false) => {
    setBannerError(null);
    setBannerSuccess(null);
    setEditorError(null);

    if (item && !manualOnly) {
      const source = documentRecordSource(item);
      if (source) {
        if (!canOpenRecord(item)) return;
        if (source.path) {
          if (source.path === '/payroll') { navigate('payroll'); return; }
          if (source.path === '/municipal-taxes') { navigate('municipal-taxes'); return; }
          if (source.path === '/nfr') { navigate('nfr-ops'); return; }
          if (source.path === '/utilities') { navigate('utilities-ops'); return; }
          window.location.assign(source.path);
          return;
        }
        if (source.master) {
          setMasterPreset(source.preset ?? null);
          setMasterEditor(source.master);
          setIsEditorOpen(false);
          setActiveTab('MASTERS');
          return;
        }
      }
    }

    if (!canWrite) return;
    // Never round-trip source-generated values, remarks, or attachment IDs.
    // Gracefully wait for the compatible backend if a linked legacy row has no raw projection.
    if (item?.id && item.linkedModuleData && item.manualRecord === undefined) {
      setBannerError('Refresh after the record editing update is available. Linked data cannot be used as manual evidence.');
      return;
    }
    const evidence = item?.manualRecord !== undefined ? item.manualRecord : (item?.id && !item.linkedModuleData ? item : null);
    const definition = STANDARD_COCO_CATEGORIES.find(c => c.code === item?.categoryCode);
    setEditingItem(item || null);
    setIsCustomCategoryMode(item ? item.isCustomCategory : customMode);
    setFormCategoryCode(item?.categoryCode || (customMode ? `CUSTOM_${Date.now().toString(36).toUpperCase()}` : 'PESO_LICENCE'));
    setFormCustomCategoryName(item?.isCustomCategory ? item.categoryName : '');
    setFormDocumentTitle(evidence?.documentTitle || '');
    setFormReferenceNumber(evidence?.referenceNumber || '');
    setFormIssueDate(evidence?.issueDate || '');
    setFormValidityDueDate(evidence?.validityDueDate || '');
    setFormLastServiceDate(evidence?.lastServiceDate || '');
    setFormAmountRupees(evidence?.amountPaise == null ? '' : String(evidence.amountPaise / 100));
    setFormFrequency(evidence ? evidence.frequency || '' : definition?.defaultFrequency || '');
    setFormPaymentStatus(evidence?.paymentStatus || (definition?.supportsAmount ? 'NOT_RECORDED' : 'NOT_APPLICABLE'));
    setFormPaymentDate(evidence?.paymentDate || '');
    setFormStatusYesNo(evidence?.statusYesNo || 'NOT_RECORDED');
    setFormResponsiblePerson(evidence?.responsiblePerson || '');
    setFormRemarks(evidence?.remarks || '');
    setFormActionRequired(evidence?.actionRequired || '');
    setFormAttachmentIds(evidence?.attachmentDocumentIds || []);
    setIsEditorOpen(true);
  };

  const recordActionLabel = (item: CocoComplianceMergedItem) =>
    documentRecordSource(item) ? 'Open ' + documentRecordSource(item)!.label :
    assetInspectionCategory(item.categoryCode) ? 'Service evidence' : item.id ? 'Edit record' : 'Add record';

  const openInspections = () => {
    setMasterPreset(null); setMasterEditor('inspections'); setActiveTab('MASTERS');
  };

  // Upload file to R2 inside the record editor modal and automatically attach it
  const handleInlineModalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedOutletId) return;

    const validationError = validateUploadFile(file);
    if (validationError) {
      setEditorError(validationError);
      e.target.value = '';
      return;
    }

    setModalUploadingFile(true);
    setEditorError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('outletId', selectedOutletId);

      const res = await apiFetch<VaultDocumentRecord>('/api/v1/documents', {
        method: 'POST',
        body: fd,
      });

      if (res.success && res.data?.id) {
        const uploadedDoc: VaultDocumentRecord = res.data;
        setVaultDocs((prev) => [uploadedDoc, ...prev]);
        setFormAttachmentIds((prev) =>
          prev.includes(uploadedDoc.id) ? prev : [...prev, uploadedDoc.id]
        );
        showToast(`Attached "${uploadedDoc.name}"`);
      } else {
        setEditorError(res.error?.message || 'Attachment upload to R2 failed.');
      }
    } catch (err: any) {
      setEditorError(err?.message || 'Network error while uploading attachment to R2 Vault.');
    } finally {
      setModalUploadingFile(false);
      e.target.value = '';
    }
  };

  // Save compliance record
  const handleSaveComplianceRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOutletId) return;

    setIsSavingRecord(true);
    setEditorError(null);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      let amountPaise: number | null = null;
      if (formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && formAmountRupees.trim() !== '') {
        const parsedRupees = Number(formAmountRupees.trim());
        if (Number.isNaN(parsedRupees) || parsedRupees < 0) {
          setEditorError('Please enter a valid non-negative amount in INR.');
          setIsSavingRecord(false);
          return;
        }
        amountPaise = Math.round(parsedRupees * 100);
      }

      const categoryCodeToSend = isCustomCategoryMode
        ? editingItem?.isCustomCategory
          ? editingItem.categoryCode
          : `CUSTOM_${formCustomCategoryName
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, '_')
              .slice(0, 32)}_${Date.now().toString(36).slice(-4).toUpperCase()}`
        : formCategoryCode;

      const payload = {
        outletId: selectedOutletId,
        categoryCode: categoryCodeToSend,
        categoryName: isCustomCategoryMode ? formCustomCategoryName.trim() : undefined,
        isCustomCategory: isCustomCategoryMode,
        documentTitle: formDocumentTitle.trim() || null,
        referenceNumber: formReferenceNumber.trim() || null,
        issueDate: formIssueDate.trim() || null,
        validityDueDate: formValidityDueDate.trim() || null,
        lastServiceDate: formLastServiceDate.trim() || null,
        amountPaise,
        frequency: formFrequency.trim() || null,
        paymentStatus: formPaymentStatus,
        paymentDate: formPaymentDate.trim() || null,
        statusYesNo: formStatusYesNo,
        responsiblePerson: formResponsiblePerson.trim() || null,
        remarks: formRemarks.trim() || null,
        actionRequired: formActionRequired.trim() || null,
        attachmentDocumentIds: formAttachmentIds,
      };

      const res = await apiFetch<any>('/api/v1/documents/compliance/records', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res.success && res.data) {
        const savedMsg = `Saved compliance record for "${res.data.categoryName}".`;
        setBannerSuccess(savedMsg);
        showToast(savedMsg);
        setEditorError(null);
        setIsEditorOpen(false);
        await fetchOutletComplianceData(selectedOutletId, reportDate);
      } else {
        setEditorError(res.error?.message || 'Failed to save compliance record.');
      }
    } catch (err: any) {
      setEditorError(err?.message || 'Network error while saving compliance record.');
    } finally {
      setIsSavingRecord(false);
    }
  };

  // Standalone R2 Document Vault upload
  const handleStandaloneVaultUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultFile || !selectedOutletId) return;

    const validationError = validateUploadFile(vaultFile);
    if (validationError) {
      setVaultUploadError(validationError);
      return;
    }

    setIsVaultUploading(true);
    setVaultUploadError(null);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const fd = new FormData();
      fd.append('file', vaultFile);
      fd.append('outletId', selectedOutletId);

      const res = await apiFetch<VaultDocumentRecord>('/api/v1/documents', {
        method: 'POST',
        body: fd,
      });

      if (res.success && res.data) {
        const msg = `Uploaded "${res.data.name}" to Document Vault.`;
        setBannerSuccess(msg);
        showToast(msg);
        setVaultFile(null);
        setVaultUploadError(null);
        setIsVaultUploadOpen(false);
        await fetchOutletComplianceData(selectedOutletId, reportDate);
      } else {
        setVaultUploadError(res.error?.message || 'Document upload failed.');
      }
    } catch (err: any) {
      setVaultUploadError(err?.message || 'Network error during document upload.');
    } finally {
      setIsVaultUploading(false);
    }
  };

  // Authenticated Attachment Viewing (in-modal via Blob URL)
  const handleViewAttachment = async (att: CocoAttachmentInfo) => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewAttachment(att);
    setIsPreviewLoading(true);
    setBannerError(null);

    try {
      const res = await apiFetchBlob(`/api/v1/documents/${encodeURIComponent(att.id)}/content`);
      if (!res.success || !res.blob) {
        setBannerError(res.error?.message || 'Unable to load attachment preview.');
        setPreviewAttachment(null);
        return;
      }
      const url = URL.createObjectURL(res.blob);
      setPreviewBlobUrl(url);
    } catch (err: any) {
      setBannerError(err?.message || 'Network error while loading attachment from R2.');
      setPreviewAttachment(null);
    } finally {
      setIsPreviewLoading(false);
    }
  };

  // Authenticated Attachment Download
  const handleDownloadAttachment = async (att: CocoAttachmentInfo) => {
    setBannerError(null);
    try {
      const res = await apiFetchBlob(`/api/v1/documents/${encodeURIComponent(att.id)}/download`);
      if (!res.success || !res.blob) {
        setBannerError(res.error?.message || 'Unable to download attachment.');
        return;
      }
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || att.name || 'document';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setBannerError(err?.message || 'Network error while downloading attachment.');
    }
  };

  // Generate & Download A4 Portrait One-Pager PDF
  const handleGenerateOnePagerPdf = async () => {
    if (!selectedOutletId) return;
    setIsGeneratingPdf(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await apiFetchBlob(
        `/api/v1/documents/compliance/one-pager/pdf?outletId=${encodeURIComponent(
          selectedOutletId
        )}&reportDate=${encodeURIComponent(reportDate)}`
      );

      if (!res.success || !res.blob) {
        setBannerError(res.error?.message || 'Failed to generate COCO One-Pager PDF.');
        return;
      }

      const url = URL.createObjectURL(res.blob);
      const safeRo = (selectedOutlet?.roCode || 'COCO').replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = res.filename || `COCO_One_Pager_${safeRo}_${reportDate}.pdf`;
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setBannerSuccess(
        `Generated and downloaded A4 COCO One-Pager PDF for ${selectedOutlet?.name || 'Outlet'} (${
          selectedOutlet?.roCode || ''
        }).`
      );
      showToast('Downloaded One-Pager Compliance PDF');
    } catch (err: any) {
      setBannerError(err?.message || 'Network error while generating COCO One-Pager PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };


  const handleGenerateSectionWisePdf = async () => {
    if (!selectedOutletId) return;
    setIsGeneratingSectionPdf(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await apiFetchBlob(
        '/api/v1/documents/compliance/section-wise/pdf?outletId='
          + encodeURIComponent(selectedOutletId)
          + '&reportDate=' + encodeURIComponent(reportDate)
      );
      if (!res.success || !res.blob) {
        setBannerError(res.error?.message || 'Unable to generate section-wise PDF.');
        return;
      }
      const url = URL.createObjectURL(res.blob);
      const safeRo = (selectedOutlet?.roCode || 'COCO').replace(/[^a-zA-Z0-9_-]/g, '_');
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = res.filename || ('COCO_Section_Wise_' + safeRo + '_' + reportDate + '.pdf');
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setBannerSuccess('Generated section-wise compliance PDF for the selected outlet.');
      showToast('Downloaded section-wise compliance PDF');
    } catch (err: any) {
      setBannerError(err?.message || 'Network error while generating section-wise PDF.');
    } finally {
      setIsGeneratingSectionPdf(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const getFileIcon = (mime: string) => {
    if (mime === 'application/pdf') return <FileText className="w-4 h-4 text-red-700" />;
    if (mime.startsWith('image/')) return <FileImage className="w-4 h-4 text-blue-400" />;
    return <File className="w-4 h-4 text-[#64748B]" />;
  };

  if (!canRead) {
    return (
      <div className="p-8 text-center">
        <AlertCircle className="w-12 h-12 text-red-700 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-[#17365D]">Access Denied</h2>
        <p className="text-[#64748B] mt-1">
          You do not have permission to view COCO Documents & Compliance records.
        </p>
      </div>
    );
  }

  const expiringBySelectedHorizon =
    expiryHorizon === 30
      ? dueDatesAndActions.expiringWithin30Days
      : expiryHorizon === 60
      ? dueDatesAndActions.expiringWithin60Days
      : dueDatesAndActions.expiringWithin90Days;

  return (
    <div className="admin-modern daily-command workspace-command pb-10">
      {/* Top Header & COCO Outlet / Report Date Bar */}
      <div className="workspace-command-heading bg-white border border-[#E2E8F0] rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-6 h-6 text-[#C45E15]" />
              <h1 className="text-2xl font-semibold text-[#17365D] tracking-tight">
                Documentation &amp; Compliance
              </h1>
            </div>
            <p className="text-[#64748B] text-sm mt-1">
              Manage licences, statutory records, supporting evidence, and compliance PDFs in one place.
            </p>
          </div>

          {canWrite && selectedOutletId && (
            <button type="button" onClick={() => { setVaultUploadError(null); setVaultFile(null); setIsVaultUploadOpen(true); }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#C45E15] hover:bg-[#A84E10] text-white text-sm font-medium rounded-lg transition-colors cursor-pointer">
              <Upload className="w-4 h-4" /> Upload Evidence
            </button>
          )}

        </div>

        {/* Outlet Selector + Report Date Selector */}
        <div className="mt-5 pt-4 border-t border-[#E2E8F0]/80 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="coco-outlet-selector"
                className="block text-xs font-medium text-[#475569]"
              >
                Retail outlet
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-[#64748B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCocoOnly}
                  onChange={(e) => setShowCocoOnly(e.target.checked)}
                  className="rounded border-[#D7E0EA] bg-[#F8FAFC] text-[#C45E15] focus:ring-[#C45E15]"
                />
                Prioritize COCO outlets
              </label>
            </div>
            <div className="relative">
              <Building2 className="w-4 h-4 text-[#B8530D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="coco-outlet-selector"
                value={selectedOutletId}
                onChange={(e) => setSelectedOutletId(e.target.value)}
                disabled={displayedOutlets.length === 0}
                className="w-full pl-9 pr-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-sm text-[#17365D] focus:outline-none focus:border-[#17365D] disabled:opacity-50"
              >
                {displayedOutlets.length === 0 ? (
                  <option value="">
                    No accessible retail outlets found
                  </option>
                ) : (
                  displayedOutlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} — {o.roCode} {o.outletType ? `(${outletTypeDisplay(o.outletType)})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="md:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="coco-report-date"
                className="block text-xs font-medium text-[#475569]"
              >
                Report date
              </label>
              {reportDate !== getLocalDateInputValue() && (
                <button
                  type="button"
                  onClick={() => {
                    const date = getLocalDateInputValue();
                    scopeRef.current = { outletId: selectedOutletId, date };
                    requestRef.current++;
                    setRegisterReady(false);
                    setOnePagerReport(null);
                    setSectionWiseReport(null);
                    setReportDate(date);
                  }}
                  className="text-[11px] font-medium text-[#17365D] underline hover:text-[#C45E15] cursor-pointer"
                >
                  Today
                </button>
              )}
            </div>
            <div className="relative">
              <Calendar className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="coco-report-date"
                type="date"
                value={reportDate}
                onChange={(e) => {const date=e.target.value;if(!date)return;scopeRef.current={outletId:selectedOutletId,date};requestRef.current++;setRegisterReady(false);setOnePagerReport(null);setSectionWiseReport(null);setReportDate(date);}}
                className="w-full pl-9 pr-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-sm text-[#17365D] tabular-nums focus:outline-none focus:border-[#17365D]"
              />
            </div>
          </div>

          <div className="md:col-span-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { fetchOutletComplianceData(selectedOutletId, reportDate); setRefreshRevision(v => v + 1); }}
              disabled={!selectedOutletId}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] disabled:opacity-40 text-[#334155] border border-[#D7E0EA] rounded-lg text-xs font-medium transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Status
            </button>

          </div>
        </div>
      </div>
      <WorkspaceCommandContext module="documents" />

      {/* Feedback Banners */}
      {bannerError && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-3 text-red-800 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
            <span>{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-red-700 hover:text-red-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div role="status" className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3 text-emerald-900 text-sm">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Legacy compliance summary is relevant only to its register and due-date view. */}
      {registerReady && activeTab === 'REGISTER' && <div className="space-y-2">
      <p className="text-xs text-[#64748B]">Click any summary card below to filter the Compliance Register.</p>
      <div className="workspace-command-metrics grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {([
          { status: 'VALID', tone: 'valid', label: 'Valid', count: summary.validCount, sub: 'Active & compliant', valueClass: 'text-emerald-700' },
          { status: 'EXPIRING_SOON', tone: 'pending', label: 'Expiring Soon', count: summary.expiringSoonCount, sub: 'Within 30 days', valueClass: 'text-amber-800' },
          { status: 'EXPIRED', tone: 'urgent', label: 'Expired', count: summary.expiredCount, sub: 'Past validity date', valueClass: 'text-red-700' },
          { status: 'PAYMENT_PENDING', tone: 'pending', label: 'Payment Pending', count: summary.paymentPendingCount, sub: `Pending approval: ${summary.pendingApprovalCount ?? 0}`, valueClass: 'text-[#B8530D]' },
          { status: 'ACTION_REQUIRED', tone: 'urgent', label: 'Action Required', count: summary.actionRequiredCount, sub: 'Service / inspection due', valueClass: 'text-rose-700' },
          { status: 'NOT_RECORDED', tone: 'unknown', label: 'Not Recorded', count: summary.notRecordedCount, sub: 'Never treated as valid', valueClass: 'text-[#475569]' },
        ] as const).map(card => {
          const isSelected = activeTab === 'REGISTER' && statusFilter === card.status && !discrepancyOnly;
          return (
            <button
              key={card.status}
              type="button"
              data-tone={card.tone}
              aria-pressed={isSelected}
              onClick={() => {
                setCategoryFilter('ALL');
                setSearchQuery('');
                setDiscrepancyOnly(false);
                setStatusFilter(isSelected ? 'ALL' : card.status);
                setActiveTab('REGISTER');
              }}
              className={`text-left bg-white border rounded-xl p-3.5 transition-colors cursor-pointer ${
                isSelected ? 'border-[#17365D] ring-1 ring-[#17365D]' : 'border-[#E2E8F0] hover:border-[#94A3B8]'
              }`}
            >
              <div className="text-xs font-medium text-[#64748B]">{card.label}</div>
              <div className={`text-2xl font-semibold tabular-nums mt-1 ${card.valueClass}`}>{card.count}</div>
              <div className="text-[11px] text-[#64748B] mt-0.5">{card.sub}</div>
            </button>
          );
        })}
      </div>

      </div>}

      {/* Navigation Tabs */}
      <div className="workspace-command-tabs border-b border-[#E2E8F0] flex flex-wrap gap-2">
        {([
          { id: 'REGISTER', label: 'Compliance Register', Icon: ClipboardCheck },
          { id: 'DUE_DATES', label: 'Pending Actions', Icon: Clock },
          { id: 'FILES', label: 'Documents', Icon: File },
          { id: 'SECTION_WISE', label: 'Reports & PDF', Icon: FileText },
          ...(canManageDealerMaster ? [{ id: 'DEALER_MASTER', label: 'Dealer Master (Admin)', Icon: Building2 }] as const : []),
        ] as const).map(({ id, label, Icon }) => {
          const selected = activeTab === id || (id === 'SECTION_WISE' && activeTab === 'ONE_PAGER') || (id === 'REGISTER' && activeTab === 'MASTERS') || (id === 'DUE_DATES' && activeTab === 'WHATSAPP_ALERTS');
          return <button key={id} type="button" aria-pressed={selected}
            onClick={() => setActiveTab(id)}
            className={'inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ' +
              (selected ? 'border-[#C45E15] text-[#B8530D] bg-orange-50/60' : 'border-transparent text-[#64748B] hover:text-[#334155]')}>
            <Icon className="w-4 h-4" />{label}
          </button>;
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1 — DOCUMENT REGISTER                                             */}
      {/* ===================================================================== */}
      {(activeTab==='REGISTER'||activeTab==='DUE_DATES'||activeTab==='FILES')&&!registerReady && <div role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">{isLoading?'Loading compliance records…':'Compliance records unavailable. Refresh status to retry.'}</div>}
      {activeTab === 'REGISTER' && registerReady && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[#64748B]">Linked records are maintained at their source. Add manual evidence only where needed.</p>
            {canWrite && selectedOutletId && <button type="button" onClick={() => openRecordEditor(null, true)} className="inline-flex items-center gap-2 px-3 py-2 bg-white border border-[#D7E0EA] rounded-lg text-xs font-semibold text-[#17365D] cursor-pointer"><Plus className="w-4 h-4" /> Add Custom Category</button>}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {['All', 'Licences & safety', 'Bills & rent', 'Agreements & staff', 'Maintenance', 'Other'].map(group => (
              <button type="button" key={group} aria-pressed={recordGroup === group}
                onClick={() => { setRecordGroup(group); setCategoryFilter('ALL'); }}
                className={'rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ' + (recordGroup === group ? 'bg-[#17365D] text-white border-[#17365D]' : 'bg-white text-[#334155] border-[#D7E0EA] hover:bg-slate-50')}>
                {group} ({registerItems.filter(item => group === 'All' || documentRecordGroup(item.categoryCode) === group).length})
              </button>
            ))}
            <button type="button" onClick={() => { setMasterPreset(null); setMasterEditor('agreements'); setActiveTab('MASTERS'); }} className="ml-auto rounded-lg border border-[#D7E0EA] bg-white px-3 py-2 text-xs font-semibold text-[#17365D] hover:bg-slate-50 cursor-pointer">Agreements, claims & inspections</button>
          </div>
          {/* Search & Category Filter Bar */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative w-full md:w-96">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by document, category, reference, remarks..."
                className="w-full pl-9 pr-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D] placeholder-slate-500 focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-[#64748B]" />
                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs text-[#334155] focus:outline-none focus:border-orange-500"
                >
                  <option value="ALL">All Categories ({registerItems.length})</option>
                  {STANDARD_COCO_CATEGORIES.map((cat) => (
                    <option key={cat.code} value={cat.code}>
                      {cat.srNo}. {cat.particular}
                    </option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Filter by compliance status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs text-[#334155] focus:outline-none focus:border-[#17365D]"
              >
                <option value="ALL">All Statuses</option>
                <option value="VALID">Valid</option>
                <option value="EXPIRING_SOON">Expiring Soon</option>
                <option value="EXPIRED">Expired</option>
                <option value="PAYMENT_PENDING">Payment Pending</option>
                <option value="ACTION_REQUIRED">Action Required</option>
                <option value="NOT_RECORDED">Not Recorded</option>
                <option value="NOT_APPLICABLE">Not Applicable</option>
              </select>

              {(searchQuery.trim() !== '' || categoryFilter !== 'ALL' || statusFilter !== 'ALL' || discrepancyOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('ALL');
                    setStatusFilter('ALL');
                    setDiscrepancyOnly(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-[#17365D] hover:text-[#C45E15] underline cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {/* Quick Status Filter Chips */}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick compliance status filters">
            {([
              { id: 'ALL', label: `All (${registerItems.length})`, active: statusFilter === 'ALL' && !discrepancyOnly, onClick: () => { setStatusFilter('ALL'); setDiscrepancyOnly(false); } },
              { id: 'EXPIRED', label: `Expired (${summary.expiredCount})`, active: statusFilter === 'EXPIRED' && !discrepancyOnly, onClick: () => { setStatusFilter('EXPIRED'); setDiscrepancyOnly(false); }, warn: summary.expiredCount > 0 },
              { id: 'EXPIRING_SOON', label: `Expiring Soon (${summary.expiringSoonCount})`, active: statusFilter === 'EXPIRING_SOON' && !discrepancyOnly, onClick: () => { setStatusFilter('EXPIRING_SOON'); setDiscrepancyOnly(false); } },
              { id: 'PAYMENT_PENDING', label: `Payment Pending (${summary.paymentPendingCount})`, active: statusFilter === 'PAYMENT_PENDING' && !discrepancyOnly, onClick: () => { setStatusFilter('PAYMENT_PENDING'); setDiscrepancyOnly(false); } },
              { id: 'ACTION_REQUIRED', label: `Action Required (${summary.actionRequiredCount})`, active: statusFilter === 'ACTION_REQUIRED' && !discrepancyOnly, onClick: () => { setStatusFilter('ACTION_REQUIRED'); setDiscrepancyOnly(false); } },
              { id: 'NOT_RECORDED', label: `Missing (${summary.notRecordedCount})`, active: statusFilter === 'NOT_RECORDED' && !discrepancyOnly, onClick: () => { setStatusFilter('NOT_RECORDED'); setDiscrepancyOnly(false); } },
              ...(summary.discrepancyCount > 0 ? [{ id: 'CONFLICT', label: `Conflicts (${summary.discrepancyCount})`, active: discrepancyOnly, onClick: () => { setStatusFilter('ALL'); setDiscrepancyOnly(true); }, warn: true }] : []),
            ] as Array<{ id: string; label: string; active: boolean; onClick: () => void; warn?: boolean }>).map(chip => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={chip.active}
                onClick={chip.onClick}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                  chip.active
                    ? 'bg-[#17365D] border-[#17365D] text-white'
                    : chip.warn
                    ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                    : 'bg-white border-[#CBD5E1] text-slate-700 hover:bg-slate-50'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Discrepancy Alert Banner if any manual vs module conflict exists */}
          {summary.discrepancyCount > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <div className="font-semibold text-amber-950">
                  Authoritative Module Conflict Flagged ({summary.discrepancyCount} Category)
                </div>
                <p>
                  One or more manual compliance entries differ from live financial/utility module records (Municipal Tax, NFR Lease Rent, or Utility Bills). The authoritative module status is displayed below and the discrepancy is flagged without overwriting financial records.
                </p>
              </div>
            </div>
          )}

          {reference && (reference.draft || reference.land || reference.leases.length>0) && (
            <details className="rounded-xl border border-slate-200 bg-white p-3.5">
              <summary className="cursor-pointer text-sm font-semibold text-[#17365D]">Land &amp; lease · Excel reference</summary>
              <p className="mt-2 text-xs text-slate-600">Source evidence only. Validity, signed contracts and payments remain in their verified records.</p>
              {reference.land && <p className="mt-2 text-sm">{[reference.land.landStatus,reference.land.landOwner,reference.land.sourceArea,reference.land.sourceAreaUnit].filter(Boolean).join(' · ')}</p>}
              {reference.leases.map(lease=><p key={lease.id} className="mt-2 text-xs">
                {lease.orderNumber||'Lease reference'} · {lease.startDate||'—'} to {lease.endDate||'—'} · Monthly rent (source): {lease.rentMonthlySource||'—'} · {lease.linked?'Linked evidence':'Unverified source'}
              </p>)}
              {buildDealerExcelSourceTables(reference.draft,reference.roCode).filter(table=>table.title==='Excel Land Details'||table.title==='Excel Lease Terms').map(table=><div key={table.title} className="mt-3">
                <h4 className="text-xs font-semibold">{table.title}</h4>
                <dl className="grid grid-cols-[minmax(120px,1fr)_2fr] gap-1 text-xs mt-2">{table.rows.map(([field,value])=><React.Fragment key={field}><dt className="text-slate-500">{field}</dt><dd>{value}</dd></React.Fragment>)}</dl>
              </div>)}
              {canManageDealerMaster&&<button type="button" onClick={()=>setActiveTab('DEALER_MASTER')} className="mt-3 text-xs font-semibold underline text-[#17365D] cursor-pointer">Open Dealer Master</button>}
            </details>
          )}
          {dealerReferenceError&&canManageDealerMaster&&<p role="status" className="text-xs text-slate-500">{dealerReferenceError}</p>}

          {/* Main Compliance Register Table */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#17365D]">
                  COCO Compliance & Statutory Document Register —{' '}
                  <span className="text-[#B8530D]">
                    {selectedOutlet ? `${selectedOutlet.name} (${selectedOutlet.roCode})` : ''}
                  </span>
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Showing {filteredRegisterItems.length} of {registerItems.length} categories evaluated as of{' '}
                  {formatComplianceDateDisplay(reportDate)}
                </p>
              </div>
            </div>

            {isLoading ? (
              <div className="p-8 text-center text-[#64748B] text-sm">
                Loading COCO compliance register...
              </div>
            ) : (
              <div className="admin-table-scroll overflow-x-auto" role="region" aria-label="Scrollable administration table" tabIndex={0}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                      <th className="py-3 px-3.5">Category / Particular</th>
                      <th className="py-3 px-3.5">Status</th>
                      <th className="py-3 px-3.5">Validity / Due Date</th>
                      <th className="py-3 px-3.5">Amount & Payment</th>
                      <th className="py-3 px-3.5">Evidence & notes</th>
                      <th className="py-3 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredRegisterItems.map((item) => {
                      const statusStyle = STATUS_BADGE_STYLES[item.complianceStatus];
                      const payStyle = PAYMENT_BADGE_STYLES[item.paymentStatus];
                      const isMissing = item.complianceStatus === 'NOT_RECORDED';

                      return (
                        <tr
                          key={item.categoryCode}
                          className={`hover:bg-[#F8FAFC] transition-colors ${
                            isMissing ? 'bg-slate-50/60' : ''
                          }`}
                        >

                          <td className="py-3.5 px-3.5">
                            <div className="font-semibold text-[#17365D] flex items-center gap-2">
                              <span>{item.categoryName}</span>
                              {item.isCustomCategory && (
                                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-violet-50 text-violet-800 border border-violet-200">
                                  Custom
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#64748B] mt-0.5">
                              {item.documentTitle ? (
                                <span>
                                  {item.documentTitle}
                                  {item.referenceNumber ? ` • Ref: ${item.referenceNumber}` : ''}
                                </span>
                              ) : item.referenceNumber ? (
                                <span>Ref: {item.referenceNumber}</span>
                              ) : (
                                <span className="text-[#64748B] italic">
                                  No document reference recorded
                                </span>
                              )}
                            </div>
                            {documentRecordSource(item) && !item.linkedModuleData && <div className="text-[11px] text-[#64748B] mt-1">Source: {documentRecordSource(item)!.label}</div>}
                            {item.authoritativeSource !== 'MANUAL' &&
                              item.authoritativeSource !== 'NONE' && (
                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-900 border border-blue-200">
                                    <Link2 className="w-3 h-3" />
                                    Linked: {SOURCE_LABELS[item.authoritativeSource]} (Read-Only)
                                  </span>
                                  {SOURCE_MODULE_LINK[item.authoritativeSource] && (
                                    <button
                                      type="button"
                                      onClick={() => navigate(SOURCE_MODULE_LINK[item.authoritativeSource]!.page)}
                                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#17365D] underline hover:text-[#C45E15] cursor-pointer"
                                    >
                                      {SOURCE_MODULE_LINK[item.authoritativeSource]!.label}
                                      <ArrowUpRight className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                          </td>

                          <td className="py-3.5 px-3.5">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded text-[11px] font-semibold border ${statusStyle.className}`}
                            >
                              {item.categoryCode === BIOMETRIC_ATTENDANCE_CODE ? getCocoReportStatus(item) : statusStyle.label}
                            </span>
                            <div className="text-[11px] text-[#64748B] mt-1">
                              Status (Yes/No):{' '}
                              <span className="font-semibold text-[#334155]">
                                {item.categoryCode === BIOMETRIC_ATTENDANCE_CODE ? getCocoReportStatus(item) : item.statusYesNo === 'NOT_RECORDED' ? 'Not Recorded' : item.statusYesNo}
                              </span>
                            </div>
                            {item.documentValidityStatus !== item.complianceStatus &&
                              item.complianceStatus === 'PAYMENT_PENDING' && (
                                <div className="text-[10px] text-amber-800 mt-0.5">
                                  Doc Validity: {item.documentValidityStatus}
                                </div>
                              )}
                          </td>

                          <td className="py-3.5 px-3.5 text-xs">
                            <div className="text-[#334155] font-medium">
                              {item.validityDueDate
                                ? formatComplianceDateDisplay(item.validityDueDate)
                                : 'Not Recorded'}
                            </div>
                            {item.lastServiceDate && (
                              <div className="text-[#64748B] mt-0.5">
                                Last Service: {formatComplianceDateDisplay(item.lastServiceDate)}
                              </div>
                            )}
                            {item.daysUntilDue !== null && (
                              <div
                                className={`text-[11px] mt-0.5 font-medium ${
                                  item.daysUntilDue < 0
                                    ? 'text-red-700'
                                    : item.daysUntilDue <= 30
                                    ? 'text-amber-800'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {item.daysUntilDue < 0
                                  ? `Overdue by ${Math.abs(item.daysUntilDue)} day(s)`
                                  : `Due in ${item.daysUntilDue} day(s)`}
                              </div>
                            )}
                            {item.frequency && (
                              <div className="text-[11px] text-[#64748B] mt-0.5">
                                Freq: {item.frequency}
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 px-3.5 text-xs">
                            <div className="font-mono font-semibold text-[#334155]">
                              {item.amountPaise !== null && item.amountPaise !== undefined
                                ? formatIndianCurrencyFromPaise(item.amountPaise)
                                : '-'}
                            </div>
                            <div className="mt-1">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border ${payStyle.className}`}
                              >
                                {payStyle.label}
                              </span>
                            </div>
                            {item.paymentDate && (
                              <div className="text-[10px] text-[#64748B] mt-0.5">
                                Paid: {formatComplianceDateDisplay(item.paymentDate)}
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 px-3.5 text-xs min-w-[140px] max-w-xs">
                            <details>
                              <summary className="cursor-pointer font-medium text-[#17365D]">{item.attachments.length} files · Notes{item.hasDiscrepancy ? ' · Conflict' : item.actionRequired ? ' · Action' : ''}</summary>
                              <div className="mt-2 space-y-2">
                            {isMissing && !item.remarks && !item.actionRequired ? (
                              <span className="text-amber-700/90 font-medium">
                                Missing record — Not Recorded
                              </span>
                            ) : (
                              <div className="space-y-1">
                                {item.remarks && (
                                  <div className="text-[#475569]">{item.remarks}</div>
                                )}
                                {item.actionRequired && (
                                  <div className="text-rose-800 font-medium">
                                    Action: {item.actionRequired}
                                  </div>
                                )}
                                {item.responsiblePerson && (
                                  <div className="text-[#64748B] text-[11px]">
                                    Resp: {item.responsiblePerson}
                                  </div>
                                )}
                                {!item.remarks && !item.actionRequired && (
                                  <span className="text-[#64748B]">-</span>
                                )}
                              </div>
                            )}

                            {item.hasDiscrepancy && item.discrepancyNote && (
                              <div className="mt-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                                <span className="font-semibold text-amber-950">Discrepancy: </span>
                                {item.discrepancyNote}
                              </div>
                            )}
                            {item.attachments.length === 0 ? (
                              <span className="text-[#64748B]">None</span>
                            ) : (
                              <div className="space-y-1">
                                {item.attachments.map((att) => (
                                  <div
                                    key={att.id}
                                    className="flex items-center gap-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded px-2 py-1"
                                  >
                                    {getFileIcon(att.mimeType)}
                                    <span
                                      className="truncate max-w-[110px] text-[#475569]"
                                      title={att.name}
                                    >
                                      {att.name}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleViewAttachment(att)}
                                      title="View Attachment"
                                      className="p-0.5 text-blue-700 hover:text-blue-900 cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadAttachment(att)}
                                      title="Download Attachment"
                                      className="p-0.5 text-emerald-700 hover:text-emerald-800 cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                              </div>
                            </details>
                          </td>

                          <td className="py-3.5 px-3.5 text-right whitespace-nowrap">
                            {canOpenRecord(item) && (
                              <button
                                type="button"
                                onClick={() => openRecordEditor(item, item.isCustomCategory)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#B8530D]" />
                                {recordActionLabel(item)}
                              </button>
                            )}
                            {item.categoryCode === 'WAGES_INCENTIVES_MISC' && hasPermission(PERMISSIONS.PAYROLL_READ) && <button type="button" className="block ml-auto mt-1 text-xs text-[#17365D] underline cursor-pointer" onClick={() => navigate('payroll')}>Open Payroll</button>}
                            {assetInspectionCategory(item.categoryCode) && <button type="button" className="block ml-auto mt-1 text-xs text-[#17365D] underline cursor-pointer" onClick={openInspections}>Inspections</button>}
                            {documentRecordSource(item) && canWrite && item.id && (!item.linkedModuleData || item.manualRecord) && <button type="button" className="block ml-auto mt-1 text-xs text-[#475569] underline cursor-pointer" onClick={() => openRecordEditor(item, item.isCustomCategory, true)}>Legacy evidence</button>}
                            {!canOpenRecord(item) && documentRecordSource(item) && <span className="block text-xs text-[#64748B]">Source access required</span>}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredRegisterItems.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#64748B] text-xs">
                          {!selectedOutletId
                            ? 'Please select an accessible retail outlet to view its compliance register.'
                            : 'No compliance records match the selected filter.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </div>
      )}
      {activeTab === 'FILES' && registerReady && (
          <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-y border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#17365D]">
                  Document Vault
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Uploaded PDF, JPG and PNG evidence for this outlet.
                </p>
              </div>
              {vaultDocs.length > 0 && (
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={vaultSearch}
                    onChange={(e) => setVaultSearch(e.target.value)}
                    placeholder="Filter uploaded files..."
                    aria-label="Filter uploaded files"
                    className="w-full pl-8 pr-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-xs text-[#17365D] placeholder-slate-400 focus:outline-none focus:border-[#17365D]"
                  />
                </div>
              )}
            </div>

            {vaultDocs.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">
                No standalone files uploaded for this outlet yet.
              </div>
            ) : (
              <div className="admin-table-scroll overflow-x-auto" role="region" aria-label="Scrollable administration table" tabIndex={0}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                      <th className="py-2.5 px-4">Document Name</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Size</th>
                      <th className="py-2.5 px-4">Uploaded At</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {vaultDocs
                      .filter(doc => !vaultSearch.trim() || doc.name.toLowerCase().includes(vaultSearch.trim().toLowerCase()) || doc.mimeType.toLowerCase().includes(vaultSearch.trim().toLowerCase()))
                      .map((doc) => (
                      <tr key={doc.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 px-4 font-medium text-[#17365D] flex items-center gap-2">
                          {getFileIcon(doc.mimeType)}
                          <span>{doc.name}</span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#64748B]">{doc.mimeType}</td>
                        <td className="py-2.5 px-4 text-[#64748B] tabular-nums">{formatBytes(doc.sizeBytes)}</td>
                        <td className="py-2.5 px-4 text-[#64748B] tabular-nums">
                          {new Date(doc.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleViewAttachment(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadAttachment(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
      )}

      {/* ===================================================================== */}
      {/* TAB 2 — COMPLIANCE ONE-PAGER                                          */}
      {/* ===================================================================== */}
      {activeTab === 'ONE_PAGER' && (
        <div className="space-y-5">
          <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-1" role="group" aria-label="Compliance report format">
            <button type="button" onClick={() => setActiveTab('SECTION_WISE')} className="px-3.5 py-1.5 text-xs font-medium rounded-md text-slate-600 hover:text-[#17365D] cursor-pointer">Section-wise Report</button>
            <button type="button" onClick={() => setActiveTab('ONE_PAGER')} className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#17365D] text-white cursor-pointer">One-Page Summary (Legacy)</button>
          </div>
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-[#B8530D]">
                A4 Portrait Printable Compliance Summary
              </div>
              <h3 className="text-xl font-bold text-[#17365D] mt-0.5">
                {onePagerReport
                  ? `${onePagerReport.outletName} — ${onePagerReport.roCode}`
                  : selectedOutlet
                  ? `${selectedOutlet.name} — ${selectedOutlet.roCode}`
                  : 'COCO Compliance One-Pager'}
              </h3>
              <p className="text-xs text-[#64748B] mt-1">
                Report Date: <span className="text-[#334155] font-medium">{formatComplianceDateDisplay(reportDate)}</span>
                {onePagerReport && (
                  <>
                    {' '}• Generated by: <span className="text-[#475569]">{onePagerReport.generatedBy}</span>
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={handleGenerateOnePagerPdf}
              disabled={isGeneratingPdf || !selectedOutletId}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C45E15] hover:bg-[#A84E10] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {isGeneratingPdf ? 'Generating PDF...' : 'Generate COCO One-Pager PDF'}
            </button>
          </div>

          {/* Compliance Printable Preview Table */}
          <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="admin-table-scroll overflow-x-auto" role="region" aria-label="Scrollable administration table" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#D7E0EA] bg-[#F8FAFC] text-xs font-semibold text-[#334155]">
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0] w-16 text-center">
                      Sr. No.
                    </th>
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0]">Particular</th>
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0] text-center">
                      Status (Yes/No)
                    </th>
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0] text-center">
                      Validity / Due Date
                    </th>
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0] text-right">
                      Amount (₹)
                    </th>
                    <th className="py-3.5 px-4 border-r border-[#E2E8F0] text-center">
                      Frequency
                    </th>
                    <th className="py-3.5 px-4">Remarks / Action Required</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {(onePagerReport?.rows || []).map((row) => {
                    const badge = STATUS_BADGE_STYLES[row.complianceStatus];
                    return (
                      <tr key={row.categoryCode} className="hover:bg-[#F1F5F9]/40">
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 text-center font-mono text-xs text-[#475569]">
                          {row.srNo}
                        </td>
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 font-semibold text-[#17365D]">
                          <div>{row.particular}</div>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 text-center font-semibold text-[#334155]">
                          {row.statusYesNoDisplay}
                        </td>
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 text-center text-xs text-[#334155]">
                          {row.validityDueDateDisplay}
                        </td>
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 text-right font-mono text-xs text-[#334155]">
                          {row.amountInrDisplay}
                        </td>
                        <td className="py-3 px-4 border-r border-[#E2E8F0]/80 text-center text-xs text-[#475569]">
                          {row.frequencyDisplay}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475569]">
                          {row.remarksActionRequiredDisplay}
                        </td>
                      </tr>
                    );
                  })}
                  {(onePagerReport?.rows || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#64748B] text-xs">
                        {!selectedOutletId
                          ? 'Please select an accessible retail outlet to preview the COCO One-Pager report.'
                          : 'No compliance rows available for preview.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {onePagerReport && onePagerReport.customRows.length > 0 && (
              <div className="border-t border-[#E2E8F0] p-4 bg-[#F8FAFC]/40">
                <h4 className="text-xs font-semibold text-[#475569] mb-2">
                  Additional Custom Categories (Included in Annex Page)
                </h4>
                <div className="space-y-1.5 text-xs text-[#475569]">
                  {onePagerReport.customRows.map((cr) => (
                    <div key={cr.categoryCode} className="flex items-center justify-between">
                      <span className="font-medium text-[#17365D]">
                        {cr.srNo}. {cr.particular} ({cr.statusYesNoDisplay})
                      </span>
                      <span>
                        Due: {cr.validityDueDateDisplay} • Amount: {cr.amountInrDisplay} •{' '}
                        {cr.remarksActionRequiredDisplay}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}


      {activeTab === 'MASTERS' && <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="text-sm font-semibold text-[#17365D] underline cursor-pointer" onClick={() => setActiveTab('REGISTER')}>← Back to compliance register</button>
        {canManageDealerMaster && <button type="button" onClick={()=>setActiveTab('DEALER_MASTER')} className="text-xs font-semibold underline text-[#17365D] cursor-pointer">Open Dealer Master</button>}
        {hasPermission(PERMISSIONS.PAYROLL_READ) && <button type="button" className="rounded-lg border border-[#D7E0EA] bg-white px-3 py-2 text-xs font-semibold cursor-pointer" onClick={() => navigate('payroll')}>Open Payroll</button>}
      </div>}
      {activeTab === 'DEALER_MASTER' && canManageDealerMaster && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="font-bold text-[#17365D]">Dealer Master · Excel source &amp; verified setup</h3>
                <p className="text-xs text-slate-600 mt-1">Maintain the original source once. Review outlet matches, missing setup and lease evidence before applying changes.</p></div>
              {hasPermission(PERMISSIONS.OUTLETS_CREATE)&&<a href="/outlets?dealerImport=1" className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white">Excel Import &amp; review</a>}
            </div>
            {reference&&<p className="mt-3 text-xs text-slate-600">Structured source storage: {reference.storageReady?'Available':'Not activated — original Excel remains accessible; import approval required.'}</p>}
            {dealerReferenceError&&<p role="status" className="mt-2 text-xs text-amber-800">{dealerReferenceError}</p>}
          </section>
          <DealerExcelLeaseSourcesPanel outlets={outlets} activeOutletId={selectedOutletId}
            onSourceLoaded={setDealerMasterSourceRows} onChooseOutlet={viewRegisteredAgreements}/>
          {selectedOutletId&&reference?.storageReady&&<section className="rounded-xl border bg-white p-3">
            <button type="button" aria-expanded={showStructuredReview} onClick={()=>setShowStructuredReview(v=>!v)} className="text-sm font-semibold text-[#17365D] cursor-pointer">Verify structured lease evidence for selected outlet</button>
            {showStructuredReview&&<DealerLeaseSourceReviewPanel key={selectedOutletId} outletId={selectedOutletId} revision={refreshRevision}/>}
          </section>}
        </div>
      )}

      {/* TAB 5 — AGREEMENTS, EXPENSE EVIDENCE & EQUIPMENT INSPECTIONS */}
      {activeTab === 'MASTERS' && selectedOutletId && (
        <CocoDocumentationMastersPanel
          key={selectedOutletId}
          outletId={selectedOutletId}
          selectedRoCode={selectedOutlet?.roCode||''}
          registeredAgreementNavigation={registeredAgreementNavigation}
          vaultDocs={vaultDocs}
          dealerSourceRow={canManageDealerMaster?(dealerMasterSourceRows.find(r=>r.roCode===selectedOutlet?.roCode)||reference?.draft||null):null}
          initialEditor={masterEditor}
          initialCreate={false}
          initialAgreementType={masterPreset === 'SERVICE_PROVIDER' ? 'SERVICE_PROVIDER' : 'LAND_LEASE'}
          initialClaimCategory={masterPreset === 'WAGES_INCENTIVES_MISC' ? masterPreset : undefined}
          refreshRevision={refreshRevision}
          onSaved={() => { setSectionWiseReport(null); fetchOutletComplianceData(selectedOutletId, reportDate); }}
        />
      )}

      {/* TAB 4 — SECTION-WISE REPORT & PDF EXPORT */}
      {activeTab === 'SECTION_WISE' && (
        <div className="space-y-5">
          <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-1" role="group" aria-label="Compliance report format">
            <button type="button" onClick={() => setActiveTab('SECTION_WISE')} className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#17365D] text-white cursor-pointer">Section-wise Report</button>
            <button type="button" onClick={() => setActiveTab('ONE_PAGER')} className="px-3.5 py-1.5 text-xs font-medium rounded-md text-slate-600 hover:text-[#17365D] cursor-pointer">One-Page Summary (Legacy)</button>
          </div>
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-[#B8530D]">
                A4 Portrait · Separate Report Sections
              </p>
              <h3 className="text-xl font-bold text-[#17365D] mt-1">Section-wise Operations &amp; Compliance Report</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Agreements, Bills, Licences, Maintenance and Claims each begin on a separate printable page.
                Source records remain read-only here.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGenerateSectionWisePdf}
              disabled={!selectedOutletId || isGeneratingSectionPdf || isSectionWiseLoading}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#C45E15] hover:bg-[#A84E10] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {isGeneratingSectionPdf ? 'Generating PDF...' : 'Download Section-wise PDF'}
            </button>
          </div>
          {isSectionWiseLoading && (
            <div className="p-6 text-sm text-[#64748B] bg-white border border-[#E2E8F0] rounded-xl">
              Loading saved documents and linked operational records...
            </div>
          )}
          {!isSectionWiseLoading && !sectionWiseReport && (
            <div className="p-5 text-sm text-[#64748B] border border-dashed border-[#CBD5E1] bg-white rounded-xl">
              No section-wise report is available. Select an outlet and refresh to load the report.
            </div>
          )}
          {!isSectionWiseLoading && sectionWiseReport?.sections.map((section, sectionIndex) => (
            <section key={sectionIndex} className="bg-white border border-[#D7E0EA] rounded-xl overflow-hidden">
              <div className="p-4 bg-[#F1F5F9] border-b border-[#D7E0EA]">
                <h4 className="text-base font-bold text-[#17365D]">
                  {sectionIndex + 1}. {section.title}
                </h4>
                <p className="text-xs text-[#64748B] mt-1">{section.subtitle}</p>
              </div>
              {section.tables.filter(table => table.source !== 'Reporting rules' && table.source !== 'Status rules').map((table, tableIndex) => (
                <div key={tableIndex} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h5 className="text-sm font-semibold text-[#17365D]">{table.title}</h5>
                    <span className="text-xs text-[#64748B]">Source: {table.source}</span>
                  </div>
                  <div className="admin-table-scroll overflow-x-auto border border-[#D7E0EA] rounded-lg"
                    role="region" aria-label={table.title} tabIndex={0}>
                    <table className="w-full min-w-[850px] text-xs text-left border-collapse">
                      <thead className="bg-[#E8EBEF] text-[#17365D]">
                        <tr>{table.headers.map((header, i) => (
                          <th key={i} className="px-3 py-2 border border-[#D7E0EA] font-semibold">{header}</th>
                        ))}</tr>
                      </thead>
                      <tbody>
                        {table.rows.map((row, rowIndex) => (
                          <tr key={rowIndex} className={rowIndex % 2 ? 'bg-[#F8FAFC]' : 'bg-white'}>
                            {row.map((value, cellIndex) => (
                              <td key={cellIndex} className="px-3 py-2 border border-[#D7E0EA] align-top text-[#334155]">
                                {value}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
              <div className="mx-4 mb-4 p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                <p className="font-semibold text-xs text-[#17365D]">{section.noteTitle}</p>
                <p className="text-xs text-[#64748B] mt-1">{section.note}</p>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3 — DUE DATES & PENDING ACTIONS                                   */}
      {/* ===================================================================== */}
      {(activeTab === 'DUE_DATES' || activeTab === 'WHATSAPP_ALERTS') && <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={activeTab === 'DUE_DATES'} className={'rounded-lg border px-3 py-2 text-sm font-semibold cursor-pointer ' + (activeTab === 'DUE_DATES' ? 'bg-[#17365D] text-white border-[#17365D]' : 'bg-white text-[#334155] border-[#CBD5E1]')} onClick={() => setActiveTab('DUE_DATES')}>Due dates & actions</button>
        <button type="button" aria-pressed={activeTab === 'WHATSAPP_ALERTS'} className={'rounded-lg border px-3 py-2 text-sm font-semibold flex items-center gap-2 cursor-pointer ' + (activeTab === 'WHATSAPP_ALERTS' ? 'bg-[#17365D] text-white border-[#17365D]' : 'bg-white text-[#334155] border-[#CBD5E1]')} onClick={() => setActiveTab('WHATSAPP_ALERTS')}><MessageCircle className="w-4 h-4" /> WhatsApp Alerts</button>
      </div>}
      {activeTab === 'WHATSAPP_ALERTS' && canRead && <WhatsAppAlertsPanel />}
      {activeTab === 'DUE_DATES' && registerReady && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 1. Expired Documents */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-red-50/70">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-700" />
                  <h3 className="text-sm font-semibold text-[#17365D]">
                    Expired Documents ({dueDatesAndActions.expired.length})
                  </h3>
                </div>
                <span className="text-xs text-red-800">As of {formatComplianceDateDisplay(reportDate)}</span>
              </div>
              <div className="p-4">
                {dueDatesAndActions.expired.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No expired documents for this outlet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {dueDatesAndActions.expired.map((item) => (
                      <div
                        key={item.categoryCode}
                        className="p-3 bg-[#F8FAFC] border border-red-200 rounded-lg flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#17365D]">{item.categoryName}</div>
                          <div className="text-xs text-red-800 mt-0.5 tabular-nums">
                            Expired on {formatComplianceDateDisplay(item.validityDueDate)}{' '}
                            {item.daysUntilDue !== null
                              ? `(${Math.abs(item.daysUntilDue)} days overdue)`
                              : ''}
                          </div>
                        </div>
                        {canOpenRecord(item) && (
                          <button
                            type="button"
                            onClick={() => openRecordEditor(item, item.isCustomCategory)}
                            className="px-2.5 py-1 bg-white hover:bg-slate-50 text-xs font-medium text-[#17365D] rounded border border-[#CBD5E1] cursor-pointer"
                          >
                            {recordActionLabel(item)}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 2. Expiring within 30, 60 or 90 days */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-amber-50/70">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <h3 className="text-sm font-semibold text-[#17365D]">
                    Expiring Within {expiryHorizon} Days ({expiringBySelectedHorizon.length})
                  </h3>
                </div>
                <div className="inline-flex rounded-lg bg-white p-0.5 border border-[#E2E8F0]">
                  {([30, 60, 90] as ExpiryHorizon[]).map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setExpiryHorizon(days)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer tabular-nums ${
                        expiryHorizon === days
                          ? 'bg-[#17365D] text-white font-semibold'
                          : 'text-[#64748B] hover:text-[#17365D]'
                      }`}
                    >
                      {days}d (
                      {days === 30
                        ? dueDatesAndActions.expiringWithin30Days.length
                        : days === 60
                        ? dueDatesAndActions.expiringWithin60Days.length
                        : dueDatesAndActions.expiringWithin90Days.length}
                      )
                    </button>
                  ))}
                </div>
              </div>
              <div className="p-4">
                {expiringBySelectedHorizon.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No documents expiring within {expiryHorizon} days of {formatComplianceDateDisplay(reportDate)}.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {expiringBySelectedHorizon.map((item) => (
                      <div
                        key={item.categoryCode}
                        className="p-3 bg-[#F8FAFC] border border-amber-200 rounded-lg flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#17365D]">{item.categoryName}</div>
                          <div className="text-xs text-amber-800 mt-0.5">
                            Due on {formatComplianceDateDisplay(item.validityDueDate)} (in{' '}
                            {item.daysUntilDue} days)
                          </div>
                        </div>
                        {canOpenRecord(item) && (
                          <button
                            type="button"
                            onClick={() => openRecordEditor(item, item.isCustomCategory)}
                            className="px-2.5 py-1 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-xs text-[#334155] rounded border border-[#D7E0EA] cursor-pointer"
                          >
                            {recordActionLabel(item)}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 3. Payments Pending */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-orange-50/70">
                <div className="flex items-center gap-2">
                  <IndianRupee className="w-4 h-4 text-[#B8530D]" />
                  <h3 className="text-sm font-semibold text-[#17365D]">
                    Payments Pending ({dueDatesAndActions.paymentsPending.length})
                  </h3>
                </div>
              </div>
              <div className="p-4">
                {dueDatesAndActions.paymentsPending.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No pending statutory, rent, or utility payments for this outlet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {dueDatesAndActions.paymentsPending.map((item) => (
                      <div
                        key={item.categoryCode}
                        className="p-3 bg-[#F8FAFC] border border-orange-200 rounded-lg flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#17365D]">
                            {item.categoryName}{' '}
                            <span className="font-mono text-orange-800">
                              ({formatIndianCurrencyFromPaise(item.amountPaise)})
                            </span>
                          </div>
                          <div className="text-xs text-[#64748B] mt-0.5">
                            Source: {SOURCE_LABELS[item.authoritativeSource]} • Due:{' '}
                            {formatComplianceDateDisplay(item.validityDueDate)}
                          </div>
                        </div>
                        {canOpenRecord(item) && (
                          <button
                            type="button"
                            onClick={() => openRecordEditor(item, item.isCustomCategory)}
                            className="px-2.5 py-1 bg-white hover:bg-slate-50 text-xs font-medium text-[#17365D] rounded border border-[#CBD5E1] cursor-pointer"
                          >
                            {recordActionLabel(item)}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 4. Service & Inspection Actions Pending */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-rose-50/70">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-rose-700" />
                  <h3 className="text-sm font-semibold text-[#17365D]">
                    Service & Inspection Actions Pending ({dueDatesAndActions.serviceActionsPending.length})
                  </h3>
                </div>
              </div>
              <div className="p-4">
                {dueDatesAndActions.serviceActionsPending.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No pending service, maintenance, or inspection actions.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {dueDatesAndActions.serviceActionsPending.map((item) => (
                      <div
                        key={item.categoryCode}
                        className="p-3 bg-[#F8FAFC] border border-rose-200 rounded-lg flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#17365D]">{item.categoryName}</div>
                          <div className="text-xs text-rose-800 mt-0.5">
                            {item.actionRequired ||
                              item.discrepancyNote ||
                              item.remarks ||
                              'Operational inspection / maintenance action required'}
                          </div>
                        </div>
                        {canOpenRecord(item) && (
                          <button
                            type="button"
                            onClick={() => openRecordEditor(item, item.isCustomCategory)}
                            className="px-2.5 py-1 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-xs text-[#334155] rounded border border-[#D7E0EA] cursor-pointer"
                          >
                            {recordActionLabel(item)}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <button type="button" onClick={() => { setRecordGroup('All'); setCategoryFilter('ALL'); setSearchQuery(''); setStatusFilter('NOT_RECORDED'); setActiveTab('REGISTER'); }}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#17365D] underline cursor-pointer">
            View missing compliance records ({dueDatesAndActions.notRecorded.length})
          </button>

        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: ADD / EDIT COMPLIANCE RECORD                                   */}
      {/* ===================================================================== */}
      {isEditorOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => { if (!isSavingRecord && !modalUploadingFile) { setEditorError(null); setIsEditorOpen(false); } }}
        >
          <div
            className="iocl-scroll-panel bg-white border border-[#D7E0EA] rounded-xl max-w-2xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h3 className="text-lg font-bold text-[#17365D]">
                  {isCustomCategoryMode
                    ? editingItem
                      ? `Edit Custom Category — ${editingItem.categoryName}`
                      : 'Add Custom Compliance Category'
                    : `Maintain Compliance Record — ${
                        STANDARD_COCO_CATEGORIES.find((c) => c.code === formCategoryCode)
                          ?.particular || formCategoryCode
                      }`}
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Outlet: {selectedOutlet?.name} ({selectedOutlet?.roCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setEditorError(null); setIsEditorOpen(false); }}
                className="text-[#64748B] hover:text-[#17365D] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editorError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{editorError}</span>
                <button type="button" onClick={() => setEditorError(null)} className="text-red-700 hover:text-red-900 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
              </div>
            )}

            {editingItem?.linkedModuleData && (
              <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-blue-900 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5" />
                    Source record (read-only): {editingItem.linkedModuleData.sourceLabel}
                  </div>
                  {SOURCE_MODULE_LINK[editingItem.authoritativeSource] && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = SOURCE_MODULE_LINK[editingItem.authoritativeSource]!.page;
                        setIsEditorOpen(false);
                        setEditorError(null);
                        navigate(target);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-[#17365D] hover:bg-blue-50 cursor-pointer"
                    >
                      {SOURCE_MODULE_LINK[editingItem.authoritativeSource]!.label}
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <p>
                  {editingItem.linkedModuleData.summaryText} • Status:{' '}
                  <strong className="text-[#17365D]">{editingItem.linkedModuleData.paymentStatus}</strong> • Amount:{' '}
                  <strong className="text-[#17365D]">
                    {formatIndianCurrencyFromPaise(editingItem.linkedModuleData.amountPaise)}
                  </strong>
                </p>
                <p className="text-[11px] text-blue-900/80">
                  Only original manual evidence is editable here. Source records and their attachments remain separate.
                </p>
              </div>
            )}

            <form onSubmit={handleSaveComplianceRecord} className="space-y-4">
              {!isCustomCategoryMode ? (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Standard Compliance Category
                  </label>
                  <p className="text-sm font-semibold text-[#17365D]">{STANDARD_COCO_CATEGORIES.find(cat => cat.code === formCategoryCode)?.particular || editingItem?.categoryName || formCategoryCode}</p>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Custom Category Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCustomCategoryName}
                    onChange={(e) => setFormCustomCategoryName(e.target.value)}
                    placeholder="e.g., Pollution Control Consent (CTO)"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Document Title
                  </label>
                  <input
                    type="text"
                    value={formDocumentTitle}
                    onChange={(e) => setFormDocumentTitle(e.target.value)}
                    placeholder="e.g., PESO Form XIV Storage Licence"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Licence / Bill Reference Number
                  </label>
                  <input
                    type="text"
                    value={formReferenceNumber}
                    onChange={(e) => setFormReferenceNumber(e.target.value)}
                    placeholder="e.g., P/HQ/WB/15/4921"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    {formCategoryCode === BIOMETRIC_ATTENDANCE_CODE ? 'Working Biometric Attendance System?' : 'Status (Yes / No / N/A)'}
                  </label>
                  <select
                    value={formStatusYesNo}
                    onChange={(e) => setFormStatusYesNo(e.target.value as CocoStatusYesNo)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  >
                    {formCategoryCode === BIOMETRIC_ATTENDANCE_CODE ? <>
                      <option value="NOT_RECORDED">Not Recorded</option>
                      <option value="YES">Yes (Working)</option>
                      <option value="NO">No (Absent / Not Working)</option>
                    </> : <>
                      <option value="NOT_RECORDED">Not Recorded</option>
                      <option value="YES">Yes (Available / Functional)</option>
                      <option value="NO">No (Pending / Defective)</option>
                      <option value="NA">Not Applicable (N/A)</option>
                    </>}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    {formCategoryCode === BIOMETRIC_ATTENDANCE_CODE ? 'Verification Date (Optional)' : 'Issue Date'}
                  </label>
                  <input
                    type="date"
                    value={formIssueDate}
                    onChange={(e) => setFormIssueDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>

                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Validity / Due Date
                  </label>
                  <input
                    type="date"
                    value={formValidityDueDate}
                    onChange={(e) => setFormValidityDueDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (isCustomCategoryMode || !!STANDARD_COCO_CATEGORIES.find(c => c.code === formCategoryCode)?.supportsServiceDate || !!formLastServiceDate) && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Last Service Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={formLastServiceDate}
                    onChange={(e) => setFormLastServiceDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
                )}

                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (isCustomCategoryMode || !!STANDARD_COCO_CATEGORIES.find(c => c.code === formCategoryCode)?.supportsAmount || !!formAmountRupees) && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Amount in INR (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formAmountRupees}
                    onChange={(e) => setFormAmountRupees(e.target.value)}
                    placeholder="e.g., 24500"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
                )}

                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Frequency
                  </label>
                  <input
                    type="text"
                    value={formFrequency}
                    onChange={(e) => setFormFrequency(e.target.value)}
                    placeholder="Monthly / Quarterly / Yearly"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (isCustomCategoryMode || !!STANDARD_COCO_CATEGORIES.find(c => c.code === formCategoryCode)?.supportsAmount || !['NOT_RECORDED','NOT_APPLICABLE'].includes(formPaymentStatus)) && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Payment Status
                  </label>
                  <select
                    value={formPaymentStatus}
                    onChange={(e) => setFormPaymentStatus(e.target.value as CocoPaymentStatus)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  >
                    <option value="PAID">PAID</option>
                    <option value="PENDING">PENDING</option>
                    <option value="OVERDUE">OVERDUE</option>
                    <option value="NOT_APPLICABLE">NOT APPLICABLE</option>
                    <option value="NOT_RECORDED">NOT RECORDED</option>
                  </select>
                </div>
                )}

                {formCategoryCode !== BIOMETRIC_ATTENDANCE_CODE && (isCustomCategoryMode || !!STANDARD_COCO_CATEGORIES.find(c => c.code === formCategoryCode)?.supportsAmount || !!formPaymentDate) && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={formPaymentDate}
                    onChange={(e) => setFormPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Responsible Person
                  </label>
                  <input
                    type="text"
                    value={formResponsiblePerson}
                    onChange={(e) => setFormResponsiblePerson(e.target.value)}
                    placeholder="e.g., Outlet Manager / FO"
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Remarks / Status Notes
                  </label>
                  <textarea
                    rows={2}
                    value={formRemarks}
                    onChange={(e) => setFormRemarks(e.target.value)}
                    placeholder="Enter licence / bill / AMC remarks..."
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#475569] mb-1">
                    Pending Action (If Any)
                  </label>
                  <p className="mb-1 text-[11px] text-[#64748B]">Clear only resolved actions. Status updates automatically from the saved evidence.</p>
                  <textarea
                    rows={2}
                    value={formActionRequired}
                    onChange={(e) => setFormActionRequired(e.target.value)}
                    placeholder="Leave blank if no action is pending..."
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-sm text-[#17365D]"
                  />
                </div>
              </div>

              {/* Supporting Attachments Section */}
              <div className="border-t border-[#E2E8F0] pt-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-[#475569]">
                    Supporting Attachments (Document Vault)
                  </label>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-orange-800 border border-[#D7E0EA] rounded text-xs font-medium cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {modalUploadingFile ? 'Uploading...' : 'Upload & Attach PDF/JPG/PNG'}
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                      onChange={handleInlineModalFileUpload}
                      disabled={modalUploadingFile}
                      className="hidden"
                    />
                  </label>
                </div>

                {vaultDocs.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No files uploaded for this outlet yet. Use "Upload & Attach PDF/JPG/PNG" above.
                  </p>
                ) : (
                  <div className="max-h-32 overflow-y-auto bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-2 space-y-1">
                    {vaultDocs.map((doc) => {
                      const checked = formAttachmentIds.includes(doc.id);
                      return (
                        <label
                          key={doc.id}
                          className="flex items-center justify-between px-2 py-1 rounded hover:bg-white text-xs text-[#475569] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setFormAttachmentIds((prev) => [...prev, doc.id]);
                                } else {
                                  setFormAttachmentIds((prev) =>
                                    prev.filter((id) => id !== doc.id)
                                  );
                                }
                              }}
                              className="rounded border-[#D7E0EA] bg-white text-orange-500"
                            />
                            {getFileIcon(doc.mimeType)}
                            <span>{doc.name}</span>
                          </span>
                          <span className="text-[#64748B]">{formatBytes(doc.sizeBytes)}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(false)}
                  className="px-4 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#475569] text-sm rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingRecord || modalUploadingFile}
                  className="px-5 py-2 bg-[#C45E15] hover:bg-[#A84E10] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer transition-colors"
                >
                  {isSavingRecord ? 'Saving...' : 'Save Compliance Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: STANDALONE R2 DOCUMENT VAULT UPLOAD                            */}
      {/* ===================================================================== */}
      {isVaultUploadOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => { if (!isVaultUploading) { setVaultUploadError(null); setIsVaultUploadOpen(false); } }}
        >
          <div
            className="iocl-scroll-panel bg-white border border-[#D7E0EA] rounded-xl max-w-md w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="text-base font-bold text-[#17365D] flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#C45E15]" />
                Upload Evidence to Document Vault
              </h3>
              <button
                type="button"
                onClick={() => { setVaultUploadError(null); setIsVaultUploadOpen(false); }}
                className="text-[#64748B] hover:text-[#17365D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {vaultUploadError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{vaultUploadError}</span>
              </div>
            )}

            <form onSubmit={handleStandaloneVaultUpload} className="space-y-4">
              <div className="text-xs text-[#64748B]">
                Target Outlet:{' '}
                <span className="text-[#17365D] font-semibold">
                  {selectedOutlet?.name} ({selectedOutlet?.roCode})
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#475569] mb-1.5">
                  File (PDF, PNG, JPEG — Max 5 MB)
                </label>
                <input
                  type="file"
                  required
                  accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setVaultFile(f);
                    if (f) setVaultUploadError(validateUploadFile(f));
                    else setVaultUploadError(null);
                  }}
                  className="w-full text-xs text-[#64748B] file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-orange-50 file:text-[#B8530D] hover:file:bg-orange-100 cursor-pointer border border-[#E2E8F0] rounded-lg p-1.5 bg-[#F8FAFC]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => { setVaultUploadError(null); setIsVaultUploadOpen(false); }}
                  className="px-3.5 py-2 bg-[#F1F5F9] text-[#475569] text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!vaultFile || Boolean(vaultUploadError) || isVaultUploading}
                  className="px-4 py-2 bg-[#C45E15] hover:bg-[#A84E10] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors"
                >
                  {isVaultUploading ? 'Uploading...' : 'Upload Evidence'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: AUTHENTICATED ATTACHMENT VIEWER                                */}
      {/* ===================================================================== */}
      {previewAttachment && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4"
          onClick={() => {
            if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
            setPreviewBlobUrl(null);
            setPreviewAttachment(null);
          }}
        >
          <div
            className="iocl-scroll-panel bg-white border border-[#D7E0EA] rounded-xl max-w-4xl w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div className="flex items-center gap-2">
                {getFileIcon(previewAttachment.mimeType)}
                <div>
                  <h3 className="text-sm font-bold text-[#17365D]">{previewAttachment.name}</h3>
                  <p className="text-[11px] text-[#64748B]">
                    {previewAttachment.mimeType} • {formatBytes(previewAttachment.sizeBytes)} •
                    Served via authenticated scope-verified R2 stream
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadAttachment(previewAttachment)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
                    setPreviewBlobUrl(null);
                    setPreviewAttachment(null);
                  }}
                  className="p-1.5 text-[#64748B] hover:text-[#17365D] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg min-h-[420px] max-h-[70vh] flex items-center justify-center overflow-auto p-3">
              {isPreviewLoading ? (
                <div className="text-sm text-[#64748B]">
                  Loading authenticated attachment from Cloudflare R2...
                </div>
              ) : previewBlobUrl ? (
                previewAttachment.mimeType === 'application/pdf' ? (
                  <iframe
                    src={previewBlobUrl}
                    title={previewAttachment.name}
                    className="w-full h-[62vh] rounded border-0"
                  />
                ) : (
                  <img
                    src={previewBlobUrl}
                    alt={previewAttachment.name}
                    className="max-h-[62vh] max-w-full object-contain rounded"
                  />
                )
              ) : (
                <div className="text-sm text-[#64748B]">Preview unavailable.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-lg bg-[#17365D] px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};

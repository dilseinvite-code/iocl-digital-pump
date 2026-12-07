import './operationsModern.css';
import './dailyOperationsModern.css';
import './stockCommandCentre.css';
import React, { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../services/api';
import {
  OperationalShift,
  HistoricalReceiptImpact,
  OperationalShiftTankSnapshot,
  TankStockReading,
  FuelReceipt,
  FuelReceiptTankLine,
  ShiftStockSummary,
} from '../../shared/types';
import {
  Droplets,
  Fuel,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Calculator,
  Settings2,
  ShieldAlert,
  XCircle,
  ArrowRight,
  Link2,
  Check,
  X,
  ArrowLeft,
  ChevronRight,
  GitBranch,
  Layers,
  Lock,
  ClipboardList,
  Clock,
  Search,
} from 'lucide-react';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { resolveWorkbenchShift, toWorkbenchSelection } from '../utils/shiftWorkbench';
import { useAuth } from '../context/AuthContext';
import { stockStageOrder, tankDipCoverage, filterStockReceipts, isFinalizedReceipt, stockReconciliationLabel, type ReceiptFilter, type StockStage } from '../utils/stockWorkflow';
import { PERMISSIONS } from '../../shared/constants';
import { getLocalDateInputValue, getLocalDateTimeInputValue } from '../../shared/utils/dateUtils';
import {consumeWorkspaceSection} from '../components/layout/workspaceTaskCatalog';
import { receiptShiftStatus, receiptWorkQueue } from '../utils/receiptWorkstream';
import { outletHierarchy, scopeLabel } from '../utils/commandCentre';

export interface ReceiptLineReadiness {
  lineId: string;
  tankId: string;
  tankNumber?: number;
  productCode?: string;
  preReading: TankStockReading | null;
  postReading: TankStockReading | null;
  isLineReady: boolean;
  issues: string[];
}

export interface ReceiptCompletionReadiness {
  canComplete: boolean;
  canTransitionToVerified: boolean;
  canTransitionToDecanted: boolean;
  canCancel: boolean;
  allLinesHaveReadings: boolean;
  missingRequirements: string[];
  lineReadiness: ReceiptLineReadiness[];
}

export function evaluateReceiptCompletionReadiness(
  receipt: FuelReceipt,
  shiftTankReadings: TankStockReading[],
  candidateDecantationStartedAt?: string | null,
  candidateDecantationCompletedAt?: string | null
): ReceiptCompletionReadiness {
  const isFinalized = receipt.status === 'COMPLETED' || receipt.status === 'CANCELLED';
  const missingRequirements: string[] = [];
  const lineReadiness: ReceiptLineReadiness[] = [];

  if (isFinalized) {
    return {
      canComplete: false,
      canTransitionToVerified: false,
      canTransitionToDecanted: false,
      canCancel: false,
      allLinesHaveReadings: false,
      missingRequirements: [`Receipt is already ${receipt.status}.`],
      lineReadiness: [],
    };
  }

  const lines = receipt.lines || [];
  if (lines.length === 0) {
    missingRequirements.push('Fuel receipt has no receiving tank lines.');
  }

  for (const line of lines) {
    const lineIssues: string[] = [];
    const label = `Tank #${line.tankNumber ?? line.tankId} (${line.productCode ?? line.productId})`;

    const preReading = line.preDecantReadingId
      ? shiftTankReadings.find(r => r.id === line.preDecantReadingId) || null
      : null;
    const postReading = line.postDecantReadingId
      ? shiftTankReadings.find(r => r.id === line.postDecantReadingId) || null
      : null;

    if (!line.preDecantReadingId || !preReading) {
      lineIssues.push(`${label}: Missing PRE_RECEIPT tank dip reading.`);
    } else if (
      preReading.readingType !== 'PRE_RECEIPT' ||
      preReading.operationalShiftId !== receipt.operationalShiftId ||
      preReading.tankId !== line.tankId ||
      preReading.productId !== line.productId
    ) {
      lineIssues.push(`${label}: Linked PRE reading does not match shift, tank, or product.`);
    }

    if (!line.postDecantReadingId || !postReading) {
      lineIssues.push(`${label}: Missing POST_RECEIPT tank dip reading.`);
    } else if (
      postReading.readingType !== 'POST_RECEIPT' ||
      postReading.operationalShiftId !== receipt.operationalShiftId ||
      postReading.tankId !== line.tankId ||
      postReading.productId !== line.productId
    ) {
      lineIssues.push(`${label}: Linked POST reading does not match shift, tank, or product.`);
    }

    if (preReading && postReading) {
      if (postReading.recordedAt <= preReading.recordedAt) {
        lineIssues.push(
          `${label}: POST_RECEIPT reading timestamp must be strictly after PRE_RECEIPT reading timestamp.`
        );
      }
      const measuredMilli = postReading.netProductVolumeMilliunits - preReading.netProductVolumeMilliunits;
      if (measuredMilli < 0) {
        lineIssues.push(
          `${label}: Measured received volume cannot be negative (POST net volume is less than PRE net volume).`
        );
      }
    }

    lineReadiness.push({
      lineId: line.id,
      tankId: line.tankId,
      tankNumber: line.tankNumber,
      productCode: line.productCode,
      preReading,
      postReading,
      isLineReady: lineIssues.length === 0,
      issues: lineIssues,
    });

    missingRequirements.push(...lineIssues);
  }

  const allLinesHaveReadings = lines.length > 0 && lineReadiness.every(l => l.isLineReady);

  const effStart = candidateDecantationStartedAt || receipt.decantationStartedAt;
  const effComp = candidateDecantationCompletedAt || receipt.decantationCompletedAt;
  if (effStart && effComp && effComp < effStart) {
    missingRequirements.push(
      'Decantation completion timestamp cannot be earlier than decantation start timestamp.'
    );
  }

  if (receipt.status !== 'DECANTED') {
    missingRequirements.push(
      `Receipt status is ${receipt.status}. Advance lifecycle through ARRIVED → VERIFIED → DECANTED before completing.`
    );
  }

  return {
    canComplete: receipt.status === 'DECANTED' && missingRequirements.length === 0,
    canTransitionToVerified: receipt.status === 'ARRIVED',
    canTransitionToDecanted: receipt.status === 'VERIFIED',
    canCancel: !isFinalized,
    allLinesHaveReadings,
    missingRequirements,
    lineReadiness,
  };
}

export interface ShiftReceiptReadinessSummary {
  totalReceipts: number;
  completedCount: number;
  cancelledCount: number;
  pendingReceipts: FuelReceipt[];
  allReceiptsFinalized: boolean;
  shiftCloseBlockedByReceipts: boolean;
}

export function summarizeShiftReceiptReadiness(receipts: FuelReceipt[]): ShiftReceiptReadinessSummary {
  const completedCount = receipts.filter(r => r.status === 'COMPLETED').length;
  const cancelledCount = receipts.filter(r => r.status === 'CANCELLED').length;
  const pendingReceipts = receipts.filter(r => r.status !== 'COMPLETED' && r.status !== 'CANCELLED');
  return {
    totalReceipts: receipts.length,
    completedCount,
    cancelledCount,
    pendingReceipts,
    allReceiptsFinalized: pendingReceipts.length === 0,
    shiftCloseBlockedByReceipts: pendingReceipts.length > 0,
  };
}

export interface ReceiptDateAlignmentWarning {
  hasWarning: boolean;
  isOvernightShiftAllowance: boolean;
  invoiceDateDiffers: boolean;
  arrivalDateDiffers: boolean;
  warningMessage: string | null;
}

function parseIsoDateOnlyUtcMs(dateStr?: string | null): number | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const clean = dateStr.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Evaluates whether a candidate fuel receipt's invoiceDate or arrivalTime date
 * differs from the selected operational shift's businessDate.
 * Accounts for legitimate overnight shifts (arrival on businessDate + 1 day)
 * and prior-day terminal dispatches (invoice on businessDate - 1 day)
 * without rejecting them.
 */
export function evaluateReceiptBusinessDateAlignment(
  businessDate?: string | null,
  invoiceDate?: string | null,
  arrivalTime?: string | null
): ReceiptDateAlignmentWarning {
  const shiftMs = parseIsoDateOnlyUtcMs(businessDate);
  if (shiftMs === null || !businessDate) {
    return {
      hasWarning: false,
      isOvernightShiftAllowance: false,
      invoiceDateDiffers: false,
      arrivalDateDiffers: false,
      warningMessage: null,
    };
  }

  const cleanShiftDate = businessDate.trim().slice(0, 10);
  const cleanInvDate = invoiceDate ? invoiceDate.trim().slice(0, 10) : '';
  const cleanArrDate = arrivalTime ? arrivalTime.trim().slice(0, 10) : '';

  const invMs = parseIsoDateOnlyUtcMs(cleanInvDate);
  const arrMs = parseIsoDateOnlyUtcMs(cleanArrDate);

  const invoiceDateDiffers = Boolean(cleanInvDate && invMs !== null && cleanInvDate !== cleanShiftDate);
  const arrivalDateDiffers = Boolean(cleanArrDate && arrMs !== null && cleanArrDate !== cleanShiftDate);

  if (!invoiceDateDiffers && !arrivalDateDiffers) {
    return {
      hasWarning: false,
      isOvernightShiftAllowance: false,
      invoiceDateDiffers: false,
      arrivalDateDiffers: false,
      warningMessage: null,
    };
  }

  const DAY_MS = 86_400_000;
  const invDayDiff = invMs !== null ? Math.round((invMs - shiftMs) / DAY_MS) : 0;
  const arrDayDiff = arrMs !== null ? Math.round((arrMs - shiftMs) / DAY_MS) : 0;

  // Overnight shift arrival (arrival on businessDate + 1 day) or prior-day terminal invoice (businessDate - 1 day)
  const isOvernightShiftAllowance =
    (invDayDiff === 0 || invDayDiff === -1) &&
    (arrDayDiff === 0 || arrDayDiff === 1) &&
    (invMs === null || arrMs === null || invMs <= arrMs);

  if (isOvernightShiftAllowance) {
    return {
      hasWarning: true,
      isOvernightShiftAllowance: true,
      invoiceDateDiffers,
      arrivalDateDiffers,
      warningMessage: `Date Notice: Invoice date (${cleanInvDate || '—'}) or arrival date (${
        cleanArrDate || '—'
      }) differs from selected shift business date (${cleanShiftDate}). Overnight shift deliveries and prior-day terminal dispatches are permitted — please confirm this receipt belongs to shift ${cleanShiftDate}.`,
    };
  }

  return {
    hasWarning: true,
    isOvernightShiftAllowance: false,
    invoiceDateDiffers,
    arrivalDateDiffers,
    warningMessage: `Date Mismatch Warning: Receipt invoice date (${cleanInvDate || '—'}) or arrival date (${
      cleanArrDate || '—'
    }) differs from selected shift business date (${cleanShiftDate}). Please verify the dates or selected shift (legitimate overnight shifts remain allowed).`,
  };
}

/**
 * Formats backend fuel receipt errors into safe, specific user-facing messages
 * without exposing raw SQL or internal database details.
 */
export function formatFuelReceiptErrorMessage(error: any, fallback = 'Failed to create fuel receipt'): string {
  if (!error) return fallback;
  const rawMessage =
    typeof error === 'string'
      ? error.trim()
      : typeof error.message === 'string'
      ? error.message.trim()
      : typeof error.error?.message === 'string'
      ? error.error.message.trim()
      : '';

  if (!rawMessage) return fallback;

  const lower = rawMessage.toLowerCase();
  if (lower.includes('sqlite') || lower.includes('syntax error') || lower.includes('pragma')) {
    return 'Failed to record fuel receipt due to a database error. Please verify the receipt details and try again.';
  }

  return rawMessage;
}

interface LineDipFormState {
  preSource: 'MANUAL' | 'ATG';
  preProductDipMm: string;
  preWaterDipMm: string;
  existingPreReadingId: string;
  postSource: 'MANUAL' | 'ATG';
  postProductDipMm: string;
  postWaterDipMm: string;
  existingPostReadingId: string;
  density: string;
  invoiceDensity: string;
  temperature: string;
}

export const StockOperationsPage: React.FC<{receiptOnly?:boolean}> = ({receiptOnly=false}) => {
  const { activeOutletId, accessibleOutlets: outlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;
  const {selection, remember, navigate} = useShiftWorkbench();
  const {hasPermission,userCtx} = useAuth();
  const initialSelection = useRef(selection);
  const selectedRef = useRef('');
  const mounted = useRef(true);
  const listRequest = useRef(0);
  const dataRequest = useRef(0);
  const [shiftListLoading,setShiftListLoading] = useState(true);
  const [readyShiftId,setReadyShiftId] = useState('');
  const [shifts, setShifts] = useState<OperationalShift[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<StockStage>('RECEIPTS');
  useEffect(()=>{
    if(receiptOnly){setActiveTab('RECEIPTS');consumeWorkspaceSection('fuel-receipts',['RECEIPTS']);return;}
    const allowed=['OPENING','RECEIPTS','CLOSING','RECONCILIATION'] as const;
    const pick=(section:string|null)=>{
      if(section&&allowed.includes(section as typeof allowed[number]))setActiveTab(section as StockStage);
    };
    pick(consumeWorkspaceSection('stock-ops',allowed));
    const handle=(event:Event)=>{
      const detail=(event as CustomEvent<{tab:string;section:string}>).detail;
      if(detail?.tab==='stock-ops')pick(detail.section);
    };
    window.addEventListener('iocl:workspace-task',handle);
    return ()=>window.removeEventListener('iocl:workspace-task',handle);
  },[receiptOnly]);
  const [receiptFilter,setReceiptFilter]=useState<ReceiptFilter>('PENDING');
  const [receiptSearch,setReceiptSearch]=useState('');
  const [showDipForm,setShowDipForm]=useState(false);
  const [reconciliationAvailable,setReconciliationAvailable]=useState(false);

  const [tankSnapshots, setTankSnapshots] = useState<OperationalShiftTankSnapshot[]>([]);
  const [tankReadings, setTankReadings] = useState<TankStockReading[]>([]);
  const [receipts, setReceipts] = useState<FuelReceipt[]>([]);
  const [reconciliation, setReconciliation] = useState<ShiftStockSummary | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dipSubmitting, setDipSubmitting] = useState(false);
  const [receiptSubmitting, setReceiptSubmitting] = useState(false);
  const [receiptApprovalBusy,setReceiptApprovalBusy]=useState(false);
  const [historyDate,setHistoryDate]=useState(getLocalDateInputValue());
  const [historyBusy,setHistoryBusy]=useState(false);
  const [historyReason,setHistoryReason]=useState('');
  const [historyImpact,setHistoryImpact]=useState<HistoricalReceiptImpact|null>(null);
  const globalAdmin=!!userCtx?.isGlobalScope&&!!userCtx.roles.includes('ADMIN');

  const [actualDipTimes,setActualDipTimes]=useState<Record<string,string>>({});
  const [additionalLines,setAdditionalLines]=useState<Array<{tankId:string;productId:string;invoiceQuantity:string;density:string|null;invoiceDensity:string|null;temperature:string|null}>>([]);
  const [computeSubmitting, setComputeSubmitting] = useState(false);

  // Tank Stock Entry Form State
  const [dipForm, setDipForm] = useState<{
    tankId: string;
    readingType: 'OPENING' | 'CLOSING' | 'PRE_RECEIPT' | 'POST_RECEIPT' | 'ADHOC';
    source: 'MANUAL' | 'ATG';
    productDipMm: string;
    waterDipMm: string;
  }>({
    tankId: '',
    readingType: 'OPENING',
    source: 'MANUAL',
    productDipMm: '',
    waterDipMm: '0.000',
  });

  // Fuel Receipt Creation Modal State
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptModalError, setReceiptModalError] = useState<string | null>(null);
  const [receiptForm, setReceiptForm] = useState({
    ttNumber: '',
    invoiceNumber: '',
    invoiceDate: getLocalDateInputValue(),
    arrivalTime: getLocalDateTimeInputValue(),
    sealVerified: true,
    sealExceptionReason: '',
    lineTankId: '',
    invoiceQuantity: '',
    density: '',
    invoiceDensity: '',
    temperature: '',
  });

  // Manage Fuel Receipt Modal State
  const [managingReceiptId, setManagingReceiptId] = useState<string | null>(null);
  const [manageModalError, setManageModalError] = useState<string | null>(null);
  const [manageModalSuccess, setManageModalSuccess] = useState<string | null>(null);
  const [manageActionBusy, setManageActionBusy] = useState(false);

  // Verification / Timestamps / Cancellation fields inside Manage Modal
  const [sealVerifiedInput, setSealVerifiedInput] = useState<boolean>(true);
  const [sealExceptionInput, setSealExceptionInput] = useState<string>('');
  const [decantStartInput, setDecantStartInput] = useState<string>('');
  const [decantCompleteInput, setDecantCompleteInput] = useState<string>('');
  const [showCancelSection, setShowCancelSection] = useState<boolean>(false);
  const [cancellationReasonInput, setCancellationReasonInput] = useState<string>('');
  const [lineForms, setLineForms] = useState<Record<string, LineDipFormState>>({});

  const chooseShift = (shift: OperationalShift | null) => {
    const id = shift?.id || '';
    if (shift && shift.outletId !== selectedOutletId) return;
    if (selectedRef.current !== id) {
      selectedRef.current = id; dataRequest.current++;
      setReadyShiftId(''); setLoading(false); setHistoryImpact(null);setHistoryReason('');
      setTankSnapshots([]); setTankReadings([]); setReceipts([]); setReconciliation(null);
      setReconciliationAvailable(false); setReceiptFilter('PENDING'); setReceiptSearch(''); setShowDipForm(false);
      setShowReceiptModal(false); setManagingReceiptId(null); setSuccessMsg(null);
      setDipForm({tankId:'',readingType:'OPENING',source:'MANUAL',productDipMm:'',waterDipMm:'0.000'});
    }
    setSelectedShiftId(id);
    if(shift) {initialSelection.current=toWorkbenchSelection(shift);remember(toWorkbenchSelection(shift));}
  };
  useEffect(() => {
    mounted.current = true;
    if (selectedOutletId) loadShifts(selectedOutletId);
    return () => { mounted.current=false; listRequest.current++; dataRequest.current++; };
  }, [selectedOutletId]);

  useEffect(() => {
    if (selectedShiftId) loadShiftData(selectedShiftId);
  }, [selectedShiftId]);

  const loadShifts = async (outletId: string, preserveShiftId?: string, searchDate?: string) => {
    if (!mounted.current || outletId !== selectedOutletId) return;
    const request = ++listRequest.current;
    setShiftListLoading(true);
    try {
      const include=preserveShiftId||selectedRef.current||initialSelection.current?.shiftId;
      const params=new URLSearchParams();if(include)params.set('includeShiftId',include);if(searchDate)params.set('businessDate',searchDate);
      const res = await apiFetch<OperationalShift[]>(`/api/v1/outlets/${outletId}/shifts${params.size?'?'+params.toString():''}`, {cache:'no-store'});
      if (!mounted.current || request !== listRequest.current) return;
      if (!res.success || !res.data) {
        setErrorMsg(res.error?.message || 'Could not verify shifts.'); chooseShift(null); setShifts([]); return;
      }
      const available = res.data.filter(s=>s.outletId===outletId);
      setShifts(available);
      setErrorMsg(null);
      const preferredId = preserveShiftId || selectedRef.current;
      const preferred = preferredId ? available.find(s=>s.id===preferredId) : undefined;
      const matches=searchDate?available.filter(s=>s.businessDate===searchDate):[];
      const chosen = searchDate?(matches.length===1?matches[0]:null):preferredId ? preferred || null : resolveWorkbenchShift(available,outletId,initialSelection.current);
      if(searchDate&&!chosen)setErrorMsg(matches.length?'Multiple shifts on this date. Choose the receiving shift in the selector.':'No recorded shift on selected date.');
      else if (!chosen && (preferredId || initialSelection.current?.shiftId)) {
        setErrorMsg('Selected shift is unavailable for this outlet and date. Choose a shift explicitly.');
      }
      chooseShift(chosen);
      if(!chosen && !initialSelection.current?.shiftId)initialSelection.current=null;
    } finally {
      if(mounted.current && request===listRequest.current)setShiftListLoading(false);
    }
  };

  const loadShiftData = async (shiftId: string) => {
    if(!mounted.current || selectedRef.current!==shiftId) return {readings:[],receipts:[]};
    const request=++dataRequest.current;
    setLoading(true);
    setHistoryImpact(null);
    setErrorMsg(null);
    const [snapsRes, readingsRes, receiptsRes, reconRes] = await Promise.all([
      apiFetch<OperationalShiftTankSnapshot[]>(`/api/v1/shifts/${shiftId}/tank-snapshots`),
      apiFetch<TankStockReading[]>(`/api/v1/shifts/${shiftId}/tank-readings`),
      apiFetch<FuelReceipt[]>(`/api/v1/shifts/${shiftId}/fuel-receipts`),
      apiFetch<ShiftStockSummary>(`/api/v1/shifts/${shiftId}/stock-reconciliation`),
    ]);
    const readings=readingsRes.data || [];
    const received=receiptsRes.data || [];
    if (mounted.current && request===dataRequest.current && selectedRef.current===shiftId) {
      setTankSnapshots(snapsRes.success && snapsRes.data ? snapsRes.data : []);
      setTankReadings(readingsRes.success ? readings : []);
      setReceipts(receiptsRes.success ? received : []);
      const validReconciliation=!!reconRes.success && !!reconRes.data && reconRes.data.operationalShiftId===shiftId && reconRes.data.outletId===selectedOutletId;
      setReconciliation(validReconciliation ? reconRes.data : null);
      setReconciliationAvailable(validReconciliation);
      const scoped = (rows: {operationalShiftId:string;outletId:string}[]) => rows.every(r=>r.operationalShiftId===shiftId && r.outletId===selectedOutletId);
      const verified=snapsRes.success && readingsRes.success && receiptsRes.success && !!snapsRes.data && !!readingsRes.data && !!receiptsRes.data && scoped(snapsRes.data) && scoped(readings) && scoped(received);
      setReadyShiftId(verified?shiftId:'');
      if(!verified)setErrorMsg('Could not load all saved shift records. Refresh before entering data.');
      setLoading(false);
    }
    return {readings,receipts:received};
  };

  const initializeLineForms = (rcpt: FuelReceipt) => {
    const nextForms: Record<string, LineDipFormState> = {};
    for (const line of rcpt.lines || []) {
      nextForms[line.id] = {
        preSource: 'MANUAL',
        preProductDipMm: '',
        preWaterDipMm: '0.000',
        existingPreReadingId: line.preDecantReadingId || '',
        postSource: 'MANUAL',
        postProductDipMm: '',
        postWaterDipMm: '0.000',
        existingPostReadingId: line.postDecantReadingId || '',
        density: line.densityStr || '',
        invoiceDensity: line.invoiceDensityStr || '',
        temperature: line.temperatureStr || '',
      };
    }
    setLineForms(nextForms);
  };

  const openManageReceiptModal = (rcpt: FuelReceipt, openInCancelMode = false) => {
    setManagingReceiptId(rcpt.id);
    setManageModalError(null);
    setManageModalSuccess(null);
    setSealVerifiedInput(rcpt.sealVerified ?? true);
    setSealExceptionInput(rcpt.sealExceptionReason || '');
    setDecantStartInput('');
    setDecantCompleteInput('');
    setShowCancelSection(openInCancelMode);
    setCancellationReasonInput('');
    initializeLineForms(rcpt);
  };

  const closeManageReceiptModal = () => {
    setManagingReceiptId(null);
    setManageModalError(null);
    setManageModalSuccess(null);
    setShowCancelSection(false);
    setCancellationReasonInput('');
  };

  const updateLineFormField = (lineId: string, patch: Partial<LineDipFormState>) => {
    setLineForms(prev => {
      const current = prev[lineId] || {
        preSource: 'MANUAL',
        preProductDipMm: '',
        preWaterDipMm: '0.000',
        existingPreReadingId: '',
        postSource: 'MANUAL',
        postProductDipMm: '',
        postWaterDipMm: '0.000',
        existingPostReadingId: '',
        density: '',
        invoiceDensity: '',
        temperature: '',
      };
      return {
        ...prev,
        [lineId]: { ...current, ...patch },
      };
    });
  };

  const handleRecordAndLinkDecantDip = async (
    rcpt: FuelReceipt,
    line: FuelReceiptTankLine,
    readingType: 'PRE_RECEIPT' | 'POST_RECEIPT'
  ) => {
    if (!selectedShiftId || manageActionBusy || !receiptWritable(currentShift)) return;
    const lf = lineForms[line.id];
    if (!lf) return;

    const productDipMm = readingType === 'PRE_RECEIPT' ? lf.preProductDipMm.trim() : lf.postProductDipMm.trim();
    const waterDipMm =
      (readingType === 'PRE_RECEIPT' ? lf.preWaterDipMm.trim() : lf.postWaterDipMm.trim()) || '0.000';
    const source = readingType === 'PRE_RECEIPT' ? lf.preSource : lf.postSource;

    if (!productDipMm) {
      setManageModalError(`Please enter actual ${readingType} product dip (mm) for Tank #${line.tankNumber}.`);
      return;
    }

    const actual=actualDipTimes[line.id+'-'+readingType];
    if(deferredReceiptPending && !actual){setManageModalError('Enter the actual physical dip date and time in the receiving shift.');return;}
    setManageActionBusy(true);
    setManageModalError(null);
    setManageModalSuccess(null);

    try {
      const dipRes = await apiFetch<TankStockReading>(`/api/v1/shifts/${selectedShiftId}/tank-readings`, {
        method: 'POST',
        body: JSON.stringify({
          tankId: line.tankId,
          readingType,
          source,
          productDipMm,
          waterDipMm,
          ...(deferredReceiptPending&&actual?{recordedAt:new Date(actual).toISOString()}:{}),
          notes: `${readingType} dip for TT ${rcpt.ttNumber} / Inv ${rcpt.invoiceNumber}`,
        }),
      });

      if (!dipRes.success || !dipRes.data) {
        setManageModalError(dipRes.error?.message || `Failed to record ${readingType} tank reading.`);
        return;
      }

      const newReadingId = dipRes.data.id;
      const linkPayload =
        readingType === 'PRE_RECEIPT'
          ? { preDecantReadingId: newReadingId }
          : { postDecantReadingId: newReadingId };

      const linkRes = await apiFetch<FuelReceiptTankLine>(`/api/v1/fuel-receipt-lines/${line.id}`, {
        method: 'PATCH',
        body: JSON.stringify(linkPayload),
      });

      if (!linkRes.success) {
        setManageModalError(
          linkRes.error?.message ||
            `Recorded ${readingType} reading (${newReadingId}), but failed to link it to receipt line.`
        );
        await loadShiftData(selectedShiftId);
        return;
      }

      const refreshed = await loadShiftData(selectedShiftId);
      const updatedReceipt = refreshed.receipts.find(r => r.id === rcpt.id);
      if (updatedReceipt) {
        initializeLineForms(updatedReceipt);
      }
      setManageModalSuccess(
        `Recorded and linked ${readingType} reading (${dipRes.data.netProductVolumeStr} L net) for Tank #${line.tankNumber}.`
      );
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleLinkExistingReading = async (
    rcpt: FuelReceipt,
    line: FuelReceiptTankLine,
    readingType: 'PRE_RECEIPT' | 'POST_RECEIPT',
    readingId: string
  ) => {
    if (!selectedShiftId || !readingId || manageActionBusy) return;

    setManageActionBusy(true);
    setManageModalError(null);
    setManageModalSuccess(null);

    try {
      const payload =
        readingType === 'PRE_RECEIPT'
          ? { preDecantReadingId: readingId }
          : { postDecantReadingId: readingId };

      const res = await apiFetch<FuelReceiptTankLine>(`/api/v1/fuel-receipt-lines/${line.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      if (!res.success) {
        setManageModalError(res.error?.message || `Failed to link ${readingType} reading to receipt line.`);
        return;
      }

      const refreshed = await loadShiftData(selectedShiftId);
      const updatedReceipt = refreshed.receipts.find(r => r.id === rcpt.id);
      if (updatedReceipt) {
        initializeLineForms(updatedReceipt);
      }
      setManageModalSuccess(`Linked existing ${readingType} reading to Tank #${line.tankNumber}.`);
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleSaveLineQuality = async (rcpt: FuelReceipt, line: FuelReceiptTankLine) => {
    if (!selectedShiftId || manageActionBusy) return;
    const lf = lineForms[line.id];
    if (!lf) return;

    setManageActionBusy(true);
    setManageModalError(null);
    setManageModalSuccess(null);

    try {
      const res = await apiFetch<FuelReceiptTankLine>(`/api/v1/fuel-receipt-lines/${line.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          density: lf.density.trim() ? lf.density.trim() : null,
          invoiceDensity: lf.invoiceDensity.trim() ? lf.invoiceDensity.trim() : null,
          temperature: lf.temperature.trim() ? lf.temperature.trim() : null,
        }),
      });

      if (!res.success) {
        setManageModalError(res.error?.message || 'Failed to update line quality parameters.');
        return;
      }

      const refreshed = await loadShiftData(selectedShiftId);
      const updatedReceipt = refreshed.receipts.find(r => r.id === rcpt.id);
      if (updatedReceipt) {
        initializeLineForms(updatedReceipt);
      }
      setManageModalSuccess(`Updated density and temperature parameters for Tank #${line.tankNumber}.`);
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleTransitionReceiptStatus = async (
    rcpt: FuelReceipt,
    targetStatus: 'VERIFIED' | 'DECANTED' | 'COMPLETED' | 'CANCELLED'
  ) => {
    if (!selectedShiftId || manageActionBusy) return;

    if (targetStatus === 'VERIFIED' && !sealVerifiedInput && !sealExceptionInput.trim()) {
      setManageModalError('A seal exception reason is required when tanker seal is marked as not verified.');
      return;
    }

    if (targetStatus === 'CANCELLED') {
      if (cancellationReasonInput.trim().length < 3) {
        setManageModalError('An authorised cancellation audit reason (minimum 3 characters) is required.');
        return;
      }
    }

    if (targetStatus === 'COMPLETED') {
      const readiness = evaluateReceiptCompletionReadiness(
        rcpt,
        tankReadings,
        decantStartInput ? new Date(decantStartInput).toISOString() : rcpt.decantationStartedAt,
        decantCompleteInput ? new Date(decantCompleteInput).toISOString() : null
      );
      if (!readiness.canComplete) {
        setManageModalError(
          `Cannot complete fuel receipt: ${readiness.missingRequirements.join(' ')}`
        );
        return;
      }
    }

    setManageActionBusy(true);
    setManageModalError(null);
    setManageModalSuccess(null);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const payload: Record<string, unknown> = {
        status: targetStatus,
      };

      if (targetStatus === 'VERIFIED') {
        payload.sealVerified = sealVerifiedInput;
        payload.sealExceptionReason = sealVerifiedInput ? null : sealExceptionInput.trim();
      } else if (targetStatus === 'DECANTED') {
        if (decantStartInput.trim()) {
          payload.decantationStartedAt = new Date(decantStartInput).toISOString();
        }
      } else if (targetStatus === 'COMPLETED') {
        if (decantStartInput.trim()) {
          payload.decantationStartedAt = new Date(decantStartInput).toISOString();
        }
        if (decantCompleteInput.trim()) {
          payload.decantationCompletedAt = new Date(decantCompleteInput).toISOString();
        }
      } else if (targetStatus === 'CANCELLED') {
        const trimmedReason = cancellationReasonInput.trim();
        payload.cancellationReason = trimmedReason;
        payload.sealExceptionReason = `CANCELLED: ${trimmedReason}`;
      }

      const res = await apiFetch<FuelReceipt>(`/api/v1/fuel-receipts/${rcpt.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      if (!res.success || !res.data) {
        setManageModalError(res.error?.message || `Failed to transition receipt to ${targetStatus}.`);
        return;
      }

      const refreshed = await loadShiftData(selectedShiftId);
      if (selectedOutletId) {
        await loadShifts(selectedOutletId, selectedShiftId);
      }

      const readinessAfter = summarizeShiftReceiptReadiness(refreshed.receipts);
      const statusNotice = `Receipt TT ${rcpt.ttNumber} (Inv ${rcpt.invoiceNumber}) transitioned to ${targetStatus}.`;

      if (targetStatus === 'COMPLETED' || targetStatus === 'CANCELLED') {
        const suffix = readinessAfter.allReceiptsFinalized
          ? ' All fuel receipts for this shift are now finalised. Review and approve the receipt workstream (or compute stock reconciliation if daily readings are still open).'
          : '';
        setSuccessMsg(`${statusNotice}${suffix}`);
        setManageModalSuccess(`${statusNotice}${suffix}`);
        setShowCancelSection(false);
      } else {
        setManageModalSuccess(statusNotice);
      }
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleRecordDip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedShiftId || !dipForm.tankId || !dipForm.productDipMm || dipSubmitting || loading || currentShift?.status !== 'OPEN' || !hasPermission(PERMISSIONS.TANK_STOCK_WRITE)) return;

    setDipSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/tank-readings`, {
        method: 'POST',
        body: JSON.stringify({
          tankId: dipForm.tankId,
          readingType: activeTab === 'OPENING' ? 'OPENING' : activeTab === 'CLOSING' ? 'CLOSING' : dipForm.readingType,
          source: dipForm.source,
          productDipMm: dipForm.productDipMm,
          waterDipMm: dipForm.waterDipMm || '0.000',
        }),
      });

      if (res.success) {
        setSuccessMsg(`Recorded ${activeTab} stock dip successfully.`);
        setShowDipForm(false);
        setDipForm({ tankId: '', readingType: 'OPENING', source: 'MANUAL', productDipMm: '', waterDipMm: '0.000' });
        await loadShiftData(selectedShiftId);
      } else {
        setErrorMsg(res.error?.message || 'Failed to record tank reading');
      }
    } finally {
      setDipSubmitting(false);
    }
  };

  const openCreateReceiptModal = () => {
    setReceiptModalError(null);
    setErrorMsg(null);
    const activeShift = shifts.find(s => s.id === selectedShiftId);
    if (!receiptForm.ttNumber && !receiptForm.invoiceNumber && activeShift?.businessDate) {
      setReceiptForm(prev => ({
        ...prev,
        invoiceDate: activeShift.businessDate,
        ...(activeShift.status==='CLOSED'?{arrivalTime:''}:{}),
      }));
    }
    setAdditionalLines([]);
    setShowReceiptModal(true);
  };

  const handleCreateReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedShiftId || (!receiptForm.lineTankId && !additionalLines.length) || receiptSubmitting || loading || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)) return;

    const tank = tankSnapshots.find(t => t.tankId === receiptForm.lineTankId);
    if (!tank && !additionalLines.length) return;
    const selectedLine=tank?{tankId:tank.tankId,productId:tank.productId,invoiceQuantity:receiptForm.invoiceQuantity,density:receiptForm.density||null,invoiceDensity:receiptForm.invoiceDensity||null,temperature:receiptForm.temperature||null}:null;
    const lines=[...additionalLines,...(selectedLine?[selectedLine]:[])];
    if(new Set(lines.map(l=>l.tankId)).size!==lines.length){setReceiptModalError('Select each receiving tank only once per invoice.');return;}
    if(lines.some(l=>!l.invoiceQuantity)){setReceiptModalError('Enter invoice quantity for all receiving tanks.');return;}
    setReceiptSubmitting(true);
    setReceiptModalError(null);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      // 1. Refresh actual shift status from backend before submitting (do not rely on stale cached shift data)
      const shiftCheckRes = await apiFetch<OperationalShift>(`/api/v1/shifts/${selectedShiftId}`);
      if (shiftCheckRes.success && shiftCheckRes.data) {
        const latestShift = shiftCheckRes.data;
        setShifts(prev => prev.map(s => (s.id === latestShift.id ? latestShift : s)));

        if (!receiptWritable(latestShift)) {
          const closedErrMsg = `Operational shift ${latestShift.businessDate} is ${latestShift.status}. Recording fuel receipts on a closed shift is prohibited.`;
          setReceiptModalError(closedErrMsg);
          setErrorMsg(closedErrMsg);
          if (selectedOutletId) {
            await loadShifts(selectedOutletId, selectedShiftId);
          }
          await loadShiftData(selectedShiftId);
          return;
        }
      } else if (!shiftCheckRes.success && shiftCheckRes.error?.code === 'NOT_FOUND') {
        const notFoundMsg = formatFuelReceiptErrorMessage(shiftCheckRes.error, 'Operational shift not found.');
        setReceiptModalError(notFoundMsg);
        setErrorMsg(notFoundMsg);
        if (selectedOutletId) {
          await loadShifts(selectedOutletId);
        }
        return;
      }

      // 2. Submit new fuel receipt to the verified OPEN shift
      const res = await apiFetch<FuelReceipt>(`/api/v1/shifts/${selectedShiftId}/fuel-receipts`, {
        method: 'POST',
        body: JSON.stringify({
          ttNumber: receiptForm.ttNumber.trim(),
          invoiceNumber: receiptForm.invoiceNumber.trim(),
          invoiceDate: receiptForm.invoiceDate,
          arrivalAt: new Date(receiptForm.arrivalTime).toISOString(),
          sealVerified: receiptForm.sealVerified,
          sealExceptionReason: receiptForm.sealVerified ? null : receiptForm.sealExceptionReason.trim(),
          lines,
        }),
      });

      if (res.success) {
        setReceiptModalError(null);
        setSuccessMsg('Fuel receipt created successfully');
        setShowReceiptModal(false);
        setAdditionalLines([]);
        const activeShift = shifts.find(s => s.id === selectedShiftId);
        setReceiptForm({
          ttNumber: '',
          invoiceNumber: '',
          invoiceDate: activeShift?.businessDate || getLocalDateInputValue(),
          arrivalTime: getLocalDateTimeInputValue(),
          sealVerified: true,
          sealExceptionReason: '',
          lineTankId: '',
          invoiceQuantity: '',
          density: '',
          invoiceDensity: '',
          temperature: '',
        });
        await loadShiftData(selectedShiftId);
        if (selectedOutletId) {
          await loadShifts(selectedOutletId, selectedShiftId);
        }
      } else {
        // Show the actual safe backend error, refresh shift list & shift data, and do NOT clear the form or claim success
        const safeErr = formatFuelReceiptErrorMessage(res.error, 'Failed to create fuel receipt');
        setReceiptModalError(safeErr);
        setErrorMsg(safeErr);
        if (selectedOutletId) {
          await loadShifts(selectedOutletId, selectedShiftId);
        }
        await loadShiftData(selectedShiftId);
      }
    } finally {
      setReceiptSubmitting(false);
    }
  };

  const handleComputeReconciliation = async () => {
    if (!selectedShiftId || computeSubmitting || loading || currentShift?.status !== 'OPEN' || !hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ)) return;
    setComputeSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/stock-reconciliation/compute`, {
        method: 'POST',
      });

      if (res.success) {
        setSuccessMsg('Reconciliation computed and saved.');
        await loadShiftData(selectedShiftId);
        if (selectedOutletId) {
          await loadShifts(selectedOutletId, selectedShiftId);
        }
      } else {
        setErrorMsg(res.error?.message || 'Reconciliation compute failed');
      }
    } finally {
      setComputeSubmitting(false);
    }
  };

  const currentShift = readyShiftId === selectedShiftId ? shifts.find(s => s.id === selectedShiftId) : undefined;
  const receiptWritable = (shift:OperationalShift|undefined) => shift?.status==='OPEN'||(shift?.status==='CLOSED'&&shift.deferredReceiptStatus==='PENDING');
  const deferredReceiptPending=currentShift?.deferredReceiptStatus==='PENDING';
  const approveReceiptWork=async()=>{
    if(!currentShift||currentShift.historicalReceiptCorrection?.status==='PENDING'||!deferredReceiptPending||receiptApprovalBusy||!hasPermission(PERMISSIONS.SHIFTS_CLOSE)) return;
    if(!window.confirm(receipts.length?'Confirm all deliveries and dips have been verified. This permanently locks receipt entries and saves final stock reconciliation.':'Confirm NO fuel delivery occurred in this shift. This locks receipt entries and saves final stock reconciliation.')) return;
    setReceiptApprovalBusy(true);setErrorMsg(null);
    let failure:string|null=null;
    try {
      const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/finalize-receipts',{method:'POST',body:JSON.stringify({confirm:true})});
      if(!res.success)failure=res.error?.message||'Receipt approval failed.';
      else setSuccessMsg('Receipt work approved. Final stock reconciliation saved.');
    } catch {failure='Approval outcome uncertain. Refresh and verify before retrying.';}
    finally {
      await loadShifts(selectedOutletId,currentShift.id);
      await loadShiftData(currentShift.id);
      if(failure)setErrorMsg(failure);
      setReceiptApprovalBusy(false);
    }
  };
  const history=currentShift?.historicalReceiptCorrection;
  const canAuthorize=globalAdmin&&currentShift?.status==='CLOSED'&&currentShift.historicalReceiptCorrectionAvailable&&currentShift.deferredReceiptStatus!=='PENDING'&&currentShift.deferredReceiptStatus!=='REVIEW_REQUIRED';
  const canApproveHistory=hasPermission(PERMISSIONS.SHIFTS_CLOSE)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)&&hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ);
  const authorizeHistory=async()=>{
    if(!currentShift||!canAuthorize||historyReason.trim().length<10||historyBusy)return;
    if(!window.confirm('Authorize receipt-only correction for '+(selectedOutlet?.name||selectedOutletId)+' · '+currentShift.businessDate+'? Daily readings and finalized finance remain locked.'))return;
    setHistoryBusy(true);setErrorMsg(null);setHistoryImpact(null);
    let failure:string|null=null;
    try{
      const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/authorize-historical-receipts',{method:'POST',body:JSON.stringify({confirm:true,outletId:selectedOutletId,businessDate:currentShift.businessDate,reason:historyReason.trim()})});
      if(!res.success)failure=res.error?.message||'Authorization not confirmed.';
      else{setHistoryReason('');setSuccessMsg('Historical receipt correction authorized. Enter actual missing deliveries only.');}
    }catch{failure='Authorization outcome uncertain. Refresh before retrying.';}
    finally{await loadShifts(selectedOutletId,currentShift.id);await loadShiftData(currentShift.id);if(failure)setErrorMsg(failure);setHistoryBusy(false);}
  };
  const previewHistory=async()=>{
    if(!currentShift||!history||historyBusy)return;
    setHistoryBusy(true);setHistoryImpact(null);setErrorMsg(null);
    try{
      const res=await apiFetch<HistoricalReceiptImpact>('/api/v1/shifts/'+currentShift.id+'/historical-receipts/impact',{cache:'no-store'});
      if(!res.success||!res.data)setErrorMsg(res.error?.message||'Impact unavailable.');
      else if(selectedRef.current===currentShift.id)setHistoryImpact(res.data);
    }catch{setErrorMsg('Impact could not be verified. Refresh and retry.');}
    finally{setHistoryBusy(false);}
  };
  const approveHistory=async()=>{
    if(!currentShift||history?.status!=='PENDING'||!historyImpact||!canApproveHistory||historyBusy)return;
    if(!window.confirm('I reviewed the revised stock and all subsequent opening/closing discrepancies. Approve only this shift’s receipt correction; later readings and finance remain unchanged?'))return;
    setHistoryBusy(true);setErrorMsg(null);
    let failure:string|null=null;
    try{
      const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/historical-receipts/approve',{method:'POST',body:JSON.stringify({confirm:true,reviewToken:historyImpact.reviewToken})});
      if(!res.success)failure=res.error?.message||'Approval not confirmed.';
      else setSuccessMsg('Historical receipt correction approved. Revised stock saved; subsequent records remain unchanged.');
    }catch{failure='Approval outcome uncertain. Refresh and verify before retrying.';}
    finally{await loadShifts(selectedOutletId,currentShift.id);await loadShiftData(currentShift.id);if(failure)setErrorMsg(failure);setHistoryBusy(false);}
  };
  const litres=(n:number|null)=>n===null?'Missing':(n/1000).toLocaleString('en-IN',{maximumFractionDigits:3})+' L';
  const workflowBusy = historyBusy || receiptApprovalBusy || loading || shiftListLoading || dipSubmitting || receiptSubmitting || computeSubmitting || manageActionBusy || showReceiptModal || !!managingReceiptId;
  const goBackToShift = () => {
    if(workflowBusy || !currentShift) return;
    if(dipForm.productDipMm && !window.confirm('Leave the unsaved dip entry?')) return;
    remember(toWorkbenchSelection(currentShift)); navigate('daily-ops');
  };
  const shiftReceiptSummary = summarizeShiftReceiptReadiness(receipts);
  const openingCoverage=tankDipCoverage(tankSnapshots,tankReadings,'OPENING');
  const closingCoverage=tankDipCoverage(tankSnapshots,tankReadings,'CLOSING');
  const visibleReceipts=filterStockReceipts(receipts,receiptFilter,receiptSearch);
  const stageIndex=stockStageOrder.indexOf(activeTab);
  const stageLabels:Record<StockStage,string>={OPENING:'Opening Stock',RECEIPTS:'Fuel Receipts',CLOSING:'Closing Stock',RECONCILIATION:'Reconciliation'};
  const changeStage=(next:StockStage)=>{
    if(workflowBusy)return;
    if(next!==activeTab){
      if(dipForm.productDipMm && !window.confirm('Discard the unsaved tank reading before switching tasks?'))return;
      setDipForm({tankId:'',readingType:'OPENING',source:'MANUAL',productDipMm:'',waterDipMm:'0.000'});
      setShowDipForm(false); setActiveTab(next);
    }
  };
  const startDip=(tankId='')=>{setDipForm({tankId,readingType:activeTab==='CLOSING'?'CLOSING':'OPENING',source:'MANUAL',productDipMm:'',waterDipMm:'0.000'});setShowDipForm(true);};
  const receiptDateWarning = evaluateReceiptBusinessDateAlignment(
    currentShift?.businessDate,
    receiptForm.invoiceDate,
    receiptForm.arrivalTime
  );
  const managingReceipt = managingReceiptId ? receipts.find(r => r.id === managingReceiptId) || null : null;
  const managingReceiptReadiness = managingReceipt
    ? evaluateReceiptCompletionReadiness(
        managingReceipt,
        tankReadings,
        decantStartInput ? new Date(decantStartInput).toISOString() : managingReceipt.decantationStartedAt,
        decantCompleteInput ? new Date(decantCompleteInput).toISOString() : null
      )
    : null;

  // All reading IDs already linked across any receipt in this shift
  const linkedPreReadingIds = new Set<string>();
  const linkedPostReadingIds = new Set<string>();
  for (const r of receipts) {
    for (const l of r.lines || []) {
      if (l.preDecantReadingId) linkedPreReadingIds.add(l.preDecantReadingId);
      if (l.postDecantReadingId) linkedPostReadingIds.add(l.postDecantReadingId);
    }
  }

  const selectedOutlet = outlets.find(outlet => outlet.id === selectedOutletId);
  const receiptPending = shiftReceiptSummary.pendingReceipts.length;
  const workQueue=receiptWorkQueue(shifts,selectedOutletId);
  const stockAttention = !currentShift
    ? {tone:'info',title:'Choose an operational shift',detail:'Select a verified shift to view its saved stock and receipt records.'}
    : receiptPending > 0
    ? {tone:'attention',title:receiptPending+' pending fuel '+(receiptPending===1?'receipt':'receipts'),detail:'Review the recorded deliveries and complete or cancel them using the existing receipt controls.'}
    : deferredReceiptPending
    ? {tone:'attention',title:'Receipt approval pending',detail:'Add late deliveries or confirm no delivery; daily readings remain locked.'}
    : currentShift.status !== 'OPEN'
    ? {tone:'info',title:'Read-only shift',detail:'Saved stock, delivery and reconciliation records remain available for review.'}
    : {tone:'clear',title:receipts.length?'All receipts finalised':'No receipts recorded',detail:'Review tank readings and stock comparison independently. This is not shift-close clearance.'};

  return (
    <div className="operations-modern daily-command stock-command pb-10 max-w-[1500px] mx-auto">
      <header className="dc-heading">
        <div>
          <p className="dc-eyebrow"><span/> INDIANOIL WORKSPACE / DAILY WORK</p>
          <h1>{receiptOnly?'Fuel Receipt & Decantation':'Stock & Fuel Receipt Operations'}</h1>
          <p className="dc-muted">{receiptOnly?'Independent tanker deliveries, receiving tanks, density & decantation, and final receipt approval. Work can remain pending after daily readings close.':'Tank stock dips, tanker receipts, quality density verification and authoritative reconciliation.'}</p>
        </div>
        <button type="button"
          disabled={workflowBusy}
          onClick={async () => { if(receiptOnly){await loadShifts(selectedOutletId,selectedShiftId||undefined);if(selectedShiftId&&selectedRef.current===selectedShiftId)await loadShiftData(selectedShiftId);}else if(selectedShiftId)loadShiftData(selectedShiftId);else loadShifts(selectedOutletId); }}
          className="stock-refresh px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>

      <section aria-label="Selected outlet and operational shift" className="dc-panel dc-context">
        <div className="dc-hierarchy-head">
          <span className="dc-hierarchy-icon"><GitBranch size={18} aria-hidden="true"/></span>
          <div><h2>Organization hierarchy</h2><p>Primary access: <strong>{scopeLabel(userCtx?.primaryScope || 'UNKNOWN')}</strong> · Records apply only to the selected retail outlet and shift.</p></div>
        </div>
        {selectedOutlet && <ol aria-label="Selected outlet hierarchy" className="dc-hierarchy-path">
          {outletHierarchy(selectedOutlet).map((part,i)=><li key={part.label}>
            {i>0&&<ChevronRight size={14} className="dc-chevron" aria-hidden="true"/>}
            <span data-selected={i===4}><small>{part.label}</small><strong>{part.name}{part.code?' · '+part.code:''}</strong></span>
          </li>)}
        </ol>}
        <div className="stock-context-controls">
          <div>
            <label htmlFor="stock-outlet">Retail Outlet</label>
            <select id="stock-outlet"
              value={selectedOutletId}
              disabled={workflowBusy}
              onChange={e => {if(dipForm.productDipMm && !window.confirm('Discard the unsaved dip entry and change outlet?'))return;setSelectedOutletId(e.target.value);}}
              className="w-full bg-white text-[#17365D] text-sm font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none disabled:opacity-60"
            >
              {outlets.map(o => <option key={o.id} value={o.id}>{o.roCode} - {o.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="stock-shift">Operational Shift</label>
            <select id="stock-shift"
              value={selectedShiftId}
              disabled={workflowBusy}
              onChange={e => { if(dipForm.productDipMm && !window.confirm('Discard the unsaved dip entry and switch shift?')) return; setErrorMsg(null); chooseShift(shifts.find(s=>s.id===e.target.value)||null); }}
              className="w-full bg-white text-[#17365D] text-sm font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none disabled:opacity-60"
            >
              {shifts.length === 0 ? <option value="">{shiftListLoading?'Loading shifts…':'No shifts available'}</option> :
                <><option value="">Choose shift</option>{shifts.map(s => (
                  <option key={s.id} value={s.id}>{s.businessDate} · {s.shiftTemplateName || s.shiftTemplateCode || s.shiftTemplateId} ({receiptOnly?receiptShiftStatus(s):s.deferredReceiptStatus==='PENDING'?'READINGS CLOSED · RECEIPTS PENDING':s.deferredReceiptStatus==='REVIEW_REQUIRED'?'RECEIPTS REVIEW REQUIRED':s.status})</option>
                ))}</>}
            </select>
          </div>
        </div>
      </section>

      {receiptOnly&&globalAdmin&&<section className="dc-panel p-4 space-y-3" aria-label="Historical receipt correction">
        <div><p className="dc-eyebrow"><span/> ADMIN ONLY</p><h2 className="font-bold text-lg">Historical fuel receipt correction</h2><p className="text-sm text-slate-600">Find a previously closed receiving shift for the selected outlet. Only missing receipt and decantation evidence is unlocked.</p></div>
        <div className="flex flex-wrap gap-2 items-end"><label className="text-sm font-semibold">Business date<input type="date" className="block mt-1 rounded-lg border p-2" value={historyDate} max={getLocalDateInputValue()} disabled={workflowBusy} onChange={e=>setHistoryDate(e.target.value)}/></label><button type="button" className="rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={workflowBusy||!historyDate} onClick={()=>loadShifts(selectedOutletId,undefined,historyDate)}>Find receiving shift</button></div>
        {canAuthorize&&<div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2"><strong>Selected: {selectedOutlet?.name||selectedOutletId} · {currentShift?.businessDate} · {currentShift?.shiftTemplateName||currentShift?.shiftTemplateCode}</strong><p className="text-sm">Existing tank/nozzle readings, completed receipts and finalized finance remain locked. Authorization reason is retained in audit history.</p><label className="block text-sm font-semibold">Reason (10–500 characters)<textarea className="mt-1 block w-full rounded-lg border p-2" rows={2} maxLength={500} value={historyReason} disabled={workflowBusy} onChange={e=>setHistoryReason(e.target.value)} placeholder="Why was the historical delivery not recorded?"/></label><button type="button" className="rounded-lg bg-amber-800 px-4 py-2 text-sm text-white font-semibold disabled:opacity-50" disabled={workflowBusy||historyReason.trim().length<10} onClick={authorizeHistory}>Authorize Historical Fuel Receipt Correction</button></div>}
        {currentShift?.status==='CLOSED'&&!currentShift.historicalReceiptCorrectionAvailable&&<p className="text-sm text-slate-600">Historical correction is not available on the current server.</p>}
      </section>}
      {receiptOnly&&<section aria-label="Receipt work queue" className="dc-panel p-4">
        <div className="dc-section-heading"><div><p className="dc-eyebrow"><span/> INDEPENDENT WORKSTREAM</p><h2>Open &amp; pending receipt shifts</h2><p>Choose the shift that the delivery actually occurred in. Selecting a shift does not open or change it.</p></div><span className="stock-step-counter">{shiftListLoading?'Loading…':workQueue.length+' to review'}</span></div>
        {!shiftListLoading&&workQueue.length===0?<p className="text-sm text-slate-600">No open or receipt-pending shifts in the loaded list. Historical records can be viewed below.</p>:<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{workQueue.map(s=><button key={s.id} type="button" disabled={workflowBusy} onClick={()=>{setErrorMsg(null);chooseShift(s);}} aria-pressed={s.id===selectedShiftId} className={'min-w-0 rounded-lg border p-3 text-left text-sm font-semibold disabled:opacity-50 '+(s.id===selectedShiftId?'border-[#17365D] bg-blue-50':'border-slate-200 bg-white')}><div>{s.businessDate} · {s.shiftTemplateName||s.shiftTemplateCode||s.shiftTemplateId}</div><div className="mt-1 text-xs text-amber-800">{receiptShiftStatus(s)}</div></button>)}</div>}
        {currentShift&&currentShift.status!=='OPEN'&&!currentShift.deferredReceiptStatus&&<p role="status" className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Historical shift: daily readings and receipts are locked. No separate receipt approval was recorded. Select an open or receipt-pending shift above to enter a delivery.</p>}
      </section>}
      <div className="dc-hero-grid">
        <section className="dc-hero" aria-label="Current stock shift">
          <div className="dc-hero-content">
            <span className="dc-hero-tag"><ClipboardList size={14} aria-hidden="true"/> {currentShift ? 'SELECTED OPERATIONAL SHIFT' : 'STOCK WORKSPACE'}</span>
            <div className="dc-hero-title">
              <div>
                <h2>{currentShift ? (currentShift.shiftTemplateName || currentShift.shiftTemplateCode || currentShift.shiftTemplateId) : 'Select a shift to continue'}</h2>
                <p>{currentShift ? currentShift.businessDate+' · '+(selectedOutlet?.name || 'Selected outlet') : 'Stock records are linked to a verified operational shift.'}</p>
              </div>
              <span className="dc-hero-art" aria-hidden="true"><Droplets size={58}/></span>
            </div>
            <div className="stock-hero-footer">
              <span className="stock-shift-status" data-tone={currentShift?.status==='OPEN'?'open':'neutral'}>{currentShift?.status==='OPEN'?<Clock size={13}/>:currentShift?<Lock size={13}/>:<Clock size={13}/>} {currentShift?.overallClosureStatus==='PENDING'?'READINGS CLOSED · FINAL PENDING':currentShift?.overallClosureStatus==='REVIEW_REQUIRED'?'REVIEW REQUIRED':currentShift?.status || (shiftListLoading||loading?'LOADING':'NO SHIFT SELECTED')}</span>
              {currentShift && receipts.length > 0 && <span className="stock-hero-receipts">{shiftReceiptSummary.completedCount + shiftReceiptSummary.cancelledCount}/{shiftReceiptSummary.totalReceipts} receipts finalised</span>}
              {receiptOnly&&<button type="button" disabled={workflowBusy} onClick={()=>{if(currentShift)remember(toWorkbenchSelection(currentShift));navigate('stock-ops');}} className="stock-back-link"><Droplets size={14}/> View tank stock</button>}
              {hasPermission(PERMISSIONS.SHIFTS_READ) && <button type="button" disabled={workflowBusy} onClick={()=>{if(currentShift)goBackToShift();else navigate('daily-ops');}} className="stock-back-link"><ArrowLeft size={14}/> Return to shift workbench</button>}
            </div>
          </div>
        </section>
        <section aria-label="Stock attention centre" className="dc-attention" data-tone={stockAttention.tone}>
          <div className="dc-attention-top">
            <span className="dc-attention-icon">{stockAttention.tone==='attention'?<AlertTriangle size={20}/>:stockAttention.tone==='clear'?<CheckCircle2 size={20}/>:<ClipboardList size={20}/>}</span>
            <div><div className="dc-attention-kicker">STOCK ATTENTION</div><p className="dc-attention-context">Selected outlet · selected shift</p></div>
          </div>
          <h3>{stockAttention.title}</h3><p>{stockAttention.detail}</p>
          <div className="dc-attention-footer"><ShieldAlert size={15}/><span>{receiptOnly?'Receipt work is independent of daily readings and finance.':'Stock indicators are not financial approval or shift-close clearance.'}</span></div>
        </section>
      </div>
      {/* Error & Success Messages */}
      {errorMsg && (
        <div className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-700 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Operational stages are navigation, not required gates. Show their purpose at a glance. */}
      {!receiptOnly&&<section aria-label="Stock operations sections" className="dc-panel stock-workflow">
        <div className="dc-section-heading">
          <div><p className="dc-eyebrow"><span/> WORKFLOW</p><h2>Stock workflow</h2><p>Choose an applicable task for this shift. Saved progress is shown below; this is not a shift-close clearance.</p></div>
          <span className="stock-step-counter">Current task · {stageIndex+1} of {stockStageOrder.length}</span>
        </div>
        <div className="stock-workflow-grid">
        {[
          { id: 'OPENING', label: 'Opening Stock', icon: Droplets, color:'blue', hint: 'Initial tank readings', progress:openingCoverage.label },
          { id: 'RECEIPTS', label:'Fuel Receipts', icon: Fuel, color:'green', hint: 'Tankers & decantation', progress:receipts.length?shiftReceiptSummary.pendingReceipts.length+' pending · '+receipts.length+' total':'No receipts recorded' },
          { id: 'CLOSING', label: 'Closing Stock', icon: Droplets, color:'cyan', hint: 'Final tank readings', progress:closingCoverage.label },
          { id: 'RECONCILIATION', label: 'Reconciliation', icon: Calculator, color:'indigo', hint: 'Stock comparison', progress:deferredReceiptPending?'Pending receipt approval':stockReconciliationLabel(reconciliation,reconciliationAvailable) },
        ].map((tab,index) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button key={tab.id} disabled={workflowBusy} onClick={() => changeStage(tab.id as StockStage)}
              type="button" aria-current={isActive ? 'step' : undefined} data-active={isActive} data-color={tab.color}
              className="stock-workflow-tile dc-task-tile">
              <div className="stock-tile-top"><span className="dc-card-icon"><Icon size={19} aria-hidden="true"/></span><span className="stock-tile-number">{String(index+1).padStart(2,'0')}</span></div>
              <strong>{tab.label}</strong>
              <small>{tab.hint}</small>
              <span className="stock-tile-progress">{loading?'Loading…':currentShift?tab.progress:'Select shift'}<ChevronRight size={14} aria-hidden="true"/></span>
            </button>
          );
        })}
        </div>
      </section>}

      {/* Read-only record counts from the currently selected operational shift. */}
      {!currentShift && <p role="status" className="dc-panel stock-empty"><ClipboardList size={22} aria-hidden="true"/><span>{loading||shiftListLoading?'Loading the selected shift…':shifts.length===0?'No shifts recorded for this outlet. Open a shift in Shift & Readings to enter stock or fuel receipts.':'Select a verified shift to view saved stock and receipts.'}</span></p>}
      {currentShift && <section aria-label="Shift stock snapshot" className="dc-panel stock-overview">
        <div className="dc-section-heading">
          <div><h2>{receiptOnly?'Receipt overview':'Shift stock overview'}</h2><p>Current records for the selected shift — no sample data</p></div>
          <span className="stock-step-counter">Saved shift records</span>
        </div>
        <div className="stock-overview-grid">
          {[
            { label: 'Tanks', value: tankSnapshots.length, tone: 'blue', icon:Layers },
            { label: 'Dip readings', value: tankReadings.length, tone: 'orange', icon:Droplets },
            { label: 'Fuel receipts', value: receipts.length, tone: 'green', icon:Fuel },
            { label: 'Pending receipts', value: shiftReceiptSummary.pendingReceipts.length, tone: 'purple', icon:Clock },
          ].map(stat => (
            <div key={stat.label} className="stock-metric" data-color={stat.tone}>
              <span className="dc-card-icon"><stat.icon size={18} aria-hidden="true"/></span>
              <div><p>{stat.label}</p><strong>{stat.value}</strong></div>
            </div>
          ))}
        </div>
      </section>}

      {/* Tab Content: OPENING & CLOSING STOCK */}
      {currentShift && (activeTab === 'OPENING' || activeTab === 'CLOSING') && (
        <div className="stock-task-content space-y-4">
          {/* Record Dip Form */}
          {currentShift.status==='OPEN' && hasPermission(PERMISSIONS.TANK_STOCK_WRITE) && !showDipForm && <div className="dc-panel stock-form-launch flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">Select a tank to record a reading, or use the shared Shift &amp; Readings workbench.</p><button type="button" disabled={workflowBusy} onClick={()=>startDip()} className="rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">+ Record {activeTab==='OPENING'?'opening':'closing'} dip</button></div>}
          {currentShift?.status === 'OPEN' && hasPermission(PERMISSIONS.TANK_STOCK_WRITE) && showDipForm && (
            <form onSubmit={handleRecordDip} className="dc-panel stock-dip-form bg-white p-4 md:p-5 rounded-xl border border-[#E2E8F0] space-y-4">
              <h3 className="text-sm font-bold text-[#17365D] uppercase tracking-wider flex items-center gap-2">
                <Droplets className="w-4 h-4 text-orange-500" />
                Record {activeTab} Dip Reading
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] uppercase mb-1">Tank</label>
                  <select
                    value={dipForm.tankId}
                    onChange={e => setDipForm({ ...dipForm, tankId: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] text-xs font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none"
                  >
                    <option value="">Select Tank</option>
                    {tankSnapshots.map(t => (
                      <option key={t.tankId} value={t.tankId}>
                        Tank #{t.tankNumber} ({t.productCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] uppercase mb-1">Source</label>
                  <select
                    value={dipForm.source}
                    onChange={e => setDipForm({ ...dipForm, source: e.target.value as any })}
                    className="w-full bg-[#F1F5F9] text-[#17365D] text-xs font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none"
                  >
                    <option value="MANUAL">MANUAL DIP</option>
                    <option value="ATG">AUTOMATIC TANK GAUGE (ATG)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] uppercase mb-1">Product Dip (mm)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 1250.000"
                    value={dipForm.productDipMm}
                    onChange={e => setDipForm({ ...dipForm, productDipMm: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] text-xs font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#64748B] uppercase mb-1">Water Dip (mm)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 0.000"
                    value={dipForm.waterDipMm}
                    onChange={e => setDipForm({ ...dipForm, waterDipMm: e.target.value })}
                    className="w-full bg-[#F1F5F9] text-[#17365D] text-xs font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3">
                <button type="button" disabled={dipSubmitting} onClick={()=>{if(dipForm.productDipMm&&!window.confirm('Discard unsaved dip reading?'))return;setDipForm({tankId:'',readingType:'OPENING',source:'MANUAL',productDipMm:'',waterDipMm:'0.000'});setShowDipForm(false);}} className="text-sm text-slate-600 underline">Cancel</button>
                <button
                  type="submit"
                  disabled={dipSubmitting || loading}
                  className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg transition-colors shadow-lg shadow-orange-500/20 disabled:opacity-50"
                >
                  {dipSubmitting ? 'Saving...' : `Save ${activeTab} Reading`}
                </button>
              </div>
            </form>
          )}

          {/* Snapshot Tanks Readings Table */}
          <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
            <div className="dc-detail-heading flex flex-wrap items-center justify-between gap-3">
              <div className="dc-detail-title">
                <span className="dc-detail-icon" data-color={activeTab==='OPENING'?'blue':'cyan'}><Droplets size={20} aria-hidden="true"/></span>
                <div><h2>{activeTab==='OPENING'?'Opening':'Closing'} Tank Stock Dips</h2><p>Saved tank dip readings and calibrated product stock.</p></div>
              </div>
              <span className="stock-count-pill">{activeTab==='OPENING'?openingCoverage.label:closingCoverage.label}</span>
            </div>

            <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
              <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                <thead className="bg-[#F1F5F9] text-[10px] text-[#64748B] uppercase font-mono tracking-wider">
                  <tr>
                    <th className="p-3">Tank #</th>
                    <th className="p-3">Product</th>
                    <th className="p-3">Source</th>
                    <th className="p-3">Product Dip (mm)</th>
                    <th className="p-3">Water Dip (mm)</th>
                    <th className="p-3 text-right">Gross Vol (L)</th>
                    <th className="p-3 text-right">Water Vol (L)</th>
                    <th className="p-3 text-right">Net Product Stock (L)</th>
                    <th className="p-3">Reading status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono">
                  {tankSnapshots.map(ts => {
                    const reading = tankReadings.find(r => r.tankId === ts.tankId && r.readingType === activeTab);
                    return (
                      <tr key={ts.tankId} className="hover:bg-[#F1F5F9]">
                        <td className="p-3 font-bold text-[#17365D]">Tank #{ts.tankNumber}</td>
                        <td className="p-3"><span className="dc-detail-product">{ts.productCode}</span><span className="stock-product-name">{ts.productName}</span></td>
                        <td className="p-3 text-[#64748B]">{reading ? <span className="stock-source">{reading.source}</span> : '-'}</td>
                        <td className="p-3 text-[#334155]">{reading ? reading.productDipMmStr : '-'}</td>
                        <td className="p-3 text-[#334155]">{reading ? reading.waterDipMmStr : '-'}</td>
                        <td className="p-3 text-right text-[#475569]">{reading ? reading.grossObservedVolumeStr : '-'}</td>
                        <td className="p-3 text-right text-[#64748B]">{reading ? reading.waterVolumeStr : '-'}</td>
                        <td className="p-3 text-right font-bold stock-net">
                          {reading ? `${reading.netProductVolumeStr} L` : <span className="text-red-700 font-normal">MISSING</span>}
                        </td>
                        <td className="p-3">{reading?<span className="stock-status" data-tone="success"><CheckCircle2 size={13}/> Recorded</span>:currentShift.status==='OPEN'&&hasPermission(PERMISSIONS.TANK_STOCK_WRITE)?<button type="button" disabled={workflowBusy} onClick={()=>{if(dipForm.productDipMm&&!window.confirm('Discard unsaved dip reading?'))return;startDip(ts.tankId);}} className="font-semibold text-[#17365D] underline">Record dip</button>:<span className="stock-status" data-tone="neutral">Not recorded</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab Content: FUEL RECEIPTS */}
      {currentShift && activeTab === 'RECEIPTS' && (
        <div className="stock-task-content space-y-4">
          <div className="dc-panel stock-task-header flex flex-wrap justify-between items-center gap-3">
            <div className="dc-detail-title">
              <span className="dc-detail-icon" data-color="green"><Fuel size={20} aria-hidden="true"/></span>
              <div><h2>Tanker Fuel Deliveries</h2><p>Record multiple deliveries and verify PRE &amp; POST tank dips before final receipt approval.</p></div>
            </div>
            {receiptWritable(currentShift) && hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) && (
              <button
                disabled={workflowBusy}
                onClick={openCreateReceiptModal}
                className="px-3.5 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg transition-colors shadow-lg shadow-orange-500/20 flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                New Fuel Receipt
              </button>
            )}
          </div>

              {receiptOnly&&currentShift.status==='OPEN'&&<div className="dc-panel p-4"><strong>Receipt work — PENDING</strong><p className="text-sm text-slate-600">Add or complete deliveries whenever they occur. After daily readings close, the authorized manager can approve all deliveries or confirm no delivery and save final stock. Finance is a separate operation.</p></div>}
              {deferredReceiptPending && !history && <div className="dc-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div><strong>Fuel receipt &amp; decantation — PENDING</strong><p className="text-sm text-slate-600">Daily readings are locked. Add each delivery, complete tank dips, and approve all receipts. Stock reconciliation remains provisional until approval.</p></div>
                {hasPermission(PERMISSIONS.SHIFTS_CLOSE)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)&&hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ)&&<button type="button" disabled={workflowBusy||!shiftReceiptSummary.allReceiptsFinalized} onClick={approveReceiptWork} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{receiptApprovalBusy?'Approving...':receipts.length?'Approve receipts & final stock':'Confirm no delivery & final stock'}</button>}
              </div>}
              {history&&<section className="dc-panel p-4 space-y-3" aria-label="Historical correction impact">
                <div><h3 className="font-bold">Historical correction · {history.status.replace('_',' ')}</h3><p className="text-sm text-slate-600">Authorized {new Date(history.authorizedAt).toLocaleString()} · {history.reason}</p><p className="text-sm text-slate-600">Add actual dated deliveries and PRE/POST dips. Daily readings and finalized finance remain locked; historical approval requires stock impact review.</p></div>
                {history.status!=='REVIEW_REQUIRED'&&<button type="button" className="rounded-lg border border-[#17365D] px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={workflowBusy||(history.status==='PENDING'&&!shiftReceiptSummary.allReceiptsFinalized)} onClick={previewHistory}>{history.status==='COMPLETED'?'View approved impact':'Review revised stock & subsequent dates'}</button>}
                {historyImpact&&<div className="space-y-3"><p className="text-sm font-semibold">{historyImpact.newReceipts} new completed deliveries · {historyImpact.subsequentShifts} subsequent shifts checked</p><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Tank','Receipt before','Receipt after','Variance before','Variance after','Physical closing'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{historyImpact.tanks.map(t=><tr key={t.tankId} className="border-t"><td className="p-2">T{t.tankNumber}</td>{[t.beforeReceipt,t.afterReceipt,t.beforeVariance,t.afterVariance,t.physicalClosing].map((n,i)=><td key={i} className="p-2">{litres(n)}</td>)}</tr>)}</tbody></table></div>
                <h4 className="font-semibold">Subsequent stock continuity (read-only)</h4><p className="text-sm">Gaps and missing evidence require review. No later readings or financial amounts are changed.</p>
                {historyImpact.continuity.length===0?<p className="text-sm">No subsequent saved shifts for affected tanks.</p>:<div className="overflow-auto max-h-80"><table className="w-full text-sm text-left"><thead><tr>{['Date','Tank','Previous closing','Opening','Gap','Status'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{historyImpact.continuity.map(t=><tr key={t.shiftId+t.tankId} className="border-t"><td className="p-2">{t.businessDate}</td><td className="p-2">T{t.tankNumber}</td><td className="p-2">{litres(t.previousClosing)}</td><td className="p-2">{litres(t.opening)}</td><td className="p-2">{litres(t.gap)}</td><td className={'p-2 font-semibold '+(t.status==='MATCH'?'text-emerald-700':'text-amber-800')}>{t.status}</td></tr>)}</tbody></table></div>}
                {history.status==='PENDING'&&canApproveHistory&&<button type="button" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={workflowBusy} onClick={approveHistory}>Approve historical correction &amp; revised stock</button>}</div>}
              </section>}
              {currentShift?.deferredReceiptStatus==='COMPLETED' && <div className="dc-panel p-3 text-emerald-700 font-semibold">Receipt work approved · final stock saved · read-only</div>}
              {currentShift?.deferredReceiptStatus==='REVIEW_REQUIRED' && <div className="dc-panel p-3 text-amber-800 font-semibold">Approval outcome requires authorized review. Do not retry until verified.</div>}
          {/* Shift Fuel Receipt Readiness Banner */}
          {receipts.length > 0 && (
            <div
              className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
                shiftReceiptSummary.shiftCloseBlockedByReceipts
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-900'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide">
                  {shiftReceiptSummary.shiftCloseBlockedByReceipts ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Final Receipt Approval Blocked — {shiftReceiptSummary.pendingReceipts.length} Non-Finalised Fuel Receipt
                        {shiftReceiptSummary.pendingReceipts.length === 1 ? '' : 's'}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        All Shift Fuel Receipts Finalised ({shiftReceiptSummary.completedCount} Completed,{' '}
                        {shiftReceiptSummary.cancelledCount} Cancelled)
                      </span>
                    </>
                  )}
                </div>
                <p className="text-xs text-[#475569]">
                  {shiftReceiptSummary.shiftCloseBlockedByReceipts
                    ? `Pending receipts: ${shiftReceiptSummary.pendingReceipts
                        .map(r => `TT ${r.ttNumber} (Inv ${r.invoiceNumber} — ${r.status})`)
                        .join(', ')}. Click "Continue Receipt" below to complete decantation dips or cancel undelivered receipts.`
                    : 'Shift receipt completeness checks are satisfied. Recompute stock reconciliation to include completed tanker volumes before closing the shift.'}
                </p>
              </div>

              {currentShift?.status === 'OPEN' && shiftReceiptSummary.allReceiptsFinalized && hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ) && (
                <button
                  type="button"
                  disabled={workflowBusy}
                  onClick={()=>changeStage('RECONCILIATION')}
                  className="self-start sm:self-center shrink-0 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Review Stock Reconciliation
                </button>
              )}
            </div>
          )}

          <div className="dc-panel stock-receipt-toolbar"><div className="stock-filters flex flex-wrap gap-2" role="group" aria-label="Filter receipts">{(['PENDING','FINALIZED','ALL'] as const).map(filter=><button key={filter} aria-pressed={receiptFilter===filter} type="button" disabled={workflowBusy} onClick={()=>setReceiptFilter(filter)} className={'rounded-lg border px-3 py-2 text-xs font-semibold '+(receiptFilter===filter?'bg-[#17365D] text-white border-[#17365D]':'bg-white text-[#17365D] border-slate-200')}>{filter==='PENDING'?'Pending ('+shiftReceiptSummary.pendingReceipts.length+')':filter==='FINALIZED'?'Finalized ('+(receipts.length-shiftReceiptSummary.pendingReceipts.length)+')':'All ('+receipts.length+')'}</button>)}</div><div className="stock-search"><Search size={16} aria-hidden="true"/><input aria-label="Search tanker receipts" placeholder="Search tanker, invoice or product" value={receiptSearch} onChange={e=>setReceiptSearch(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"/></div></div>
          {visibleReceipts.length === 0 ? (
            <div className="dc-panel stock-empty-receipts">
              <span className="stock-empty-icon"><Fuel size={26} aria-hidden="true"/></span>
              <h3>{receipts.length===0?'No fuel receipts recorded for this shift.':receiptSearch?'No receipts match this search.':'No receipts in this filter.'}</h3>
              <p>{receipts.length===0?'Saved tanker deliveries will appear here.':receiptSearch?'Try another tanker, invoice or product.':'Select All to view receipt history.'}</p>
            </div>
          ) : (
            visibleReceipts.map(rcpt => {
              const isFinalized = isFinalizedReceipt(rcpt);
              const readiness = evaluateReceiptCompletionReadiness(rcpt, tankReadings);

              return (
                <div key={rcpt.id} className="dc-panel stock-receipt-card bg-white rounded-xl border border-[#E2E8F0] overflow-hidden p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs sm:text-sm font-bold text-[#17365D] font-mono">
                          TT: {rcpt.ttNumber} — Invoice: {rcpt.invoiceNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-extrabold rounded font-mono ${
                            rcpt.status === 'COMPLETED'
                              ? 'bg-emerald-500/20 text-emerald-700 border border-emerald-500/30'
                              : rcpt.status === 'CANCELLED'
                              ? 'bg-red-500/20 text-red-700 border border-red-500/30'
                              : rcpt.status === 'DECANTED'
                              ? 'bg-blue-500/20 text-blue-800 border border-blue-500/30'
                              : rcpt.status === 'VERIFIED'
                              ? 'bg-cyan-500/20 text-cyan-800 border border-cyan-500/30'
                              : 'bg-amber-500/20 text-amber-700 border border-amber-500/30'
                          }`}
                        >
                          {rcpt.status}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded font-mono ${
                            rcpt.sealVerified
                              ? 'bg-[#F1F5F9] text-[#475569] border border-[#D7E0EA]'
                              : 'bg-red-500/15 text-red-800 border border-red-500/30'
                          }`}
                        >
                          {rcpt.sealVerified ? 'SEAL VERIFIED' : 'SEAL EXCEPTION'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64748B] flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                        <span>Inv Date: {rcpt.invoiceDate}</span>
                        <span>Arrived: {new Date(rcpt.arrivalAt).toLocaleString()}</span>
                        {rcpt.decantationStartedAt && (
                          <span>Decant Start: {new Date(rcpt.decantationStartedAt).toLocaleString()}</span>
                        )}
                        {rcpt.decantationCompletedAt && (
                          <span>Decant Complete: {new Date(rcpt.decantationCompletedAt).toLocaleString()}</span>
                        )}
                      </div>
                      {rcpt.sealExceptionReason && (
                        <div className="text-[11px] text-amber-800 font-mono bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 inline-block">
                          Audit / Seal Note: {rcpt.sealExceptionReason}
                        </div>
                      )}
                    </div>

                    {!isFinalized && receiptWritable(currentShift) && hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openManageReceiptModal(rcpt, false)}
                          className="px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg transition-colors shadow shadow-orange-500/20 flex items-center gap-1.5"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          Continue Receipt
                        </button>
                        <button
                          type="button"
                          onClick={() => openManageReceiptModal(rcpt, true)}
                          className="px-2.5 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-800 border border-red-500/30 text-xs font-bold rounded-lg transition-colors flex items-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Cancel Receipt
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Missing Requirements Hint on Non-finalized Receipt Card */}
                  {!isFinalized && readiness.missingRequirements.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-[#F8FAFC]/70 border border-[#E2E8F0] text-[11px] text-[#475569] space-y-1">
                      <div className="font-bold text-amber-700 uppercase tracking-wider text-[10px]">
                        Remaining Requirements Before Completion:
                      </div>
                      <ul className="list-disc list-inside space-y-0.5 text-[#64748B] font-mono">
                        {readiness.missingRequirements.map((req, idx) => (
                          <li key={idx}>{req}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Lines Table */}
                  <details open={!isFinalized || undefined} className="rounded-lg border border-slate-200">
                    <summary className="cursor-pointer p-3 text-xs font-semibold text-[#17365D]">Tank quantities, dip readings and quality details ({rcpt.lines?.length||0} lines)</summary>
                  <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
                    <table className="stock-data-table w-full text-left text-xs text-[#475569] font-mono">
                      <thead className="bg-[#F1F5F9] text-[10px] text-[#64748B] uppercase">
                        <tr>
                          <th className="p-2.5">Tank</th>
                          <th className="p-2.5">Product</th>
                          <th className="p-2.5 text-right">Invoice Qty (L)</th>
                          <th className="p-2.5 text-right">PRE Dip / Net</th>
                          <th className="p-2.5 text-right">POST Dip / Net</th>
                          <th className="p-2.5 text-right">Measured Qty (L)</th>
                          <th className="p-2.5 text-right">Variance (L)</th>
                          <th className="p-2.5 text-right">Obs / Inv Density</th>
                          <th className="p-2.5 text-right">Temp (°C)</th>
                          <th className="p-2.5">Quality Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {rcpt.lines?.map(l => {
                          const preR = l.preDecantReadingId
                            ? tankReadings.find(r => r.id === l.preDecantReadingId)
                            : undefined;
                          const postR = l.postDecantReadingId
                            ? tankReadings.find(r => r.id === l.postDecantReadingId)
                            : undefined;
                          return (
                            <tr key={l.id}>
                              <td className="p-2.5 font-bold text-[#17365D]">Tank #{l.tankNumber}</td>
                              <td className="p-2.5">{l.productCode}</td>
                              <td className="p-2.5 text-right">{l.invoiceQuantityStr} L</td>
                              <td className="p-2.5 text-right">
                                {preR ? (
                                  <span className="text-emerald-800">
                                    {preR.productDipMmStr} mm ({preR.netProductVolumeStr} L)
                                  </span>
                                ) : (
                                  <span className="text-amber-700">MISSING PRE</span>
                                )}
                              </td>
                              <td className="p-2.5 text-right">
                                {postR ? (
                                  <span className="text-emerald-800">
                                    {postR.productDipMmStr} mm ({postR.netProductVolumeStr} L)
                                  </span>
                                ) : (
                                  <span className="text-amber-700">MISSING POST</span>
                                )}
                              </td>
                              <td className="p-2.5 text-right font-bold text-[#334155]">
                                {l.measuredReceivedQuantityStr ? `${l.measuredReceivedQuantityStr} L` : '-'}
                              </td>
                              <td className="p-2.5 text-right text-[#B8530D]">
                                {l.receiptVarianceStr ? `${l.receiptVarianceStr} L` : '-'}
                              </td>
                              <td className="p-2.5 text-right">
                                {l.densityStr || '-'} / {l.invoiceDensityStr || '-'}
                                {l.densityVarianceStr ? ` (Δ ${l.densityVarianceStr})` : ''}
                              </td>
                              <td className="p-2.5 text-right">{l.temperatureStr ? `${l.temperatureStr}°C` : '-'}</td>
                              <td className="p-2.5">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    l.qualityStatus === 'PASS'
                                      ? 'bg-emerald-500/20 text-emerald-700'
                                      : l.qualityStatus === 'OUT_OF_TOLERANCE'
                                      ? 'bg-red-500/20 text-red-700'
                                      : 'bg-[#E8EEF5] text-[#475569]'
                                  }`}
                                >
                                  {l.qualityStatus}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  </details>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab Content: RECONCILIATION */}
      {currentShift && activeTab === 'RECONCILIATION' && (
        <div className="stock-task-content space-y-4">
          {deferredReceiptPending && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">Provisional stock only. Receipt work is pending. Final stock is recalculated during receipt approval.</div>}

          <div className="dc-panel stock-task-header flex flex-wrap justify-between items-center gap-4">
            <div className="dc-detail-title">
              <span className="dc-detail-icon" data-color="indigo"><Calculator size={20} aria-hidden="true"/></span>
              <div><h2>Shift Stock Reconciliation</h2><p>Theoretical Closing = Opening + Completed Receipts - Sales</p></div>
            </div>

            {currentShift?.status === 'OPEN' && hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ) && (
              <button
                disabled={workflowBusy}
                onClick={handleComputeReconciliation}
                className="px-3.5 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg transition-colors shadow-lg shadow-orange-500/20 flex items-center gap-1.5 disabled:opacity-50"
              >
                <Calculator className="w-4 h-4" />
                {computeSubmitting ? 'Computing...' : 'Compute Reconciliation'}
              </button>
            )}
          </div>

          {!reconciliation ? (
            <div className="p-8 text-center bg-white rounded-xl border border-[#E2E8F0] text-[#64748B] text-xs font-mono">
              {reconciliationAvailable?'No reconciliation report available yet. Enter Opening/Closing dips and click Compute.':'Stock reconciliation is unavailable. Refresh or check access before relying on this view.'}
            </div>
          ) : (
            <div className="stock-task-content space-y-4">
              {/* By Tank Table */}
              <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
                <div className="dc-detail-heading"><div className="dc-detail-title"><span className="dc-detail-icon" data-color="blue"><Layers size={19} aria-hidden="true"/></span><div><h2>Tank-Level Reconciliation</h2><p>Recorded stock movement and variance for each tank.</p></div></div></div>
                <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
                  <table className="stock-data-table w-full text-left text-xs text-[#475569] font-mono">
                    <thead className="bg-[#F1F5F9] text-[10px] text-[#64748B] uppercase">
                      <tr>
                        <th className="p-3">Tank #</th>
                        <th className="p-3">Product</th>
                        <th className="p-3 text-right">Opening Stock</th>
                        <th className="p-3 text-right">+ Receipts</th>
                        <th className="p-3 text-right">- Meter Sales</th>
                        <th className="p-3 text-right">= Theoretical</th>
                        <th className="p-3 text-right">Physical Closing</th>
                        <th className="p-3 text-right">Variance</th>
                        <th className="p-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reconciliation.byTank.map(t => (
                        <tr key={t.tankId} className="hover:bg-[#F1F5F9]/30">
                          <td className="p-3 font-bold text-[#17365D]">Tank #{t.tankNumber}</td>
                          <td className="p-3"><span className="dc-detail-product">{t.productCode}</span></td>
                          <td className="p-3 text-right">{t.openingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right text-emerald-700">+{t.receiptQuantityStr} L</td>
                          <td className="p-3 text-right text-amber-700">-{t.salesQuantityStr} L</td>
                          <td className="p-3 text-right font-bold text-[#334155]">{t.theoreticalClosingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right font-bold text-[#17365D]">{t.physicalClosingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right font-bold"><span className="stock-variance" data-tone={t.varianceStatus==='GAIN'?'success':t.varianceStatus==='LOSS'?'error':'neutral'}>{t.varianceStr ?? '-'} L</span></td>
                          <td className="p-3 text-center">
                            {t.varianceStatus ? (
                              <span
                                className={`stock-status px-2 py-0.5 rounded text-[10px] font-black ${
                                  t.varianceStatus === 'BALANCED'
                                    ? 'bg-[#E8EEF5] text-[#475569]'
                                    : t.varianceStatus === 'GAIN'
                                    ? 'bg-emerald-500/20 text-emerald-700 border border-emerald-500/30'
                                    : 'bg-red-500/20 text-red-700 border border-red-500/30'
                                }`}
                              >
                                {t.varianceStatus}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* By Product Summary */}
              <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
                <div className="dc-detail-heading"><div className="dc-detail-title"><span className="dc-detail-icon" data-color="purple"><Calculator size={19} aria-hidden="true"/></span><div><h2>Product-Level Reconciliation Summary</h2><p>Product totals from the saved stock reconciliation.</p></div></div></div>
                <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
                  <table className="stock-data-table w-full text-left text-xs text-[#475569] font-mono">
                    <thead className="bg-[#F1F5F9] text-[10px] text-[#64748B] uppercase">
                      <tr>
                        <th className="p-3">Product</th>
                        <th className="p-3 text-right">Opening Total</th>
                        <th className="p-3 text-right">Receipts Total</th>
                        <th className="p-3 text-right">Sales Total</th>
                        <th className="p-3 text-right">Theoretical</th>
                        <th className="p-3 text-right">Physical Total</th>
                        <th className="p-3 text-right">Total Variance</th>
                        <th className="p-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reconciliation.byProduct.map(p => (
                        <tr key={p.productId} className="hover:bg-[#F1F5F9]/30">
                          <td className="p-3 font-bold text-[#17365D]"><span className="dc-detail-product">{p.productCode}</span><span className="stock-product-name">{p.productName}</span></td>
                          <td className="p-3 text-right">{p.openingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right text-emerald-700">+{p.receiptQuantityStr} L</td>
                          <td className="p-3 text-right text-amber-700">-{p.salesQuantityStr} L</td>
                          <td className="p-3 text-right font-bold text-[#334155]">{p.theoreticalClosingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right font-bold text-[#17365D]">{p.physicalClosingStockStr ?? '-'} L</td>
                          <td className="p-3 text-right font-bold"><span className="stock-variance" data-tone={p.varianceStatus==='GAIN'?'success':p.varianceStatus==='LOSS'?'error':'neutral'}>{p.varianceStr ?? '-'} L</span></td>
                          <td className="p-3 text-center">
                            {p.varianceStatus ? (
                              <span
                                className={`stock-status px-2 py-0.5 rounded text-[10px] font-black ${
                                  p.varianceStatus === 'BALANCED'
                                    ? 'bg-[#E8EEF5] text-[#475569]'
                                    : p.varianceStatus === 'GAIN'
                                    ? 'bg-emerald-500/20 text-emerald-700 border border-emerald-500/30'
                                    : 'bg-red-500/20 text-red-700 border border-red-500/30'
                                }`}
                              >
                                {p.varianceStatus}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {!receiptOnly&&currentShift&&<div className="dc-panel stock-task-footer"><button type="button" disabled={workflowBusy||stageIndex===0} onClick={()=>changeStage(stockStageOrder[stageIndex-1])} className="text-sm font-semibold text-[#17365D] disabled:opacity-40"><ArrowLeft size={14}/> Previous task</button><span className="text-xs text-slate-500">{stageLabels[activeTab]} · {stageIndex+1} of 4</span>{stageIndex<stockStageOrder.length-1?<button type="button" disabled={workflowBusy} onClick={()=>changeStage(stockStageOrder[stageIndex+1])} className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">Next: {stageLabels[stockStageOrder[stageIndex+1]]} <ArrowRight size={14}/></button>:hasPermission(PERMISSIONS.SHIFTS_READ)?<button type="button" disabled={workflowBusy} onClick={goBackToShift} className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">Return to shift workbench</button>:<span/>}</div>}

      {/* Manage Fuel Receipt Lifecycle & Decantation Modal */}
      {managingReceipt && managingReceiptReadiness && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="iocl-scroll-panel bg-white border border-[#E2E8F0] rounded-2xl max-w-4xl w-full p-4 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base sm:text-lg font-black text-[#17365D] flex items-center gap-2">
                    <Fuel className="w-5 h-5 text-orange-500" />
                    Manage Fuel Receipt — TT {managingReceipt.ttNumber}
                  </h3>
                  <span className="px-2.5 py-0.5 rounded text-xs font-extrabold font-mono bg-amber-500/20 text-amber-800 border border-amber-500/30">
                    {managingReceipt.status}
                  </span>
                </div>
                <p className="text-xs text-[#64748B] font-mono mt-1">
                  Invoice: {managingReceipt.invoiceNumber} | Date: {managingReceipt.invoiceDate} | Arrived:{' '}
                  {new Date(managingReceipt.arrivalAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={closeManageReceiptModal}
                className="p-1.5 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Lifecycle Stepper */}
            <div className="bg-[#F8FAFC]/80 border border-[#E2E8F0] rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-2">
                Authorised Receipt Lifecycle Progression
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                {(['ARRIVED', 'VERIFIED', 'DECANTED', 'COMPLETED'] as const).map((step, index) => {
                  const statusOrder = ['ARRIVED', 'VERIFIED', 'DECANTED', 'COMPLETED'];
                  const currentIdx = statusOrder.indexOf(managingReceipt.status);
                  const isDone = currentIdx > index || managingReceipt.status === 'COMPLETED';
                  const isCurrent = managingReceipt.status === step;
                  return (
                    <div
                      key={step}
                      className={`p-2.5 rounded-lg border flex items-center justify-between ${
                        isCurrent
                          ? 'bg-orange-500/15 border-orange-500/50 text-orange-800 font-bold'
                          : isDone
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800'
                          : 'bg-white border-[#E2E8F0] text-[#64748B]'
                      }`}
                    >
                      <span>
                        {index + 1}. {step}
                      </span>
                      {isDone && <Check className="w-3.5 h-3.5 text-emerald-700" />}
                    </div>
                  );
                })}
              </div>
            </div>

            {manageModalError && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-700 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{manageModalError}</span>
              </div>
            )}

            {manageModalSuccess && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-700 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{manageModalSuccess}</span>
              </div>
            )}

            {/* Step 1: Tanker Arrival & Seal Verification (ARRIVED -> VERIFIED) */}
            {managingReceipt.status === 'ARRIVED' && (
              <div className="bg-[#F8FAFC]/70 border border-cyan-500/30 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-800">
                    Step 1: Tanker Seal & Invoice Verification (ARRIVED → VERIFIED)
                  </h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="flex items-center gap-2 text-[#334155] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sealVerifiedInput}
                      onChange={e => setSealVerifiedInput(e.target.checked)}
                      className="rounded border-slate-600 text-orange-500 focus:ring-orange-500"
                    />
                    Tanker Manifold & Lock Seals Verified Intact
                  </label>
                  {!sealVerifiedInput && (
                    <div>
                      <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">
                        Seal Exception Reason (Required)
                      </label>
                      <input
                        type="text"
                        placeholder="Describe seal discrepancy or authorisation..."
                        value={sealExceptionInput}
                        onChange={e => setSealExceptionInput(e.target.value)}
                        className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2 border border-amber-500/40 text-xs"
                      />
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={manageActionBusy}
                    onClick={() => handleTransitionReceiptStatus(managingReceipt, 'VERIFIED')}
                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-[#17365D] text-xs font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    Verify Tanker & Seal (Advance to VERIFIED)
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Decantation Tank Readings (PRE_RECEIPT & POST_RECEIPT) & Quality */}
            <div className="space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#17365D] flex items-center gap-2">
                <Droplets className="w-4 h-4 text-orange-500" />
                Tank Line Decantation Dips (PRE_RECEIPT & POST_RECEIPT) & Quality Parameters
              </h4>

              {(managingReceipt.lines || []).map(line => {
                const lf = lineForms[line.id] || {
                  preSource: 'MANUAL',
                  preProductDipMm: '',
                  preWaterDipMm: '0.000',
                  existingPreReadingId: line.preDecantReadingId || '',
                  postSource: 'MANUAL',
                  postProductDipMm: '',
                  postWaterDipMm: '0.000',
                  existingPostReadingId: line.postDecantReadingId || '',
                  density: line.densityStr || '',
                  invoiceDensity: line.invoiceDensityStr || '',
                  temperature: line.temperatureStr || '',
                };

                const linkedPre = line.preDecantReadingId
                  ? tankReadings.find(r => r.id === line.preDecantReadingId) || null
                  : null;
                const linkedPost = line.postDecantReadingId
                  ? tankReadings.find(r => r.id === line.postDecantReadingId) || null
                  : null;

                const availableUnlinkedPre = tankReadings.filter(
                  r =>
                    r.readingType === 'PRE_RECEIPT' &&
                    r.tankId === line.tankId &&
                    r.productId === line.productId &&
                    (!linkedPreReadingIds.has(r.id) || r.id === line.preDecantReadingId)
                );

                const availableUnlinkedPost = tankReadings.filter(
                  r =>
                    r.readingType === 'POST_RECEIPT' &&
                    r.tankId === line.tankId &&
                    r.productId === line.productId &&
                    (!linkedPostReadingIds.has(r.id) || r.id === line.postDecantReadingId)
                );

                return (
                  <div
                    key={line.id}
                    className="bg-[#F8FAFC]/80 border border-[#E2E8F0] rounded-xl p-4 space-y-4"
                  >
                    {/* Line Summary Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3 font-mono text-xs">
                      <div className="font-bold text-[#17365D]">
                        Tank #{line.tankNumber} ({line.productCode} - {line.productName})
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px]">
                        <span className="text-[#475569]">
                          Invoice Qty: <strong className="text-[#17365D]">{line.invoiceQuantityStr} L</strong>
                        </span>
                        <span className="text-[#475569]">
                          Measured Qty:{' '}
                          <strong className="text-emerald-700">
                            {line.measuredReceivedQuantityStr ? `${line.measuredReceivedQuantityStr} L` : 'Pending Dips'}
                          </strong>
                        </span>
                        <span className="text-[#475569]">
                          Variance:{' '}
                          <strong className="text-[#B8530D]">
                            {line.receiptVarianceStr ? `${line.receiptVarianceStr} L` : '-'}
                          </strong>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            line.qualityStatus === 'PASS'
                              ? 'bg-emerald-500/20 text-emerald-700'
                              : line.qualityStatus === 'OUT_OF_TOLERANCE'
                              ? 'bg-red-500/20 text-red-700'
                              : 'bg-[#F1F5F9] text-[#475569]'
                          }`}
                        >
                          Quality: {line.qualityStatus}
                        </span>
                      </div>
                    </div>

                    {/* PRE_RECEIPT and POST_RECEIPT Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* PRE_RECEIPT Panel */}
                      <div className="bg-white border border-[#E2E8F0] rounded-lg p-3.5 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#B8530D] uppercase font-mono">
                            1. PRE_RECEIPT Tank Dip
                          </span>
                          {linkedPre ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-800 text-[10px] font-mono font-bold">
                              LINKED ({linkedPre.netProductVolumeStr} L)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-800 text-[10px] font-mono font-bold">
                              REQUIRED
                            </span>
                          )}
                        </div>

                        {linkedPre && (
                          <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569] space-y-0.5">
                            <div>
                              Product Dip: <strong>{linkedPre.productDipMmStr} mm</strong> | Water Dip:{' '}
                              <strong>{linkedPre.waterDipMmStr} mm</strong>
                            </div>
                            <div>
                              Net Stock: <strong className="text-emerald-700">{linkedPre.netProductVolumeStr} L</strong>{' '}
                              ({linkedPre.source})
                            </div>
                            <div className="text-[#64748B]">
                              Recorded: {new Date(linkedPre.recordedAt).toLocaleString()}
                            </div>
                          </div>
                        )}

                        {managingReceipt.status !== 'COMPLETED' && managingReceipt.status !== 'CANCELLED' && (
                          <div className="space-y-2.5 pt-1">
                            <div className="grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Source
                                </label>
                                <select
                                  value={lf.preSource}
                                  onChange={e =>
                                    updateLineFormField(line.id, { preSource: e.target.value as 'MANUAL' | 'ATG' })
                                  }
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs"
                                >
                                  <option value="MANUAL">MANUAL</option>
                                  <option value="ATG">ATG</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Product Dip (mm)
                                </label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="Actual mm"
                                  value={lf.preProductDipMm}
                                  onChange={e => updateLineFormField(line.id, { preProductDipMm: e.target.value })}
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Water Dip (mm)
                                </label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="0.000"
                                  value={lf.preWaterDipMm}
                                  onChange={e => updateLineFormField(line.id, { preWaterDipMm: e.target.value })}
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs font-mono"
                                />
                              </div>
                            </div>

                            {deferredReceiptPending && <label className="block text-xs font-semibold">Actual physical PRE_RECEIPT dip date/time
                              <input type="datetime-local" value={actualDipTimes[line.id+'-PRE_RECEIPT']||''} onChange={e=>setActualDipTimes(prev=>({...prev,[line.id+'-PRE_RECEIPT']:e.target.value}))} className="w-full rounded border p-2"/>
                            </label>}
                            <button
                              type="button"
                              disabled={manageActionBusy}
                              onClick={() => handleRecordAndLinkDecantDip(managingReceipt, line, 'PRE_RECEIPT')}
                              className="w-full py-2 bg-orange-500/90 hover:bg-orange-500 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
                            >
                              Record & Link New PRE_RECEIPT Dip
                            </button>

                            {availableUnlinkedPre.length > 0 && (
                              <div className="flex items-center gap-2 pt-1">
                                <select
                                  value={lf.existingPreReadingId}
                                  onChange={e =>
                                    updateLineFormField(line.id, { existingPreReadingId: e.target.value })
                                  }
                                  className="flex-1 bg-[#F1F5F9] text-[#17365D] rounded p-1.5 border border-[#D7E0EA] text-[11px] font-mono"
                                >
                                  <option value="">Select existing PRE_RECEIPT reading...</option>
                                  {availableUnlinkedPre.map(r => (
                                    <option key={r.id} value={r.id}>
                                      {r.productDipMmStr} mm → {r.netProductVolumeStr} L (
                                      {new Date(r.recordedAt).toLocaleTimeString()})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={manageActionBusy || !lf.existingPreReadingId}
                                  onClick={() =>
                                    handleLinkExistingReading(
                                      managingReceipt,
                                      line,
                                      'PRE_RECEIPT',
                                      lf.existingPreReadingId
                                    )
                                  }
                                  className="px-2.5 py-1.5 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Link
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* POST_RECEIPT Panel */}
                      <div className="bg-white border border-[#E2E8F0] rounded-lg p-3.5 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#B8530D] uppercase font-mono">
                            2. POST_RECEIPT Tank Dip
                          </span>
                          {linkedPost ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-800 text-[10px] font-mono font-bold">
                              LINKED ({linkedPost.netProductVolumeStr} L)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-800 text-[10px] font-mono font-bold">
                              REQUIRED
                            </span>
                          )}
                        </div>

                        {linkedPost && (
                          <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569] space-y-0.5">
                            <div>
                              Product Dip: <strong>{linkedPost.productDipMmStr} mm</strong> | Water Dip:{' '}
                              <strong>{linkedPost.waterDipMmStr} mm</strong>
                            </div>
                            <div>
                              Net Stock:{' '}
                              <strong className="text-emerald-700">{linkedPost.netProductVolumeStr} L</strong> (
                              {linkedPost.source})
                            </div>
                            <div className="text-[#64748B]">
                              Recorded: {new Date(linkedPost.recordedAt).toLocaleString()}
                            </div>
                          </div>
                        )}

                        {managingReceipt.status !== 'COMPLETED' && managingReceipt.status !== 'CANCELLED' && (
                          <div className="space-y-2.5 pt-1">
                            <div className="grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Source
                                </label>
                                <select
                                  value={lf.postSource}
                                  onChange={e =>
                                    updateLineFormField(line.id, { postSource: e.target.value as 'MANUAL' | 'ATG' })
                                  }
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs"
                                >
                                  <option value="MANUAL">MANUAL</option>
                                  <option value="ATG">ATG</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Product Dip (mm)
                                </label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="Actual mm"
                                  value={lf.postProductDipMm}
                                  onChange={e => updateLineFormField(line.id, { postProductDipMm: e.target.value })}
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                                  Water Dip (mm)
                                </label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="0.000"
                                  value={lf.postWaterDipMm}
                                  onChange={e => updateLineFormField(line.id, { postWaterDipMm: e.target.value })}
                                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs font-mono"
                                />
                              </div>
                            </div>

                            {deferredReceiptPending && <label className="block text-xs font-semibold">Actual physical POST_RECEIPT dip date/time
                              <input type="datetime-local" value={actualDipTimes[line.id+'-POST_RECEIPT']||''} onChange={e=>setActualDipTimes(prev=>({...prev,[line.id+'-POST_RECEIPT']:e.target.value}))} className="w-full rounded border p-2"/>
                            </label>}
                            <button
                              type="button"
                              disabled={manageActionBusy}
                              onClick={() => handleRecordAndLinkDecantDip(managingReceipt, line, 'POST_RECEIPT')}
                              className="w-full py-2 bg-orange-500/90 hover:bg-orange-500 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
                            >
                              Record & Link New POST_RECEIPT Dip
                            </button>

                            {availableUnlinkedPost.length > 0 && (
                              <div className="flex items-center gap-2 pt-1">
                                <select
                                  value={lf.existingPostReadingId}
                                  onChange={e =>
                                    updateLineFormField(line.id, { existingPostReadingId: e.target.value })
                                  }
                                  className="flex-1 bg-[#F1F5F9] text-[#17365D] rounded p-1.5 border border-[#D7E0EA] text-[11px] font-mono"
                                >
                                  <option value="">Select existing POST_RECEIPT reading...</option>
                                  {availableUnlinkedPost.map(r => (
                                    <option key={r.id} value={r.id}>
                                      {r.productDipMmStr} mm → {r.netProductVolumeStr} L (
                                      {new Date(r.recordedAt).toLocaleTimeString()})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={manageActionBusy || !lf.existingPostReadingId}
                                  onClick={() =>
                                    handleLinkExistingReading(
                                      managingReceipt,
                                      line,
                                      'POST_RECEIPT',
                                      lf.existingPostReadingId
                                    )
                                  }
                                  className="px-2.5 py-1.5 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Link
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Density & Temperature Quality Parameters */}
                    <div className="bg-white border border-[#E2E8F0] rounded-lg p-3 flex flex-col sm:flex-row sm:items-end gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 font-mono text-xs">
                        <div>
                          <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                            Observed Density (kg/m³)
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="e.g. 745.000"
                            value={lf.density}
                            onChange={e => updateLineFormField(line.id, { density: e.target.value })}
                            className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                            Invoice Density (kg/m³)
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="e.g. 744.000"
                            value={lf.invoiceDensity}
                            onChange={e => updateLineFormField(line.id, { invoiceDensity: e.target.value })}
                            className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                            Temperature (°C)
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="e.g. 28.500"
                            value={lf.temperature}
                            onChange={e => updateLineFormField(line.id, { temperature: e.target.value })}
                            className="w-full bg-[#F1F5F9] text-[#17365D] rounded p-2 border border-[#D7E0EA] text-xs"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={manageActionBusy}
                        onClick={() => handleSaveLineQuality(managingReceipt, line)}
                        className="px-3.5 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] text-xs font-bold rounded-lg shrink-0 disabled:opacity-50"
                      >
                        Save Quality / Density
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Step 3: Transition VERIFIED -> DECANTED */}
            {managingReceipt.status === 'VERIFIED' && (
              <div className="bg-[#F8FAFC]/70 border border-blue-500/30 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-800">
                  Step 2: Record Physical Decantation (VERIFIED → DECANTED)
                </h4>
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="text-xs flex-1">
                    <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                      Decantation Started At (actual physical time; required for late entry)
                    </label>
                    <input
                      type="datetime-local"
                      value={decantStartInput}
                      onChange={e => setDecantStartInput(e.target.value)}
                      className="bg-[#F1F5F9] text-[#17365D] rounded-lg p-2 border border-[#D7E0EA] text-xs font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={manageActionBusy}
                    onClick={() => handleTransitionReceiptStatus(managingReceipt, 'DECANTED')}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    Mark Tanker Decanted (Advance to DECANTED)
                  </button>
                </div>
              </div>
            )}

            {/* Step 4: Completion Readiness Validation & Transition DECANTED -> COMPLETED */}
            <div className="bg-[#F8FAFC]/80 border border-[#E2E8F0] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Final Step: Completion Validation & Finalisation (DECANTED → COMPLETED)
                </h4>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                    managingReceiptReadiness.canComplete
                      ? 'bg-emerald-500/20 text-emerald-800'
                      : 'bg-amber-500/20 text-amber-800'
                  }`}
                >
                  {managingReceiptReadiness.canComplete ? 'READY TO COMPLETE' : 'INCOMPLETE REQUIREMENTS'}
                </span>
              </div>

              {managingReceiptReadiness.missingRequirements.length > 0 ? (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 space-y-1">
                  <div className="font-bold text-[11px] uppercase">
                    Cannot Complete Fuel Receipt Yet — Missing Information:
                  </div>
                  <ul className="list-disc list-inside font-mono text-[11px] space-y-0.5">
                    {managingReceiptReadiness.missingRequirements.map((issue, idx) => (
                      <li key={idx}>{issue}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-800 font-mono">
                  All receiving tank lines have valid PRE_RECEIPT and POST_RECEIPT dip readings and receipt status is DECANTED.
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
                <div className="text-xs">
                  <label className="block text-[10px] font-bold text-[#64748B] uppercase mb-1">
                    Decantation Completed At (actual physical time; required for late entry)
                  </label>
                  <input
                    type="datetime-local"
                    value={decantCompleteInput}
                    onChange={e => setDecantCompleteInput(e.target.value)}
                    className="bg-[#F1F5F9] text-[#17365D] rounded-lg p-2 border border-[#D7E0EA] text-xs font-mono"
                  />
                </div>
                <button
                  type="button"
                  disabled={manageActionBusy || !managingReceiptReadiness.canComplete || (deferredReceiptPending&&!hasPermission(PERMISSIONS.SHIFTS_CLOSE))}
                  onClick={() => handleTransitionReceiptStatus(managingReceipt, 'COMPLETED')}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 shadow-lg shadow-emerald-600/20 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Complete Fuel Receipt (Finalise as COMPLETED)
                </button>
              </div>
            </div>

            {/* Authorised Cancellation Section */}
            <div className="border-t border-[#E2E8F0] pt-4">
              {!showCancelSection ? (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#64748B]">
                    Incorrect entry or undelivered tanker? Cancel with an audited reason.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCancelSection(true)}
                    className="px-3 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-800 border border-red-500/30 text-xs font-bold rounded-lg flex items-center gap-1.5"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Authorised Cancellation...
                  </button>
                </div>
              ) : (
                <div className="bg-red-950/30 border border-red-500/40 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-red-800 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-red-700" />
                      Authorised Fuel Receipt Cancellation (Preserves Record & Audit Trail)
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowCancelSection(false)}
                      className="text-xs text-[#64748B] hover:text-[#334155]"
                    >
                      Hide
                    </button>
                  </div>
                  <p className="text-xs text-[#475569]">
                    Cancelling transitions this receipt to <strong>CANCELLED</strong>, excludes its volume from stock
                    reconciliation, preserves the historical record, and logs the reason in the audit trail.
                  </p>
                  <div>
                    <label className="block text-[10px] font-bold text-red-800 uppercase mb-1">
                      Cancellation Audit Reason (Required, min 3 characters)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Duplicate invoice entry / Tanker diverted before decantation"
                      value={cancellationReasonInput}
                      onChange={e => setCancellationReasonInput(e.target.value)}
                      className="w-full bg-white text-[#17365D] rounded-lg p-2.5 border border-red-500/40 text-xs font-mono"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCancelSection(false)}
                      className="px-3 py-1.5 bg-[#F1F5F9] text-[#475569] text-xs font-bold rounded-lg"
                    >
                      Keep Receipt Open
                    </button>
                    <button
                      type="button"
                      disabled={manageActionBusy || cancellationReasonInput.trim().length < 3}
                      onClick={() => handleTransitionReceiptStatus(managingReceipt, 'CANCELLED')}
                      className="px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Confirm Receipt Cancellation
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fuel Receipt Creation Modal */}
      {showReceiptModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="iocl-scroll-panel bg-white border border-[#E2E8F0] rounded-2xl max-w-lg w-full p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#17365D] flex items-center gap-2">
                <Fuel className="w-5 h-5 text-orange-500" />
                Record Tanker Fuel Receipt
              </h3>
              {currentShift && (
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                    currentShift.status === 'OPEN'
                      ? 'bg-emerald-500/20 text-emerald-700 border border-emerald-500/30'
                      : 'bg-red-500/20 text-red-700 border border-red-500/30'
                  }`}
                >
                  Shift {currentShift.businessDate} ({currentShift.status})
                </span>
              )}
            </div>

            {receiptModalError && (
              <div
                role="alert"
                data-testid="receipt-modal-error"
                className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-800 text-xs font-semibold flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <span>{receiptModalError}</span>
              </div>
            )}

            {receiptDateWarning.hasWarning && receiptDateWarning.warningMessage && (
              <div
                role="status"
                data-testid="receipt-date-warning"
                className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-900 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{receiptDateWarning.warningMessage}</span>
              </div>
            )}

            <form onSubmit={handleCreateReceipt} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">TT Number</label>
                  <input
                    type="text"
                    placeholder="e.g. PB29AJ7443"
                    value={receiptForm.ttNumber}
                    onChange={e => setReceiptForm({ ...receiptForm, ttNumber: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Invoice Number</label>
                  <input
                    type="text"
                    placeholder="e.g. 19914781"
                    value={receiptForm.invoiceNumber}
                    onChange={e => setReceiptForm({ ...receiptForm, invoiceNumber: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Invoice Date</label>
                  <input
                    type="date"
                    value={receiptForm.invoiceDate}
                    onChange={e => setReceiptForm({ ...receiptForm, invoiceDate: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Arrival Time</label>
                  <input
                    type="datetime-local"
                    value={receiptForm.arrivalTime}
                    onChange={e => setReceiptForm({ ...receiptForm, arrivalTime: e.target.value })}
                    required
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#64748B] uppercase mb-1">Receiving Tank</label>
                <select
                  value={receiptForm.lineTankId}
                  onChange={e => setReceiptForm({ ...receiptForm, lineTankId: e.target.value })}
                  required={!additionalLines.length}
                  className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                >
                  <option value="">Select Tank</option>
                  {tankSnapshots.map(t => (
                    <option key={t.tankId} value={t.tankId}>
                      Tank #{t.tankNumber} ({t.productCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 font-mono">
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Invoice Qty (L)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 12000.000"
                    value={receiptForm.invoiceQuantity}
                    onChange={e => setReceiptForm({ ...receiptForm, invoiceQuantity: e.target.value })}
                    required={!additionalLines.length}
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Observed Density</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 745.200"
                    value={receiptForm.density}
                    onChange={e => setReceiptForm({ ...receiptForm, density: e.target.value })}
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 font-mono">
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Invoice Density</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 744.000"
                    value={receiptForm.invoiceDensity}
                    onChange={e => setReceiptForm({ ...receiptForm, invoiceDensity: e.target.value })}
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#64748B] uppercase mb-1">Temperature (°C)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 29.500"
                    value={receiptForm.temperature}
                    onChange={e => setReceiptForm({ ...receiptForm, temperature: e.target.value })}
                    className="w-full bg-[#F1F5F9] text-[#17365D] rounded-lg p-2.5 border border-[#D7E0EA] focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-lg border p-3 space-y-2">
                <p className="font-semibold">Receiving tanks on this invoice</p>
                {additionalLines.map((line,i)=><div key={line.tankId} className="flex justify-between text-sm"><span>{tankSnapshots.find(t=>t.tankId===line.tankId)?.tankName||line.tankId} · {line.invoiceQuantity} L</span><button type="button" onClick={()=>setAdditionalLines(prev=>prev.filter((_,n)=>n!==i))} className="text-red-700 underline">Remove</button></div>)}
                <button type="button" className="rounded-lg border px-3 py-2 text-sm font-semibold" onClick={()=>{
                  const tank=tankSnapshots.find(t=>t.tankId===receiptForm.lineTankId);
                  if(!tank||!receiptForm.invoiceQuantity||additionalLines.some(l=>l.tankId===tank.tankId)){setReceiptModalError('Choose a new tank and enter invoice quantity first.');return;}
                  setAdditionalLines(prev=>[...prev,{tankId:tank.tankId,productId:tank.productId,invoiceQuantity:receiptForm.invoiceQuantity,density:receiptForm.density||null,invoiceDensity:receiptForm.invoiceDensity||null,temperature:receiptForm.temperature||null}]);
                  setReceiptForm(prev=>({...prev,lineTankId:'',invoiceQuantity:'',density:'',invoiceDensity:'',temperature:''}));setReceiptModalError(null);
                }}>+ Add tank to invoice</button>
                <p className="text-xs text-slate-500">Add multiple tanks here. A selected tank with quantity is included when saving.</p>
              </div>
              <div className="p-2.5 bg-[#F1F5F9] border border-[#D7E0EA]/70 rounded-lg space-y-2">
                <label className="flex items-center gap-2 text-xs text-[#334155] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={receiptForm.sealVerified}
                    onChange={e =>
                      setReceiptForm({
                        ...receiptForm,
                        sealVerified: e.target.checked,
                        sealExceptionReason: e.target.checked ? '' : receiptForm.sealExceptionReason,
                      })
                    }
                    className="rounded border-slate-600 text-orange-500 focus:ring-orange-500"
                  />
                  <span>Tanker Seal Verified Intact on Arrival</span>
                </label>

                {!receiptForm.sealVerified && (
                  <div>
                    <label className="block font-bold text-amber-800 uppercase mb-1 text-[10px]">
                      Seal Exception Reason (Required when seal not verified)
                    </label>
                    <input
                      type="text"
                      placeholder="Describe seal discrepancy or exception approval..."
                      value={receiptForm.sealExceptionReason}
                      onChange={e => setReceiptForm({ ...receiptForm, sealExceptionReason: e.target.value })}
                      required={!receiptForm.sealVerified}
                      className="w-full bg-white text-[#17365D] rounded-lg p-2 border border-amber-500/40 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
                <button
                  type="button"
                  disabled={receiptSubmitting}
                  onClick={() => {
                    setReceiptModalError(null);
                    setShowReceiptModal(false);
                  }}
                  className="px-4 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#475569] font-bold rounded-lg disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={receiptSubmitting}
                  className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-lg shadow-lg shadow-orange-500/20 disabled:opacity-50"
                >
                  {receiptSubmitting ? 'Saving...' : 'Save Receipt Header'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockOperationsPage;

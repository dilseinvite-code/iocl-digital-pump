import './operationsModern.css';
import './dailyOperationsModern.css';
import './stockCommandCentre.css';
import './receiptOperator.css';
import { istInputToIso } from '../../shared/crossShiftReceiptEvidence';
import React, { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../services/api';
import {
  OperationalShift,
  DailyFuelSummary,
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
  ArrowRight,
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
import { resolveWorkbenchShift, toWorkbenchSelection, dedupeById } from '../utils/shiftWorkbench';
import { useAuth } from '../context/AuthContext';
import { stockStageOrder, tankDipCoverage, filterStockReceipts, isFinalizedReceipt, stockReconciliationLabel, type ReceiptFilter, type StockStage } from '../utils/stockWorkflow';
import { PERMISSIONS } from '../../shared/constants';
import { getLocalDateInputValue, getLocalDateTimeInputValue } from '../../shared/utils/dateUtils';
import {consumeWorkspaceSection} from '../components/layout/workspaceTaskCatalog';
import { stockDayState, stockShiftLabel, verifiedStockDay, receiptWorkQueue } from '../utils/receiptWorkstream';
import { outletHierarchy, scopeLabel } from '../utils/commandCentre';
import { emptyReceivingTank, eligibleReceivingTanks, prepareReceivingTankLines, allocationSummary, fuelLabel, receiptStatusLabel, receiptNextAction, canEditReceiptDetails, type ReceivingTankDraft } from '../utils/receiptOperatorWorkflow';
import { formatMilliunits } from '../../shared/precision';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';
import {
  getVisibleStockStages,
  formatVarianceDisplay,
  formatVarianceFromString,
  formatDailyStockBasisLabel,
  formatQualityStatusLabel,
  formatLitresClean,
  summarizeDailyTanks,
  selectPrimaryStockTotals,
  groupDailyTanksByProduct,
  summarizeShiftReconciliation,
  formatPlainStockCheckProgress,
} from '../utils/stockReconciliationDisplay';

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
      if (measuredMilli < 0 && ![preReading,postReading].some(r=>r.notes?.startsWith('[CROSS_SHIFT_RECEIPT:'+line.id+']'))) {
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
  const originalReceiptTarget=useRef(receiptOnly&&selection?.receiptId?{id:selection.receiptId,shiftId:selection.shiftId}:null);
  const selectedRef = useRef('');
  const mounted = useRef(true);
  const listRequest = useRef(0);
  const dataRequest = useRef(0);
  const [shiftListLoading,setShiftListLoading] = useState(true);
  const [readyShiftId,setReadyShiftId] = useState('');
  const [shifts, setShifts] = useState<OperationalShift[]>([]);
  const [stockDay,setStockDay]=useState<DailyFuelSummary|null>(null);
  const [stockRefresh,setStockRefresh]=useState(0);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const selectedRecord=shifts.find(s=>s.id===selectedShiftId&&s.outletId===selectedOutletId);
  const selectedDate=selectedRecord?.businessDate;
  const independentSelected=selectedRecord?.independentReceiptWorkflow===true;
  useEffect(()=>{
    let live=true;setStockDay(null);
    if(independentSelected&&selectedDate&&selectedOutletId){
      apiFetch<DailyFuelSummary>('/api/v1/outlets/'+encodeURIComponent(selectedOutletId)+'/fuel/daily-summary?businessDate='+encodeURIComponent(selectedDate),{cache:'no-store'}).then(res=>{if(live&&res.success&&res.data&&res.data.outletId===selectedOutletId&&res.data.businessDate===selectedDate)setStockDay(res.data);}).catch(()=>{});
    }
    return()=>{live=false;};
  },[selectedOutletId,selectedDate,selectedShiftId,independentSelected,stockRefresh]);
  const [activeTab, setActiveTab] = useState<StockStage>(receiptOnly ? 'RECEIPTS' : 'OPENING');
  const [confirmDialog, setConfirmDialog] = useState<ReceiptConfirmConfig | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToast = (text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ tone, text });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  };
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current); }, []);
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
  // Auto-hide legacy Fuel Receipts tab when viewing Dec 2026+ dates
  useEffect(() => {
    if (!receiptOnly && shifts.some(s => s.id === selectedShiftId && s.independentReceiptWorkflow === true) && activeTab === 'RECEIPTS') {
      setActiveTab('OPENING');
    }
  }, [receiptOnly, shifts, selectedShiftId, activeTab]);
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

  const [crossShiftReason,setCrossShiftReason]=useState('');
  const [actualDipTimes,setActualDipTimes]=useState<Record<string,string>>({});
  const [tankDrafts, setTankDrafts] = useState<ReceivingTankDraft[]>([emptyReceivingTank()]);
  const [editingReceipt,setEditingReceipt]=useState<FuelReceipt|null>(null);
  const [editReason,setEditReason]=useState('');
  const preservePre=!!editingReceipt?.lines?.some(l=>l.preDecantReadingId);
  const [receiptStep, setReceiptStep] = useState<1|2>(1);
  const [activeReceiptLineId, setActiveReceiptLineId] = useState('');
  const [editDip, setEditDip] = useState<string|null>(null);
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
    arrivalTime: '',
    sealVerified: null as boolean | null,
    sealExceptionReason: '',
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
      const available = dedupeById(res.data.filter(s=>s.outletId===outletId), s => s.id);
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
      const target=originalReceiptTarget.current;
      if(verified&&target?.shiftId===shiftId){
        originalReceiptTarget.current=null;
        const receipt=received.find(r=>r.id===target.id&&r.outletId===selectedOutletId);
        setReceiptFilter('ALL');
        if(receipt)openManageReceiptModal(receipt);
        else setErrorMsg('Original receipt is no longer available in the selected receiving shift.');
      }
      if(!verified)setErrorMsg('Could not load all saved shift records. Refresh before entering data.');
      setLoading(false);
    }
    return {readings,receipts:received};
  };

  const initializeLineForms = (rcpt: FuelReceipt, preserveDrafts = false) => {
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
    setLineForms(prev => preserveDrafts ? Object.fromEntries(Object.entries(nextForms).map(([id, saved]) => [id, { ...saved, ...prev[id], existingPreReadingId: saved.existingPreReadingId, existingPostReadingId: saved.existingPostReadingId }])) : nextForms);
  };

  const openManageReceiptModal = (rcpt: FuelReceipt, openInCancelMode = false) => {
    setManagingReceiptId(rcpt.id);
    setManageModalError(null);
    setManageModalSuccess(null);
    setSealVerifiedInput(rcpt.sealVerified === true);
    setSealExceptionInput(rcpt.sealExceptionReason || '');
    setDecantStartInput('');
    setDecantCompleteInput('');
    setActualDipTimes({});setCrossShiftReason('');
    setEditDip(null);
    setActiveReceiptLineId((rcpt.lines || []).find(l => !l.preDecantReadingId || !l.postDecantReadingId)?.id || rcpt.lines?.[0]?.id || '');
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
    if (!selectedShiftId || manageActionBusy || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) || !hasPermission(PERMISSIONS.TANK_STOCK_WRITE)) return;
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
          ...(deferredReceiptPending&&actual?{recordedAt:istInputToIso(actual),receiptLineId:line.id,crossShiftReason:crossShiftReason.trim()}:{}),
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
          'Dip saved but not linked to this receipt. Use “Use a previously saved reading” to link it, rather than recording it again. '+(linkRes.error?.message||'')
        );
        await loadShiftData(selectedShiftId);
        updateLineFormField(line.id, readingType === 'PRE_RECEIPT' ? {preProductDipMm:'',existingPreReadingId:newReadingId} : {postProductDipMm:'',existingPostReadingId:newReadingId});
        return;
      }

      const refreshed = await loadShiftData(selectedShiftId);
      const updatedReceipt = refreshed.receipts.find(r => r.id === rcpt.id);
      if (updatedReceipt) {
        initializeLineForms(updatedReceipt, true);
      }
      setEditDip(null);
      updateLineFormField(line.id, readingType === 'PRE_RECEIPT' ? {preProductDipMm:'',preWaterDipMm:'0.000'} : {postProductDipMm:'',postWaterDipMm:'0.000'});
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
    if (!selectedShiftId || !readingId || manageActionBusy || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)) return;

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
        initializeLineForms(updatedReceipt, true);
      }
      setEditDip(null);
      updateLineFormField(line.id, readingType === 'PRE_RECEIPT' ? {preProductDipMm:'',preWaterDipMm:'0.000'} : {postProductDipMm:'',postWaterDipMm:'0.000'});
      setManageModalSuccess(`Linked existing ${readingType} reading to Tank #${line.tankNumber}.`);
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleSaveLineQuality = async (rcpt: FuelReceipt, line: FuelReceiptTankLine) => {
    if (!selectedShiftId || manageActionBusy || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)) return;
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
        initializeLineForms(updatedReceipt, true);
      }
      const savedLine=updatedReceipt?.lines?.find(l=>l.id===line.id);
      if(savedLine)updateLineFormField(line.id,{density:savedLine.densityStr||'',invoiceDensity:savedLine.invoiceDensityStr||'',temperature:savedLine.temperatureStr||''});
      setManageModalSuccess(`Updated density and temperature parameters for Tank #${line.tankNumber}.`);
    } finally {
      setManageActionBusy(false);
    }
  };

  const handleTransitionReceiptStatus = async (
    rcpt: FuelReceipt,
    targetStatus: 'VERIFIED' | 'DECANTED' | 'COMPLETED' | 'CANCELLED'
  ) => {
    if (!selectedShiftId || manageActionBusy || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)) return;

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
        rcpt.decantationStartedAt,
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
          payload.decantationStartedAt = deferredReceiptPending?istInputToIso(decantStartInput):new Date(decantStartInput).toISOString();
          if(deferredReceiptPending&&crossShiftReason.trim().length>=5&&decantCompleteInput){payload.decantationCompletedAt=istInputToIso(decantCompleteInput);payload.crossShiftReason=crossShiftReason.trim();}
        }
      } else if (targetStatus === 'COMPLETED') {
        if (decantCompleteInput.trim()) {
          payload.decantationCompletedAt = deferredReceiptPending?istInputToIso(decantCompleteInput):new Date(decantCompleteInput).toISOString();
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
        closeManageReceiptModal();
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
        const label = activeTab === 'OPENING' ? 'Opening dip saved.' : activeTab === 'CLOSING' ? 'Closing dip saved.' : 'Tank dip saved.';
        setSuccessMsg(label);
        showToast(label, 'success');
        setShowDipForm(false);
        setDipForm({ tankId: '', readingType: 'OPENING', source: 'MANUAL', productDipMm: '', waterDipMm: '0.000' });
        await loadShiftData(selectedShiftId);
      } else {
        const msg = res.error?.message || 'Failed to record tank reading';
        setErrorMsg(msg);
        showToast(msg, 'error');
      }
    } finally {
      setDipSubmitting(false);
    }
  };

  const openCreateReceiptModal = () => {
    setEditingReceipt(null);setEditReason('');
    setReceiptModalError(null);
    setErrorMsg(null);
    const activeShift = shifts.find(s => s.id === selectedShiftId);
    setReceiptForm({ttNumber:'',invoiceNumber:'',invoiceDate:activeShift?.businessDate || getLocalDateInputValue(),arrivalTime:'',sealVerified:null,sealExceptionReason:''});
    setTankDrafts([emptyReceivingTank()]);
    setReceiptStep(1);
    setShowReceiptModal(true);
  };

  const openEditReceipt=(receipt:FuelReceipt)=>{
    if(!canEditReceiptDetails(receipt)||!receiptWritable(currentShift)||!hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE))return;
    setEditingReceipt(receipt);setEditReason('');setReceiptModalError(null);
    setReceiptForm({ttNumber:receipt.ttNumber,invoiceNumber:receipt.invoiceNumber,invoiceDate:receipt.invoiceDate,arrivalTime:getLocalDateTimeInputValue(new Date(receipt.arrivalAt)),sealVerified:receipt.sealVerified,sealExceptionReason:receipt.sealExceptionReason||''});
    setTankDrafts((receipt.lines||[]).map(l=>({tankId:l.tankId,invoiceQuantity:l.invoiceQuantityStr||formatMilliunits(l.invoiceQuantityMilliunits),density:l.densityStr||'',invoiceDensity:l.invoiceDensityStr||'',temperature:l.temperatureStr||''})));
    setReceiptStep(1);setShowReceiptModal(true);
  };
  const validateReceiptHeader = () => {
    if (!receiptForm.ttNumber.trim() || !receiptForm.invoiceNumber.trim() || !receiptForm.invoiceDate || !receiptForm.arrivalTime || !Number.isFinite(new Date(receiptForm.arrivalTime).getTime())) return 'Enter the tanker number, invoice number and actual invoice/arrival dates.';
    if (receiptForm.sealVerified === null) return 'Choose whether the tanker seal was verified on arrival.';
    if (!receiptForm.sealVerified && !receiptForm.sealExceptionReason.trim()) return 'Enter the reason the tanker seal was not verified.';
    return null;
  };

  const changeTankDraft = (index: number, patch: Partial<ReceivingTankDraft>) => {
    setTankDrafts(prev => prev.map((row,i) => i === index ? {...row,...patch} : row));
    setReceiptModalError(null);
  };

  const handleCreateReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedShiftId || receiptSubmitting || loading || !receiptWritable(currentShift) || !hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)) return;
    const headerError = validateReceiptHeader();
    if (headerError) {setReceiptModalError(headerError);setReceiptStep(1);return;}
    if (receiptStep === 1) {setReceiptModalError(null);setReceiptStep(2);return;}
    if(editingReceipt&&editReason.trim().length<5){setReceiptModalError('Enter a correction reason (at least 5 characters).');return;}
    const prepared = prepareReceivingTankLines(tankDrafts, tankSnapshots);
    if (!prepared.ok) {setReceiptModalError(prepared.error);return;}
    const lines = prepared.lines;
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

        if (latestShift.id !== selectedShiftId || latestShift.outletId !== selectedOutletId || !receiptWritable(latestShift)) {
          const closedErrMsg = 'The receiving shift is no longer verified for receipt entry. Refresh and check its status before saving.';
          setReceiptModalError(closedErrMsg);
          setErrorMsg(closedErrMsg);
          if (selectedOutletId) {
            await loadShifts(selectedOutletId, selectedShiftId);
          }
          await loadShiftData(selectedShiftId);
          return;
        }
      } else {
        const notFoundMsg = formatFuelReceiptErrorMessage(shiftCheckRes.error, 'Operational shift not found.');
        setReceiptModalError(notFoundMsg);
        setErrorMsg(notFoundMsg);
        return;
      }

      // 2. Submit new fuel receipt to the verified OPEN shift
      const res = await apiFetch<FuelReceipt>(editingReceipt?'/api/v1/fuel-receipts/'+editingReceipt.id+'/details':`/api/v1/shifts/${selectedShiftId}/fuel-receipts`, {
        method: editingReceipt?'PATCH':'POST',
        body: JSON.stringify({
          ttNumber: receiptForm.ttNumber.trim(),
          invoiceNumber: receiptForm.invoiceNumber.trim(),
          invoiceDate: receiptForm.invoiceDate,
          arrivalAt: preservePre&&editingReceipt?editingReceipt.arrivalAt:new Date(receiptForm.arrivalTime).toISOString(),
          sealVerified: receiptForm.sealVerified === true,
          sealExceptionReason: receiptForm.sealVerified ? null : receiptForm.sealExceptionReason.trim(),
          lines,
          ...(editingReceipt?{reason:editReason.trim(),expectedUpdatedAt:editingReceipt.updatedAt,expectedLines:(editingReceipt.lines||[]).map(l=>[l.id,l.updatedAt])}:{}),
        }),
      });

      if (res.success) {
        setReceiptModalError(null);
        setSuccessMsg(editingReceipt?'Receipt correction saved with audit history. Review and continue.':'Tanker receipt saved. Continue with verification and tank readings.');
        setEditingReceipt(null);
        setShowReceiptModal(false);
        setTankDrafts([emptyReceivingTank()]);
        const refreshed = await loadShiftData(selectedShiftId);
        if (selectedOutletId) await loadShifts(selectedOutletId, selectedShiftId);
        const saved = refreshed.receipts.find(r => r.id === res.data?.id && r.operationalShiftId === selectedShiftId && r.outletId === selectedOutletId);
        if (saved && selectedRef.current === selectedShiftId && mounted.current) openManageReceiptModal(saved);
      } else {
        // Show the actual safe backend error, refresh shift list & shift data, and do NOT clear the form or claim success
        const safeErr = res.error?.code==='DUPLICATE_FUEL_RECEIPT_INVOICE' ? 'This invoice already exists at this outlet. Do not create a second receipt. Open the original receiving shift and use Continue Receipt.' : formatFuelReceiptErrorMessage(res.error, 'Failed to create fuel receipt');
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
        setSuccessMsg('Stock check updated and saved.');
        showToast('Stock check updated and saved.', 'success');
        await loadShiftData(selectedShiftId);
        if (selectedOutletId) {
          await loadShifts(selectedOutletId, selectedShiftId);
        }
      } else {
        const msg = res.error?.message || 'Reconciliation compute failed';
        setErrorMsg(msg);
        showToast(msg, 'error');
      }
    } finally {
      setComputeSubmitting(false);
    }
  };

  const currentShift = readyShiftId === selectedShiftId ? shifts.find(s => s.id === selectedShiftId) : undefined;
  const receiptWritable = (shift:OperationalShift|undefined) => shift?.status==='OPEN'||(shift?.status==='CLOSED'&&shift.deferredReceiptStatus==='PENDING');
  const dailyState=stockDayState(currentShift,stockDay);
  const verifiedDay=verifiedStockDay(currentShift,stockDay);
  const independentDay=currentShift?.independentReceiptWorkflow===true;
  const dailyCalculated=dailyState==='CALCULATED'&&verifiedDay?.dailyStockReconciliation?.status==='CALCULATED'?verifiedDay.dailyStockReconciliation:null;
  const dailyReason=verifiedDay?.dailyStockReconciliation?.status==='PENDING'?verifiedDay.dailyStockReconciliation.reason:'Daily stock status not yet verified. Refresh or open DSR.';
  const deferredReceiptPending=currentShift?.deferredReceiptStatus==='PENDING'&&!dailyCalculated;
  const pendingStock=verifiedDay?.dailyStockReconciliation?.status==='PENDING'?verifiedDay.dailyStockReconciliation:null;
  const canConfirmDaily=hasPermission(PERMISSIONS.SHIFTS_CLOSE)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)&&hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ);
  const confirmDailyStock = () => {
    if (!currentShift || !selectedOutletId || !pendingStock || !canConfirmDaily || computeSubmitting) return;
    const reviewKey = pendingStock.receiptReviewKey;
    if (!reviewKey && !pendingStock.canConfirmNoDelivery) return;
    setConfirmDialog({
      title: reviewKey ? 'Confirm receipts & run stock check' : 'Confirm no fuel delivery',
      description: reviewKey
        ? 'Confirm that all tanker invoices for this date are verified in the Fuel Receipt & Decantation register. Unlinked older dips will not be counted as extra deliveries.'
        : 'Confirm that NO tanker fuel delivery arrived on this date after checking the invoice register.',
      confirmLabel: reviewKey ? 'Verify & check stock' : 'Confirm no delivery',
      tone: 'emerald',
      requireReason: true,
      reasonLabel: 'Register reference or brief explanation',
      reasonPlaceholder: reviewKey ? 'e.g. Checked all invoices in the register for this date' : 'e.g. No tanker delivery received on this date',
      minReasonLength: 10,
      maxReasonLength: 500,
      onConfirm: async (reason) => {
        setConfirmDialog(null);
        setComputeSubmitting(true); setErrorMsg(null); setSuccessMsg(null);
        try {
          const res = await apiFetch<DailyFuelSummary>('/api/v1/outlets/' + encodeURIComponent(selectedOutletId) + '/independent-fuel-receipts/' + (reviewKey ? 'confirm-daily-receipts' : 'confirm-no-delivery'), { method: 'POST', body: JSON.stringify({ businessDate: currentShift.businessDate, reason, confirm: true, reviewKey }) });
          if (!res.success || res.data?.dailyStockReconciliation?.status !== 'CALCULATED') throw Error(res.error?.message || 'Daily stock could not be confirmed. Refresh.');
          if (selectedRef.current === currentShift.id) {
            setStockDay(res.data);
            setSuccessMsg('Daily stock check completed and saved.');
            showToast('Daily stock check completed.', 'success');
            setStockRefresh(n => n + 1);
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'Daily stock confirmation failed.';
          setErrorMsg(msg);
          showToast(msg, 'error');
        } finally {
          setComputeSubmitting(false);
        }
      },
    });
  };
  const dailyStockActions=independentDay&&pendingStock&&<div className="flex flex-wrap gap-2 mt-2">
    {canConfirmDaily&&(pendingStock.receiptReviewKey||pendingStock.canConfirmNoDelivery)&&<button type="button" disabled={computeSubmitting} onClick={()=>confirmDailyStock()} className="receipt-primary">{computeSubmitting?'Closing…':pendingStock.receiptReviewKey?'Verify receipts & close reconciliation':'Confirm no delivery & close reconciliation'}</button>}
    <button type="button" onClick={()=>navigate('independent-fuel-receipts')} className="receipt-secondary">Open Fuel Receipt &amp; Decantation</button>
    <button type="button" onClick={()=>{setStockDay(null);setStockRefresh(n=>n+1);}} className="receipt-secondary">Refresh</button>
  </div>;
  const openDayDsr=()=>{if(currentShift){remember(toWorkbenchSelection(currentShift));navigate('dsr-reports');}};
  const approveReceiptWork=()=>{
    if(!currentShift||currentShift.historicalReceiptCorrection?.status==='PENDING'||!deferredReceiptPending||receiptApprovalBusy||!hasPermission(PERMISSIONS.SHIFTS_CLOSE)) return;
    if(currentShift.businessDate>='2026-12-01'&&!receipts.some(r=>r.status!=='CANCELLED')){
      setErrorMsg('Use Daily Sales Reports for date-level no-delivery confirmation after checking the independent receipt register.');return;
    }
    setConfirmDialog({
      title: receipts.length ? 'Approve receipts & final stock' : 'Confirm no delivery & final stock',
      description: receipts.length
        ? 'Confirm all deliveries and tank dips have been verified. This permanently locks receipt entries and saves the final stock check.'
        : 'Confirm NO fuel delivery occurred in this shift. This locks receipt entries and saves the final stock check.',
      confirmLabel: receipts.length ? 'Approve & lock' : 'Confirm no delivery',
      tone: 'emerald',
      onConfirm: async () => {
        setConfirmDialog(null);
        setReceiptApprovalBusy(true);setErrorMsg(null);
        let failure:string|null=null;
        try {
          const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/finalize-receipts',{method:'POST',body:JSON.stringify({confirm:true})});
          if(!res.success)failure=res.error?.message||'Receipt approval failed.';
          else { setSuccessMsg('Receipt work approved. Final stock check saved.'); showToast('Final stock check saved.', 'success'); }
        } catch {failure='Approval outcome uncertain. Refresh and verify before retrying.';}
        finally {
          await loadShifts(selectedOutletId,currentShift.id);
          await loadShiftData(currentShift.id);
          if(failure){setErrorMsg(failure);showToast(failure,'error');}
          setReceiptApprovalBusy(false);
        }
      },
    });
  };
  const history=currentShift?.historicalReceiptCorrection;
  const canAuthorize=globalAdmin&&currentShift?.status==='CLOSED'&&currentShift.historicalReceiptCorrectionAvailable&&currentShift.deferredReceiptStatus!=='PENDING'&&currentShift.deferredReceiptStatus!=='REVIEW_REQUIRED';
  const canApproveHistory=hasPermission(PERMISSIONS.SHIFTS_CLOSE)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)&&hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ);
  const authorizeHistory=()=>{
    if(!currentShift||!canAuthorize||historyReason.trim().length<10||historyBusy)return;
    setConfirmDialog({
      title: 'Authorize historical receipt correction',
      description: 'Authorize receipt-only correction for ' + (selectedOutlet?.name || selectedOutletId) + ' · ' + currentShift.businessDate + '? Daily readings and finalized finance remain locked.',
      confirmLabel: 'Authorize correction',
      tone: 'primary',
      onConfirm: async () => {
        setConfirmDialog(null);
        setHistoryBusy(true);setErrorMsg(null);setHistoryImpact(null);
        let failure:string|null=null;
        try{
          const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/authorize-historical-receipts',{method:'POST',body:JSON.stringify({confirm:true,outletId:selectedOutletId,businessDate:currentShift.businessDate,reason:historyReason.trim()})});
          if(!res.success)failure=res.error?.message||'Authorization not confirmed.';
          else{setHistoryReason('');setSuccessMsg('Historical receipt correction authorized. Enter actual missing deliveries only.');showToast('Historical correction authorized.', 'success');}
        }catch{failure='Authorization outcome uncertain. Refresh before retrying.';}
        finally{await loadShifts(selectedOutletId,currentShift.id);await loadShiftData(currentShift.id);if(failure)setErrorMsg(failure);setHistoryBusy(false);}
      },
    });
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
  const approveHistory=()=>{
    if(!currentShift||history?.status!=='PENDING'||!historyImpact||!canApproveHistory||historyBusy)return;
    setConfirmDialog({
      title: 'Approve historical correction',
      description: 'I reviewed the revised stock and all subsequent opening/closing differences. Approve only this shift’s receipt correction; later readings and finance remain unchanged.',
      confirmLabel: 'Approve revised stock',
      tone: 'emerald',
      onConfirm: async () => {
        setConfirmDialog(null);
        setHistoryBusy(true);setErrorMsg(null);
        let failure:string|null=null;
        try{
          const res=await apiFetch('/api/v1/shifts/'+currentShift.id+'/historical-receipts/approve',{method:'POST',body:JSON.stringify({confirm:true,reviewToken:historyImpact.reviewToken})});
          if(!res.success)failure=res.error?.message||'Approval not confirmed.';
          else {setSuccessMsg('Historical receipt correction approved. Revised stock saved; subsequent records remain unchanged.');showToast('Revised stock approved.', 'success');}
        }catch{failure='Approval outcome uncertain. Refresh and verify before retrying.';}
        finally{await loadShifts(selectedOutletId,currentShift.id);await loadShiftData(currentShift.id);if(failure)setErrorMsg(failure);setHistoryBusy(false);}
      },
    });
  };
  const litres=(n:number|null)=>n===null?'Missing':(n/1000).toLocaleString('en-IN',{maximumFractionDigits:3})+' L';
  const workflowBusy = historyBusy || receiptApprovalBusy || loading || shiftListLoading || dipSubmitting || receiptSubmitting || computeSubmitting || manageActionBusy || showReceiptModal || !!managingReceiptId;
  const openShiftReadings = (shift?: OperationalShift) => {
    const target = shift || currentShift;
    if (target) remember(toWorkbenchSelection(target));
    navigate('daily-ops');
  };
  const goBackToShift = () => {
    if(workflowBusy || !currentShift) return;
    if(dipForm.productDipMm) {
      setConfirmDialog({
        title: 'Discard unsaved dip?',
        description: 'Leave the unsaved dip entry and open Shift & Readings?',
        confirmLabel: 'Discard & open',
        cancelLabel: 'Keep editing',
        tone: 'danger',
        onConfirm: () => { setConfirmDialog(null); openShiftReadings(currentShift); },
      });
      return;
    }
    openShiftReadings(currentShift);
  };
  const shiftReceiptSummary = summarizeShiftReceiptReadiness(receipts);
  const openingCoverage=tankDipCoverage(tankSnapshots,tankReadings,'OPENING');
  const closingCoverage=tankDipCoverage(tankSnapshots,tankReadings,'CLOSING');
  const visibleReceipts=filterStockReceipts(receipts,receiptFilter,receiptSearch);
  const isDecCutoverDay = independentDay;
  const visibleStages = getVisibleStockStages(isDecCutoverDay);
  const visibleStageIndex = Math.max(0, visibleStages.indexOf(activeTab));
  const stageLabels:Record<StockStage,string>={OPENING:'Opening Dip',RECEIPTS:'Fuel Receipts',CLOSING:'Closing Dip',RECONCILIATION:'Stock Check'};
  const changeStage=(next:StockStage)=>{
    if(workflowBusy)return;
    if(next!==activeTab){
      if(dipForm.productDipMm) {
        setConfirmDialog({
          title: 'Discard unsaved reading?',
          description: 'Discard the unsaved tank reading before switching tasks?',
          confirmLabel: 'Discard & switch',
          cancelLabel: 'Stay here',
          tone: 'danger',
          onConfirm: () => {
            setConfirmDialog(null);
            setDipForm({tankId:'',readingType:'OPENING',source:'MANUAL',productDipMm:'',waterDipMm:'0.000'});
            setShowDipForm(false); setActiveTab(next);
          },
        });
        return;
      }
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
  const draftSummary = allocationSummary(tankDrafts, tankSnapshots);
  const managingReceipt = managingReceiptId ? receipts.find(r => r.id === managingReceiptId) || null : null;
  const managingReceiptReadiness = managingReceipt
    ? evaluateReceiptCompletionReadiness(
        managingReceipt,
        tankReadings,
        managingReceipt.status==='VERIFIED'&&decantStartInput ? new Date(decantStartInput).toISOString() : managingReceipt.decantationStartedAt,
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
  const workQueue=receiptWorkQueue(shifts,selectedOutletId).filter(s=>stockDayState(s,stockDay)!=='CALCULATED');
  const stockAttention = !currentShift
    ? {tone:'info',title:'Choose an operational shift',detail:'Select a verified shift to view its saved stock and receipt records.'}
    : dailyCalculated
    ? {tone:'clear',title:'Daily stock reconciled',detail:'Verified DSR for '+currentShift.businessDate+'. No separate shift receipt approval is required. Historical records are unchanged.'}
    : independentDay
    ? {tone:dailyState==='PENDING'?'attention':'info',title:dailyState==='PENDING'?'Daily stock review pending':'Check daily stock status',detail:dailyReason}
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
          onClick={async () => { setStockDay(null);setStockRefresh(n=>n+1);if(receiptOnly){await loadShifts(selectedOutletId,selectedShiftId||undefined);if(selectedShiftId&&selectedRef.current===selectedShiftId)await loadShiftData(selectedShiftId);}else if(selectedShiftId)loadShiftData(selectedShiftId);else loadShifts(selectedOutletId); }}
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
              onChange={e => {
                const nextOutlet = e.target.value;
                if (dipForm.productDipMm) {
                  setConfirmDialog({
                    title: 'Discard unsaved dip?',
                    description: 'Discard the unsaved dip entry and switch retail outlet?',
                    confirmLabel: 'Discard & switch',
                    cancelLabel: 'Stay here',
                    tone: 'danger',
                    onConfirm: () => { setConfirmDialog(null); setSelectedOutletId(nextOutlet); },
                  });
                  return;
                }
                setSelectedOutletId(nextOutlet);
              }}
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
              onChange={e => {
                const nextShiftId = e.target.value;
                const apply = () => { setErrorMsg(null); chooseShift(shifts.find(s => s.id === nextShiftId) || null); };
                if (dipForm.productDipMm) {
                  setConfirmDialog({
                    title: 'Discard unsaved dip?',
                    description: 'Discard the unsaved dip entry and switch shift?',
                    confirmLabel: 'Discard & switch',
                    cancelLabel: 'Stay here',
                    tone: 'danger',
                    onConfirm: () => { setConfirmDialog(null); apply(); },
                  });
                  return;
                }
                apply();
              }}
              className="w-full bg-white text-[#17365D] text-sm font-semibold rounded-lg p-2.5 border border-[#D7E0EA] focus:border-orange-500 focus:outline-none disabled:opacity-60"
            >
              {shifts.length === 0 ? <option value="">{shiftListLoading?'Loading shifts…':'No shifts available'}</option> :
                <><option value="">Choose shift</option>{shifts.map(s => (
                  <option key={s.id} value={s.id}>{s.businessDate} · {s.shiftTemplateName || s.shiftTemplateCode || s.shiftTemplateId}{s.shiftTemplateName && s.shiftTemplateCode ? ' · '+s.shiftTemplateCode : ''} ({stockShiftLabel(s,stockDay,receiptOnly)})</option>
                ))}</>}
            </select>
          </div>
          {!receiptOnly && hasPermission(PERMISSIONS.SHIFTS_READ) && (
            <div className="flex flex-col justify-end">
              <button
                type="button"
                disabled={workflowBusy}
                onClick={goBackToShift}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#17365D]/25 bg-white px-4 py-2 text-xs font-semibold text-[#17365D] transition-colors hover:bg-[#F1F5F9] disabled:opacity-50 whitespace-nowrap"
              >
                <ClipboardList size={14} aria-hidden="true" />
                Open Shift &amp; Readings
              </button>
            </div>
          )}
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
        {!shiftListLoading&&workQueue.length===0?<p className="text-sm text-slate-600">No open or receipt-pending shifts in the loaded list. Historical records can be viewed below.</p>:<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{workQueue.map(s=><button key={s.id} type="button" disabled={workflowBusy} onClick={()=>{setErrorMsg(null);chooseShift(s);}} aria-pressed={s.id===selectedShiftId} className={'min-w-0 rounded-lg border p-3 text-left text-sm font-semibold disabled:opacity-50 '+(s.id===selectedShiftId?'border-[#17365D] bg-blue-50':'border-slate-200 bg-white')}><div>{s.businessDate} · {s.shiftTemplateName||s.shiftTemplateCode||s.shiftTemplateId}{s.shiftTemplateName && s.shiftTemplateCode ? ' · '+s.shiftTemplateCode : ''}</div><div className="mt-1 text-xs text-amber-800">{stockShiftLabel(s,stockDay,true)}</div></button>)}</div>}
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

      {/* Guided 1-2-3 daily stock steps on Dec 2026+ dates; full 4 steps including legacy receipts on older shifts. */}
      {!receiptOnly&&<section aria-label="Stock operations sections" className="dc-panel stock-workflow">
        <div className="dc-section-heading">
          <div>
            <p className="dc-eyebrow"><span/> {isDecCutoverDay ? 'DAILY 1-2-3 CHECK' : 'WORKFLOW'}</p>
            <h2>{isDecCutoverDay ? 'Daily tank stock check' : 'Stock workflow'}</h2>
            <p>{isDecCutoverDay ? 'Enter opening dip, enter closing dip, then verify Excess or Shortage.' : 'Choose an applicable task for this shift. Saved progress is shown below.'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {isDecCutoverDay && (
              <button
                type="button"
                onClick={() => navigate('independent-fuel-receipts')}
                className="text-xs font-semibold text-[#17365D] underline underline-offset-2 hover:text-[#C45E15]"
              >
                Open Fuel Receipt &amp; Decantation
              </button>
            )}
            <span className="stock-step-counter">Step {visibleStageIndex + 1} of {visibleStages.length}</span>
          </div>
        </div>
        <div className={`stock-workflow-grid ${isDecCutoverDay ? 'md:!grid-cols-3' : ''}`}>
        {[
          { id: 'OPENING', label: 'Opening Dip', icon: Droplets, color:'blue', hint: 'Starting fuel height in each tank', progress: openingCoverage.label },
          { id: 'RECEIPTS', label:'Fuel Receipts', icon: Fuel, color:'green', hint: 'Tankers & decantation', progress: dailyCalculated?'Verified daily receipts':independentDay?'Independent register':receipts.length?shiftReceiptSummary.pendingReceipts.length+' pending · '+receipts.length+' total':'No receipts recorded' },
          { id: 'CLOSING', label: 'Closing Dip', icon: Droplets, color:'cyan', hint: 'Ending fuel height in each tank', progress: closingCoverage.label },
          { id: 'RECONCILIATION', label: 'Stock Check', icon: Calculator, color:'indigo', hint: 'Expected vs actual — Excess or Shortage', progress: formatPlainStockCheckProgress(dailyCalculated?.tanks ?? null, reconciliation, reconciliationAvailable, independentDay) },
        ].filter(tab => visibleStages.includes(tab.id as StockStage)).map((tab,index) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button key={tab.id} disabled={workflowBusy} onClick={() => tab.id==='RECEIPTS'&&currentShift&&currentShift.businessDate>='2026-12-01'?navigate('independent-fuel-receipts'):changeStage(tab.id as StockStage)}
              type="button" aria-current={isActive ? 'step' : undefined} data-active={isActive} data-color={tab.color}
              className="stock-workflow-tile dc-task-tile">
              <div className="stock-tile-top"><span className="dc-card-icon"><Icon size={19} aria-hidden="true"/></span><span className="stock-tile-number">{String(index+1).padStart(2,'0')}</span></div>
              <strong>{tab.label}</strong>
              <small>{tab.hint}</small>
              <span className="stock-tile-progress tabular-nums">{loading?'Loading…':currentShift?tab.progress:'Select shift'}<ChevronRight size={14} aria-hidden="true"/></span>
            </button>
          );
        })}
        </div>
      </section>}

      {/* Read-only record counts from the currently selected operational shift. */}
      {!currentShift && (
        <div role="status" className="dc-panel stock-empty flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ClipboardList size={20} aria-hidden="true"/>
            <span>{loading||shiftListLoading?'Loading the selected shift…':shifts.length===0?'No shift is open for this pump yet. Open a shift in Shift & Readings to record tank dips.':'Select a verified shift above to view tank dips and stock check.'}</span>
          </div>
          {!loading && !shiftListLoading && hasPermission(PERMISSIONS.SHIFTS_READ) && (
            <button type="button" onClick={() => navigate('daily-ops')} className="min-h-[40px] rounded-lg bg-[#C45E15] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#a94f10] whitespace-nowrap">
              Open Shift &amp; Readings
            </button>
          )}
        </div>
      )}
      {currentShift && <section aria-label="Shift stock snapshot" className="dc-panel stock-overview">
        <div className="dc-section-heading">
          <div><h2>{receiptOnly?'Receipt overview':'Shift stock overview'}</h2><p>Current records for the selected shift — no sample data</p></div>
          <span className="stock-step-counter">Saved shift records</span>
        </div>
        <div className="stock-overview-grid">
          {[
            { label: 'Tanks', value: tankSnapshots.length, tone: 'blue', icon:Layers },
            { label: 'Dip readings', value: tankReadings.length, tone: 'orange', icon:Droplets },
            { label: independentDay?'Reviewed daily receipts':'Fuel receipts', value: independentDay?(verifiedDay?.independentIncoming?.status==='AVAILABLE'?verifiedDay.independentIncoming.reviewedReceiptCount:'—'):receipts.length, tone: 'green', icon:Fuel },
            { label: independentDay?'Original pending receipts':'Pending receipts', value: shiftReceiptSummary.pendingReceipts.length, tone: 'purple', icon:Clock },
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
          {currentShift.status==='OPEN' && hasPermission(PERMISSIONS.TANK_STOCK_WRITE) && !showDipForm && (
            <div className="dc-panel stock-form-launch flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-600">Record {activeTab === 'OPENING' ? 'opening' : 'closing'} tank dips right here, or batch-enter them with nozzle meters in Shift &amp; Readings.</p>
              <div className="flex flex-wrap items-center gap-2">
                {hasPermission(PERMISSIONS.SHIFTS_READ) && (
                  <button type="button" disabled={workflowBusy} onClick={() => openShiftReadings(currentShift)} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap">
                    Enter dips in Shift &amp; Readings
                  </button>
                )}
                <button type="button" disabled={workflowBusy} onClick={() => startDip()} className="min-h-[40px] rounded-lg bg-[#C45E15] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50 whitespace-nowrap">
                  + Record {activeTab === 'OPENING' ? 'opening' : 'closing'} dip
                </button>
              </div>
            </div>
          )}
          {currentShift?.status === 'OPEN' && hasPermission(PERMISSIONS.TANK_STOCK_WRITE) && showDipForm && (
            <form onSubmit={handleRecordDip} className="dc-panel stock-dip-form bg-white p-4 md:p-5 rounded-xl border border-[#E2E8F0] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#17365D] flex items-center gap-2">
                  <Droplets className="w-4 h-4 text-[#C45E15]" aria-hidden="true" />
                  Record {activeTab === 'OPENING' ? 'Opening' : 'Closing'} Dip Reading
                </h3>
                {(() => {
                  const selTank = tankSnapshots.find(t => t.tankId === dipForm.tankId);
                  return selTank?.capacityLitresStr ? (
                    <span className="text-xs text-slate-500 tabular-nums">Tank #{selTank.tankNumber} capacity · {selTank.capacityLitresStr} L</span>
                  ) : null;
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="dip-tank-select" className="block text-xs font-semibold text-slate-700 mb-1">Tank</label>
                  <select
                    id="dip-tank-select"
                    value={dipForm.tankId}
                    onChange={e => setDipForm({ ...dipForm, tankId: e.target.value })}
                    required
                    className="w-full min-h-[42px] bg-white text-[#17365D] text-sm font-semibold rounded-lg px-3 py-2 border border-slate-300 focus:border-[#17365D] focus:outline-none"
                  >
                    <option value="">Select Tank</option>
                    {tankSnapshots.map(t => (
                      <option key={t.tankId} value={t.tankId}>
                        Tank #{t.tankNumber} ({t.productCode}){t.capacityLitresStr ? ` · ${t.capacityLitresStr} L` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dip-source-select" className="block text-xs font-semibold text-slate-700 mb-1">Source</label>
                  <select
                    id="dip-source-select"
                    value={dipForm.source}
                    onChange={e => setDipForm({ ...dipForm, source: e.target.value as 'MANUAL' | 'ATG' })}
                    className="w-full min-h-[42px] bg-white text-[#17365D] text-sm font-semibold rounded-lg px-3 py-2 border border-slate-300 focus:border-[#17365D] focus:outline-none"
                  >
                    <option value="MANUAL">Manual dip rod</option>
                    <option value="ATG">Automatic tank gauge (ATG)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="dip-product-input" className="block text-xs font-semibold text-slate-700 mb-1">Fuel Dip (mm)</label>
                  <input
                    id="dip-product-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 1250.000"
                    value={dipForm.productDipMm}
                    onChange={e => setDipForm({ ...dipForm, productDipMm: e.target.value })}
                    required
                    className="w-full min-h-[42px] bg-white text-[#17365D] text-sm font-semibold rounded-lg px-3 py-2 border border-slate-300 focus:border-[#17365D] focus:outline-none font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="dip-water-input" className="block text-xs font-semibold text-slate-700 mb-1">Water Dip (mm)</label>
                  <input
                    id="dip-water-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="0.000"
                    value={dipForm.waterDipMm}
                    onChange={e => setDipForm({ ...dipForm, waterDipMm: e.target.value })}
                    className="w-full min-h-[42px] bg-white text-[#17365D] text-sm font-semibold rounded-lg px-3 py-2 border border-slate-300 focus:border-[#17365D] focus:outline-none font-mono tabular-nums"
                  />
                </div>
              </div>

              <p className="text-xs text-slate-500">Check the water paste line before saving — keep water dip at 0.000 only if zero water was confirmed. Fuel volume is calculated automatically from the saved tank chart.</p>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={dipSubmitting}
                  onClick={() => {
                    const reset = () => {
                      setDipForm({ tankId: '', readingType: 'OPENING', source: 'MANUAL', productDipMm: '', waterDipMm: '0.000' });
                      setShowDipForm(false);
                    };
                    if (dipForm.productDipMm) {
                      setConfirmDialog({
                        title: 'Discard unsaved dip?',
                        description: 'Discard unsaved dip reading?',
                        confirmLabel: 'Discard',
                        cancelLabel: 'Keep editing',
                        tone: 'danger',
                        onConfirm: () => { setConfirmDialog(null); reset(); },
                      });
                      return;
                    }
                    reset();
                  }}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={dipSubmitting || loading}
                  className="min-h-[40px] px-4 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-50"
                >
                  {dipSubmitting ? 'Saving...' : `Save ${activeTab === 'OPENING' ? 'Opening' : 'Closing'} Dip`}
                </button>
              </div>
            </form>
          )}

          {/* Snapshot Tanks Readings Table */}
          <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
            <div className="dc-detail-heading flex flex-wrap items-center justify-between gap-3">
              <div className="dc-detail-title">
                <span className="dc-detail-icon" data-color={activeTab==='OPENING'?'blue':'cyan'}><Droplets size={20} aria-hidden="true"/></span>
                <div><h2>{activeTab==='OPENING'?'Opening Tank Dips':'Closing Tank Dips'}</h2><p>Saved height measurements and calculated fuel stock for each tank.</p></div>
              </div>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">{activeTab==='OPENING'?openingCoverage.label:closingCoverage.label}</span>
            </div>

            <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
              <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] border-b border-slate-200">
                  <tr>
                    <th className="p-3">Tank</th>
                    <th className="p-3">Fuel</th>
                    <th className="p-3 text-right">Dip (mm)</th>
                    <th className="p-3 text-right">Water (mm)</th>
                    <th className="p-3 text-right">Fuel Volume (L)</th>
                    <th className="p-3">Source</th>
                    <th className="p-3">Time</th>
                    <th className="p-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {tankSnapshots.map(ts => {
                    const reading = tankReadings.find(r => r.tankId === ts.tankId && r.readingType === activeTab);
                    return (
                      <tr key={ts.tankId} className="hover:bg-[#F8FAFC]">
                        <td className="p-3 font-semibold text-[#17365D] tabular-nums">Tank #{ts.tankNumber}</td>
                        <td className="p-3"><span className="font-semibold text-[#172B4D]">{ts.productCode}</span>{ts.productName ? <span className="ml-1.5 text-slate-500">{ts.productName}</span> : null}</td>
                        <td className="p-3 text-right font-mono tabular-nums text-slate-800">{reading ? reading.productDipMmStr : '—'}</td>
                        <td className="p-3 text-right font-mono tabular-nums text-slate-600">{reading ? reading.waterDipMmStr : '—'}</td>
                        <td className="p-3 text-right font-mono tabular-nums font-semibold text-[#17365D]">
                          {reading ? `${reading.netProductVolumeStr} L` : <span className="text-red-700 font-normal font-sans">Missing</span>}
                        </td>
                        <td className="p-3 text-slate-600">{reading ? (reading.source === 'ATG' ? 'ATG' : 'Manual') : '—'}</td>
                        <td className="p-3 text-slate-500 tabular-nums">{reading?.recordedAt ? new Date(reading.recordedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                        <td className="p-3 text-right">
                          {reading ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 size={14} aria-hidden="true"/> Saved</span>
                          ) : currentShift.status === 'OPEN' && hasPermission(PERMISSIONS.TANK_STOCK_WRITE) ? (
                            <button
                              type="button"
                              disabled={workflowBusy}
                              onClick={() => {
                                if (dipForm.productDipMm) {
                                  setConfirmDialog({
                                    title: 'Discard unsaved dip?',
                                    description: 'Discard unsaved dip reading and start a new tank reading?',
                                    confirmLabel: 'Discard',
                                    cancelLabel: 'Keep editing',
                                    tone: 'danger',
                                    onConfirm: () => { setConfirmDialog(null); startDip(ts.tankId); },
                                  });
                                  return;
                                }
                                startDip(ts.tankId);
                              }}
                              className="text-xs font-semibold text-[#C45E15] underline underline-offset-2 hover:text-[#17365D]"
                            >
                              Record dip
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-slate-500">Not recorded</span>
                          )}
                        </td>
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
              <div><h2>Tanker Fuel Deliveries</h2><p>Original stock-linked records and authorized corrections. Open the unified register for independent receipt documents.</p>{receiptOnly&&<button type="button" disabled={workflowBusy} className="text-xs font-semibold underline text-[#17365D]" onClick={()=>navigate('independent-fuel-receipts')}>Back to Fuel Receipt &amp; Decantation register</button>}</div>
            </div>
            {currentShift.businessDate<'2026-12-01' && receiptWritable(currentShift) && hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) && (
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

              {currentShift.businessDate>='2026-12-01'&&<div className="dc-panel p-3 text-sm"><strong>Receipt entry is independent from 1 December 2026.</strong><p>This screen retains historical evidence and stock review. Enter tanker documents in the unified register.</p><button type="button" className="font-semibold underline" onClick={()=>navigate('independent-fuel-receipts')}>Open Fuel Receipt &amp; Decantation</button></div>}
              {independentDay&&<div className="dc-panel p-3 text-sm"><strong>{dailyCalculated?'DAILY STOCK RECONCILED':dailyState==='PENDING'?'DAILY STOCK PENDING':'CHECK DAILY STOCK'}</strong><p>{dailyCalculated?'Reviewed daily receipt quantities included in DSR. No separate approval required.':dailyReason}</p>{hasPermission(PERMISSIONS.REPORTS_READ)&&<button type="button" onClick={openDayDsr} className="font-semibold underline">Open day DSR</button>}{dailyStockActions}</div>}
              {!independentDay&&receiptOnly&&currentShift.status==='OPEN'&&<div className="dc-panel p-4"><strong>Receipt work — PENDING</strong><p className="text-sm text-slate-600">Add or complete deliveries whenever they occur. After daily readings close, the authorized manager can approve all deliveries or confirm no delivery and save final stock. Finance is a separate operation.</p></div>}
              {deferredReceiptPending && !history && !independentDay && <div className="dc-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div><strong>Fuel receipt &amp; decantation — PENDING</strong><p className="text-sm text-slate-600">Daily readings are locked. Add each delivery, complete tank dips, and approve all receipts. Stock reconciliation remains provisional until approval.</p></div>
                {hasPermission(PERMISSIONS.SHIFTS_CLOSE)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE)&&hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ)&&<button type="button" disabled={workflowBusy||!shiftReceiptSummary.allReceiptsFinalized} onClick={approveReceiptWork} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{receiptApprovalBusy?'Approving...':receipts.length?'Approve receipts & final stock':currentShift.businessDate>='2026-12-01'?'No-delivery confirmation: use DSR':'Confirm no delivery & final stock'}</button>}
              </div>}
              {history&&<section className="dc-panel p-4 space-y-3" aria-label="Historical correction impact">
                <div><h3 className="font-bold">Historical correction · {history.status.replace('_',' ')}</h3><p className="text-sm text-slate-600">Authorized {new Date(history.authorizedAt).toLocaleString()} · {history.reason}</p><p className="text-sm text-slate-600">Add actual dated deliveries and PRE/POST dips. Daily readings and finalized finance remain locked; historical approval requires stock impact review.</p></div>
                {history.status!=='REVIEW_REQUIRED'&&<button type="button" className="rounded-lg border border-[#17365D] px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={workflowBusy||(history.status==='PENDING'&&!shiftReceiptSummary.allReceiptsFinalized)} onClick={previewHistory}>{history.status==='COMPLETED'?'View approved impact':'Review revised stock & subsequent dates'}</button>}
                {historyImpact&&<div className="space-y-3"><p className="text-sm font-semibold">{historyImpact.newReceipts} new completed deliveries · {historyImpact.subsequentShifts} subsequent shifts checked</p><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Tank','Receipt before','Receipt after','Variance before','Variance after','Physical closing'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{historyImpact.tanks.map(t=><tr key={t.tankId} className="border-t"><td className="p-2">T{t.tankNumber}</td>{[t.beforeReceipt,t.afterReceipt,t.beforeVariance,t.afterVariance,t.physicalClosing].map((n,i)=><td key={i} className="p-2">{litres(n)}</td>)}</tr>)}</tbody></table></div>
                <h4 className="font-semibold">Subsequent stock continuity (read-only)</h4><p className="text-sm">Gaps and missing evidence require review. No later readings or financial amounts are changed.</p>
                {historyImpact.continuity.length===0?<p className="text-sm">No subsequent saved shifts for affected tanks.</p>:<div className="overflow-auto max-h-80"><table className="w-full text-sm text-left"><thead><tr>{['Date','Tank','Previous closing','Opening','Gap','Status'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{historyImpact.continuity.map(t=><tr key={t.shiftId+t.tankId} className="border-t"><td className="p-2">{t.businessDate}</td><td className="p-2">T{t.tankNumber}</td><td className="p-2">{litres(t.previousClosing)}</td><td className="p-2">{litres(t.opening)}</td><td className="p-2">{litres(t.gap)}</td><td className={'p-2 font-semibold '+(t.status==='MATCH'?'text-emerald-700':'text-amber-800')}>{t.status}</td></tr>)}</tbody></table></div>}
                {history.status==='PENDING'&&canApproveHistory&&<button type="button" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={workflowBusy} onClick={approveHistory}>Approve historical correction &amp; revised stock</button>}</div>}
              </section>}
              {!independentDay&&currentShift?.deferredReceiptStatus==='COMPLETED' && <div className="dc-panel p-3 text-emerald-700 font-semibold">Receipt work approved · final stock saved · read-only</div>}
              {!independentDay&&currentShift?.deferredReceiptStatus==='REVIEW_REQUIRED' && <div className="dc-panel p-3 text-amber-800 font-semibold">Approval outcome requires authorized review. Do not retry until verified.</div>}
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
                        {shiftReceiptSummary.pendingReceipts.length} {shiftReceiptSummary.pendingReceipts.length === 1 ? 'delivery' : 'deliveries'} pending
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
                    ? 'Open Continue Receipt on the delivery you want to finish. Saved readings remain pending until the receipt is completed.'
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
                          {receiptStatusLabel(rcpt.status)}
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
                        {canEditReceiptDetails(rcpt)&&<button type="button" className="receipt-secondary" onClick={()=>openEditReceipt(rcpt)}>Edit Receipt</button>}

                      </div>
                    )}
                  </div>

                  <div className="receipt-card-summary">
                    <div><span>Invoice quantity</span><strong>{formatMilliunits((rcpt.lines||[]).reduce((sum,l)=>sum+l.invoiceQuantityMilliunits,0))} L</strong></div>
                    <div><span>Receiving tanks</span><strong>{rcpt.lines?.length||0}</strong></div>
                    <div><span>Before / after dips</span><strong>{(rcpt.lines||[]).reduce((sum,l)=>sum+Number(!!tankReadings.find(r=>r.id===l.preDecantReadingId))+Number(!!tankReadings.find(r=>r.id===l.postDecantReadingId)),0)} / {(rcpt.lines?.length||0)*2}</strong></div>
                  </div>
                  <div className="receipt-tank-chips">{rcpt.lines?.map(l=><span key={l.id}>Tank {l.tankNumber} · {fuelLabel(l.productCode,l.productName)} · <b>{l.invoiceQuantityStr||formatMilliunits(l.invoiceQuantityMilliunits)} L</b></span>)}</div>
                  {!isFinalized && <div className="receipt-next"><Clock size={16}/><div><strong>Next: {receiptNextAction(rcpt.status,readiness.allLinesHaveReadings)}</strong><p>{readiness.lineReadiness.filter(l=>l.isLineReady).length} of {rcpt.lines?.length||0} tanks have both valid dips.</p></div></div>}
                  <details className="rounded-lg border border-slate-200">
                    <summary className="cursor-pointer p-3 text-sm font-semibold text-[#17365D]">View quantities, readings &amp; quality details</summary>
                    {!isFinalized&&readiness.missingRequirements.length>0&&<ul className="list-disc list-inside p-3 text-xs text-slate-600">{readiness.missingRequirements.map((req,i)=><li key={i}>{req}</li>)}</ul>}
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
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    l.qualityStatus === 'PASS'
                                      ? 'bg-emerald-500/15 text-emerald-800'
                                      : l.qualityStatus === 'OUT_OF_TOLERANCE'
                                      ? 'bg-red-500/15 text-red-800'
                                      : 'bg-[#E8EEF5] text-[#475569]'
                                  }`}
                                >
                                  {formatQualityStatusLabel(l.qualityStatus)}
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

      {/* Tab Content: RECONCILIATION (Stock Check) */}
      {currentShift && activeTab === 'RECONCILIATION' && (() => {
        const dailyTotals = dailyCalculated ? summarizeDailyTanks(dailyCalculated.tanks) : null;
        const shiftTotals = summarizeShiftReconciliation(reconciliation);
        const primaryTotals = selectPrimaryStockTotals(independentDay, dailyTotals, shiftTotals);
        const primaryVariance = primaryTotals ? formatVarianceDisplay(primaryTotals.varianceMilliunits) : null;
        const varianceTextClass = (tone: 'success' | 'error' | 'warning' | 'neutral') =>
          tone === 'error' ? 'text-red-700' : tone === 'warning' ? 'text-amber-700' : tone === 'success' ? 'text-emerald-700' : 'text-slate-600';

        const renderShiftTables = () => (
          !reconciliation ? (
            <div className="p-8 text-center bg-white rounded-xl border border-[#E2E8F0] text-slate-600 text-sm">
              {independentDay
                ? 'No separate shift-level stock check saved for this shift. Use the Daily Stock Check above.'
                : reconciliationAvailable
                ? 'No stock check saved yet. Enter Opening and Closing dips, then click Check Stock Now.'
                : 'Stock check is unavailable right now. Refresh or check access before relying on this view.'}
            </div>
          ) : (
            <div className="space-y-4">
              {/* By Tank Table */}
              <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
                <div className="dc-detail-heading">
                  <div className="dc-detail-title">
                    <span className="dc-detail-icon" data-color="blue"><Layers size={19} aria-hidden="true"/></span>
                    <div><h2>Tank-by-Tank Check</h2><p>Expected stock compared against actual closing dip for each tank.</p></div>
                  </div>
                </div>
                <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
                  <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                    <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] border-b border-slate-200">
                      <tr>
                        <th className="p-3">Tank</th>
                        <th className="p-3">Fuel</th>
                        <th className="p-3 text-right">Opening</th>
                        <th className="p-3 text-right">Received</th>
                        <th className="p-3 text-right">Sold</th>
                        <th className="p-3 text-right">Expected</th>
                        <th className="p-3 text-right">Actual Dip</th>
                        <th className="p-3 text-right">Difference</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reconciliation.byTank.map(t => {
                        const v = formatVarianceFromString(t.varianceStr, t.varianceStatus);
                        return (
                          <tr key={t.tankId} className="hover:bg-[#F8FAFC]">
                            <td className="p-3 font-semibold text-[#17365D] tabular-nums">Tank #{t.tankNumber}</td>
                            <td className="p-3 font-semibold text-[#172B4D]">{t.productCode}</td>
                            <td className="p-3 text-right font-mono tabular-nums">{t.openingStockStr ?? '—'} L</td>
                            <td className="p-3 text-right font-mono tabular-nums text-emerald-700">+{t.receiptQuantityStr} L</td>
                            <td className="p-3 text-right font-mono tabular-nums text-slate-700">−{t.salesQuantityStr} L</td>
                            <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-800">{t.theoreticalClosingStockStr ?? '—'} L</td>
                            <td className="p-3 text-right font-mono tabular-nums font-semibold text-[#17365D]">{t.physicalClosingStockStr ?? '—'} L</td>
                            <td className={`p-3 text-right font-semibold tabular-nums whitespace-nowrap ${varianceTextClass(v.tone)}`}>{v.label}{v.statusMismatch && <span className="block text-xs font-normal text-amber-800 whitespace-normal">Saved status mismatch — review</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* By Product Summary */}
              <div className="dc-detail-panel stock-data-panel bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
                <div className="dc-detail-heading">
                  <div className="dc-detail-title">
                    <span className="dc-detail-icon" data-color="purple"><Calculator size={19} aria-hidden="true"/></span>
                    <div><h2>Fuel-Wise Totals</h2><p>Combined totals grouped by fuel type.</p></div>
                  </div>
                </div>
                <div className="stock-table-scroll overflow-x-auto" role="region" aria-label="Scrollable stock table" tabIndex={0}>
                  <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                    <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] border-b border-slate-200">
                      <tr>
                        <th className="p-3">Fuel</th>
                        <th className="p-3 text-right">Opening</th>
                        <th className="p-3 text-right">Received</th>
                        <th className="p-3 text-right">Sold</th>
                        <th className="p-3 text-right">Expected</th>
                        <th className="p-3 text-right">Actual Dip</th>
                        <th className="p-3 text-right">Difference</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reconciliation.byProduct.map(p => {
                        const v = formatVarianceFromString(p.varianceStr, p.varianceStatus);
                        return (
                          <tr key={p.productId} className="hover:bg-[#F8FAFC]">
                            <td className="p-3 font-semibold text-[#172B4D]">{p.productCode}{p.productName ? <span className="ml-1.5 font-normal text-slate-500">{p.productName}</span> : null}</td>
                            <td className="p-3 text-right font-mono tabular-nums">{p.openingStockStr ?? '—'} L</td>
                            <td className="p-3 text-right font-mono tabular-nums text-emerald-700">+{p.receiptQuantityStr} L</td>
                            <td className="p-3 text-right font-mono tabular-nums text-slate-700">−{p.salesQuantityStr} L</td>
                            <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-800">{p.theoreticalClosingStockStr ?? '—'} L</td>
                            <td className="p-3 text-right font-mono tabular-nums font-semibold text-[#17365D]">{p.physicalClosingStockStr ?? '—'} L</td>
                            <td className={`p-3 text-right font-semibold tabular-nums whitespace-nowrap ${varianceTextClass(v.tone)}`}>{v.label}{v.statusMismatch && <span className="block text-xs font-normal text-amber-800 whitespace-normal">Saved status mismatch — review</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )
        );

        return (
          <div className="stock-task-content space-y-4">
            {/* Plain-English Formula Strip */}
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                <span className="font-semibold text-[#17365D]">How it works:</span>
                <span>Opening Stock</span>
                <span aria-hidden="true">+</span>
                <span>Tanker Received</span>
                <span aria-hidden="true">−</span>
                <span>Meter Sales</span>
                <span aria-hidden="true">=</span>
                <span className="text-slate-900 font-semibold">Expected Stock</span>
                <span className="text-slate-400">vs</span>
                <span className="text-slate-900 font-semibold">Actual Dip</span>
                <span aria-hidden="true">→</span>
                <span className="text-emerald-700 font-semibold">Excess</span>
                <span className="text-slate-400">/</span>
                <span className="text-red-700 font-semibold">Shortage</span>
              </div>
              {currentShift?.status === 'OPEN' && hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ) && !independentDay && (
                <button
                  type="button"
                  disabled={workflowBusy}
                  onClick={handleComputeReconciliation}
                  className="min-h-[40px] px-4 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  <Calculator className="w-4 h-4" aria-hidden="true" />
                  {computeSubmitting ? 'Checking...' : 'Check Stock Now'}
                </button>
              )}
            </div>

            {/* Daily pending status must never display historical totals as verified daily stock. */}
            {independentDay && !dailyCalculated && (
              <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                Daily stock is not verified. Historical shift figures are available separately below and are not final daily totals.
              </div>
            )}
            {/* 4-Figure Summary Strip */}
            {primaryTotals && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Stock check summary">
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">Total Opening</p>
                  <p className="mt-1 text-lg font-bold text-[#17365D] tabular-nums">{formatLitresClean(primaryTotals.openingMilliunits)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">Total Received</p>
                  <p className="mt-1 text-lg font-bold text-emerald-700 tabular-nums">+{formatLitresClean(primaryTotals.receivedMilliunits)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">Total Sales</p>
                  <p className="mt-1 text-lg font-bold text-slate-800 tabular-nums">−{formatLitresClean(primaryTotals.salesMilliunits)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">Overall Difference</p>
                  <p className={`mt-1 text-lg font-bold tabular-nums ${primaryVariance ? varianceTextClass(primaryVariance.tone) : 'text-slate-600'}`}>
                    {primaryVariance ? primaryVariance.label : 'Dip missing'}
                  </p>
                </div>
              </div>
            )}

            {/* Primary Daily Stock Check on Dec 2026+ dates */}
            {independentDay && (
              <div className="dc-panel p-4 md:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Daily Stock Check · {currentShift.businessDate}</h2>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {dailyCalculated ? formatDailyStockBasisLabel(dailyCalculated.basis) : dailyReason}
                    </p>
                  </div>
                  {hasPermission(PERMISSIONS.REPORTS_READ) && (
                    <button type="button" onClick={openDayDsr} className="text-xs font-semibold text-[#17365D] underline underline-offset-2 hover:text-[#C45E15]">
                      Open day DSR
                    </button>
                  )}
                </div>

                {dailyCalculated && (
                  <div className="stock-table-scroll overflow-x-auto rounded-lg border border-slate-200" role="region" aria-label="Daily stock check table" tabIndex={0}>
                    <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                      <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] border-b border-slate-200">
                        <tr>
                          <th className="p-3">Tank</th>
                          <th className="p-3">Fuel</th>
                          <th className="p-3 text-right">Opening</th>
                          <th className="p-3 text-right">Received</th>
                          <th className="p-3 text-right">Sold</th>
                          <th className="p-3 text-right">Expected</th>
                          <th className="p-3 text-right">Actual Dip</th>
                          <th className="p-3 text-right">Difference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {dailyCalculated.tanks.map(t => {
                          const code = verifiedDay?.byProduct.find(p => p.productId === t.productId)?.productCode || t.productId;
                          const v = formatVarianceDisplay(t.varianceMilliunits);
                          return (
                            <tr key={t.tankId} className="hover:bg-[#F8FAFC]">
                              <td className="p-3 font-semibold text-[#17365D] tabular-nums">Tank #{t.tankNumber}</td>
                              <td className="p-3 font-semibold text-[#172B4D]">{code}</td>
                              <td className="p-3 text-right font-mono tabular-nums">{formatLitresClean(t.openingMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums text-emerald-700">+{formatLitresClean(t.receiptsMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums text-slate-700">−{formatLitresClean(t.netSalesMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-800">{formatLitresClean(t.bookClosingMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums font-semibold text-[#17365D]">{formatLitresClean(t.physicalClosingMilliunits)}</td>
                              <td className={`p-3 text-right font-semibold tabular-nums whitespace-nowrap ${varianceTextClass(v.tone)}`}>{v.label}{v.statusMismatch && <span className="block text-xs font-normal text-amber-800 whitespace-normal">Saved status mismatch — review</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {dailyCalculated && verifiedDay && verifiedDay.byProduct.length > 0 && (
                  <div className="stock-table-scroll overflow-x-auto rounded-lg border border-slate-200" role="region" aria-label="Fuel-wise daily totals" tabIndex={0}>
                    <table className="stock-data-table w-full text-left text-xs text-[#475569]">
                      <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] border-b border-slate-200">
                        <tr>
                          <th className="p-3">Fuel</th>
                          <th className="p-3 text-right">Opening</th>
                          <th className="p-3 text-right">Received</th>
                          <th className="p-3 text-right">Sold</th>
                          <th className="p-3 text-right">Expected</th>
                          <th className="p-3 text-right">Actual Dip</th>
                          <th className="p-3 text-right">Difference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {groupDailyTanksByProduct(dailyCalculated.tanks, verifiedDay.byProduct).map(p => {
                          const v = formatVarianceDisplay(p.varianceMilliunits);
                          return (
                            <tr key={p.productId} className="hover:bg-[#F8FAFC]">
                              <td className="p-3 font-semibold text-[#172B4D]">{p.productCode}{p.productName ? <span className="ml-1.5 font-normal text-slate-500">{p.productName}</span> : null}</td>
                              <td className="p-3 text-right font-mono tabular-nums">{formatLitresClean(p.openingMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums text-emerald-700">+{formatLitresClean(p.receiptsMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums text-slate-700">−{formatLitresClean(p.netSalesMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-800">{formatLitresClean(p.bookClosingMilliunits)}</td>
                              <td className="p-3 text-right font-mono tabular-nums font-semibold text-[#17365D]">{formatLitresClean(p.physicalClosingMilliunits)}</td>
                              <td className={`p-3 text-right font-semibold tabular-nums whitespace-nowrap ${varianceTextClass(v.tone)}`}>{v.label}{v.statusMismatch && <span className="block text-xs font-normal text-amber-800 whitespace-normal">Saved status mismatch — review</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {dailyStockActions}
              </div>
            )}

            {!independentDay && deferredReceiptPending && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                Provisional stock only — tanker deliveries are still pending confirmation. Final stock will update after approval.
              </div>
            )}

            {/* Pre-Dec shifts show the shift stock tables directly; Dec 2026+ tucks older shift record inside a collapsed drawer */}
            {independentDay ? (
              <details className="rounded-xl border border-slate-200 bg-white">
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-[#17365D]">
                  Historical shift record (read-only)
                </summary>
                <div className="border-t border-slate-200 p-4 space-y-3">
                  {currentShift?.status === 'OPEN' && hasPermission(PERMISSIONS.STOCK_RECONCILIATION_READ) && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={workflowBusy}
                        onClick={handleComputeReconciliation}
                        className="min-h-[38px] px-3.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-[#17365D] text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                        {computeSubmitting ? 'Checking...' : 'Check Shift Snapshot'}
                      </button>
                    </div>
                  )}
                  {renderShiftTables()}
                </div>
              </details>
            ) : (
              renderShiftTables()
            )}
          </div>
        );
      })()}

      {!receiptOnly && currentShift && (
        <div className="dc-panel stock-task-footer">
          <button
            type="button"
            disabled={workflowBusy || visibleStageIndex === 0}
            onClick={() => changeStage(visibleStages[visibleStageIndex - 1])}
            className="text-sm font-semibold text-[#17365D] disabled:opacity-40"
          >
            <ArrowLeft size={14} aria-hidden="true"/> Previous step
          </button>
          <span className="text-xs text-slate-500 tabular-nums">
            {stageLabels[activeTab]} · {visibleStageIndex + 1} of {visibleStages.length}
          </span>
          {visibleStageIndex < visibleStages.length - 1 ? (
            <button
              type="button"
              disabled={workflowBusy}
              onClick={() => changeStage(visibleStages[visibleStageIndex + 1])}
              className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              Next: {stageLabels[visibleStages[visibleStageIndex + 1]]} <ArrowRight size={14} aria-hidden="true"/>
            </button>
          ) : hasPermission(PERMISSIONS.SHIFTS_READ) ? (
            <button
              type="button"
              disabled={workflowBusy}
              onClick={goBackToShift}
              className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              Open Shift &amp; Readings
            </button>
          ) : <span />}
        </div>
      )}

      {/* Manage Fuel Receipt Lifecycle & Decantation Modal */}
      {managingReceipt && managingReceiptReadiness && (()=>{
        const rcpt=managingReceipt;
        const readiness=managingReceiptReadiness;
        const lines=rcpt.lines||[];
        const activeLine=lines.find(l=>l.id===activeReceiptLineId)||lines[0];
        const canEdit=!!currentShift&&receiptWritable(currentShift)&&!isFinalizedReceipt(rcpt)&&hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE);
        const canFinalize=canEdit&&(!deferredReceiptPending||hasPermission(PERMISSIONS.SHIFTS_CLOSE)||!!userCtx?.roles.includes('ADMIN'));
        const crossEvidence=tankReadings.some(r=>lines.some(l=>r.notes?.startsWith('[CROSS_SHIFT_RECEIPT:'+l.id+']')));
        const ready=readiness.lineReadiness.filter(l=>l.isLineReady).length;
        const dipDirty=Object.values(lineForms).some(f=>f.preProductDipMm.trim()||f.postProductDipMm.trim());
        const qualityDirty=lines.some(l=>{const f=lineForms[l.id];return f&&(f.density.trim()!==(l.densityStr||'')||f.invoiceDensity.trim()!==(l.invoiceDensityStr||'')||f.temperature.trim()!==(l.temperatureStr||''));});
        const canCancel=!crossEvidence&&canFinalize&&!(currentShift?.status==='CLOSED'&&(rcpt.status==='DECANTED'||lines.some(l=>l.postDecantReadingId)));
        const close=()=>{
          if(manageActionBusy)return;
          const unsaved=qualityDirty||Object.values(lineForms).some(f=>f.preProductDipMm||f.postProductDipMm)||(!rcpt.decantationStartedAt&&!!decantStartInput)||(!rcpt.decantationCompletedAt&&!!decantCompleteInput);
          if(!unsaved){closeManageReceiptModal();return;}
          setConfirmDialog({
            title: 'Discard unsaved fields?',
            description: 'Unsaved fields will be discarded. Saved readings and receipt progress will remain.',
            confirmLabel: 'Discard & close',
            cancelLabel: 'Keep editing',
            tone: 'danger',
            onConfirm: () => { setConfirmDialog(null); closeManageReceiptModal(); },
          });
        };
        const step=rcpt.status==='ARRIVED'?0:rcpt.status==='VERIFIED'?1:rcpt.status==='DECANTED'?2:3;
        return <div className="receipt-overlay">
          <div className="receipt-dialog receipt-dialog-wide" role="dialog" aria-modal="true" aria-labelledby="manage-receipt-title">
            <header className="receipt-dialog-header">
              <div className="min-w-0"><p className="receipt-eyebrow">{selectedOutlet?.name} · {currentShift?.businessDate}</p><h3 id="manage-receipt-title">Tanker {rcpt.ttNumber}</h3><p>Invoice {rcpt.invoiceNumber} · {rcpt.invoiceDate} · {receiptStatusLabel(rcpt.status)}</p><p>Arrival: {new Date(rcpt.arrivalAt).toLocaleString()}</p></div>
              <button type="button" aria-label="Close receipt" disabled={manageActionBusy} className="receipt-quiet" onClick={close}><X size={20}/></button>
            </header>
            <div className="receipt-steps receipt-steps-four">
              {['Verify tanker','Tank readings','Review & complete','Completed'].map((label,i)=><div key={label} data-active={step===i&&rcpt.status!=='CANCELLED'} data-done={step>i&&rcpt.status!=='CANCELLED'}><span>{step>i&&rcpt.status!=='CANCELLED'?<Check size={14}/>:i+1}</span>{label}</div>)}
            </div>
            <div className="iocl-scroll-panel receipt-dialog-body space-y-4">
              {manageModalError&&<div role="alert" className="receipt-alert" data-tone="error">{manageModalError}</div>}
              {manageModalSuccess&&<div role="status" className="receipt-alert" data-tone="success">{manageModalSuccess}</div>}
              {!canEdit&&<div className="receipt-alert">Read-only receipt. The saved delivery cannot be edited in this shift or by your role.</div>}
              {showCancelSection ? <section className="receipt-subpanel space-y-3">
                <h4 className="receipt-section-title text-red-800">Cancel this receipt?</h4>
                <p className="receipt-help">Cancellation preserves the audit record and excludes this receipt from stock. Use only for an incorrect or undelivered receipt.</p>
                {!canCancel?<div className="receipt-alert">Cancellation requires manager authority and is not available for a closed-shift receipt with physical delivery evidence.</div>:<><label className="receipt-field">Reason for cancellation<input value={cancellationReasonInput} onChange={e=>setCancellationReasonInput(e.target.value)} placeholder="Explain the actual reason"/></label><button className="receipt-danger-solid" disabled={manageActionBusy||cancellationReasonInput.trim().length<3} type="button" onClick={()=>handleTransitionReceiptStatus(rcpt,'CANCELLED')}>Confirm cancellation</button></>}
                <button type="button" className="receipt-secondary" disabled={manageActionBusy} onClick={()=>setShowCancelSection(false)}>Keep receipt</button>
              </section> : <>
                <div className="receipt-card-summary">
                  <div><span>Invoice quantity</span><strong>{formatMilliunits(lines.reduce((sum,l)=>sum+l.invoiceQuantityMilliunits,0))} L</strong></div>
                  <div><span>Receiving tanks</span><strong>{lines.length}</strong></div>
                  <div><span>Readings complete</span><strong>{ready} / {lines.length} tanks</strong></div>
                </div>
                {rcpt.status==='ARRIVED'&&<section className="receipt-subpanel space-y-3">
                  <h4 className="receipt-section-title">1. Verify tanker and invoice</h4>
                  <p className="receipt-help">Check the invoice, tank allocations and actual seal condition against the delivery record.</p>
                  <div className="receipt-tank-chips">{lines.map(l=><span key={l.id}>Tank {l.tankNumber} · {fuelLabel(l.productCode,l.productName)} · <b>{l.invoiceQuantityStr||formatMilliunits(l.invoiceQuantityMilliunits)} L</b></span>)}</div>
                  <fieldset disabled={!canEdit||manageActionBusy} className="space-y-2">
                    <label className="receipt-radio"><input type="checkbox" checked={sealVerifiedInput} onChange={e=>setSealVerifiedInput(e.target.checked)}/> Tanker manifold and lock seals verified intact</label>
                    {!sealVerifiedInput&&<label className="receipt-field">Seal exception reason<input value={sealExceptionInput} onChange={e=>setSealExceptionInput(e.target.value)} placeholder="Actual exception / authorized reason"/></label>}
                    <button type="button" className="receipt-primary" disabled={!canEdit||manageActionBusy||(!sealVerifiedInput&&!sealExceptionInput.trim())} onClick={()=>handleTransitionReceiptStatus(rcpt,'VERIFIED')}>Verify &amp; continue <ArrowRight size={16}/></button>
                  </fieldset>
                </section>}
                {(rcpt.status==='VERIFIED'||rcpt.status==='DECANTED')&&<>
                  {deferredReceiptPending&&<section className="receipt-subpanel space-y-2"><h4 className="receipt-section-title">Cross-shift / next-day evidence (IST)</h4><p className="receipt-help">If the actual unloading or dips are outside the receiving shift, enter the real dates and explain the reason. Evidence stays on this TT. Stock allocation and final approval require separate review; do not change physical times.</p><label className="receipt-field">Reason if outside receiving shift<textarea maxLength={500} value={crossShiftReason} onChange={e=>setCrossShiftReason(e.target.value)} placeholder="Explain the delay / shift change"/></label></section>}
                  {crossEvidence&&<div className="receipt-alert">Cross-shift evidence saved — stock allocation review required. Do not treat net dip change as final received quantity.</div>}
                  <div><h4 className="receipt-section-title">2. Record before &amp; after readings for each receiving tank</h4><p className="receipt-help">Choose a tank. Enter its actual readings and save each one. Continue with the other tanks whenever the readings are available.</p></div>
                  <div className="receipt-tank-nav" role="group" aria-label="Choose receiving tank">
                    {lines.map(l=>{const lr=readiness.lineReadiness.find(x=>x.lineId===l.id);return <button key={l.id} type="button" disabled={manageActionBusy} aria-pressed={activeLine?.id===l.id} onClick={()=>{setActiveReceiptLineId(l.id);setEditDip(null);setManageModalError(null);}}><span>Tank {l.tankNumber} · {fuelLabel(l.productCode,l.productName)}</span><strong>{l.invoiceQuantityStr||formatMilliunits(l.invoiceQuantityMilliunits)} L</strong><small data-ready={lr?.isLineReady}>{lr?.isLineReady?'✓ Both dips saved':(Number(!!lr?.preReading)+Number(!!lr?.postReading))+' / 2 dips saved'}</small></button>;})}
                  </div>
                  {activeLine&&(()=>{
                    const line=activeLine;
                    const lf=lineForms[line.id];
                    if(!lf)return null;
                    const renderDip=(readingType:'PRE_RECEIPT'|'POST_RECEIPT')=>{
                      const pre=readingType==='PRE_RECEIPT';
                      const linked=tankReadings.find(r=>r.id===(pre?line.preDecantReadingId:line.postDecantReadingId));
                      const key=line.id+'-'+readingType;
                      const available=tankReadings.filter(r=>r.readingType===readingType&&r.tankId===line.tankId&&r.productId===line.productId&&r.operationalShiftId===rcpt.operationalShiftId&&r.outletId===rcpt.outletId&&!(pre?linkedPreReadingIds:linkedPostReadingIds).has(r.id));
                      const existing=pre?lf.existingPreReadingId:lf.existingPostReadingId;
                      return <section className="receipt-dip space-y-3">
                        <div className="flex justify-between items-start gap-2"><div><h4 className="receipt-section-title">{pre?'Before unloading':'After unloading'}</h4><p className="receipt-help">{pre?'PRE dip':'POST dip'} · actual tank reading</p></div><span className="receipt-pill" data-ready={!!linked}>{linked?'Saved':'Pending'}</span></div>
                        {linked&&<div className="receipt-saved"><strong>{linked.productDipMmStr} mm · {linked.netProductVolumeStr} L net</strong><p>Water: {linked.waterDipMmStr} mm · {linked.source}</p><p>{new Date(linked.recordedAt).toLocaleString()}</p></div>}
                        {canEdit&&linked&&editDip!==key&&<button type="button" className="receipt-secondary" disabled={manageActionBusy} onClick={()=>setEditDip(key)}>Correct / link reading</button>}
                        {canEdit&&(!linked||editDip===key)&&<>
                          {hasPermission(PERMISSIONS.TANK_STOCK_WRITE)&&<fieldset disabled={manageActionBusy} className="space-y-3">
                            <div className="receipt-fields">
                              <label>Fuel dip (mm)<input inputMode="decimal" placeholder="Actual mm" value={pre?lf.preProductDipMm:lf.postProductDipMm} onChange={e=>updateLineFormField(line.id,pre?{preProductDipMm:e.target.value}:{postProductDipMm:e.target.value})}/></label>
                              <label>Water dip (mm)<input inputMode="decimal" value={pre?lf.preWaterDipMm:lf.postWaterDipMm} onChange={e=>updateLineFormField(line.id,pre?{preWaterDipMm:e.target.value}:{postWaterDipMm:e.target.value})}/></label>
                            </div>
                            <label className="receipt-field">Reading source<select value={pre?lf.preSource:lf.postSource} onChange={e=>updateLineFormField(line.id,pre?{preSource:e.target.value as 'MANUAL'|'ATG'}:{postSource:e.target.value as 'MANUAL'|'ATG'})}><option value="MANUAL">Manual dip</option><option value="ATG">ATG</option></select></label>
                            {deferredReceiptPending&&<label className="receipt-field">Actual dip date &amp; time (IST)<input type="datetime-local" value={actualDipTimes[key]||''} onChange={e=>setActualDipTimes(prev=>({...prev,[key]:e.target.value}))}/></label>}
                            <p className="receipt-help">Verify actual water measurement, even if zero. Volume is calculated from the saved calibration chart.</p>
                            <button type="button" className="receipt-primary w-full" disabled={manageActionBusy||!(pre?lf.preProductDipMm:lf.postProductDipMm).trim()||(deferredReceiptPending&&!actualDipTimes[key])} onClick={()=>handleRecordAndLinkDecantDip(rcpt,line,readingType)}><Check size={16}/> Save {pre?'before':'after'} reading</button>
                          </fieldset>}
                          {available.length>0&&<details className="receipt-quality"><summary>Use a previously saved reading</summary><label className="receipt-field">Choose saved dip<select value={available.some(r=>r.id===existing)?existing:''} onChange={e=>updateLineFormField(line.id,pre?{existingPreReadingId:e.target.value}:{existingPostReadingId:e.target.value})}><option value="">Select reading</option>{available.map(r=><option key={r.id} value={r.id}>{r.productDipMmStr} mm · {r.netProductVolumeStr} L · {new Date(r.recordedAt).toLocaleString()}</option>)}</select></label><button type="button" className="receipt-secondary" disabled={manageActionBusy||!available.some(r=>r.id===existing)} onClick={()=>handleLinkExistingReading(rcpt,line,readingType,existing)}>Link saved reading</button></details>}
                        </>}
                      </section>;
                    };
                    const lr=readiness.lineReadiness.find(l=>l.lineId===line.id);
                    const issue=lr?.issues.filter(s=>!s.includes('Missing PRE_RECEIPT')&&!s.includes('Missing POST_RECEIPT'))||[];
                    return <section className="receipt-allocation space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="receipt-section-title">Tank {line.tankNumber} · {fuelLabel(line.productCode,line.productName)}</h4><span className="receipt-tank-tag">Invoice: {line.invoiceQuantityStr||formatMilliunits(line.invoiceQuantityMilliunits)} L</span></div>
                      <div className="receipt-dip-grid">{renderDip('PRE_RECEIPT')}{renderDip('POST_RECEIPT')}</div>
                      {issue.length>0&&<div className="receipt-alert" data-tone="error">{issue.join(' ')}</div>}
                      <details className="receipt-quality">
                        <summary>Density &amp; temperature <span>{line.qualityStatus.replaceAll('_',' ')}</span></summary>
                        <fieldset disabled={!canEdit||manageActionBusy} className="space-y-3">
                          <div className="receipt-fields receipt-fields-three"><label>Observed density (kg/m³)<input inputMode="decimal" value={lf.density} onChange={e=>updateLineFormField(line.id,{density:e.target.value})}/></label><label>Invoice density (kg/m³)<input inputMode="decimal" value={lf.invoiceDensity} onChange={e=>updateLineFormField(line.id,{invoiceDensity:e.target.value})}/></label><label>Temperature (°C)<input inputMode="decimal" value={lf.temperature} onChange={e=>updateLineFormField(line.id,{temperature:e.target.value})}/></label></div>
                          <button type="button" className="receipt-secondary" disabled={!canEdit||manageActionBusy} onClick={()=>handleSaveLineQuality(rcpt,line)}>Save quality details</button>
                        </fieldset>
                      </details>
                      {lines.length>1&&<div className="flex justify-end"><button type="button" disabled={manageActionBusy} className="receipt-secondary" onClick={()=>{const next=lines[(lines.findIndex(l=>l.id===line.id)+1)%lines.length];setActiveReceiptLineId(next.id);setEditDip(null);}}>Next tank <ArrowRight size={16}/></button></div>}
                    </section>;
                  })()}
                  <section className="receipt-subpanel space-y-3">
                    <h4 className="receipt-section-title">3. Review delivery</h4>
                    {lines.map(l=>{const lr=readiness.lineReadiness.find(x=>x.lineId===l.id);const measured=!crossEvidence&&lr?.isLineReady&&lr.preReading&&lr.postReading?lr.postReading.netProductVolumeMilliunits-lr.preReading.netProductVolumeMilliunits:null;return <div key={l.id} className="receipt-review-row"><div><b>Tank {l.tankNumber} · {fuelLabel(l.productCode,l.productName)}</b><p className="receipt-help">Invoice {l.invoiceQuantityStr||formatMilliunits(l.invoiceQuantityMilliunits)} L</p></div><div className="text-right"><strong>{measured===null?(crossEvidence?'Stock allocation review required':'Readings pending'):formatMilliunits(measured)+' L measured'}</strong>{measured!==null&&<p className="receipt-help">Difference: {formatMilliunits(measured-l.invoiceQuantityMilliunits)} L</p>}<p className="receipt-help">Quality: {l.qualityStatus.replaceAll('_',' ')}</p></div></div>;})}
                    {!readiness.allLinesHaveReadings&&<div className="receipt-alert">{lines.length-ready} receiving tank(s) still need valid before/after readings.</div>}
                    {qualityDirty&&<div className="receipt-alert">Save changed density/temperature details before completing the delivery.</div>}
                    {dipDirty&&<div className="receipt-alert">Save the entered dip readings before completing the delivery.</div>}
                    {rcpt.status==='VERIFIED'&&<fieldset disabled={!canEdit||manageActionBusy} className="space-y-2">
                      <label className="receipt-field">Actual unloading start (required)<input type="datetime-local" value={decantStartInput} onChange={e=>setDecantStartInput(e.target.value)}/></label>
                      {deferredReceiptPending&&crossShiftReason.trim().length>=5&&<label className="receipt-field">Actual unloading end (IST; cross-shift evidence)<input type="datetime-local" value={decantCompleteInput} onChange={e=>setDecantCompleteInput(e.target.value)}/></label>}
                      <button type="button" className="receipt-primary" disabled={!canEdit||manageActionBusy||!readiness.allLinesHaveReadings||qualityDirty||dipDirty||!decantStartInput} onClick={()=>handleTransitionReceiptStatus(rcpt,'DECANTED')}>Confirm unloading completed <ArrowRight size={16}/></button>
                    </fieldset>}
                    {rcpt.status==='DECANTED'&&<fieldset disabled={!canFinalize||manageActionBusy} className="space-y-2">
                      {rcpt.decantationStartedAt&&<p className="receipt-help">Unloading started: {new Date(rcpt.decantationStartedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
                      {rcpt.decantationCompletedAt&&<p className="receipt-help">Saved unloading end: {new Date(rcpt.decantationCompletedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
                      <label className="receipt-field">Actual unloading end {deferredReceiptPending?'(required)':'(if omitted, system records current time)'}<input type="datetime-local" value={decantCompleteInput} onChange={e=>setDecantCompleteInput(e.target.value)}/></label>
                      {!canFinalize&&canEdit&&<p className="receipt-help">Outlet manager must complete a closed-shift receipt.</p>}
                      <button type="button" className="receipt-primary receipt-green" disabled={crossEvidence||!canFinalize||manageActionBusy||!readiness.canComplete||qualityDirty||dipDirty||(deferredReceiptPending&&!decantCompleteInput)} onClick={()=>handleTransitionReceiptStatus(rcpt,'COMPLETED')}><CheckCircle2 size={17}/> Complete fuel receipt</button>
                      {crossEvidence&&<p className="receipt-help">Final completion is locked pending shift-wise stock allocation. Saved evidence is retained.</p>}
                      <p className="receipt-help">Shift-level receipt approval and final stock reconciliation remain separate.</p>
                    </fieldset>}
                  </section>
                </>}
                {canCancel&&<button type="button" className="receipt-danger" disabled={manageActionBusy} onClick={()=>setShowCancelSection(true)}>Cancel incorrect / undelivered receipt</button>}
              </>}
            </div>
            <footer className="receipt-dialog-footer"><p className="receipt-help">Saved steps remain pending until completed.</p><button type="button" className="receipt-secondary" disabled={manageActionBusy} onClick={close}>Close &amp; return to receipts</button></footer>
          </div>
        </div>;
      })()}

      {/* Fuel Receipt Creation Modal */}
      {showReceiptModal && (
        <div className="receipt-overlay">
          <div className="receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="new-receipt-title">
            <header className="receipt-dialog-header">
              <div className="min-w-0">
                <p className="receipt-eyebrow">Fuel receipt &amp; decantation</p>
                <h3 id="new-receipt-title">{editingReceipt?'Edit tanker receipt':'New tanker receipt'}</h3>
                <p>{selectedOutlet?.name} · {currentShift?.businessDate} · {currentShift?.status === 'CLOSED' ? 'Receipt correction / pending work' : 'Open shift'}</p>
              </div>
              <button type="button" aria-label="Close new receipt" disabled={receiptSubmitting} className="receipt-quiet" onClick={() => setConfirmDialog({ title: 'Discard unsaved receipt?', description: 'Discard this unsaved receipt?', confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger', onConfirm: () => { setConfirmDialog(null); setShowReceiptModal(false); } })}><X size={20}/></button>
            </header>
            <div className="receipt-steps">
              <div data-active={receiptStep===1} data-done={receiptStep===2}><span>{receiptStep===2?<Check size={15}/>:1}</span> Tanker &amp; invoice</div>
              <div data-active={receiptStep===2}><span>2</span> Allocate fuel to tanks</div>
            </div>
            <form onSubmit={handleCreateReceipt} className="receipt-dialog-form">
              <div className="iocl-scroll-panel receipt-dialog-body space-y-4">
                {receiptModalError && <div role="alert" data-testid="receipt-modal-error" className="receipt-alert" data-tone="error">{receiptModalError}</div>}
                {receiptDateWarning.hasWarning && receiptDateWarning.warningMessage && <div role="status" data-testid="receipt-date-warning" className="receipt-alert">{receiptDateWarning.warningMessage}</div>}
                <fieldset disabled={receiptSubmitting} className="space-y-4 min-w-0">
                  {receiptStep===1 ? <>
                    <div><h4 className="receipt-section-title">Enter the tanker details once</h4><p className="receipt-help">Use the original invoice and actual tanker arrival details.</p></div>
                    <div className="receipt-fields">
                      <label>TT / tanker number<input required value={receiptForm.ttNumber} placeholder="e.g. PB29AJ7443" onChange={e=>setReceiptForm(prev=>({...prev,ttNumber:e.target.value}))}/></label>
                      <label>Invoice number<input required value={receiptForm.invoiceNumber} placeholder="e.g. 19914781" onChange={e=>setReceiptForm(prev=>({...prev,invoiceNumber:e.target.value}))}/></label>
                      <label>Invoice date<input type="date" required value={receiptForm.invoiceDate} onChange={e=>setReceiptForm(prev=>({...prev,invoiceDate:e.target.value}))}/></label>
                      <label>Actual arrival date &amp; time<input type="datetime-local" disabled={preservePre} required value={receiptForm.arrivalTime} onChange={e=>setReceiptForm(prev=>({...prev,arrivalTime:e.target.value}))}/></label>
                    </div>
                    <section className="receipt-subpanel space-y-2">
                      <h4 className="receipt-section-title">Was the tanker seal verified intact?</h4>
                      <div className="flex flex-wrap gap-4 text-sm">
                        <label className="receipt-radio"><input type="radio" name="arrival-seal" disabled={preservePre} checked={receiptForm.sealVerified===true} onChange={()=>setReceiptForm(prev=>({...prev,sealVerified:true,sealExceptionReason:''}))}/> Yes, verified</label>
                        <label className="receipt-radio"><input type="radio" name="arrival-seal" disabled={preservePre} checked={receiptForm.sealVerified===false} onChange={()=>setReceiptForm(prev=>({...prev,sealVerified:false}))}/> No / exception</label>
                      </div>
                      {receiptForm.sealVerified===false&&<label className="receipt-field">Seal exception reason<input disabled={preservePre} required value={receiptForm.sealExceptionReason} onChange={e=>setReceiptForm(prev=>({...prev,sealExceptionReason:e.target.value}))}/></label>}
                    </section>
                  </> : <>
                    <div className="receipt-subpanel flex flex-wrap items-center justify-between gap-2"><div><strong>{receiptForm.ttNumber}</strong><p className="receipt-help">Invoice {receiptForm.invoiceNumber} · {receiptForm.invoiceDate}</p></div><button type="button" className="receipt-secondary" onClick={()=>setReceiptStep(1)}>Edit details</button></div>
                    <div><h4 className="receipt-section-title">Which tanks received fuel?</h4><p className="receipt-help">Add one row per receiving tank. The same invoice and tanker number apply to every row. Enter each tank's share of the invoice, not the full invoice quantity again.</p></div>
                    {tankDrafts.map((row,i)=>{
                      const tank=tankSnapshots.find(t=>t.tankId===row.tankId);
                      return <section key={i} className="receipt-allocation space-y-3">
                        <div className="flex items-center justify-between gap-2"><h4 className="receipt-section-title">Receiving tank {i+1}</h4>{!preservePre&&tankDrafts.length>1&&<button type="button" className="receipt-danger" onClick={()=>{setTankDrafts(prev=>prev.filter((_,n)=>n!==i));setReceiptModalError(null);}}>Remove</button>}</div>
                        <div className="receipt-fields">
                          <label>Tank<select disabled={preservePre} required value={row.tankId} onChange={e=>changeTankDraft(i,{tankId:e.target.value,invoiceQuantity:'',density:'',invoiceDensity:'',temperature:''})}>
                            <option value="">Select receiving tank</option>
                            {eligibleReceivingTanks(tankSnapshots,tankDrafts,i).map(t=><option key={t.tankId} value={t.tankId}>Tank {t.tankNumber} · {fuelLabel(t.productCode,t.productName)}</option>)}
                          </select></label>
                          <label>Quantity allocated (L)<input required inputMode="decimal" placeholder="e.g. 8000" value={row.invoiceQuantity} onChange={e=>changeTankDraft(i,{invoiceQuantity:e.target.value})}/></label>
                        </div>
                        {tank&&<div className="receipt-tank-tag"><Fuel size={15}/> {fuelLabel(tank.productCode,tank.productName)} · Tank {tank.tankNumber}{tank.capacityLitresStr ? ' · '+tank.capacityLitresStr+' L capacity':''}</div>}
                        <details open={!!row.density||!!row.invoiceDensity||!!row.temperature||undefined} className="receipt-quality">
                          <summary>Density &amp; temperature <span>Enter now or during verification</span></summary>
                          <div className="receipt-fields receipt-fields-three">
                            <label>Observed density (kg/m³)<input inputMode="decimal" disabled={preservePre} value={row.density} placeholder="Actual density" onChange={e=>changeTankDraft(i,{density:e.target.value})}/></label>
                            <label>Invoice density (kg/m³)<input inputMode="decimal" disabled={preservePre} value={row.invoiceDensity} placeholder="Invoice density" onChange={e=>changeTankDraft(i,{invoiceDensity:e.target.value})}/></label>
                            <label>Temperature (°C)<input inputMode="decimal" disabled={preservePre} value={row.temperature} placeholder="Actual °C" onChange={e=>changeTankDraft(i,{temperature:e.target.value})}/></label>
                          </div>
                        </details>
                      </section>;
                    })}
                    <button type="button" className="receipt-secondary w-full" disabled={preservePre||!tankDrafts.every(r=>r.tankId)||!eligibleReceivingTanks(tankSnapshots,tankDrafts,-1).length} onClick={()=>setTankDrafts(prev=>[...prev,emptyReceivingTank()])}><Plus size={18}/> Add another receiving tank</button>
                    {editingReceipt&&<div className="receipt-subpanel space-y-2"><p className="receipt-help">{preservePre?"Saved PRE dips, tank mapping, arrival, seal and quality are protected. Correct invoice details and allocation quantities only.":"Changes reset tanker verification; verify the receipt again after saving."}</p><label className="receipt-field">Correction reason *<textarea required minLength={5} maxLength={500} value={editReason} onChange={e=>setEditReason(e.target.value)} placeholder="Explain the entry mistake"/></label></div>}
                    <div className="receipt-total">
                      <div><span>Total allocated on this invoice</span><strong>{draftSummary.total} L</strong><small>{tankDrafts.filter(r=>r.tankId).length} tank(s) · compare with original invoice</small></div>
                      <div className="space-y-1">{draftSummary.products.map(p=><div key={p.label} className="text-sm">{p.label}: <b>{p.quantity} L</b></div>)}</div>
                    </div>
                  </>}
                </fieldset>
              </div>
              <footer className="receipt-dialog-footer">
                <button type="button" className="receipt-secondary" disabled={receiptSubmitting} onClick={() => receiptStep === 2 ? setReceiptStep(1) : setConfirmDialog({ title: 'Discard unsaved receipt?', description: 'Discard this unsaved receipt?', confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger', onConfirm: () => { setConfirmDialog(null); setShowReceiptModal(false); } })}>{receiptStep === 2 ? 'Back' : 'Cancel'}</button>
                <button type="submit" className="receipt-primary" disabled={receiptSubmitting||!currentShift||!receiptWritable(currentShift)}>{receiptSubmitting?'Saving...':receiptStep===1?'Next: allocate fuel':editingReceipt?'Save Changes':'Save receipt & continue'}<ArrowRight size={16}/></button>
              </footer>
            </form>
          </div>
        </div>
      )}

      <ReceiptConfirmDialog
        config={confirmDialog}
        busy={computeSubmitting || receiptApprovalBusy || historyBusy}
        onClose={() => setConfirmDialog(null)}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-lg ${
            toast.tone === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {toast.tone === 'error' ? <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification" className="ml-1 rounded p-0.5 hover:bg-black/5">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default StockOperationsPage;

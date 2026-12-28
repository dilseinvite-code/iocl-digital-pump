import { AdminDeleteShiftButton } from '../components/pump/AdminDeleteShiftButton';
import { AdminOperationCorrectionPanel } from '../components/pump/AdminOperationCorrectionPanel';
import { HistoricalLiquidCorrectionPanel } from '../components/pump/HistoricalLiquidCorrectionPanel';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  DailyOperationsBootstrapResponse,
  DailyFuelSummary,
  DailyOperationsShiftWorkspace,
  DailyOperationsTankEntryRow,
  DailyOperationsNozzleEntryRow,
  TankStockReading,
  NozzleMeterReading,
} from '../../shared/types';
import {
  apiFetch,
  fetchDailyOperationsBootstrap,
  fetchDailyFuelSummary,
  saveMeterReadingsBatch,
  saveTankReadingsBatch,
} from '../services/api';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { resolveWorkbenchShift, toWorkbenchSelection, type WorkbenchPage } from '../utils/shiftWorkbench';
import { useAuth } from '../context/AuthContext';
import { PERMISSIONS } from '../../shared/constants';
import { DailyOperationsTestDataResetPanel } from '../components/pump/DailyOperationsTestDataResetPanel';
import './dailyOperationsModern.css';
import { SectionTitle, StatusPill } from '../components/common/OperationsUi';
import { consumeWorkspaceSection } from '../components/layout/workspaceTaskCatalog';
import { WorkspaceTaskFinder } from '../components/layout/WorkspaceTaskFinder';
import { commandAttention, outletHierarchy, scopeLabel } from '../utils/commandCentre';
import { operationalShiftClosure } from '../utils/dsrReportLayout';
import { parseMilliunits, formatMilliunits } from '../../shared/precision';
import { displayDsrProductMetric, displayDsrTotalMetric, displayNozzleMeterMetric, getTankSaveErrorGuidance } from '../utils/dailyReadingPresentation';
import { receiptWorkstream } from '../utils/receiptWorkstream';
import { shiftOpeningChoices } from '../utils/shiftOpeningChoices';
import { getShiftCloseErrorGuidance } from '../utils/shiftCloseFeedback';
import { dsrStatusLabel, getDsrWorkflowStatus, shiftCompletionWarnings } from '../../shared/dsrWorkflowStatus';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';
import { ShiftModeAdminModal } from '../components/outlets/ShiftModeAdminModal';
import {
  createFullDay24hTemplate,
  fetchOutletShiftModes,
} from '../services/outletShiftModes';
import {
  getEffectiveOutletMode,
  getShiftModeShortLabel,
  selectChoicesForMode,
  type OutletShiftModeSetting,
} from '../../shared/shiftReadingMode';
import {
  focusNextEnabledInput,
  formatShortFriendlyDate,
  getOffsetLocalDateIso,
  getPendingReadingsSummary,
  isClosingLessThanOpening,
  isTestingExceedingGross,
  UNAVAILABLE_REASON_PRESETS,
  VARIANCE_REASON_PRESETS,
} from '../utils/dailyOpsHelpers';
import {
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldAlert,
  Fuel,
  Gauge,
  Save,
  RefreshCw,
  Plus,
  FileSpreadsheet,
  Layers,
  Calculator,
  Lock,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Droplets,
  GitBranch,
  Wallet,
  ClipboardList,
  MessageSquarePlus,
  Minus,
  SlidersHorizontal,
} from 'lucide-react';

export const DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES = '5.000';
export const ZERO_NOZZLE_TESTING_QUANTITY_LITRES = '0.000';

export interface TankDraftRow {
  openingDipMm: string;
  openingWaterDipMm: string;
  closingDipMm: string;
  closingWaterDipMm: string;
  saveStatus: 'IDLE' | 'SAVED' | 'DIRTY' | 'SAVING' | 'ERROR';
  errorMessage: string | null;
}

// Retain only local unsaved rows belonging to a still-editable shift.
export function keepUnsavedReadingDraft<T extends {saveStatus:TankDraftRow['saveStatus']}>(saved:T,local:T|undefined,editable:boolean):T{
  return editable&&local&&['DIRTY','SAVING','ERROR'].includes(local.saveStatus)?local:saved;
}

export interface NozzleDraftRow {
  openingTotalizer: string;
  closingTotalizer: string;
  testingQuantity: string;
  varianceReason: string;
  saveStatus: 'IDLE' | 'SAVED' | 'DIRTY' | 'SAVING' | 'ERROR';
  errorMessage: string | null;
  isTestingDefaultPrefilled: boolean;
  testingConfirmed: boolean;
}

export interface UnconfirmedNozzleTestingItem {
  nozzleId: string;
  nozzleNumber: number;
  dispenserNumber: number;
  productCode: string;
  testingQuantity: string;
}

interface PendingTestingConfirmationState {
  mode: 'SINGLE' | 'BATCH';
  shiftId: string;
  singleNozzle?: DailyOperationsNozzleEntryRow;
  unconfirmedNozzles: UnconfirmedNozzleTestingItem[];
}

export function createInitialNozzleDraftRow(
  nozzle: DailyOperationsNozzleEntryRow,
  shiftStatus: DailyOperationsShiftWorkspace['shift']['status'] = 'OPEN'
): NozzleDraftRow {
  if (nozzle.reading) {
    return {
      openingTotalizer: nozzle.reading.openingTotalizerStr || ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
      closingTotalizer: nozzle.reading.closingTotalizerStr || '',
      testingQuantity: nozzle.reading.testingQuantityStr || ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
      varianceReason: nozzle.reading.varianceReason || '',
      saveStatus: 'SAVED',
      errorMessage: null,
      isTestingDefaultPrefilled: false,
      testingConfirmed: true,
    };
  }

  const shouldPrefillFiveLitres = shiftStatus === 'OPEN' && !nozzle.unavailability;
  return {
    openingTotalizer: nozzle.suggestedOpeningTotalizer || ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
    closingTotalizer: '',
    testingQuantity: shouldPrefillFiveLitres
      ? DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES
      : ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
    varianceReason: '',
    saveStatus: 'IDLE',
    errorMessage: null,
    isTestingDefaultPrefilled: shouldPrefillFiveLitres,
    testingConfirmed: !shouldPrefillFiveLitres,
  };
}

export function buildInitialNozzleDraftsMap(
  shifts: DailyOperationsShiftWorkspace[],
  existingDrafts?: Record<string, NozzleDraftRow>
): Record<string, NozzleDraftRow> {
  const nextNozzleDrafts: Record<string, NozzleDraftRow> = {};

  for (const ws of shifts) {
    const sId = ws.shift.id;
    for (const n of ws.nozzles) {
      const key = `${sId}:${n.nozzleId}`;
      const existing=existingDrafts?.[key];
      const editable=ws.shift.status==='OPEN'&&!n.unavailability;
      const saved=createInitialNozzleDraftRow(n,ws.shift.status);
      nextNozzleDrafts[key]=keepUnsavedReadingDraft(saved,existing,editable);
      if(editable&&!n.reading&&existing?.testingConfirmed&&existing.saveStatus!=='SAVED'&&nextNozzleDrafts[key]===saved){
        nextNozzleDrafts[key]=existing;
      }
    }
  }

  return nextNozzleDrafts;
}

export function updateNozzleDraftTestingQuantity(
  draft: NozzleDraftRow,
  newTestingQuantity: string
): NozzleDraftRow {
  const trimmed = newTestingQuantity.trim();
  let isZero = false;
  let isDefaultFiveLitres = false;

  try {
    const milli = parseMilliunits(trimmed || ZERO_NOZZLE_TESTING_QUANTITY_LITRES);
    isZero = milli === 0;
    isDefaultFiveLitres = milli === 5000;
  } catch {
    isZero = false;
    isDefaultFiveLitres = trimmed === DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES;
  }

  if (isZero) {
    return {
      ...draft,
      testingQuantity: newTestingQuantity,
      saveStatus: 'DIRTY',
      errorMessage: null,
      isTestingDefaultPrefilled: false,
      testingConfirmed: true,
    };
  }

  // If the value was prefilled as 5.000 and remains 5.000, keep prefilled state until confirmed.
  // If the operator manually enters a custom nonzero testing quantity (e.g., 2.500 or 10.000),
  // treat that explicit operator input as confirmed.
  const keepPrefilledState = draft.isTestingDefaultPrefilled && isDefaultFiveLitres;
  return {
    ...draft,
    testingQuantity: newTestingQuantity,
    saveStatus: 'DIRTY',
    errorMessage: null,
    isTestingDefaultPrefilled: keepPrefilledState,
    testingConfirmed: keepPrefilledState ? draft.testingConfirmed : true,
  };
}

export function confirmNozzleDraftTesting(draft: NozzleDraftRow): NozzleDraftRow {
  return {
    ...draft,
    testingConfirmed: true,
    errorMessage: null,
  };
}

export function requiresNozzleTestingConfirmation(
  draft: NozzleDraftRow,
  nozzle?: DailyOperationsNozzleEntryRow
): boolean {
  if (nozzle?.unavailability) return false;
  if (nozzle?.reading && draft.saveStatus === 'SAVED') return false;

  let testingMilli = 0;
  try {
    testingMilli = parseMilliunits(draft.testingQuantity.trim() || ZERO_NOZZLE_TESTING_QUANTITY_LITRES);
  } catch {
    return false;
  }

  if (testingMilli <= 0) return false;
  return Boolean(draft.isTestingDefaultPrefilled && !draft.testingConfirmed);
}

export function evaluateNozzleSaveGuard(
  items: Array<{ nozzle: DailyOperationsNozzleEntryRow; draft: NozzleDraftRow }>
): {
  canProceedImmediately: boolean;
  unconfirmedNozzles: UnconfirmedNozzleTestingItem[];
} {
  const unconfirmedNozzles: UnconfirmedNozzleTestingItem[] = [];

  for (const { nozzle, draft } of items) {
    if (nozzle.unavailability) continue;
    if (!draft.openingTotalizer.trim() || !draft.closingTotalizer.trim()) continue;
    if (requiresNozzleTestingConfirmation(draft, nozzle)) {
      unconfirmedNozzles.push({
        nozzleId: nozzle.nozzleId,
        nozzleNumber: nozzle.nozzleNumber,
        dispenserNumber: nozzle.dispenserNumber,
        productCode: nozzle.productCode,
        testingQuantity: draft.testingQuantity.trim() || DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES,
      });
    }
  }

  return {
    canProceedImmediately: unconfirmedNozzles.length === 0,
    unconfirmedNozzles,
  };
}

export function computeNozzlePreviewSales(
  openingTotalizer: string,
  closingTotalizer: string,
  testingQuantity: string,
  savedReading?: NozzleMeterReading | null
): { grossSalesStr: string; netSalesStr: string } {
  let displayGrossStr: string = savedReading
    ? savedReading.grossSalesQuantityStr || ZERO_NOZZLE_TESTING_QUANTITY_LITRES
    : '—';
  let displayNetStr: string = savedReading
    ? savedReading.netSalesQuantityStr || ZERO_NOZZLE_TESTING_QUANTITY_LITRES
    : '—';

  if (openingTotalizer && closingTotalizer) {
    try {
      const op = parseMilliunits(openingTotalizer);
      const cl = parseMilliunits(closingTotalizer);
      const tst = parseMilliunits(testingQuantity || ZERO_NOZZLE_TESTING_QUANTITY_LITRES);
      if (cl >= op && tst <= cl - op) {
        displayGrossStr = formatMilliunits(cl - op);
        displayNetStr = formatMilliunits(cl - op - tst);
      }
    } catch {
      // keep existing display
    }
  }

  return { grossSalesStr: displayGrossStr, netSalesStr: displayNetStr };
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const DailyOperationsPage: React.FC<{onNavigate?: (tab:string)=>void}> = ({onNavigate}) => {
  const { userCtx, hasPermission } = useAuth();
  const canOpenShift = hasPermission(PERMISSIONS.SHIFTS_OPEN);
  const canRecordUnavailability = hasPermission(PERMISSIONS.METER_READINGS_WRITE);
  const canWriteShiftTemplates = hasPermission(PERMISSIONS.SHIFT_TEMPLATES_WRITE);
  const isGlobalAdmin = Boolean(userCtx?.roles?.includes('ADMIN') && userCtx?.isGlobalScope);
  const canManageShiftModes = Boolean(
    userCtx?.isGlobalScope ||
      hasPermission(PERMISSIONS.OUTLETS_UPDATE) ||
      canWriteShiftTemplates
  );
  const {
    accessibleOutlets: outlets,
    activeOutletId,
    setActiveOutletId: setSelectedOutletId,
    activeOutlet: selectedOutlet,
  } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const {selection, remember, navigate} = useShiftWorkbench();
  const initialSelection = useRef(selection);
  const [businessDate, setBusinessDate] = useState<string>(() => selection?.businessDate || getLocalTodayIso());
  const scopeRef = useRef({outletId:selectedOutletId,date:businessDate});
  scopeRef.current = {outletId:selectedOutletId,date:businessDate};
  const requests = useRef(0);
  const summaryRequests = useRef(0);
  const mounted = useRef(true);
  useEffect(()=>{ mounted.current=true; return ()=>{mounted.current=false; requests.current++; summaryRequests.current++;}; },[]);
  const [viewMode, setViewMode] = useState<'WORKSPACE' | 'DSR'>('WORKSPACE');
  const [adminEditLaunch,setAdminEditLaunch]=useState(0);

  const trackerSection=useRef<string|null>(null);
  useEffect(()=>{trackerSection.current=consumeWorkspaceSection('daily-ops',['daily-nozzle-readings','daily-shift-actions']);},[]);
  const [bootstrap, setBootstrap] = useState<DailyOperationsBootstrapResponse | null>(null);
  const [dailySummary, setDailySummary] = useState<DailyFuelSummary | null>(null);
  const [activeShiftId, setActiveShiftId] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(false);
  const [backgroundRefreshing, setBackgroundRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Open Shift form state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [openingShift, setOpeningShift] = useState<boolean>(false);
  const openingShiftRef = useRef(false);
  const [newShiftNotes, setNewShiftNotes] = useState('');
  const [unavailableNozzle, setUnavailableNozzle] = useState<DailyOperationsNozzleEntryRow | null>(null);
  const [unavailableReason, setUnavailableReason] = useState('');
  const [savingUnavailable, setSavingUnavailable] = useState(false);

  // Per-outlet Easy (24h single slot) vs Advance (shift-wise slots) reading mode
  const [outletShiftModes, setOutletShiftModes] = useState<Record<string, OutletShiftModeSetting>>({});
  const [showAllShiftSlots, setShowAllShiftSlots] = useState(false);
  const [shiftModeModalOpen, setShiftModeModalOpen] = useState(false);
  const [creating24hTemplate, setCreating24hTemplate] = useState(false);

  useEffect(() => {
    let active = true;
    fetchOutletShiftModes()
      .then((res) => {
        if (active) setOutletShiftModes(res.settings);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedOutletId]);

  useEffect(() => {
    setShowAllShiftSlots(false);
  }, [selectedOutletId, businessDate]);

  // Bulk save states
  const [savingAllTanks, setSavingAllTanks] = useState<boolean>(false);
  const [savingAllNozzles, setSavingAllNozzles] = useState<boolean>(false);
  const [runningReconciliation, setRunningReconciliation] = useState<boolean>(false);
  const [closingShiftBusy, setClosingShiftBusy] = useState<boolean>(false);
  const [adminEmptyCloseOpen, setAdminEmptyCloseOpen] = useState(false);
  const [adminEmptyCloseReason, setAdminEmptyCloseReason] = useState('');
  const [adminEmptyCloseConfirmed, setAdminEmptyCloseConfirmed] = useState(false);

  // Per-row local draft maps keyed by `${shiftId}:${tankId}` and `${shiftId}:${nozzleId}`
  const [tankDrafts, setTankDrafts] = useState<Record<string, TankDraftRow>>({});
  const [nozzleDrafts, setNozzleDrafts] = useState<Record<string, NozzleDraftRow>>({});
  const [pendingTestingConfirm, setPendingTestingConfirm] =
    useState<PendingTestingConfirmationState | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ReceiptConfirmConfig | null>(null);
  const [quickToast, setQuickToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showQuickToast = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setQuickToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setQuickToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Allow Escape key to dismiss secondary dialogs cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingTestingConfirm) {
        setPendingTestingConfirm(null);
      } else if (unavailableNozzle && !savingUnavailable) {
        setUnavailableNozzle(null);
      } else if (adminEmptyCloseOpen && !closingShiftBusy) {
        setAdminEmptyCloseOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingTestingConfirm, unavailableNozzle, savingUnavailable, adminEmptyCloseOpen, closingShiftBusy]);

  const hydrateDraftsFromWorkspaces = useCallback((shifts: DailyOperationsShiftWorkspace[]) => {
    const nextTankDrafts: Record<string, TankDraftRow> = {};

    for (const ws of shifts) {
      const sId = ws.shift.id;
      for (const t of ws.tanks) {
        const key = `${sId}:${t.tankId}`;
        nextTankDrafts[key] = {
          openingDipMm: t.openingReading
            ? t.openingReading.productDipMmStr || ''
            : t.suggestedOpeningDipMm || '',
          openingWaterDipMm: t.openingReading
            ? t.openingReading.waterDipMmStr || '0.000'
            : '0.000',
          closingDipMm: t.closingReading ? t.closingReading.productDipMmStr || '' : '',
          closingWaterDipMm: t.closingReading
            ? t.closingReading.waterDipMmStr || '0.000'
            : '0.000',
          saveStatus: t.openingReading || t.closingReading ? 'SAVED' : 'IDLE',
          errorMessage: null,
        };
      }
    }

    const editableTankKeys=new Set(shifts.filter(ws=>ws.shift.status==='OPEN').flatMap(ws=>ws.tanks.map(t=>`${ws.shift.id}:${t.tankId}`)));
    setTankDrafts(prev=>Object.fromEntries(Object.entries(nextTankDrafts).map(([key,saved])=>[key,keepUnsavedReadingDraft(saved,prev[key],editableTankKeys.has(key))])));
    setNozzleDrafts((prev) => buildInitialNozzleDraftsMap(shifts, prev));
  }, []);

  const loadBootstrap = useCallback(
    async (outletId: string, date: string, preserveActiveShift = false) => {
      if (!outletId || !date || !mounted.current || scopeRef.current.outletId !== outletId || scopeRef.current.date !== date) return;
      const request = ++requests.current;
      summaryRequests.current++;
      setBackgroundRefreshing(false);
      const current = () => mounted.current && request === requests.current && scopeRef.current.outletId === outletId && scopeRef.current.date === date;
      setLoading(true);
      setPageError(null);
      try {
        const res = await fetchDailyOperationsBootstrap(outletId, date);
        if (!current()) return;
        if (!res.success || !res.data || res.data.outletId !== outletId || res.data.businessDate !== date || res.data.shifts.some(s=>s.shift.outletId!==outletId || s.shift.businessDate!==date)) {
          setBootstrap(null); setDailySummary(null); setActiveShiftId('');
          setPageError(res.error?.message || 'Failed to verify daily operations for this outlet and date');
          setLoading(false);
          return;
        }
        const data = res.data;
        setBootstrap(data);
        setDailySummary(data.dailySummary);
        hydrateDraftsFromWorkspaces(data.shifts);

        // Never automatically choose a template for a new shift.
        setSelectedTemplateId(prev => shiftOpeningChoices(data.shiftTemplates, data.shifts).some(c => c.template.id === prev && c.canOpen) ? prev : '');

        const requested = initialSelection.current?.outletId === outletId && initialSelection.current.businessDate === date ? initialSelection.current : null;
        const preferred = preserveActiveShift && activeShiftId
          ? {outletId, businessDate:date, shiftId:activeShiftId} : requested;
        const chosen = resolveWorkbenchShift(data.shifts.map(s=>s.shift), outletId, preferred || {outletId,businessDate:date,shiftId:null});
        initialSelection.current = chosen ? toWorkbenchSelection(chosen) : preferred?.shiftId ? preferred : null;
        setActiveShiftId(chosen?.id || '');
        if (chosen) remember(toWorkbenchSelection(chosen));
        else if (preferred?.shiftId) setPageError('Previously selected shift is no longer available. Choose a shift explicitly.');
        else remember({outletId,businessDate:date,shiftId:null});
      } catch (err: any) {
        if(current()) {setBootstrap(null); setDailySummary(null); setActiveShiftId(''); setPageError(err.message || 'Unexpected error loading daily operations');}
      } finally {
        if(current()) setLoading(false);
      }
    },
    [activeShiftId, hydrateDraftsFromWorkspaces, remember]
  );

  // Background revalidation of summary only (no full page reload)
  const revalidateSummaryInBackground = useCallback(async () => {
    if (!selectedOutletId || !businessDate) return;
    const request = ++summaryRequests.current;
    const bootstrapRequest = requests.current;
    const current = () => mounted.current && request===summaryRequests.current && bootstrapRequest===requests.current && scopeRef.current.outletId===selectedOutletId && scopeRef.current.date===businessDate;
    setBackgroundRefreshing(true);
    try {
      const res = await fetchDailyFuelSummary(selectedOutletId, businessDate);
      if (current() && res.success && res.data?.outletId===selectedOutletId && res.data?.businessDate===businessDate) {
        setDailySummary(res.data);
      }
    } finally {
      if(current()) setBackgroundRefreshing(false);
    }
  }, [selectedOutletId, businessDate]);

  useEffect(() => {
    setSelectedTemplateId('');
    if (selectedOutletId && businessDate) {
      loadBootstrap(selectedOutletId, businessDate, false);
    }
  }, [selectedOutletId, businessDate]);

  useEffect(() => {
    if (!selectedOutletId || !businessDate || typeof window === 'undefined') return;
    const handleCalibrationUpdated = () => {
      loadBootstrap(selectedOutletId, businessDate, true);
    };
    window.addEventListener('iocl:tank-calibration-updated', handleCalibrationUpdated);
    return () => {
      window.removeEventListener('iocl:tank-calibration-updated', handleCalibrationUpdated);
    };
  }, [selectedOutletId, businessDate, loadBootstrap]);

  const activeWorkspace: DailyOperationsShiftWorkspace | null =
    bootstrap?.outletId===selectedOutletId && bootstrap.businessDate===businessDate
      ? bootstrap.shifts.find((s) => s.shift.id === activeShiftId) || null : null;

  useEffect(()=>{if(!activeWorkspace||loading||!trackerSection.current)return;const target=trackerSection.current;const element=document.getElementById(target);if(element){trackerSection.current=null;element.scrollIntoView({block:'start'});}},[activeWorkspace,loading]);
  const hasUnsaved = Object.values(tankDrafts).some(d=>d.saveStatus==='DIRTY'||d.saveStatus==='SAVING'||d.saveStatus==='ERROR') ||
    Object.values(nozzleDrafts).some(d=>d.saveStatus==='DIRTY'||d.saveStatus==='SAVING'||d.saveStatus==='ERROR') || Boolean(newShiftNotes.trim());
  const navigationBusy = loading || savingAllTanks || savingAllNozzles || openingShift || closingShiftBusy || runningReconciliation || savingUnavailable || !!pendingTestingConfirm || !!unavailableNozzle || adminEmptyCloseOpen;
  const followTask = (page: WorkbenchPage) => {
    if (!activeWorkspace || navigationBusy) return;
    const go = () => {
      remember(toWorkbenchSelection(activeWorkspace.shift));
      navigate(page);
    };
    if (hasUnsaved) {
      setConfirmDialog({
        title: 'Leave without saving?',
        description: 'Some readings or notes on this screen are not saved yet. If you leave now, those unsaved edits will be lost.',
        confirmLabel: 'Leave page',
        tone: 'danger',
        onConfirm: () => { setConfirmDialog(null); go(); },
      });
      return;
    }
    go();
  };
  const handleWorkbenchOutletChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (navigationBusy) return;
    const nextOutletId = e.target.value;
    if (hasUnsaved) {
      setConfirmDialog({
        title: 'Switch outlet without saving?',
        description: 'Some readings or notes are not saved yet. Switching outlets will discard those unsaved changes.',
        confirmLabel: 'Switch outlet',
        tone: 'danger',
        onConfirm: () => { setConfirmDialog(null); setSelectedOutletId(nextOutletId); },
      });
      return;
    }
    setSelectedOutletId(nextOutletId);
  };
  const requestDateChange = (date: string) => {
    if (!date || navigationBusy || date === businessDate) return;
    const apply = () => {
      scopeRef.current = { outletId: selectedOutletId, date };
      requests.current++;
      initialSelection.current = null;
      setBootstrap(null);
      setDailySummary(null);
      setActiveShiftId('');
      setBusinessDate(date);
      remember({ outletId: selectedOutletId, businessDate: date, shiftId: null });
    };
    if (hasUnsaved) {
      setConfirmDialog({
        title: 'Change date without saving?',
        description: 'Some readings or notes are not saved yet. Changing the business date will discard those unsaved edits.',
        confirmLabel: 'Change date',
        tone: 'danger',
        onConfirm: () => { setConfirmDialog(null); apply(); },
      });
      return;
    }
    apply();
  };
  const isShiftReadOnly =
    !activeWorkspace ||
    activeWorkspace.shift.status !== 'OPEN';

  const verifiedOpeningWorkspace = bootstrap?.outletId === selectedOutletId && bootstrap.businessDate === businessDate ? bootstrap : null;
  const openingChoices = verifiedOpeningWorkspace ? shiftOpeningChoices(verifiedOpeningWorkspace.shiftTemplates, verifiedOpeningWorkspace.shifts) : [];
  const activeOutletShiftMode = getEffectiveOutletMode(outletShiftModes, selectedOutletId);
  const preferredFullDayTemplateId = selectedOutletId ? (outletShiftModes[selectedOutletId]?.fullDayTemplateId ?? null) : null;
  const modeSelection = selectChoicesForMode(
    openingChoices,
    activeOutletShiftMode,
    preferredFullDayTemplateId,
    showAllShiftSlots
  );
  const visibleOpeningChoices = modeSelection.visibleChoices;
  const effectiveSelectedTemplateId =
    selectedTemplateId ||
    (activeOutletShiftMode === 'EASY_24H' && !showAllShiftSlots && modeSelection.fullDayChoice?.canOpen
      ? modeSelection.fullDayChoice.template.id
      : '');
  const selectedOpeningChoice = openingChoices.find(c => c.template.id === effectiveSelectedTemplateId && c.canOpen);
  const activeReadingShift = verifiedOpeningWorkspace?.shifts.find(ws => ws.shift.status === 'OPEN' || ws.shift.status === 'CLOSING');

  const handleQuickCreate24hTemplate = async () => {
    if (creating24hTemplate || !canWriteShiftTemplates) return;
    setCreating24hTemplate(true);
    setPageError(null);
    setActionSuccess(null);
    try {
      const created = await createFullDay24hTemplate();
      setActionSuccess(`Created "${created.name}" (${created.startTime}–${created.endTime}). Ready for 24-hour daily readings.`);
      showQuickToast('24-hour template ready');
      await loadBootstrap(selectedOutletId, businessDate, false);
    } catch (err: any) {
      setPageError(err?.message || 'Could not create 24-hour shift template.');
    } finally {
      setCreating24hTemplate(false);
    }
  };

  const executeOpenShift = async (template: { id: string; code: string; name: string }) => {
    if (openingShiftRef.current) return;
    openingShiftRef.current = true;
    setOpeningShift(true);
    setPageError(null);
    setActionSuccess(null);
    const outletId = selectedOutletId, date = businessDate;
    try {
      const res = await apiFetch(`/api/v1/outlets/${outletId}/shifts/open`, {
        method: 'POST',
        body: JSON.stringify({
          shiftTemplateId: template.id,
          businessDate: date,
          notes: newShiftNotes.trim() || null,
        }),
      });
      if (!mounted.current || scopeRef.current.outletId !== outletId || scopeRef.current.date !== date) return;
      if (!res.success) {
        setPageError(res.error?.message || 'Failed to open shift');
        return;
      }
      setNewShiftNotes('');
      setSelectedTemplateId('');
      const msg = `${template.name} (${template.code}) opened! You can now enter tank dips and nozzle meters.`;
      setActionSuccess(msg);
      showQuickToast('Shift opened');
      initialSelection.current = null;
      await loadBootstrap(outletId, date, false);
    } catch (err: any) {
      if (mounted.current && scopeRef.current.outletId === outletId && scopeRef.current.date === date) setPageError(err.message || 'Failed to open shift');
    } finally {
      openingShiftRef.current = false;
      if (mounted.current) setOpeningShift(false);
    }
  };

  const handleOpenShift = async () => {
    if (!canOpenShift || !selectedOutletId || !businessDate || !selectedOpeningChoice || navigationBusy || openingShiftRef.current) return;
    const { template, overlaps } = selectedOpeningChoice;
    if (overlaps.length) {
      setConfirmDialog({
        title: 'Open overlapping shift?',
        description: `${template.code} — ${template.name} (${template.startTime}–${template.endTime}) overlaps recorded shift(s) on ${businessDate}: ${overlaps.map(ws => ws.shiftTemplateCode + ' — ' + ws.shiftTemplateName).join(', ')}. Only open this if it is a genuinely separate shift.`,
        confirmLabel: 'Yes, open shift',
        tone: 'primary',
        onConfirm: async () => {
          setConfirmDialog(null);
          await executeOpenShift(template);
        },
      });
      return;
    }
    await executeOpenShift(template);
  };

  // The old Shift Operations screen allowed operators to mark a nozzle unavailable.
  // Keep that operational capability in this unified Daily Operations workspace.
  const handleRecordUnavailability = async () => {
    if (!canRecordUnavailability || !activeWorkspace || activeWorkspace.shift.status !== 'OPEN' ||
        !unavailableNozzle || unavailableReason.trim().length < 3 || savingUnavailable) return;
    setSavingUnavailable(true);
    setPageError(null);
    setActionSuccess(null);
    try {
      const res = await apiFetch(`/api/v1/shifts/${activeWorkspace.shift.id}/nozzle-unavailability`, {
        method: 'POST',
        body: JSON.stringify({
          nozzleId: unavailableNozzle.nozzleId,
          reason: unavailableReason.trim(),
        }),
      });
      if (!res.success) {
        setPageError(res.error?.message || 'Could not mark nozzle unavailable.');
        return;
      }
      setUnavailableNozzle(null);
      setUnavailableReason('');
      setActionSuccess('Nozzle marked unavailable for this shift.');
      await loadBootstrap(selectedOutletId, businessDate, true);
    } catch (error: any) {
      setPageError(error?.message || 'Could not mark nozzle unavailable.');
    } finally {
      setSavingUnavailable(false);
    }
  };

  // Update local tank row after successful save without reloading page
  const applySavedTankReadingsLocally = (
    shiftId: string,
    tankId: string,
    savedReadings: TankStockReading[]
  ) => {
    setBootstrap((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        shifts: prev.shifts.map((ws) => {
          if (ws.shift.id !== shiftId) return ws;
          return {
            ...ws,
            tanks: ws.tanks.map((t) => {
              if (t.tankId !== tankId) return t;
              const openRd =
                savedReadings.find((r) => r.tankId === tankId && r.readingType === 'OPENING') ||
                t.openingReading;
              const closeRd =
                savedReadings.find((r) => r.tankId === tankId && r.readingType === 'CLOSING') ||
                t.closingReading;
              return {
                ...t,
                openingReading: openRd || null,
                closingReading: closeRd || null,
              };
            }),
          };
        }),
      };
    });
  };

  const handleSaveSingleTankRow = async (tankRow: DailyOperationsTankEntryRow) => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    const key = `${shiftId}:${tankRow.tankId}`;
    const draft = tankDrafts[key];
    if (!draft) return;

    const batchPayload: Array<{
      tankId: string;
      readingType: 'OPENING' | 'CLOSING';
      source: 'MANUAL';
      productDipMm: string;
      waterDipMm: string;
    }> = [];

    if (draft.openingDipMm.trim() !== '') {
      batchPayload.push({
        tankId: tankRow.tankId,
        readingType: 'OPENING',
        source: 'MANUAL',
        productDipMm: draft.openingDipMm.trim(),
        waterDipMm: draft.openingWaterDipMm.trim() || '0.000',
      });
    }
    if (draft.closingDipMm.trim() !== '') {
      batchPayload.push({
        tankId: tankRow.tankId,
        readingType: 'CLOSING',
        source: 'MANUAL',
        productDipMm: draft.closingDipMm.trim(),
        waterDipMm: draft.closingWaterDipMm.trim() || '0.000',
      });
    }

    if (batchPayload.length === 0) {
      setTankDrafts((prev) => ({
        ...prev,
        [key]: { ...prev[key], saveStatus: 'ERROR', errorMessage: 'Enter Opening or Closing dip (mm)' },
      }));
      return;
    }

    setTankDrafts((prev) => ({
      ...prev,
      [key]: { ...prev[key], saveStatus: 'SAVING', errorMessage: null },
    }));

    const res = await saveTankReadingsBatch(shiftId, batchPayload);
    if (!res.success || !res.data) {
      setTankDrafts((prev) => ({
        ...prev,
        [key]: {
          ...prev[key],
          saveStatus: 'ERROR',
          errorMessage: getTankSaveErrorGuidance(res.error),
        },
      }));
      return;
    }

    applySavedTankReadingsLocally(shiftId, tankRow.tankId, res.data.readings);
    setTankDrafts((prev) => ({
      ...prev,
      [key]: { ...prev[key], saveStatus: 'SAVED', errorMessage: null },
    }));
    showQuickToast(`Tank #${tankRow.tankNumber} saved`);
    await revalidateSummaryInBackground();
  };

  const handleSaveAllTanks = async () => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    const batchPayload: Array<{
      tankId: string;
      readingType: 'OPENING' | 'CLOSING';
      source: 'MANUAL';
      productDipMm: string;
      waterDipMm: string;
    }> = [];

    for (const t of activeWorkspace.tanks) {
      if (!t.hasCalibrationChart) continue;
      const key = `${shiftId}:${t.tankId}`;
      const draft = tankDrafts[key];
      if (!draft) continue;
      if (draft.openingDipMm.trim() !== '') {
        batchPayload.push({
          tankId: t.tankId,
          readingType: 'OPENING',
          source: 'MANUAL',
          productDipMm: draft.openingDipMm.trim(),
          waterDipMm: draft.openingWaterDipMm.trim() || '0.000',
        });
      }
      if (draft.closingDipMm.trim() !== '') {
        batchPayload.push({
          tankId: t.tankId,
          readingType: 'CLOSING',
          source: 'MANUAL',
          productDipMm: draft.closingDipMm.trim(),
          waterDipMm: draft.closingWaterDipMm.trim() || '0.000',
        });
      }
    }

    if (batchPayload.length === 0) {
      setPageError('Please enter at least one tank dip reading before saving.');
      return;
    }

    setSavingAllTanks(true);
    setPageError(null);
    setActionSuccess(null);

    const res = await saveTankReadingsBatch(shiftId, batchPayload);
    setSavingAllTanks(false);

    if (!res.success || !res.data) {
      setPageError(getTankSaveErrorGuidance(res.error));
      return;
    }

    const savedReadings = res.data.readings;
    setBootstrap((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        shifts: prev.shifts.map((ws) => {
          if (ws.shift.id !== shiftId) return ws;
          return {
            ...ws,
            tanks: ws.tanks.map((t) => {
              const openRd =
                savedReadings.find((r) => r.tankId === t.tankId && r.readingType === 'OPENING') ||
                t.openingReading;
              const closeRd =
                savedReadings.find((r) => r.tankId === t.tankId && r.readingType === 'CLOSING') ||
                t.closingReading;
              return {
                ...t,
                openingReading: openRd || null,
                closingReading: closeRd || null,
              };
            }),
          };
        }),
      };
    });

    setTankDrafts((prev) => {
      const next = { ...prev };
      for (const t of activeWorkspace.tanks) {
        const k = `${shiftId}:${t.tankId}`;
        if (
          next[k] &&
          savedReadings.some((r) => r.tankId === t.tankId)
        ) {
          next[k] = { ...next[k], saveStatus: 'SAVED', errorMessage: null };
        }
      }
      return next;
    });

    setActionSuccess(`Saved ${savedReadings.length} tank dip reading(s) via server calibration.`);
    showQuickToast(`Saved ${savedReadings.length} tank dip(s)`);
    await revalidateSummaryInBackground();
  };

  const handleFillAllOpeningDipsFromPrev = () => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    let filled = 0;
    setTankDrafts((prev) => {
      const next = { ...prev };
      for (const t of activeWorkspace.tanks) {
        if (!t.hasCalibrationChart || t.openingReading || !t.suggestedOpeningDipMm) continue;
        const k = `${shiftId}:${t.tankId}`;
        const cur = next[k] || {
          openingDipMm: '',
          openingWaterDipMm: '0.000',
          closingDipMm: '',
          closingWaterDipMm: '0.000',
          saveStatus: 'IDLE' as const,
          errorMessage: null,
        };
        if (cur.openingDipMm !== t.suggestedOpeningDipMm) {
          next[k] = {
            ...cur,
            openingDipMm: t.suggestedOpeningDipMm,
            saveStatus: 'DIRTY',
            errorMessage: null,
          };
          filled++;
        }
      }
      return next;
    });
    if (filled > 0) {
      showQuickToast(`Copied previous dip to ${filled} tank(s). Now tap Save!`);
    }
  };

  // Update local nozzle row after successful save without reloading page
  const applySavedNozzleReadingsLocally = (
    shiftId: string,
    savedReadings: NozzleMeterReading[]
  ) => {
    const readingMap = new Map(savedReadings.map((r) => [r.nozzleId, r]));
    setBootstrap((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        shifts: prev.shifts.map((ws) => {
          if (ws.shift.id !== shiftId) return ws;
          return {
            ...ws,
            nozzles: ws.nozzles.map((n) => {
              const updated = readingMap.get(n.nozzleId);
              if (!updated) return n;
              return {
                ...n,
                reading: updated,
                unavailability: null,
              };
            }),
          };
        }),
      };
    });
  };

  const handleSaveSingleNozzleRow = async (
    nozzleRow: DailyOperationsNozzleEntryRow,
    options?: { bypassTestingConfirm?: boolean; overrideTestingQuantity?: string }
  ) => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    const key = `${shiftId}:${nozzleRow.nozzleId}`;
    const draft =
      nozzleDrafts[key] || createInitialNozzleDraftRow(nozzleRow, activeWorkspace.shift.status);
    if (!draft) return;

    if (!draft.openingTotalizer.trim() || !draft.closingTotalizer.trim()) {
      setNozzleDrafts((prev) => ({
        ...prev,
        [key]: {
          ...draft,
          saveStatus: 'ERROR',
          errorMessage: 'Opening and Closing totalizer are required',
        },
      }));
      return;
    }

    if (!options?.bypassTestingConfirm) {
      const guard = evaluateNozzleSaveGuard([{ nozzle: nozzleRow, draft }]);
      if (!guard.canProceedImmediately) {
        setPendingTestingConfirm({
          mode: 'SINGLE',
          shiftId,
          singleNozzle: nozzleRow,
          unconfirmedNozzles: guard.unconfirmedNozzles,
        });
        return;
      }
    }

    const effectiveTestingQty =
      (options?.overrideTestingQuantity ?? draft.testingQuantity.trim()) ||
      ZERO_NOZZLE_TESTING_QUANTITY_LITRES;

    setNozzleDrafts((prev) => ({
      ...prev,
      [key]: {
        ...draft,
        testingQuantity: effectiveTestingQty,
        testingConfirmed: true,
        saveStatus: 'SAVING',
        errorMessage: null,
      },
    }));

    const res = await apiFetch<NozzleMeterReading>(`/api/v1/shifts/${shiftId}/readings`, {
      method: 'POST',
      body: JSON.stringify({
        nozzleId: nozzleRow.nozzleId,
        openingTotalizer: draft.openingTotalizer.trim(),
        closingTotalizer: draft.closingTotalizer.trim(),
        testingQuantity: effectiveTestingQty,
        varianceReason: draft.varianceReason.trim() || null,
      }),
    });

    if (!res.success || !res.data) {
      setNozzleDrafts((prev) => ({
        ...prev,
        [key]: {
          ...prev[key],
          saveStatus: 'ERROR',
          errorMessage: res.error?.message || 'Failed to save reading',
        },
      }));
      return;
    }

    const savedReading = res.data;
    applySavedNozzleReadingsLocally(shiftId, [savedReading]);
    setNozzleDrafts((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        testingQuantity: savedReading.testingQuantityStr || effectiveTestingQty,
        isTestingDefaultPrefilled: false,
        testingConfirmed: true,
        saveStatus: 'SAVED',
        errorMessage: null,
      },
    }));
    showQuickToast(`Nozzle #${nozzleRow.nozzleNumber} (${nozzleRow.productCode}) saved`);
    await revalidateSummaryInBackground();
  };

  const handleSaveAllNozzles = async (options?: {
    bypassTestingConfirm?: boolean;
    zeroUnconfirmedTesting?: boolean;
  }) => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;

    const candidateItems: Array<{
      nozzle: DailyOperationsNozzleEntryRow;
      draft: NozzleDraftRow;
    }> = [];

    for (const n of activeWorkspace.nozzles) {
      if (n.unavailability) continue;
      const key = `${shiftId}:${n.nozzleId}`;
      const draft =
        nozzleDrafts[key] || createInitialNozzleDraftRow(n, activeWorkspace.shift.status);
      if (!draft) continue;
      if (draft.openingTotalizer.trim() !== '' && draft.closingTotalizer.trim() !== '') {
        candidateItems.push({ nozzle: n, draft });
      }
    }

    if (candidateItems.length === 0) {
      setPageError('Enter opening and closing totalizers for at least one nozzle before bulk saving.');
      return;
    }

    const guard = evaluateNozzleSaveGuard(candidateItems);
    if (!options?.bypassTestingConfirm && !guard.canProceedImmediately) {
      setPendingTestingConfirm({
        mode: 'BATCH',
        shiftId,
        unconfirmedNozzles: guard.unconfirmedNozzles,
      });
      return;
    }

    const unconfirmedIds = new Set(guard.unconfirmedNozzles.map((u) => u.nozzleId));
    const payload = candidateItems.map(({ nozzle, draft }) => {
      const useZero = options?.zeroUnconfirmedTesting && unconfirmedIds.has(nozzle.nozzleId);
      return {
        nozzleId: nozzle.nozzleId,
        openingTotalizer: draft.openingTotalizer.trim(),
        closingTotalizer: draft.closingTotalizer.trim(),
        testingQuantity: useZero
          ? ZERO_NOZZLE_TESTING_QUANTITY_LITRES
          : draft.testingQuantity.trim() || ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
        varianceReason: draft.varianceReason.trim() || null,
      };
    });

    setSavingAllNozzles(true);
    setPageError(null);
    setActionSuccess(null);

    const res = await saveMeterReadingsBatch(shiftId, payload);
    setSavingAllNozzles(false);

    if (!res.success || !res.data) {
      setPageError(res.error?.message || 'Batch save failed');
      return;
    }

    const savedReadings = res.data.readings;
    applySavedNozzleReadingsLocally(shiftId, savedReadings);
    setNozzleDrafts((prev) => {
      const next = { ...prev };
      for (const r of savedReadings) {
        const k = `${shiftId}:${r.nozzleId}`;
        if (next[k]) {
          next[k] = {
            ...next[k],
            testingQuantity: r.testingQuantityStr || next[k].testingQuantity,
            isTestingDefaultPrefilled: false,
            testingConfirmed: true,
            saveStatus: 'SAVED',
            errorMessage: null,
          };
        }
      }
      return next;
    });

    setActionSuccess(`Saved ${savedReadings.length} nozzle meter reading(s) in batch.`);
    showQuickToast(`Saved ${savedReadings.length} nozzle reading(s)`);
    await revalidateSummaryInBackground();
  };

  const handleConfirmAllNozzleTestingInShift = () => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    let count = 0;
    setNozzleDrafts((prev) => {
      const next = { ...prev };
      for (const n of activeWorkspace.nozzles) {
        if (n.unavailability) continue;
        const k = `${shiftId}:${n.nozzleId}`;
        const current =
          next[k] || createInitialNozzleDraftRow(n, activeWorkspace.shift.status);
        if (requiresNozzleTestingConfirmation(current, n)) {
          next[k] = confirmNozzleDraftTesting(current);
          count++;
        }
      }
      return next;
    });
    if (count > 0) showQuickToast(`5 L testing confirmed on ${count} nozzle(s)`);
  };

  const handleSetAllNozzleTestingZero = () => {
    if (!activeWorkspace || isShiftReadOnly) return;
    const shiftId = activeWorkspace.shift.id;
    let count = 0;
    setNozzleDrafts((prev) => {
      const next = { ...prev };
      for (const n of activeWorkspace.nozzles) {
        if (n.unavailability || n.reading) continue;
        const k = `${shiftId}:${n.nozzleId}`;
        const current =
          next[k] || createInitialNozzleDraftRow(n, activeWorkspace.shift.status);
        if (current.testingQuantity.trim() !== ZERO_NOZZLE_TESTING_QUANTITY_LITRES) {
          next[k] = updateNozzleDraftTestingQuantity(current, ZERO_NOZZLE_TESTING_QUANTITY_LITRES);
          count++;
        }
      }
      return next;
    });
    if (count > 0) showQuickToast(`Set testing to 0 L on ${count} nozzle(s)`);
  };

  const handleConfirmPendingTestingAndSave = async () => {
    if (!pendingTestingConfirm) return;
    const pending = pendingTestingConfirm;
    setPendingTestingConfirm(null);

    if (pending.mode === 'SINGLE' && pending.singleNozzle) {
      const key = `${pending.shiftId}:${pending.singleNozzle.nozzleId}`;
      setNozzleDrafts((prev) => ({
        ...prev,
        [key]: prev[key] ? confirmNozzleDraftTesting(prev[key]) : prev[key],
      }));
      await handleSaveSingleNozzleRow(pending.singleNozzle, { bypassTestingConfirm: true });
      return;
    }

    if (pending.mode === 'BATCH') {
      const ids = new Set(pending.unconfirmedNozzles.map((u) => u.nozzleId));
      setNozzleDrafts((prev) => {
        const next = { ...prev };
        for (const nozzleId of ids) {
          const k = `${pending.shiftId}:${nozzleId}`;
          if (next[k]) {
            next[k] = confirmNozzleDraftTesting(next[k]);
          }
        }
        return next;
      });
      await handleSaveAllNozzles({ bypassTestingConfirm: true });
    }
  };

  const handleSavePendingWithZeroTesting = async () => {
    if (!pendingTestingConfirm) return;
    const pending = pendingTestingConfirm;
    setPendingTestingConfirm(null);

    if (pending.mode === 'SINGLE' && pending.singleNozzle) {
      const key = `${pending.shiftId}:${pending.singleNozzle.nozzleId}`;
      setNozzleDrafts((prev) => ({
        ...prev,
        [key]: prev[key]
          ? updateNozzleDraftTestingQuantity(prev[key], ZERO_NOZZLE_TESTING_QUANTITY_LITRES)
          : prev[key],
      }));
      await handleSaveSingleNozzleRow(pending.singleNozzle, {
        bypassTestingConfirm: true,
        overrideTestingQuantity: ZERO_NOZZLE_TESTING_QUANTITY_LITRES,
      });
      return;
    }

    if (pending.mode === 'BATCH') {
      const ids = new Set(pending.unconfirmedNozzles.map((u) => u.nozzleId));
      setNozzleDrafts((prev) => {
        const next = { ...prev };
        for (const nozzleId of ids) {
          const k = `${pending.shiftId}:${nozzleId}`;
          if (next[k]) {
            next[k] = updateNozzleDraftTestingQuantity(
              next[k],
              ZERO_NOZZLE_TESTING_QUANTITY_LITRES
            );
          }
        }
        return next;
      });
      await handleSaveAllNozzles({
        bypassTestingConfirm: true,
        zeroUnconfirmedTesting: true,
      });
    }
  };

  const handleComputeReconciliation = async () => {
    if (!activeWorkspace) return;
    setRunningReconciliation(true);
    setPageError(null);
    setActionSuccess(null);

    const res = await apiFetch(`/api/v1/shifts/${activeWorkspace.shift.id}/stock-reconciliation/compute`, {
      method: 'POST',
      body: JSON.stringify({}),
    });

    setRunningReconciliation(false);
    if (!res.success) {
      setPageError(res.error?.message || 'Could not compute stock reconciliation');
      return;
    }

    setActionSuccess('Shift stock reconciliation computed from authoritative tank & meter readings.');
    await loadBootstrap(selectedOutletId, businessDate, true);
  };

  const handleCloseOperations = async () => {
    if (!activeWorkspace || activeWorkspace.shift.status !== 'OPEN' || hasUnsaved || closingShiftBusy ||
        !hasPermission(PERMISSIONS.SHIFTS_CLOSE)) return;
    const deferReceipts=summary?.deferredReceiptClosureAvailable===true;
    const cngPending=activeWorkspace.shift.cngOperations?.status==='PENDING'&&activeWorkspace.shift.cngOperations.supplyMode!=='LEGACY_MFM';
    const description=(deferReceipts?'Close daily readings? Tank and nozzle readings will lock. Fuel receipts are handled separately, and finance/final stock review can stay pending. The next shift can open right after.':'Close operational shift? Saved tank, nozzle, receipt and stock entries will lock. Accounts can finalize collections later.')+(cngPending?' Note: CNG readings are still pending, so finance cannot finalize until CNG is done.':'');
    setConfirmDialog({
      title: deferReceipts ? 'Close Daily Readings?' : 'Close Operational Shift?',
      description,
      confirmLabel: deferReceipts ? 'Yes, Close Readings' : 'Yes, Close Shift',
      tone: 'emerald',
      onConfirm: async () => {
        setConfirmDialog(null);
        setClosingShiftBusy(true);
        setPageError(null);
        setActionSuccess(null);
        try {
          const res = await apiFetch(`/api/v1/shifts/${activeWorkspace.shift.id}/close-operations`, {
            method: 'POST', body: JSON.stringify({confirm: true,deferReceipts}),
          });
          if (!res.success) {
            // Refresh authoritative status first: loadBootstrap clears pageError on entry.
            // Preserve the rejection reason so the operator knows what needs correction.
            const guidance = getShiftCloseErrorGuidance(res.error);
            await loadBootstrap(selectedOutletId, businessDate, true);
            if (mounted.current && scopeRef.current.outletId === selectedOutletId && scopeRef.current.date === businessDate) {
              setPageError(guidance);
            }
            return;
          }
          await loadBootstrap(selectedOutletId, businessDate, true);
          showQuickToast(deferReceipts ? 'Daily readings closed' : 'Shift closed');
          setActionSuccess(deferReceipts?'Daily readings closed. Next shift can open; receipt documentation and final stock review remain separate.':'Operational shift closed. Fuel records are locked, financial reconciliation is pending, and the next shift can open.');
        } catch {
          setPageError('Operational closure outcome is uncertain. Refresh saved shift status before retrying.');
        } finally {setClosingShiftBusy(false);}
      },
    });
  };

  const handleCloseShift = async () => {
    if (!activeWorkspace || activeWorkspace.shift.status !== 'OPEN') return;
    setClosingShiftBusy(true);
    setPageError(null);
    setActionSuccess(null);

    const res = await apiFetch(`/api/v1/shifts/${activeWorkspace.shift.id}/close`, {
      method: 'POST',
      body: JSON.stringify({ varianceReason: 'Standard daily shift close' }),
    });

    setClosingShiftBusy(false);
    if (!res.success) {
      setPageError(getShiftCloseErrorGuidance(res.error));
      return;
    }

    setActionSuccess('Operational shift closed and locked.');
    await loadBootstrap(selectedOutletId, businessDate, true);
  };

  const handleAdminEmptyClose = async () => {
    if (!isGlobalAdmin || !activeWorkspace || activeWorkspace.shift.status !== 'OPEN' ||
        closingShiftBusy || adminEmptyCloseReason.trim().length < 10 || !adminEmptyCloseConfirmed) return;

    const targetShiftId = activeWorkspace.shift.id;
    setClosingShiftBusy(true);
    setPageError(null);
    setActionSuccess(null);
    try {
      const res = await apiFetch(`/api/v1/shifts/${targetShiftId}/close-empty`, {
        method: 'POST',
        body: JSON.stringify({ reason: adminEmptyCloseReason.trim(), confirm: true }),
      });

      if (!res.success) {
        setPageError(res.error?.message || 'Cannot close this shift: it may contain operational records.');
        return;
      }

      setAdminEmptyCloseOpen(false);
      setAdminEmptyCloseReason('');
      setAdminEmptyCloseConfirmed(false);
      setActionSuccess('Empty shift closed by Admin. No reconciliation or sales were generated.');
      await loadBootstrap(selectedOutletId, businessDate, true);
    } catch (error: any) {
      setPageError(error?.message || 'Admin empty-shift closure failed.');
    } finally {
      setClosingShiftBusy(false);
    }
  };

  const handleKeyDownOnInput = (
    e: React.KeyboardEvent<HTMLInputElement>,
    containerSelector: string,
    onEnterSave?: () => void
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      focusNextEnabledInput(e, containerSelector);
      if (onEnterSave) {
        onEnterSave();
      }
    }
  };

  const statusBadgeConfig = (status: DailyFuelSummary['status']) => {
    switch (status) {
      case 'COMPLETE':
        return {
          label: 'COMPLETE',
          classes: 'bg-emerald-50 text-emerald-800 border-emerald-300',
          icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
        };
      case 'BLOCKED':
        return {
          label: 'BLOCKED',
          classes: 'bg-red-50 text-red-800 border-red-300',
          icon: <ShieldAlert className="w-4 h-4 text-red-600" />,
        };
      case 'IN_PROGRESS':
        return {
          label: 'IN PROGRESS',
          classes: 'bg-amber-50 text-amber-800 border-amber-300',
          icon: <Clock className="w-4 h-4 text-amber-600" />,
        };
      default:
        return {
          label: 'NOT STARTED',
          classes: 'bg-slate-100 text-slate-700 border-slate-300',
          icon: <Clock className="w-4 h-4 text-slate-500" />,
        };
    }
  };

  const pendingCloseSummary = activeWorkspace
    ? getPendingReadingsSummary(activeWorkspace.tanks, activeWorkspace.nozzles)
    : null;
  const hasAnyTankPrevToCopy = Boolean(
    activeWorkspace &&
      !isShiftReadOnly &&
      activeWorkspace.tanks.some((t) => {
        if (!t.hasCalibrationChart || t.openingReading || !t.suggestedOpeningDipMm) return false;
        const d = tankDrafts[`${activeWorkspace.shift.id}:${t.tankId}`];
        return !d || d.openingDipMm !== t.suggestedOpeningDipMm;
      })
  );
  const hasAnyUnsetZeroTesting = Boolean(
    activeWorkspace &&
      !isShiftReadOnly &&
      activeWorkspace.nozzles.some((n) => {
        if (n.unavailability || n.reading) return false;
        const d = nozzleDrafts[`${activeWorkspace.shift.id}:${n.nozzleId}`];
        const qty = d ? d.testingQuantity.trim() : DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES;
        return qty !== ZERO_NOZZLE_TESTING_QUANTITY_LITRES;
      })
  );
  const todayIso = getLocalTodayIso();
  const yesterdayIso = getOffsetLocalDateIso(-1);

  const summary = dailySummary?.outletId===selectedOutletId && dailySummary.businessDate===businessDate ? dailySummary : null;
  const independentWorkflow=summary?.independentReceiptWorkflow===true;
  const shiftWarnings=summary?shiftCompletionWarnings(summary):[];
  const badge = statusBadgeConfig(summary?.status || 'NOT_STARTED');
  const workflowStatus = summary ? getDsrWorkflowStatus(summary) : null;

  // Presentation-only indicators: reuse existing authoritative completion fields.
  // They never gate, reorder, or change an operation.
  const progressStages = summary ? [
    {
      label: 'Shift recorded', icon: ClipboardList, color: 'orange',
      neutral: false,
      detail: summary.shiftsCount === 0 ? 'Not opened' : `${summary.shiftsCount} recorded`,
      complete: summary.shiftsCount > 0,
    },
    {
      label: 'Tank opening', icon: Droplets, color: 'blue',
      neutral: summary.completion.expectedTanks === 0,
      detail: summary.completion.expectedTanks ? `${summary.completion.openingTankReadings} / ${summary.completion.expectedTanks}` : '—',
      complete: summary.completion.expectedTanks > 0 &&
        summary.completion.openingTankReadings >= summary.completion.expectedTanks,
    },
    {
      label: 'Nozzle meters', icon: Gauge, color: 'purple',
      neutral: summary.completion.expectedNozzles === 0,
      detail: summary.completion.expectedNozzles ? `${summary.completion.nozzleMeterReadings + summary.completion.unavailableNozzles} / ${summary.completion.expectedNozzles}` : '—',
      complete: summary.completion.expectedNozzles > 0 &&
        summary.completion.nozzleMeterReadings + summary.completion.unavailableNozzles >= summary.completion.expectedNozzles,
    },
    {
      label: 'Fuel receipts', icon: Fuel, color: 'green',
      neutral: summary.completion.totalReceipts === 0,
      detail: summary.completion.totalReceipts === 0
        ? 'None recorded'
        : `${summary.completion.completedReceipts} / ${summary.completion.totalReceipts}`,
      complete: summary.completion.totalReceipts > 0 &&
        summary.completion.pendingReceipts === 0,
    },
    {
      label: 'Tank closing', icon: Layers, color: 'cyan',
      neutral: summary.completion.expectedTanks === 0,
      detail: summary.completion.expectedTanks ? `${summary.completion.closingTankReadings} / ${summary.completion.expectedTanks}` : '—',
      complete: summary.completion.expectedTanks > 0 &&
        summary.completion.closingTankReadings >= summary.completion.expectedTanks,
    },
    {
      label: 'Stock reconciliation', icon: Calculator, color: 'indigo',
      neutral: summary.shiftsCount === 0,
      detail: summary.completion.reconciliationComplete ? 'Complete' : summary.shiftsCount ? 'Pending' : 'Not started',
      complete: summary.completion.reconciliationComplete,
    },
  ].filter(step=>!independentWorkflow||!['Fuel receipts','Stock reconciliation'].includes(step.label)) : [];

  const completeCount=progressStages.filter(step=>step.complete).length;
  const pendingCount=progressStages.filter(step=>!step.complete&&!step.neutral).length;
  const neutralCount=progressStages.filter(step=>!step.complete&&step.neutral).length;
  const attention=summary ? commandAttention(summary) : null;
  const openCount=summary?.shifts.filter(shift=>shift.status==='OPEN').length ?? 0;
  const allOperationallyClosed=!!summary?.shiftsCount && summary.shifts.length===summary.shiftsCount && summary.shifts.every(shift=>shift.status==='CLOSED'||shift.status==='LOCKED');
  const activeShiftSummary=summary?.shifts.find(s=>s.id===activeWorkspace?.shift.id);
  const dailyReadingsReady=!!activeShiftSummary && activeShiftSummary.expectedNozzles>0 &&
    activeShiftSummary.openingTankReadings>=activeShiftSummary.expectedTanks &&
    activeShiftSummary.closingTankReadings>=activeShiftSummary.expectedTanks &&
    activeShiftSummary.nozzleMeterReadings+activeShiftSummary.unavailableNozzles>=activeShiftSummary.expectedNozzles;
  const receiptStatus=summary?receiptWorkstream(summary):null;
  const canViewReceipts=hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ);
  const openReceiptWork=()=>{
    if(navigationBusy)return;
    if(activeWorkspace){followTask('independent-fuel-receipts');return;}
    const go=()=>{
      remember({outletId:selectedOutletId,businessDate,shiftId:null});
      navigate('independent-fuel-receipts');
    };
    if(hasUnsaved){
      setConfirmDialog({
        title: 'Leave without saving?',
        description: 'Some entries or notes are unsaved. Leave this workspace without saving them?',
        confirmLabel: 'Leave page',
        tone: 'danger',
        onConfirm: () => { setConfirmDialog(null); go(); },
      });
      return;
    }
    go();
  };
  const statusCards=summary&&receiptStatus ? [
    {label:'Daily readings',status:operationalShiftClosure(summary),description:summary.shiftsCount+' recorded · '+openCount+' open. Closed daily readings are locked.',icon:Lock,color:'indigo',testId:'daily-readings-status'},
    ...(!independentWorkflow?[{label:'Fuel Receipt & Decantation',status:receiptStatus.status,description:receiptStatus.description,icon:Fuel,color:'cyan',testId:'receipt-workstream-status'}]:[]),
    ...(independentWorkflow?[{label:'Daily stock & receipts',status:receiptStatus.status,description:receiptStatus.description,icon:Fuel,color:'cyan',testId:'daily-stock-workstream-status'}]:[]),
    ...(summary.cng?[{label:'CNG Operations',status:summary.cng.status,description:summary.cng.completedShifts+'/'+summary.cng.expectedShifts+' shifts finalized · sales in KG',icon:Gauge,color:'orange',testId:'cng-workstream-status'}]:[]),
    {label:'Financial reconciliation',status:workflowStatus?dsrStatusLabel(workflowStatus.financial):'STATUS UNAVAILABLE',description:'Collections and accounts are tracked separately.',icon:Wallet,color:'green',testId:'financial-reconciliation-status'},
    {label:'Overall shift closure',status:receiptStatus.overall,description:independentWorkflow?'Daily readings, finance and applicable CNG determine shift closure. Receipt and DSR stock review are separate.':'All applicable daily readings, CNG (where available), receipts and finance must be complete. Historical shifts retain their saved closure.',icon:Lock,color:'indigo',testId:'overall-shift-status'},
    {label:'Operational DSR',status:workflowStatus?dsrStatusLabel(workflowStatus.operational):badge.label,description:'Fuel readings, receipts, calibration and stock reconciliation.',icon:FileSpreadsheet,color:'blue',testId:'operational-dsr-status'},
  ] : [];

  return (
    <div className="daily-ops-modern daily-command pb-12">
      {/* Selected hierarchy is descriptive only; both outlet selectors share one authorized context. */}
      <header className="dc-heading">
        <div>
          <p className="dc-eyebrow"><span/> INDIANOIL WORKSPACE / DAILY WORK</p>
          <h1>Daily Operations &amp; DSR</h1>
          <p className="dc-muted">Manage shifts, fuel readings, stock and the Daily Sales Report in one workspace.</p>
        </div>
        <div className="dc-heading-actions">
          {(backgroundRefreshing || (loading && activeWorkspace)) && <span className="dc-sync"><RefreshCw size={14} className="animate-spin"/> Syncing saved data</span>}
          {onNavigate && <WorkspaceTaskFinder activeTab="daily-ops" onNavigate={onNavigate} compact/>}
        </div>
      </header>

      <section aria-label="Selected outlet and business date" className="dc-panel dc-context">
        <div className="dc-hierarchy-head">
          <span className="dc-hierarchy-icon"><GitBranch size={18} aria-hidden="true"/></span>
          <div><h2>Organization hierarchy</h2><p>Primary access: <strong>{scopeLabel(userCtx?.primaryScope || 'UNKNOWN')}</strong> · Daily figures apply only to the selected retail outlet.</p></div>
        </div>
        {selectedOutlet?.id===selectedOutletId && <ol aria-label="Selected outlet hierarchy" className="dc-hierarchy-path">
          {outletHierarchy(selectedOutlet).map((part,i)=><li key={part.label}>
            {i>0&&<ChevronRight size={14} className="dc-chevron" aria-hidden="true"/>}
            <span data-selected={i===4}><small>{part.label}</small><strong>{part.name}{part.code?' · '+part.code:''}</strong></span>
          </li>)}
        </ol>}
        <div className="dc-context-controls">
            {/* Outlet selector */}
            <div className="dc-control-outlet flex flex-col min-w-0">
              <label htmlFor="daily-outlet" className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Retail Outlet
              </label>
              <select
                id="daily-outlet"
                value={selectedOutletId}
                disabled={navigationBusy}
                onChange={handleWorkbenchOutletChange}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.roCode} — {o.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Business Date */}
            <div className="dc-control-date flex flex-col">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="daily-business-date" className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Business Date
                </label>
                <span className="text-[11px] font-medium text-slate-500">{formatShortFriendlyDate(businessDate)}</span>
              </div>
              <div className="relative">
                <input
                  id="daily-business-date"
                  type="date"
                  disabled={navigationBusy}
                  value={businessDate}
                  onChange={(e) => requestDateChange(e.target.value)}
                  className="h-9 pl-3 pr-3 rounded-lg border border-slate-300 bg-white text-sm font-mono font-medium text-slate-900 caret-slate-900 focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                />
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={navigationBusy || businessDate === yesterdayIso}
                  onClick={() => requestDateChange(yesterdayIso)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                    businessDate === yesterdayIso
                      ? 'border-[#17365D] bg-[#17365D] text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50'
                  }`}
                >
                  Yesterday
                </button>
                <button
                  type="button"
                  disabled={navigationBusy || businessDate === todayIso}
                  onClick={() => requestDateChange(todayIso)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                    businessDate === todayIso
                      ? 'border-[#17365D] bg-[#17365D] text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50'
                  }`}
                >
                  Today
                </button>
              </div>
            </div>

            {/* Mode Switcher */}
            <div className="dc-control-mode flex flex-col">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                View Mode
              </label>
              <div className="dc-mode-switch inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('WORKSPACE')}
                  aria-pressed={viewMode === 'WORKSPACE'}
                  className={`px-3 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                    viewMode === 'WORKSPACE'
                      ? 'bg-[#003366] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Gauge className="w-3.5 h-3.5" />
                  Daily Entry
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('DSR')}
                  aria-pressed={viewMode === 'DSR'}
                  className={`px-3 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                    viewMode === 'DSR'
                      ? 'bg-[#003366] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  DSR Summary
                </button>
              </div>
            </div>

            <div className="dc-control-refresh flex flex-col">
              <button
                type="button"
                onClick={() => loadBootstrap(selectedOutletId, businessDate, true)}
                disabled={loading}
                className="dc-refresh px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
        </div>
      </section>

      {/* 2. DAILY STATUS HEADER — saved-data indicators, not additional gates. */}
      {summary && (
        <>
          <div className="dc-hero-grid">
            <section aria-label="Shift opening workspace" className="dc-hero">
              <div className="dc-hero-content">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="dc-hero-tag"><CalendarDays size={14} aria-hidden="true"/> {businessDate} · {summary.shiftsCount} recorded shift{summary.shiftsCount!==1?'s':''}</div>
                  <div className="dc-hero-tag" data-testid="outlet-shift-mode-label">
                    <Clock size={13} aria-hidden="true"/> {getShiftModeShortLabel(activeOutletShiftMode)}
                  </div>
                  {canManageShiftModes && (
                    <button
                      type="button"
                      onClick={() => setShiftModeModalOpen(true)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/25 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/20"
                    >
                      <SlidersHorizontal size={12} aria-hidden="true"/>
                      Change mode
                    </button>
                  )}
                </div>
                <div className="dc-hero-title">
                  <div>
                    <h2>{summary.shiftsCount===0?(activeOutletShiftMode==='EASY_24H'?'Start 24-hour daily reading':'Start daily operations'):allOperationallyClosed?(receiptStatus?.overall==='PENDING'?'Daily readings closed · final closure pending':'Recorded shifts closed'):'Daily shift workspace'}</h2>
                    <p>{selectedOutlet?.name || 'Selected outlet'} · RO {selectedOutlet?.roCode || '—'}{openCount>0?' · '+openCount+' shift(s) open':''}</p>
                  </div>
                  <div className="dc-hero-art" aria-hidden="true"><Fuel size={68} strokeWidth={1.4}/></div>
                </div>
                {canOpenShift && verifiedOpeningWorkspace && openingChoices.length > 0 ? (
                  <div className="dc-shift-form">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="dc-shift-choice-title">
                        {activeOutletShiftMode === 'EASY_24H' && !showAllShiftSlots && modeSelection.fullDayChoice
                          ? (verifiedOpeningWorkspace.shifts.length ? 'Full-Day 24-Hour Reading' : 'Open today’s 24-hour reading')
                          : (verifiedOpeningWorkspace.shifts.length ? 'Open a different shift' : 'Open a new shift')}
                      </h3>
                      {activeOutletShiftMode === 'EASY_24H' && modeSelection.fullDayChoice && openingChoices.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setShowAllShiftSlots((prev) => !prev)}
                          className="text-[11px] font-semibold text-amber-200 underline underline-offset-2 hover:text-white"
                        >
                          {showAllShiftSlots ? 'Back to Easy 24-hour slot' : 'Need shift-wise slots? Show all shifts'}
                        </button>
                      )}
                    </div>
                    <p className="dc-shift-choice-guidance">{activeReadingShift
                      ? 'Step 1: Finish and close the open shift below before starting the next reading.'
                      : activeOutletShiftMode === 'EASY_24H' && !showAllShiftSlots && modeSelection.fullDayChoice
                        ? 'Easy Mode is active: enter all tank dips and nozzle totalizers once for the full 24-hour day. Press the orange button to start.'
                        : 'Tap a shift card below (e.g. Morning), then press the orange Open Shift button.'}</p>

                    {activeOutletShiftMode === 'EASY_24H' && modeSelection.missingFullDayTemplate && (
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                        <span className="flex items-center gap-2 font-medium">
                          <AlertTriangle size={15} className="shrink-0 text-amber-700" aria-hidden="true"/>
                          Easy Mode (24-Hour Slot) is enabled for this pump, but no 24-hour template exists yet. Showing all available shifts below.
                        </span>
                        {canWriteShiftTemplates && (
                          <button
                            type="button"
                            disabled={creating24hTemplate}
                            onClick={handleQuickCreate24hTemplate}
                            className="inline-flex items-center gap-1 rounded-md bg-[#C45E15] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#A64E11] disabled:opacity-60"
                          >
                            <Plus size={13} aria-hidden="true"/>
                            {creating24hTemplate ? 'Creating…' : 'Create 24-Hour Template'}
                          </button>
                        )}
                      </div>
                    )}

                    <div role="group" aria-label="Choose shift to open" className="dc-shift-choice-grid">
                      {visibleOpeningChoices.map(({template, existing, overlaps, canOpen}) => (
                        <button type="button" key={template.id}
                          aria-pressed={selectedOpeningChoice?.template.id === template.id}
                          disabled={navigationBusy || !canOpen}
                          className="dc-shift-choice"
                          data-state={existing ? 'recorded' : overlaps.length ? 'overlap' : 'available'}
                          onClick={() => setSelectedTemplateId(template.id)}>
                          <strong>{template.name}</strong>
                          <span>{template.code} · {template.startTime}–{template.endTime}</span>
                          <small>{existing ? (existing.shift.status === 'OPEN' || existing.shift.status === 'CLOSING' ? 'Already open' : 'Already done')
                            : activeReadingShift ? 'Close current shift first'
                            : overlaps.length ? 'Overlaps another shift'
                            : selectedOpeningChoice?.template.id === template.id ? 'Selected — press button below'
                            : 'Tap to select'}</small>
                        </button>
                      ))}
                    </div>
                    {selectedOpeningChoice?.overlaps.length ? <p role="alert" className="dc-shift-overlap-warning"><AlertTriangle size={15} aria-hidden="true"/> This schedule overlaps {selectedOpeningChoice.overlaps.map(ws=>ws.shiftTemplateCode+' — '+ws.shiftTemplateName).join(', ')}. Confirm only if it is a separate actual shift.</p> : null}
                    <div className="dc-shift-open-action">
                      <span>{selectedOpeningChoice ? `Ready to open: ${selectedOpeningChoice.template.name} (${selectedOpeningChoice.template.code})` : 'Tap one of the shift boxes above first.'}</span>
                      <button type="button" onClick={handleOpenShift} disabled={navigationBusy || !selectedOpeningChoice} className="dc-primary-action">
                        <Plus size={17} aria-hidden="true"/>{openingShift ? 'Opening...' : (activeOutletShiftMode === 'EASY_24H' && !showAllShiftSlots && modeSelection.fullDayChoice ? 'Open Full-Day Reading' : 'Open Shift')}
                      </button>
                    </div>
                    <details className="dc-shift-notes">
                      <summary><MessageSquarePlus size={15} aria-hidden="true"/> Optional shift opening notes {newShiftNotes.trim()&&<span className="dc-note-entered">Added</span>}<ChevronDown size={15} aria-hidden="true" className="dc-summary-chevron"/></summary>
                      <label className="sr-only" htmlFor="shift-opening-notes">Optional shift opening notes</label>
                      <textarea id="shift-opening-notes" value={newShiftNotes} onChange={e => setNewShiftNotes(e.target.value)}
                        rows={2} placeholder="Optional context for the shift (saved when opening)" className="w-full bg-white p-3 text-sm text-slate-900"/>
                    </details>
                  </div>
                ) : <p className="dc-hero-guidance">{canOpenShift ? 'Shift templates unavailable.' : 'Review recorded shifts and saved status. Opening shifts requires assigned permission.'}</p>}
              </div>
            </section>
            <section aria-label="Attention centre" className="dc-attention" data-tone={attention?.tone || 'info'}>
              <div className="dc-attention-top">
                <span className="dc-attention-icon">{attention?.tone==='clear'?<CheckCircle2 size={22}/>:attention?.tone==='attention'?<AlertTriangle size={22}/>:<CircleDot size={22}/>}</span>
                <div><p className="dc-attention-kicker">ATTENTION CENTRE</p><p className="dc-attention-context">Saved business-day status</p></div>
              </div>
              <h3>{attention?.title}</h3>
              <p>{summary.shiftsCount===0 ? (canOpenShift?'Select the shift template and open the shift to begin fuel readings.':'No shift has been recorded for this date. Contact an assigned shift operator to begin.') : attention?.detail}</p>
              {summary.shiftsCount>0&&viewMode==='WORKSPACE'&&<p className="dc-attention-next">Choose a shift below to view or enter operational data.</p>}
              <div className="dc-attention-footer">
                <Clock size={15} aria-hidden="true"/>
                <span>{summary.shiftsCount === 0 ? 'No shift started for this date' : allOperationallyClosed ? 'All recorded shifts are operationally closed' : openCount>0 ? `${openCount} shift(s) currently open` : 'Review recorded shift status'}</span>
              </div>
            </section>
          </div>

          <section aria-label="Independent DSR and financial reconciliation" className="dc-status-section">
            <div className="dc-section-heading"><div><span className="dc-eyebrow"><span/> BUSINESS-DAY OVERVIEW</span><h2>Independent workstreams &amp; final closure</h2><p>{independentWorkflow?'Review daily readings, applicable CNG, finance and shift closure. The DSR remains available separately.':'Daily readings, fuel delivery approval, applicable CNG operations and finance are separate operations. The DSR remains available for review.'}</p></div></div>
            <div className="dc-status-grid">
              {statusCards.map(({label,status,description,icon:Icon,color,testId})=><div key={label} data-testid={testId==='operational-dsr-status'?'daily-overall-status':undefined} className="dc-status-card" data-color={color}>
                <span className="dc-card-icon"><Icon size={21} aria-hidden="true"/></span>
                <div className="dc-status-copy"><h3>{label}</h3><StatusPill status={status} testId={testId}/><p>{description}</p>{testId==='receipt-workstream-status'&&canViewReceipts&&<button type="button" className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[#B6D7E5] bg-white px-3 py-2 text-xs font-bold text-[#17365D] disabled:opacity-50" disabled={navigationBusy} onClick={openReceiptWork}>Open receipt workspace <ArrowUpRight size={14}/></button>}{testId==='cng-workstream-status'&&hasPermission(PERMISSIONS.CNG_OPERATIONS_READ)&&activeWorkspace&&<button type="button" disabled={navigationBusy} onClick={()=>followTask('cng-ops')} className="mt-2 border rounded-lg px-3 py-2 text-xs font-bold">Open CNG workspace</button>}</div>
              </div>)}
            </div>
            <div className="dc-finance-note"><FileSpreadsheet size={17} aria-hidden="true"/><span>{independentWorkflow?(summary.dailyStockReconciliation?.status==='CALCULATED'?'Daily stock calculated from verified receipt and stock evidence. Historical shift approvals remain unchanged.': 'Receipt entry and DSR stock reconciliation remain separate from shift closure. Final stock totals are provisional until verified; do not treat closure as stock approval.'):'The DSR is available while finance is pending. Receipt approval is required before stock reconciliation is final; operational completion does not certify financial reconciliation.'}</span></div>
          </section>

          {summary.cng&&<section className="dc-panel p-4"><h3 className="font-bold text-[#17365D]">CNG sales (KG) · {summary.cng.status}</h3><p className="text-sm">Finalized sales: {summary.cng.completedShifts===0?'Not recorded':formatMilliunits(summary.cng.netSalesKgMilliunits)+' KG · ₹'+(summary.cng.revenuePaise/100).toFixed(2)}</p>{summary.cng.status==='PENDING'&&<p className="text-xs text-amber-700">Partial CNG total. Pending CNG shifts are excluded from finalized revenue.</p>}</section>}
          {/* Read-only completion overview; independent, not a required step sequence. */}
          <section aria-label="Daily operations progress" className="dc-panel dc-progress">
            <div className="dc-section-heading">
              <div><span className="dc-eyebrow"><span/> SAVED OPERATIONAL RECORDS</span><h2>Daily workflow progress</h2>
                <p>Live status from saved operational records — not a required step sequence</p></div>
              <div className="dc-progress-counts"><strong>{completeCount} of {progressStages.length} indicators complete</strong><small>{completeCount} complete · {pendingCount} pending · {neutralCount} no entries / not expected</small>
                <div className="dc-progress-track" aria-hidden="true">
                  {progressStages.map(step=><span key={step.label} data-tone={step.complete?'success':step.neutral?'neutral':'warning'}/>)}
                </div>
              </div>
            </div>
            <div className="dc-progress-grid">
              {progressStages.map((step,idx) => {
                const Icon=step.icon;
                return <div key={step.label} data-color={step.color} className="dc-progress-tile">
                  <div className="dc-progress-top"><span className="dc-card-icon"><Icon size={20} aria-hidden="true"/></span><small>0{idx+1}</small></div>
                  <h3>{step.label}</h3>
                  <strong className="dc-progress-value">{step.detail}</strong>
                  <span className="dc-state" data-tone={step.complete?'success':step.neutral?'neutral':'warning'}>
                    {step.complete?<CheckCircle2 size={13} aria-hidden="true"/>:step.neutral?<Minus size={13} aria-hidden="true"/>:<Clock size={13} aria-hidden="true"/>}
                    {step.complete?'Complete':step.neutral?'No entries / not expected':'Pending'}
                  </span>
                </div>;
              })}
            </div>
          </section>
          {/* Missing-data warnings */}
          {independentWorkflow&&!!summary.separateStockReviewWarnings?.length&&<details className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-[#17365D]">Separate DSR / receipt stock review ({summary.separateStockReviewWarnings.length}) — does not block shift closure</summary><ul className="mt-2 list-disc pl-5 text-xs text-slate-600">{summary.separateStockReviewWarnings.map((w,i)=><li key={i}>{w}</li>)}</ul><button type="button" onClick={openReceiptWork} className="mt-2 text-xs font-bold underline">Open independent receipt register</button></details>}
          {shiftWarnings.length > 0 && (
            <details open className="group rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-md text-amber-900 focus-visible:outline-2 focus-visible:outline-amber-700">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span className="flex-1 text-xs font-bold">Missing Data &amp; Completion Warnings ({shiftWarnings.length})</span>
                <span className="text-xs font-medium text-amber-800 group-open:hidden">Show details +</span>
                <span className="hidden text-xs font-medium text-amber-800 group-open:inline">Hide details −</span>
              </summary>
              <div className="mt-3 pl-0 sm:pl-6">
                  <div className="flex flex-wrap gap-1.5">
                    {shiftWarnings.map((mf, i) => (
                      <span
                        key={i}
                        className={`text-xs px-2 py-0.5 rounded border font-medium ${
                          mf.includes('TANK CALIBRATION REQUIRED')
                            ? 'bg-red-100 text-red-900 border-red-300 font-bold'
                            : 'bg-white text-amber-900 border-amber-200'
                        }`}
                      >
                        {mf}
                      </span>
                    ))}
                  </div>
              </div>
            </details>
          )}
        </>
      )}

      {pageError && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 flex items-center justify-between">
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => setPageError(null)}
            className="text-xs font-bold uppercase text-red-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm text-emerald-800 flex items-center justify-between">
          <span>{actionSuccess}</span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-xs font-bold uppercase text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* VIEW MODE 1: DAILY ENTRY WORKSPACE */}
      {viewMode === 'WORKSPACE' && (
        <>
          {/* Multi-shift selector tabs */}
          {bootstrap && bootstrap.shifts.length > 0 ? (
            <div id="daily-shift-actions" className="dc-panel dc-shift-toolbar scroll-mt-24 p-4 sm:p-5 space-y-3">
              <SectionTitle title="Shift selection & actions" description="Select a recorded shift, then review stock before closing operations."/>
              <div className="ops-shift-controls"><div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 mr-1">
                  Shifts on {businessDate}:
                </span>
                {bootstrap.shifts.map((ws, idx) => {
                  const isSelected = ws.shift.id === activeWorkspace?.shift.id;
                  return (
                    <button
                      key={ws.shift.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => { if(navigationBusy) return; initialSelection.current=toWorkbenchSelection(ws.shift); setActiveShiftId(ws.shift.id); remember(toWorkbenchSelection(ws.shift)); }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-2 ${
                        isSelected
                          ? 'bg-[#003366] text-white border-[#003366]'
                          : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      <span>
                        Shift #{idx + 1}: {ws.shiftTemplateName} · {ws.shiftTemplateCode}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          ws.shift.status === 'OPEN'
                            ? isSelected
                              ? 'bg-emerald-500 text-white'
                              : 'bg-emerald-100 text-emerald-800'
                            : isSelected
                              ? 'bg-slate-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {ws.shift.overallClosureStatus==='PENDING'?'READINGS CLOSED · FINAL PENDING':ws.shift.overallClosureStatus==='REVIEW_REQUIRED'?'REVIEW REQUIRED':ws.shift.status}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeWorkspace && (
                <div className="ops-shift-actions">
                  <button
                    type="button"
                    onClick={handleComputeReconciliation}
                    disabled={runningReconciliation || isShiftReadOnly}
                    className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    {runningReconciliation ? 'Computing...' : 'Compute Stock Reconciliation'}
                  </button>

                  {isGlobalAdmin && activeWorkspace.shift.status === 'OPEN' && (
                    <button
                      type="button"
                      data-testid="admin-close-empty-shift-btn"
                      onClick={() => {
                        setAdminEmptyCloseReason('');
                        setAdminEmptyCloseConfirmed(false);
                        setAdminEmptyCloseOpen(true);
                      }}
                      disabled={closingShiftBusy}
                      className="h-8 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Admin: Close Empty Shift
                    </button>
                  )}

                  {activeWorkspace.shift.status === 'OPEN' && summary?.deferredShiftClosureAvailable && hasPermission(PERMISSIONS.SHIFTS_CLOSE) && (
                    <button
                      type="button" data-testid="close-operational-shift"
                      onClick={handleCloseOperations}
                      disabled={closingShiftBusy || hasUnsaved || (summary.deferredReceiptClosureAvailable ? !dailyReadingsReady : !activeShiftSummary?.reconciliationComplete)}
                      className="h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                      title={summary.deferredReceiptClosureAvailable?'Save all daily tank and nozzle readings before closing. Applicable CNG, receipt and finance workstreams can remain pending.':'Review and save all fuel entries and stock reconciliation before closing operations'}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      {closingShiftBusy ? 'Closing...' : (summary.deferredReceiptClosureAvailable?'Close Daily Readings':'Close Operational Shift')}
                    </button>
                  )}
                  {activeWorkspace.shift.status === 'OPEN' && !summary?.deferredShiftClosureAvailable && hasPermission(PERMISSIONS.SHIFTS_CLOSE) && (
                    <button
                      type="button"
                      onClick={handleCloseShift}
                      disabled={closingShiftBusy}
                      className="h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      {closingShiftBusy ? 'Closing...' : 'Finalize & Close Shift'}
                    </button>
                  )}
                </div>
              )}
              </div>
              {activeWorkspace && activeWorkspace.shift.status === 'OPEN' && pendingCloseSummary && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-slate-700">
                    <span className="font-bold text-[#17365D]">Quick checklist:</span>
                    <button
                      type="button"
                      onClick={() => document.getElementById('daily-tank-readings')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                        pendingCloseSummary.tankOpeningMissing === 0 && pendingCloseSummary.tankClosingMissing === 0
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {pendingCloseSummary.tankOpeningMissing === 0 && pendingCloseSummary.tankClosingMissing === 0 ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      1. Tank dips{' '}
                      {pendingCloseSummary.tankOpeningMissing === 0 && pendingCloseSummary.tankClosingMissing === 0
                        ? 'done'
                        : `(${pendingCloseSummary.tankOpeningMissing + pendingCloseSummary.tankClosingMissing} left)`}
                    </button>
                    <button
                      type="button"
                      onClick={() => document.getElementById('daily-nozzle-readings')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                        pendingCloseSummary.nozzleMissing === 0
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {pendingCloseSummary.nozzleMissing === 0 ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      2. Nozzle meters{' '}
                      {pendingCloseSummary.nozzleMissing === 0
                        ? 'done'
                        : `(${pendingCloseSummary.nozzleMissing} left)`}
                    </button>
                    <span className="text-slate-600">
                      {hasUnsaved
                        ? 'You have unsaved edits — press Save before closing.'
                        : pendingCloseSummary.totalMissing === 0 && pendingCloseSummary.noCalibrationCount === 0
                        ? 'All readings saved! Ready to close.'
                        : `Still needed: ${pendingCloseSummary.labels.join(', ')}.`}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : loading ? <p role="status" className="dc-panel p-4 text-sm text-slate-600">Loading saved shifts…</p> : !summary ? (
            <div className="dc-panel dc-empty"><Fuel size={27} aria-hidden="true"/><div><h3>Saved shift details unavailable</h3><p>Check the selected outlet and date, or refresh the workspace.</p></div></div>
          ) : null}

          {activeWorkspace && (
            <>
              <nav aria-label="Jump to daily entry task" className="dc-workbench dc-panel p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Shift workbench</h2>
                    <p className="mt-1 text-xs text-[#64748B]">Work in the same outlet, date and shift. Use any applicable task; existing closure rules still apply.</p>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-xs font-semibold text-slate-600">Selected shift</span>
                    <StatusPill status={activeWorkspace.shift.overallClosureStatus||activeWorkspace.shift.status}/>
                    <span className="text-xs font-semibold text-slate-600">Finance</span>
                    <StatusPill status={dsrStatusLabel(summary?.shifts.find(shift => shift.id === activeWorkspace.shift.id)?.financialReconciliationStatus ?? 'UNKNOWN')}/>
                  </div>
                </div>
                <div className="dc-workbench-grid">
                  {[
                    { label: 'Tank readings', target: 'daily-tank-readings', subtitle: 'Opening & closing dips', icon: Layers, color:'blue' },
                    { label: 'Nozzle readings', target: 'daily-nozzle-readings', subtitle: 'Meters & testing', icon: Gauge, color:'purple' },
                    { label: 'Sales & stock', target: 'daily-sales-summary', subtitle: 'Totals & reconciliation', icon: Calculator, color:'indigo' },
                  ].map(task => {
                    const Icon = task.icon;
                    return <a key={task.target} href={`#${task.target}`} className="dc-task-tile" data-color={task.color}>
                      <span className="dc-card-icon"><Icon size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/>
                      <strong>{task.label}</strong><small>{task.subtitle}</small>
                    </a>;
                  })}
                  {hasPermission(PERMISSIONS.TANK_STOCK_READ) && <button type="button" disabled={navigationBusy} onClick={()=>followTask('stock-ops')} className="dc-task-tile" data-color="cyan"><span className="dc-card-icon"><Fuel size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/><strong>Tank stock &amp; reconciliation</strong><small>Same shift · opening / closing dips</small></button>}
                  {activeShiftSummary?.cngOperations && hasPermission(PERMISSIONS.CNG_OPERATIONS_READ) && <button type="button" disabled={navigationBusy} onClick={()=>followTask('cng-ops')} className="dc-task-tile" data-color="orange"><span className="dc-card-icon"><Gauge size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/><strong>CNG Operations</strong><small>Same shift · {activeShiftSummary.cngOperations.status} · KG sales</small></button>}
                  {canViewReceipts && <button type="button" disabled={navigationBusy} onClick={()=>followTask('independent-fuel-receipts')} className="dc-task-tile" data-color="cyan"><span className="dc-card-icon"><Fuel size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/><strong>Fuel Receipt &amp; Decantation</strong><small>Independent tanker delivery &amp; approval</small></button>}
                  {hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ) && <button type="button" disabled={navigationBusy} onClick={()=>followTask('financials')} className="dc-task-tile" data-color="green"><span className="dc-card-icon"><Wallet size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/><strong>Collections &amp; finance</strong><small>Same shift · payments &amp; reconciliation</small></button>}
                  <button type="button" onClick={() => setViewMode('DSR')} className="dc-task-tile" data-color="orange">
                    <span className="dc-card-icon"><FileSpreadsheet size={21}/></span><ArrowUpRight size={16} className="dc-task-arrow" aria-hidden="true"/>
                    <strong>View DSR</strong><small>Daily Sales Report</small>
                  </button>
                </div>
              </nav>
              {hasPermission(PERMISSIONS.REPORTS_READ) && <button type="button" disabled={navigationBusy} onClick={()=>followTask('dsr-reports')} className="text-xs font-semibold text-[#17365D] underline disabled:opacity-50">Open DSR Reports for this business date</button>}
              {isGlobalAdmin&&['OPEN','CLOSED','LOCKED'].includes(activeWorkspace.shift.status)&&<AdminDeleteShiftButton key={activeWorkspace.shift.id} outletId={activeWorkspace.shift.outletId} businessDate={activeWorkspace.shift.businessDate} shiftId={activeWorkspace.shift.id} disabled={navigationBusy} onSaved={async()=>{setTankDrafts({});setNozzleDrafts({});await loadBootstrap(selectedOutletId,businessDate,false);}}/>}
              {isGlobalAdmin && activeWorkspace.shift.status==='CLOSED' && <HistoricalLiquidCorrectionPanel key={activeWorkspace.shift.id+'-'+adminEditLaunch} initiallyOpen={adminEditLaunch>0} workspace={activeWorkspace} onSaved={()=>loadBootstrap(selectedOutletId,businessDate,false)}/>}
              {/* 3. TANK DIP ENTRY GRID */}
              <div id="daily-tank-readings" className="scroll-mt-24 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#003366]" />
                      1. Tank Dip Entry Grid ({activeWorkspace.tanks.length} Active Tanks)
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">Enter opening and closing dip readings in millimetres. Stock volumes are calculated automatically.</p>
                    <p className="mt-1.5 text-xs font-medium text-amber-800">Water dip defaults to 0.000 mm in a new draft. Check the actual water measurement before saving; a draft default is not a saved reading.</p>
                    <details className="mt-2 text-xs text-slate-600">
                      <summary className="cursor-pointer font-medium text-[#17365D]">How are volumes calculated?</summary>
                      <p className="mt-1">The server uses the existing TankCalibrationService to calculate gross, water and net stock volumes.</p>
                    </details>
                  </div>

                  {!isShiftReadOnly && (
                    <div className="flex flex-wrap items-center gap-2">
                      {hasAnyTankPrevToCopy && (
                        <button
                          type="button"
                          onClick={handleFillAllOpeningDipsFromPrev}
                          className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[#17365D] text-xs font-semibold whitespace-nowrap"
                        >
                          Use prev for all openings
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSaveAllTanks}
                        disabled={savingAllTanks}
                        className="h-9 px-4 rounded-lg bg-[#003366] hover:bg-[#002244] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingAllTanks ? 'Saving All Tank Dips...' : 'Save All Tank Dips'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="daily-ops-table-scroll overflow-x-auto" role="region" aria-label="Scrollable operations table" tabIndex={0}>
                  <table className="daily-ops-data-table w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-3">Tank #</th>
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3 text-right">Capacity (L)</th>
                        <th className="py-2.5 px-3">Opening Dip (mm)</th>
                        <th className="py-2.5 px-3">Water Dip (mm)</th>
                        <th className="py-2.5 px-3 text-right">Opening Volume (L)</th>
                        <th className="py-2.5 px-3">Closing Dip (mm)</th>
                        <th className="py-2.5 px-3">Closing Water (mm)</th>
                        <th className="py-2.5 px-3 text-right">Closing Volume (L)</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {activeWorkspace.tanks.map((tank) => {
                        const key = `${activeWorkspace.shift.id}:${tank.tankId}`;
                        const draft = tankDrafts[key] || {
                          openingDipMm: '',
                          openingWaterDipMm: '0.000',
                          closingDipMm: '',
                          closingWaterDipMm: '0.000',
                          saveStatus: 'IDLE',
                          errorMessage: null,
                        };

                        return (
                          <tr key={tank.tankId} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                              Tank #{tank.tankNumber}
                              <div className="text-[11px] font-sans font-normal text-slate-500">
                                {tank.tankName}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-50 text-blue-900 border border-blue-200">
                                {tank.productCode}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                              {tank.capacityLitres}
                            </td>

                            {!tank.hasCalibrationChart ? (
                              <td colSpan={6} className="py-2.5 px-3">
                                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-red-50 border border-red-300 text-red-800 text-xs font-bold">
                                  <ShieldAlert className="w-4 h-4 text-red-600" />
                                  Calibration unavailable for this tank. Ask an authorized supervisor to verify the existing chart before saving dips.
                                </div>
                              </td>
                            ) : (
                              <>
                                {/* Opening Dip */}
                                <td className="py-2.5 px-3">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isShiftReadOnly}
                                    placeholder="e.g. 1200.000"
                                    value={draft.openingDipMm}
                                    onChange={(e) =>
                                      setTankDrafts((prev) => ({
                                        ...prev,
                                        [key]: {
                                          ...draft,
                                          openingDipMm: e.target.value,
                                          saveStatus: 'DIRTY',
                                          errorMessage: null,
                                        },
                                      }))
                                    }
                                    onKeyDown={(e) => handleKeyDownOnInput(e, '#daily-tank-readings')}
                                    className="w-28 h-8 px-2 rounded border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                  {tank.suggestedOpeningDipMm && !tank.openingReading && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 font-mono">
                                      <span>Prev: {tank.suggestedOpeningDipMm} mm</span>
                                      {!isShiftReadOnly && draft.openingDipMm !== tank.suggestedOpeningDipMm && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setTankDrafts((prev) => ({
                                              ...prev,
                                              [key]: {
                                                ...draft,
                                                openingDipMm: tank.suggestedOpeningDipMm || '',
                                                saveStatus: 'DIRTY',
                                                errorMessage: null,
                                              },
                                            }))
                                          }
                                          className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#17365D] hover:bg-slate-100"
                                        >
                                          Use prev
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>

                                {/* Opening Water Dip */}
                                <td className="py-2.5 px-3">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isShiftReadOnly}
                                    value={draft.openingWaterDipMm}
                                    onChange={(e) =>
                                      setTankDrafts((prev) => ({
                                        ...prev,
                                        [key]: {
                                          ...draft,
                                          openingWaterDipMm: e.target.value,
                                          saveStatus: 'DIRTY',
                                          errorMessage: null,
                                        },
                                      }))
                                    }
                                    onKeyDown={(e) => handleKeyDownOnInput(e, '#daily-tank-readings')}
                                    className="w-24 h-8 px-2 rounded border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                  {!isShiftReadOnly && draft.openingWaterDipMm.trim() !== '0.000' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTankDrafts((prev) => ({
                                          ...prev,
                                          [key]: {
                                            ...draft,
                                            openingWaterDipMm: '0.000',
                                            saveStatus: 'DIRTY',
                                            errorMessage: null,
                                          },
                                        }))
                                      }
                                      className="mt-1 rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      0 (no water)
                                    </button>
                                  )}
                                </td>

                                {/* Opening Calculated Volume */}
                                <td className="py-2.5 px-3 text-right font-mono">
                                  {tank.openingReading ? (
                                    <div>
                                      <div className="font-bold text-slate-900">
                                        {tank.openingReading.netProductVolumeStr} L
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        Gross: {tank.openingReading.grossObservedVolumeStr} | Water:{' '}
                                        {tank.openingReading.waterVolumeStr}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-xs font-medium text-amber-700">Not recorded</span>
                                  )}
                                </td>

                                {/* Closing Dip */}
                                <td className="py-2.5 px-3">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isShiftReadOnly}
                                    placeholder="e.g. 1150.000"
                                    value={draft.closingDipMm}
                                    onChange={(e) =>
                                      setTankDrafts((prev) => ({
                                        ...prev,
                                        [key]: {
                                          ...draft,
                                          closingDipMm: e.target.value,
                                          saveStatus: 'DIRTY',
                                          errorMessage: null,
                                        },
                                      }))
                                    }
                                    onKeyDown={(e) => handleKeyDownOnInput(e, '#daily-tank-readings')}
                                    className="w-28 h-8 px-2 rounded border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                </td>

                                {/* Closing Water Dip */}
                                <td className="py-2.5 px-3">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isShiftReadOnly}
                                    value={draft.closingWaterDipMm}
                                    onChange={(e) =>
                                      setTankDrafts((prev) => ({
                                        ...prev,
                                        [key]: {
                                          ...draft,
                                          closingWaterDipMm: e.target.value,
                                          saveStatus: 'DIRTY',
                                          errorMessage: null,
                                        },
                                      }))
                                    }
                                    onKeyDown={(e) =>
                                      handleKeyDownOnInput(e, '#daily-tank-readings', () =>
                                        handleSaveSingleTankRow(tank)
                                      )
                                    }
                                    className="w-24 h-8 px-2 rounded border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                  {!isShiftReadOnly && draft.closingWaterDipMm.trim() !== '0.000' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTankDrafts((prev) => ({
                                          ...prev,
                                          [key]: {
                                            ...draft,
                                            closingWaterDipMm: '0.000',
                                            saveStatus: 'DIRTY',
                                            errorMessage: null,
                                          },
                                        }))
                                      }
                                      className="mt-1 rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      0 (no water)
                                    </button>
                                  )}
                                </td>

                                {/* Closing Calculated Volume */}
                                <td className="py-2.5 px-3 text-right font-mono">
                                  {tank.closingReading ? (
                                    <div>
                                      <div className="font-bold text-slate-900">
                                        {tank.closingReading.netProductVolumeStr} L
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        Gross: {tank.closingReading.grossObservedVolumeStr} | Water:{' '}
                                        {tank.closingReading.waterVolumeStr}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-xs font-medium text-amber-700">Not recorded</span>
                                  )}
                                </td>
                              </>
                            )}

                            {/* Status */}
                            <td className="py-2.5 px-3">
                              {!tank.hasCalibrationChart ? (
                                <span className="text-xs font-bold text-red-700">BLOCKED</span>
                              ) : draft.saveStatus === 'SAVING' ? (
                                <span className="text-xs font-semibold text-blue-700">
                                  Saving...
                                </span>
                              ) : draft.saveStatus === 'ERROR' ? (
                                <span
                                  className="block max-w-[180px] text-xs font-semibold leading-snug text-red-700"
                                  title={draft.errorMessage || ''}
                                >
                                  {draft.errorMessage || 'Error'}
                                </span>
                              ) : draft.saveStatus === 'DIRTY' ? (
                                <span className="text-xs font-semibold text-amber-700">
                                  Unsaved
                                </span>
                              ) : tank.openingReading && tank.closingReading ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Complete
                                </span>
                              ) : tank.openingReading ? (
                                <span className="text-xs font-semibold text-amber-700">
                                  Opening Saved
                                </span>
                              ) : (
                                <span className="text-xs text-slate-500">Pending</span>
                              )}
                            </td>

                            {/* Row Save Button */}
                            <td className="py-2.5 px-3 text-right">
                              {tank.hasCalibrationChart && !isShiftReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => handleSaveSingleTankRow(tank)}
                                  disabled={draft.saveStatus === 'SAVING'}
                                  className={`h-8 px-3 rounded-md text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap transition-colors ${
                                    draft.saveStatus === 'DIRTY' || draft.saveStatus === 'ERROR'
                                      ? 'bg-[#C45E15] hover:bg-[#a94e0e]'
                                      : 'bg-slate-800 hover:bg-slate-900'
                                  }`}
                                >
                                  {draft.saveStatus === 'SAVING'
                                    ? 'Saving…'
                                    : tank.openingReading || tank.closingReading
                                    ? 'Update'
                                    : 'Save'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 4. NOZZLE METER ENTRY GRID */}
              <div id="daily-nozzle-readings" className="dc-detail-panel scroll-mt-24 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
                <div className="dc-detail-heading flex flex-wrap items-center justify-between gap-3">
                  <div className="dc-detail-title">
                    <span className="dc-detail-icon" data-color="purple"><Gauge size={20} aria-hidden="true" /></span>
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        2. Nozzle Meter Entry Grid ({activeWorkspace.nozzles.length} Configured
                        Nozzles)
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Use <kbd className="px-1.5 py-0.5 bg-white border rounded text-[11px]">Tab</kbd>{' '}
                        or{' '}
                        <kbd className="px-1.5 py-0.5 bg-white border rounded text-[11px]">Enter</kbd>{' '}
                        to move across fields. Opening totalizer auto-suggests from the previous
                        closed shift.
                      </p>
                    </div>
                  </div>

                  {!isShiftReadOnly && (
                    <div className="flex flex-wrap items-center gap-2">
                      {hasAnyUnsetZeroTesting && (
                        <button
                          type="button"
                          onClick={handleSetAllNozzleTestingZero}
                          className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
                          title="Set testing to 0.000 L on all unsaved nozzles if no testing was done"
                        >
                          Set all 0 L test
                        </button>
                      )}
                      {activeWorkspace.nozzles.some((n) => {
                        const k = `${activeWorkspace.shift.id}:${n.nozzleId}`;
                        const d =
                          nozzleDrafts[k] ||
                          createInitialNozzleDraftRow(n, activeWorkspace.shift.status);
                        return requiresNozzleTestingConfirmation(d, n);
                      }) && (
                        <button
                          type="button"
                          data-testid="confirm-all-testing-btn"
                          onClick={handleConfirmAllNozzleTestingInShift}
                          className="h-9 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-amber-700" />
                          Confirm All 5.000 L Testing
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSaveAllNozzles()}
                        disabled={savingAllNozzles}
                        className="h-9 px-4 rounded-lg bg-[#003366] hover:bg-[#002244] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingAllNozzles
                          ? 'Saving All Meter Readings...'
                          : 'Save All Meter Readings'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="daily-ops-table-scroll overflow-x-auto" role="region" aria-label="Scrollable operations table" tabIndex={0}>
                  <table className="daily-ops-data-table w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-3">DU / MPD</th>
                        <th className="py-2.5 px-3">Nozzle #</th>
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3">Tank #</th>
                        <th className="py-2.5 px-3">Opening Totalizer</th>
                        <th className="py-2.5 px-3">Closing Totalizer</th>
                        <th className="py-2.5 px-3">Testing (L)</th>
                        <th className="py-2.5 px-3 text-right">Gross Sales (L)</th>
                        <th className="py-2.5 px-3 text-right">Net Sales (L)</th>
                        <th className="py-2.5 px-3">Save Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {activeWorkspace.nozzles.map((nozzle, index) => {
                        const key = `${activeWorkspace.shift.id}:${nozzle.nozzleId}`;
                        const draft =
                          nozzleDrafts[key] ||
                          createInitialNozzleDraftRow(nozzle, activeWorkspace.shift.status);
                        const needsTestingConfirmation = requiresNozzleTestingConfirmation(
                          draft,
                          nozzle
                        );

                        // Check continuity variance between suggested previous closing and current opening
                        let hasContinuityDiff = false;
                        let continuityDiffStr = '0.000';
                        if (nozzle.suggestedOpeningTotalizerMilliunits !== null) {
                          try {
                            const enteredOpenMilli = parseMilliunits(
                              draft.openingTotalizer || '0.000'
                            );
                            const diffMilli =
                              enteredOpenMilli - nozzle.suggestedOpeningTotalizerMilliunits;
                            if (diffMilli !== 0) {
                              hasContinuityDiff = true;
                              continuityDiffStr =
                                (diffMilli > 0 ? '+' : '') + formatMilliunits(diffMilli);
                            }
                          } catch {
                            // ignore parse error while typing
                          }
                        }

                        // Preview gross/net while typing, authoritative reading shown when saved
                        const { grossSalesStr: displayGrossStr, netSalesStr: displayNetStr } =
                          computeNozzlePreviewSales(
                            draft.openingTotalizer,
                            draft.closingTotalizer,
                            draft.testingQuantity,
                            nozzle.reading
                          );
                        const closingTooLow = isClosingLessThanOpening(
                          draft.openingTotalizer,
                          draft.closingTotalizer
                        );
                        const testingTooHigh = isTestingExceedingGross(
                          draft.openingTotalizer,
                          draft.closingTotalizer,
                          draft.testingQuantity
                        );

                        return (
                          <tr key={nozzle.nozzleId} data-dispenser-start={index > 0 && activeWorkspace.nozzles[index - 1].dispenserId !== nozzle.dispenserId} className="hover:bg-slate-50/80 align-top">
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              MPD #{nozzle.dispenserNumber}
                              <div className="text-[11px] font-normal text-slate-500">
                                {nozzle.dispenserName}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                              Nozzle #{nozzle.nozzleNumber}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="dc-detail-product inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-50 text-blue-900 border border-blue-200">
                                {nozzle.productCode}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-700">
                              Tank #{nozzle.tankNumber}
                            </td>

                            {/* Opening Totalizer + Continuity Variance Check */}
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={isShiftReadOnly || Boolean(nozzle.unavailability)}
                                value={draft.openingTotalizer}
                                onChange={(e) =>
                                  setNozzleDrafts((prev) => ({
                                    ...prev,
                                    [key]: {
                                      ...draft,
                                      openingTotalizer: e.target.value,
                                      saveStatus: 'DIRTY',
                                      errorMessage: null,
                                    },
                                  }))
                                }
                                onKeyDown={(e) => handleKeyDownOnInput(e, '#daily-nozzle-readings')}
                                className={`w-32 h-8 px-2 rounded border text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${
                                  hasContinuityDiff
                                    ? 'border-amber-400 bg-amber-50/40'
                                    : 'border-slate-300 bg-white'
                                }`}
                              />
                              {nozzle.suggestedOpeningTotalizerMilliunits !== null && (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                                  <span>Previous Closing: {nozzle.suggestedOpeningTotalizer}</span>
                                  {!isShiftReadOnly &&
                                    !nozzle.unavailability &&
                                    hasContinuityDiff &&
                                    nozzle.suggestedOpeningTotalizer && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setNozzleDrafts((prev) => ({
                                            ...prev,
                                            [key]: {
                                              ...draft,
                                              openingTotalizer: nozzle.suggestedOpeningTotalizer || '',
                                              varianceReason: '',
                                              saveStatus: 'DIRTY',
                                              errorMessage: null,
                                            },
                                          }))
                                        }
                                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#17365D] hover:bg-slate-100"
                                      >
                                        Use prev
                                      </button>
                                    )}
                                </div>
                              )}
                              {hasContinuityDiff && (
                                <div className="dc-continuity-note mt-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-[11px] space-y-1">
                                  <div className="font-mono text-amber-900">
                                    Prev: {nozzle.suggestedOpeningTotalizer} | Curr:{' '}
                                    {draft.openingTotalizer} | Diff: {continuityDiffStr}
                                  </div>
                                  <input
                                    type="text"
                                    disabled={isShiftReadOnly}
                                    placeholder="Variance reason required..."
                                    value={draft.varianceReason}
                                    onChange={(e) =>
                                      setNozzleDrafts((prev) => ({
                                        ...prev,
                                        [key]: {
                                          ...draft,
                                          varianceReason: e.target.value,
                                          saveStatus: 'DIRTY',
                                          errorMessage: null,
                                        },
                                      }))
                                    }
                                    className="w-full h-7 px-2 rounded border border-amber-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 caret-slate-900 focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                  />
                                  {!isShiftReadOnly && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {VARIANCE_REASON_PRESETS.map((preset) => (
                                        <button
                                          key={preset}
                                          type="button"
                                          onClick={() =>
                                            setNozzleDrafts((prev) => ({
                                              ...prev,
                                              [key]: {
                                                ...draft,
                                                varianceReason: preset,
                                                saveStatus: 'DIRTY',
                                                errorMessage: null,
                                              },
                                            }))
                                          }
                                          className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                                        >
                                          {preset}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Closing Totalizer */}
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={isShiftReadOnly || Boolean(nozzle.unavailability)}
                                placeholder="0.000"
                                value={draft.closingTotalizer}
                                onChange={(e) =>
                                  setNozzleDrafts((prev) => ({
                                    ...prev,
                                    [key]: {
                                      ...draft,
                                      closingTotalizer: e.target.value,
                                      saveStatus: 'DIRTY',
                                      errorMessage: null,
                                    },
                                  }))
                                }
                                onKeyDown={(e) => handleKeyDownOnInput(e, '#daily-nozzle-readings')}
                                className={`w-32 h-8 px-2 rounded border text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${
                                  closingTooLow ? 'border-red-400 bg-red-50' : 'border-slate-300 bg-white'
                                }`}
                              />
                              {closingTooLow && (
                                <p className="mt-1 text-[10px] font-semibold text-red-700">
                                  Must be ≥ Opening
                                </p>
                              )}
                            </td>

                            {/* Testing Quantity */}
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={isShiftReadOnly || Boolean(nozzle.unavailability)}
                                value={draft.testingQuantity}
                                onChange={(e) =>
                                  setNozzleDrafts((prev) => ({
                                    ...prev,
                                    [key]: updateNozzleDraftTestingQuantity(draft, e.target.value),
                                  }))
                                }
                                onKeyDown={(e) =>
                                  handleKeyDownOnInput(e, '#daily-nozzle-readings', () =>
                                    handleSaveSingleNozzleRow(nozzle)
                                  )
                                }
                                className={`w-24 h-8 px-2 rounded border text-slate-900 placeholder:text-slate-400 caret-slate-900 font-mono text-xs text-right focus:outline-none focus:ring-2 focus:ring-[#003366] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${
                                  testingTooHigh ? 'border-red-400 bg-red-50' : 'border-slate-300 bg-white'
                                }`}
                              />
                              {testingTooHigh && (
                                <p className="mt-1 text-[10px] font-semibold text-red-700">
                                  Exceeds gross sales
                                </p>
                              )}
                              {!isShiftReadOnly && !nozzle.unavailability && (
                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                  {needsTestingConfirmation ? (
                                    <>
                                      <button
                                        type="button"
                                        data-testid={`confirm-nozzle-testing-${nozzle.nozzleId}`}
                                        onClick={() =>
                                          setNozzleDrafts((prev) => ({
                                            ...prev,
                                            [key]: confirmNozzleDraftTesting(draft),
                                          }))
                                        }
                                        className="px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 border border-amber-300 text-[10px] font-semibold text-amber-900"
                                        title="Confirm physical 5.000 L testing was performed"
                                      >
                                        Confirm 5L Test
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`zero-nozzle-testing-${nozzle.nozzleId}`}
                                        onClick={() =>
                                          setNozzleDrafts((prev) => ({
                                            ...prev,
                                            [key]: updateNozzleDraftTestingQuantity(
                                              draft,
                                              ZERO_NOZZLE_TESTING_QUANTITY_LITRES
                                            ),
                                          }))
                                        }
                                        className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[10px] font-mono text-slate-700"
                                        title="Set testing quantity to 0.000 L if no physical testing was performed"
                                      >
                                        0.000 L
                                      </button>
                                    </>
                                  ) : draft.isTestingDefaultPrefilled && draft.testingConfirmed ? (
                                    <span
                                      data-testid={`confirmed-nozzle-testing-${nozzle.nozzleId}`}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700"
                                    >
                                      <CheckCircle2 className="w-3 h-3" /> Test Confirmed
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </td>

                            {/* Gross Sales */}
                            <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                              {displayGrossStr}
                            </td>

                            {/* Net Sales */}
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                              {displayNetStr}
                            </td>

                            {/* Save Status */}
                            <td className="py-2.5 px-3">
                              {nozzle.unavailability ? (
                                <span className="dc-meter-status text-xs font-semibold text-slate-600" data-tone="neutral">
                                  Unavailable ({nozzle.unavailability.reason})
                                </span>
                              ) : draft.saveStatus === 'SAVING' ? (
                                <span className="dc-meter-status text-xs font-semibold text-blue-700" data-tone="info">
                                  Saving...
                                </span>
                              ) : draft.saveStatus === 'ERROR' ? (
                                <span
                                  className="dc-meter-status text-xs font-semibold text-red-700" data-tone="error"
                                  title={draft.errorMessage || ''}
                                >
                                  {draft.errorMessage || 'Error'}
                                </span>
                              ) : draft.saveStatus === 'DIRTY' ? (
                                <span className="dc-meter-status text-xs font-semibold text-amber-700" data-tone="warning">
                                  Unsaved
                                </span>
                              ) : nozzle.reading ? (
                                <span className="dc-meter-status inline-flex items-center gap-1 text-xs font-semibold text-emerald-700" data-tone="success">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Saved
                                </span>
                              ) : (
                                <span className="dc-meter-status text-xs text-slate-400" data-tone="neutral">Not Entered</span>
                              )}
                            </td>

                            {/* Per-row Save */}
                            <td className="py-2.5 px-3 text-right">
                              {!isShiftReadOnly && !nozzle.unavailability && (
                                <div className="flex flex-wrap justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveSingleNozzleRow(nozzle)}
                                    disabled={draft.saveStatus === 'SAVING' || closingTooLow || testingTooHigh}
                                    className={`h-8 px-3 rounded-md text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap transition-colors ${
                                      draft.saveStatus === 'DIRTY' || draft.saveStatus === 'ERROR'
                                        ? 'bg-[#C45E15] hover:bg-[#a94e0e]'
                                        : 'bg-slate-800 hover:bg-slate-900'
                                    }`}
                                  >
                                    {draft.saveStatus === 'SAVING'
                                      ? 'Saving…'
                                      : nozzle.reading
                                      ? 'Update'
                                      : 'Save'}
                                  </button>
                                  {canRecordUnavailability && activeWorkspace.shift.status === 'OPEN' && !nozzle.reading && (
                                    <button
                                      type="button"
                                      onClick={() => { setUnavailableNozzle(nozzle); setUnavailableReason(''); }}
                                      className="h-8 px-2.5 rounded-md border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold whitespace-nowrap"
                                    >
                                      Mark Unavailable
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* 5. DU / MPD AGGREGATION & PRODUCT STOCK RECONCILIATION */}
          {summary && summary.shiftsCount > 0 && (
            <div id="daily-sales-summary" className="scroll-mt-24 grid grid-cols-1 xl:grid-cols-12 gap-6">
              {/* DU / MPD Totals */}
              <div className="dc-detail-panel dc-dispensers xl:col-span-5 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
                <div className="dc-detail-heading">
                  <div className="dc-detail-title">
                    <span className="dc-detail-icon" data-color="cyan"><Fuel size={20} aria-hidden="true" /></span>
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        3. DU / MPD Sales Aggregation
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Dispenser-wise nozzle net sales and multi-product breakdown
                      </p>
                    </div>
                  </div>
                </div>
                <div className="dc-dispenser-list p-4 space-y-3">
                  {summary.byDispenser.map((disp) => (
                    <div
                      key={disp.dispenserId}
                      className="dc-dispenser-card border border-slate-200 rounded-lg p-3.5 bg-slate-50/50 space-y-2.5"
                    >
                      <div className="dc-dispenser-head flex items-center justify-between border-b border-slate-200 pb-2">
                        <div>
                          <span className="text-sm font-bold text-slate-900">
                            MPD #{disp.dispenserNumber}
                          </span>
                          <span className="text-xs text-slate-500 ml-2">{disp.dispenserName}</span>
                        </div>
                        <div className="dc-dispenser-total text-right font-mono">
                          <span className="text-xs text-slate-500 mr-1.5">MPD Total:</span>
                          <span className="text-sm font-bold text-[#003366]">
                            {formatMilliunits(disp.netSalesMilliunits)} L
                          </span>
                        </div>
                      </div>

                      {/* Nozzle pills */}
                      <div className="dc-nozzle-pills grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {disp.nozzles.map((n) => (
                          <div
                            key={`${n.operationalShiftId}:${n.nozzleId}`}
                            className="dc-nozzle-pill px-2.5 py-1.5 rounded bg-white border border-slate-200 flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-slate-700">
                              N{n.nozzleNumber}{' '}
                              <span className="text-[10px] font-bold text-blue-800">
                                ({n.productCode})
                              </span>
                            </span>
                            <span className="font-mono font-bold text-slate-900">
                              {formatMilliunits(n.netSalesMilliunits)} L
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* Product sub-totals if DU handles multiple products */}
                      {disp.byProduct.length > 0 && (
                        <div className="dc-product-subtotals flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-600">
                          {disp.byProduct.map((bp) => (
                            <span key={bp.productId} className="font-mono">
                              <strong>{bp.productCode}:</strong>{' '}
                              {formatMilliunits(bp.netSalesMilliunits)} L
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Product Stock & Sales Aggregation */}
              <div className="dc-detail-panel dc-stock-summary xl:col-span-7 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
                <div className="dc-detail-heading flex flex-wrap items-center justify-between gap-3">
                  <div className="dc-detail-title">
                    <span className="dc-detail-icon" data-color="indigo"><Calculator size={20} aria-hidden="true" /></span>
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        4. Product Stock &amp; Reconciliation Summary
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Earliest shift opening stock + day receipts − meter net sales = theoretical
                        closing vs physical closing
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewMode('DSR')}
                    className="h-8 px-3 rounded-lg bg-[#003366] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    Open Full DSR <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                  <p className="dc-stock-note px-4 py-2 text-xs text-amber-800" role="note"><AlertTriangle size={15} aria-hidden="true" /><span>“Not recorded” means a source reading is missing, not zero. Check pending readings before final reconciliation.</span></p>
                <div className="daily-ops-table-scroll overflow-x-auto" role="region" aria-label="Scrollable operations table" tabIndex={0}>
                  <table className="daily-ops-data-table w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3 text-right">Opening</th>
                        <th className="py-2.5 px-3 text-right">Receipts</th>
                        <th className="py-2.5 px-3 text-right">Available</th>
                        <th className="py-2.5 px-3 text-right">Gross Sales</th>
                        <th className="py-2.5 px-3 text-right">Testing</th>
                        <th className="py-2.5 px-3 text-right">Net Sales</th>
                        <th className="py-2.5 px-3 text-right">Theoretical</th>
                        <th className="py-2.5 px-3 text-right">Physical</th>
                        <th className="py-2.5 px-3 text-right">Variance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs font-mono text-slate-900">
                      {summary.byProduct.map((prod) => (
                        <tr key={prod.productId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-sans font-bold text-slate-900">
                            <span className="dc-detail-product">{prod.productCode}</span>
                            <div className="text-[10px] font-normal text-slate-500">
                              {prod.productName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'opening', prod.openingStockMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'receipts', prod.receiptsMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold">
                            {displayDsrProductMetric(prod, 'available', prod.availableStockMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'gross', prod.grossSalesMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'testing', prod.testingMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-[#003366]">
                            {displayDsrProductMetric(prod, 'net', prod.netSalesMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'theoretical', prod.theoreticalClosingMilliunits)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {displayDsrProductMetric(prod, 'physical', prod.physicalClosingMilliunits)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold ${
                              prod.varianceMilliunits < 0
                                ? 'text-red-700'
                                : prod.varianceMilliunits > 0
                                  ? 'text-emerald-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            <span className="dc-variance-value" data-tone={prod.missingFields.length > 0 ? 'neutral' : prod.varianceMilliunits < 0 ? 'negative' : prod.varianceMilliunits > 0 ? 'positive' : 'neutral'}>
                              {prod.varianceMilliunits > 0 && prod.missingFields.length === 0 ? '+' : ''}
                              {displayDsrProductMetric(prod, 'variance', prod.varianceMilliunits)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-mono text-xs font-bold text-slate-900 border-t-2 border-slate-300">
                        <td className="py-2.5 px-3 font-sans">DAY TOTAL (L)</td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'opening', summary.totals.openingStockMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'receipts', summary.totals.receiptsMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'available', summary.totals.availableStockMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'gross', summary.totals.grossSalesMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'testing', summary.totals.testingMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#003366]">
                          {displayDsrTotalMetric(summary, 'net', summary.totals.netSalesMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'theoretical', summary.totals.theoreticalClosingMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {displayDsrTotalMetric(summary, 'physical', summary.totals.physicalClosingMilliunits)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {summary.totals.varianceMilliunits > 0 && summary.byProduct.every(p => p.status === 'COMPLETE') ? '+' : ''}
                          {displayDsrTotalMetric(summary, 'variance', summary.totals.varianceMilliunits)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* VIEW MODE 2: DSR SUMMARY VIEW */}
      {viewMode === 'DSR' && summary && (
        <div className="space-y-6" data-testid="dsr-summary-view">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900" role="note" data-testid="dsr-completeness-note">
            <strong>Reading status:</strong> “Not recorded” means a required source reading is missing; it is not 0.000 L.
            A saved zero remains 0.000 L. For partial days, stock and sales totals may be incomplete.
            Receipt amounts can use invoice quantities where measured receipt is unavailable; verify the source before final reconciliation.
          </div>

          {/* DSR Header Banner */}
          <div className="rounded-2xl border border-[#DDE6EF] bg-[#17365D] p-6 text-white shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs uppercase tracking-widest text-blue-200 font-semibold">
                Indian Oil Corporation Limited • Retail Outlet Daily Sales Report (DSR)
              </div>
              <h2 className="text-xl font-bold mt-1">
                {selectedOutlet?.roCode} — {summary.outletName}
              </h2>
              <div className="text-xs text-blue-100 mt-1 font-mono">
                Business Date: {summary.businessDate} • Shifts Included: {summary.shiftsCount} •
                Operational DSR: {workflowStatus && dsrStatusLabel(workflowStatus.operational)} • Financial Reconciliation: {workflowStatus && dsrStatusLabel(workflowStatus.financial)}
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="text-xs text-blue-200 uppercase">Total Net Fuel Sales</div>
                <div className="text-2xl font-bold font-mono">
                  {displayDsrTotalMetric(summary, 'net', summary.totals.netSalesMilliunits)} L
                </div>
              </div>
            </div>
          </div>

          {/* DSR Section 1: Product-wise Stock & Sales Statement */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-base font-bold text-slate-900">
                1. Product-wise Daily Stock &amp; Sales Statement
              </h3>
            </div>
            <div className="daily-ops-table-scroll overflow-x-auto" role="region" aria-label="Scrollable operations table" tabIndex={0}>
              <table className="daily-ops-data-table w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4 text-right">Opening Stock (L)</th>
                    <th className="py-3 px-4 text-right">Receipt (L)</th>
                    <th className="py-3 px-4 text-right">Total Available (L)</th>
                    <th className="py-3 px-4 text-right">Gross Meter Sales (L)</th>
                    <th className="py-3 px-4 text-right">Testing (L)</th>
                    <th className="py-3 px-4 text-right">Net Sales (L)</th>
                    <th className="py-3 px-4 text-right">Closing Book Stock (L)</th>
                    <th className="py-3 px-4 text-right">Physical Stock (L)</th>
                    <th className="py-3 px-4 text-right">Variance (L)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm font-mono text-slate-900">
                  {summary.byProduct.map((p) => (
                    <tr key={p.productId} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-sans font-bold text-slate-900">
                        {p.productCode} — {p.productName}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'opening', p.openingStockMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'receipts', p.receiptsMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold">
                        {displayDsrProductMetric(p, 'available', p.availableStockMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'gross', p.grossSalesMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'testing', p.testingMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-[#003366]">
                        {displayDsrProductMetric(p, 'net', p.netSalesMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'theoretical', p.theoreticalClosingMilliunits)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {displayDsrProductMetric(p, 'physical', p.physicalClosingMilliunits)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-bold ${
                          p.varianceMilliunits < 0
                            ? 'text-red-700'
                            : p.varianceMilliunits > 0
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {p.varianceMilliunits > 0 && p.missingFields.length === 0 ? '+' : ''}
                        {displayDsrProductMetric(p, 'variance', p.varianceMilliunits)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* DSR Section 2: DU-wise & Nozzle-wise Meter Statement */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-base font-bold text-slate-900">
                2. Dispenser (DU / MPD) &amp; Nozzle-wise Sales Statement
              </h3>
            </div>
            <div className="daily-ops-table-scroll overflow-x-auto" role="region" aria-label="Scrollable operations table" tabIndex={0}>
              <table className="daily-ops-data-table w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-4">Shift</th>
                    <th className="py-2.5 px-4">DU / MPD</th>
                    <th className="py-2.5 px-4">Nozzle</th>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4 text-right">Opening Totalizer</th>
                    <th className="py-2.5 px-4 text-right">Closing Totalizer</th>
                    <th className="py-2.5 px-4 text-right">Gross Sales (L)</th>
                    <th className="py-2.5 px-4 text-right">Testing (L)</th>
                    <th className="py-2.5 px-4 text-right">Net Sales (L)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs font-mono text-slate-900">
                  {summary.byDispenser.flatMap((disp) =>
                    disp.nozzles.map((n) => (
                      <tr
                        key={`${n.operationalShiftId}:${n.nozzleId}`}
                        className="hover:bg-slate-50"
                      >
                        <td className="py-2.5 px-4 font-sans">Shift #{n.shiftNumber}</td>
                        <td className="py-2.5 px-4 font-sans font-semibold">
                          MPD #{disp.dispenserNumber} ({disp.dispenserName})
                        </td>
                        <td className="py-2.5 px-4 font-bold">Nozzle #{n.nozzleNumber}</td>
                        <td className="py-2.5 px-4 font-sans font-bold text-blue-900">
                          {n.productCode}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {n.openingTotalizerMilliunits !== null
                            ? formatMilliunits(n.openingTotalizerMilliunits)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {n.closingTotalizerMilliunits !== null
                            ? formatMilliunits(n.closingTotalizerMilliunits)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {displayNozzleMeterMetric(n.openingTotalizerMilliunits, n.closingTotalizerMilliunits, n.grossSalesMilliunits)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {displayNozzleMeterMetric(n.openingTotalizerMilliunits, n.closingTotalizerMilliunits, n.testingQuantityMilliunits)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-bold text-[#003366]">
                          {displayNozzleMeterMetric(n.openingTotalizerMilliunits, n.closingTotalizerMilliunits, n.netSalesMilliunits)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only empty shift close: normal close and reconciliation remain unchanged. */}
      {isGlobalAdmin && adminEmptyCloseOpen && activeWorkspace?.shift.status === 'OPEN' && (
        <div role="dialog" aria-modal="true" aria-labelledby="admin-empty-close-title"
             className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="iocl-scroll-panel w-full max-w-lg rounded-2xl border border-amber-300 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2 text-amber-800">
              <ShieldAlert className="w-6 h-6" />
              <h3 id="admin-empty-close-title" className="font-bold text-lg">Admin: Close Empty Shift</h3>
            </div>
            <p className="text-sm text-slate-700">
              Only a shift with no recorded operational or financial entries can be closed this way.
              No readings, sales, or reconciliations will be created. This action is audited.
            </p>
            <p className="text-xs font-semibold text-slate-600">
              Outlet: {selectedOutlet?.name || selectedOutletId} · Date: {businessDate} · Shift: {activeWorkspace.shiftTemplateName}
            </p>
            <label htmlFor="daily-admin-close-reason" className="block text-sm font-semibold text-slate-800">
              Reason for closing (required, 10–500 characters)
            </label>
            <textarea id="daily-admin-close-reason"
              value={adminEmptyCloseReason}
              onChange={(event) => setAdminEmptyCloseReason(event.target.value)}
              maxLength={500} rows={3}
              placeholder="Example: Shift opened by mistake; no operational data was entered."
              className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900"
            />
            <button type="button" role="checkbox" aria-checked={adminEmptyCloseConfirmed}
              onClick={() => setAdminEmptyCloseConfirmed(value => !value)}
              className="flex items-start gap-2 text-left text-sm text-slate-700">
              <span aria-hidden="true" className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-slate-500">
                {adminEmptyCloseConfirmed ? '✓' : ''}
              </span>
              I confirm this shift has no recorded activity and authorize closing it without reconciliation.
            </button>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={closingShiftBusy}
                onClick={() => setAdminEmptyCloseOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">
                Cancel
              </button>
              <button type="button" data-testid="confirm-admin-close-empty-shift"
                disabled={closingShiftBusy || !adminEmptyCloseConfirmed || adminEmptyCloseReason.trim().length < 10}
                onClick={handleAdminEmptyClose}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {closingShiftBusy ? 'Checking & Closing...' : 'Confirm Admin Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Nozzle unavailability, retained from the former Shift Operations screen. */}
      {canRecordUnavailability && unavailableNozzle && activeWorkspace?.shift.status === 'OPEN' && (
        <div role="dialog" aria-modal="true" aria-labelledby="nozzle-unavailable-title"
             className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="iocl-scroll-panel w-full max-w-md rounded-2xl border border-amber-200 bg-white p-6 shadow-xl space-y-4">
            <h3 id="nozzle-unavailable-title" className="text-lg font-bold text-slate-900">
              Mark Nozzle Unavailable
            </h3>
            <p className="text-sm text-slate-700">
              Dispenser #{unavailableNozzle.dispenserNumber} · Nozzle #{unavailableNozzle.nozzleNumber} · {unavailableNozzle.productCode}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {UNAVAILABLE_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setUnavailableReason(preset)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    unavailableReason === preset
                      ? 'border-amber-600 bg-amber-100 text-amber-950'
                      : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <label htmlFor="nozzle-unavailable-reason" className="block text-xs font-semibold text-slate-700">
              Reason (at least 3 characters)
            </label>
            <textarea id="nozzle-unavailable-reason" rows={3} maxLength={500}
              value={unavailableReason} onChange={e => setUnavailableReason(e.target.value)}
              placeholder="e.g. Nozzle under maintenance"
              className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={savingUnavailable}
                onClick={() => setUnavailableNozzle(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700">Cancel</button>
              <button type="button" disabled={savingUnavailable || unavailableReason.trim().length < 3}
                onClick={handleRecordUnavailability}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {savingUnavailable ? 'Saving...' : 'Confirm Unavailability'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PHYSICAL NOZZLE TESTING CONFIRMATION MODAL */}
      {pendingTestingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="nozzle-testing-confirm-modal"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="iocl-scroll-panel bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-amber-100 text-amber-800 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Confirm Physical Nozzle Testing ({DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES} L)
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  The default testing quantity of{' '}
                  <strong className="font-mono">{DEFAULT_NOZZLE_TESTING_QUANTITY_LITRES} L</strong>{' '}
                  is prefilled for the nozzle(s) below. Before saving to the shift register, please
                  confirm that physical pump testing was actually performed and returned to tank.
                </p>
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-200 bg-slate-50">
              {pendingTestingConfirm.unconfirmedNozzles.map((item) => (
                <div
                  key={item.nozzleId}
                  className="px-3.5 py-2 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-800">
                    MPD #{item.dispenserNumber} • Nozzle #{item.nozzleNumber}{' '}
                    <span className="text-blue-800 font-bold">({item.productCode})</span>
                  </span>
                  <span className="font-mono font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                    Testing: {item.testingQuantity} L
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                data-testid="cancel-testing-confirm-btn"
                onClick={() => setPendingTestingConfirm(null)}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                Cancel / Edit Manually
              </button>
              <button
                type="button"
                data-testid="save-zero-testing-btn"
                onClick={handleSavePendingWithZeroTesting}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold font-mono"
              >
                No Testing (Save 0.000 L)
              </button>
              <button
                type="button"
                data-testid="confirm-testing-and-save-btn"
                onClick={handleConfirmPendingTestingAndSave}
                className="h-9 px-4 rounded-lg bg-[#003366] hover:bg-[#002244] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirm Physical Testing &amp; Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN-ONLY CONTROLLED DAILY OPERATIONS TEST DATA RESET */}
      {isGlobalAdmin && <details className="dc-admin-tools">
        <summary><span className="dc-admin-icon"><ShieldAlert size={20} aria-hidden="true"/></span><span><strong>Administrative tools</strong><small>UAT test data reset, backups and audit history · not part of daily operations</small></span><span className="dc-admin-badge">ADMIN ONLY</span><ChevronDown size={17} className="dc-summary-chevron" aria-hidden="true"/></summary>
        <div className="dc-admin-inner"><AdminOperationCorrectionPanel key={selectedOutletId+businessDate+(activeWorkspace?.shift.id??"")} outletId={selectedOutletId} businessDate={businessDate} shiftId={activeWorkspace?.shift.id??null} onOpenReceipt={openReceiptWork} onEditReading={(kind)=>{if(!activeWorkspace||navigationBusy)return;setViewMode('WORKSPACE');const closed=activeWorkspace.shift.status==='CLOSED';if(closed)setAdminEditLaunch(x=>x+1);const target=closed?'historical-liquid-correction':kind==='NOZZLE'?'daily-nozzle-readings':'daily-tank-readings';requestAnimationFrame(()=>document.getElementById(target)?.scrollIntoView({block:'start',behavior:'smooth'}));}} onSaved={()=>{setTankDrafts({});setNozzleDrafts({});void loadBootstrap(selectedOutletId,businessDate,false);}}/><DailyOperationsTestDataResetPanel
          outlets={outlets}
          selectedOutletId={selectedOutletId}
          onResetCompleted={() => {setTankDrafts({});setNozzleDrafts({});return loadBootstrap(selectedOutletId, businessDate, false);}}
        /></div>
      </details>}

      <ReceiptConfirmDialog
        config={confirmDialog}
        busy={closingShiftBusy || openingShift}
        onClose={() => setConfirmDialog(null)}
      />

      {quickToast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-lg ${
            quickToast.tone === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{quickToast.text}</span>
        </div>
      )}

      <ShiftModeAdminModal
        open={shiftModeModalOpen}
        onClose={() => setShiftModeModalOpen(false)}
        outlets={outlets}
        canCreateTemplate={canWriteShiftTemplates}
        initialSettings={outletShiftModes}
        onSettingsChanged={setOutletShiftModes}
        onTemplateCreated={() => {
          void loadBootstrap(selectedOutletId, businessDate, true);
        }}
      />

    </div>
  );
};

export default DailyOperationsPage;

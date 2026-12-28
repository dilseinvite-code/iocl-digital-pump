import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useAuth } from '../context/AuthContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import {
  emptyIndependentLine,
  independentReceiptSchema,
  independentReceiptIssues,
  type IndependentReceiptInput,
  type IndependentReceiptRecord,
  type IndependentLine,
  type ReceiptTankOption,
  type LegacyFuelReceiptSummary,
  INDEPENDENT_RECEIPT_CUTOVER,
  historicalInvoiceBasisAllowed,
  originalReceiptId,
  type OriginalReceiptEvidence,
} from '../../shared/independentFuelReceipt';
import { formatMilliunits } from '../../shared/precision';
import type { DailyFuelSummary } from '../../shared/types';
import {
  computeDipDelta,
  computeLineAllocationStatus,
  computeShortageGain,
  computeUnloadingDuration,
  dateOffsetFromToday,
  defaultFromDate,
  firstIncompleteStep,
  formatLitres,
  formatReadableDate,
  formatReadableIstDateTime,
  independentStatusMeta,
  isLineBlank,
  legacyStatusLabel,
  legacyStatusTone,
  lineMissingCountForStep2,
  monthStartIst,
  nowIstDateTime,
  recordTotalInvoiceMilliunits,
  recordTotalReceivedMilliunits,
  safeMilliunits,
  sealHint,
  sealLabel,
  stepForIssuePath,
  todayIst,
} from '../utils/independentReceiptUi';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';

const inputCls =
  'w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#17365D] focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 disabled:bg-slate-50 disabled:text-slate-500';
const btnSecondary =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0';
const btnPrimary =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1e4677] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0';
const btnOrange =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#C45E15] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#a94f11] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0';
const btnQuick =
  'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-200/70 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap';

const QUICK_REASONS = [
  'Added missing readings',
  'Corrected entry details',
  'Verified & ready to lock',
];

const blankDraft = (autoTankId = ''): IndependentReceiptInput => ({
  ttNumber: '',
  invoiceNumber: '',
  invoiceDate: todayIst(),
  arrivalAt: '',
  startAt: '',
  endAt: '',
  seal: 'UNKNOWN',
  sealNote: '',
  remarks: '',
  lines: [{ ...emptyIndependentLine(), tankId: autoTankId }],
});

type Register = {
  outletId: string;
  records: IndependentReceiptRecord[];
  legacyReceipts?: LegacyFuelReceiptSummary[];
  tanks: ReceiptTankOption[];
};

type FormIssue = { path: string; message: string };
type QuickFilter = 'ALL' | 'PENDING' | 'REVIEWED' | 'ORIGINAL';
type EditorStep = 1 | 2 | 3;

const FIELD_NAMES: Record<string, string> = {
  ttNumber: 'Tanker number',
  invoiceNumber: 'Bill / invoice number',
  invoiceDate: 'Bill date',
  arrivalAt: 'Tanker arrival time',
  startAt: 'Unloading start time',
  endAt: 'Unloading end time',
  seal: 'Seal check',
  sealNote: 'Seal notes',
  remarks: 'Extra notes',
  tankId: 'Fuel tank',
  invoiceQty: 'Bill quantity (L)',
  preDip: 'Dip before unloading',
  preWater: 'Water dip before unloading',
  preAt: 'Time before unloading',
  postDip: 'Dip after unloading',
  postWater: 'Water dip after unloading',
  postAt: 'Time after unloading',
  density: 'Observed density',
  invoiceDensity: 'Bill density',
  temperature: 'Temperature',
  receivedQty: 'Actual fuel received (L)',
  source: 'Register / dip slip ref',
  missingDipReason: 'Why dips are missing',
  quantityBasis: 'Entry type',
  allocations: 'Delivery date entry',
  date: 'Delivery date',
  qty: 'Litres',
  reason: 'Note for update',
};

export const IndependentFuelReceiptPage: React.FC = () => {
  const { activeOutletId, activeOutlet } = useActiveOutlet();
  const { hasPermission, userCtx } = useAuth();
  const isGlobalAdmin = Boolean(userCtx?.roles?.includes('ADMIN') && userCtx?.isGlobalScope);
  const { remember, navigate } = useShiftWorkbench();
  const canOpenLegacy = hasPermission(PERMISSIONS.SHIFTS_READ) && hasPermission(PERMISSIONS.TANK_STOCK_READ);
  const canWrite = hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE);
  const canReview = canWrite && hasPermission(PERMISSIONS.SHIFTS_CLOSE);

  const [from, setFrom] = useState(defaultFromDate);
  const [to, setTo] = useState(todayIst);
  const [loaded, setLoaded] = useState<Register | null>(null);
  const [filter, setFilter] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');
  const [specificStatus, setSpecificStatus] = useState('ALL');
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const [draft, setDraft] = useState<IndependentReceiptInput | null>(null);
  const [editing, setEditing] = useState<IndependentReceiptRecord | null>(null);
  const [editorStep, setEditorStep] = useState<EditorStep>(1);
  const [showAllSections, setShowAllSections] = useState(false);
  const [activeTankIdx, setActiveTankIdx] = useState(0);

  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [validationMode, setValidationMode] = useState<boolean | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [originalView, setOriginalView] = useState<OriginalReceiptEvidence | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);

  const [movement, setMovement] = useState<DailyFuelSummary | null>(null);
  const [movementError, setMovementError] = useState('');
  const [movementDate, setMovementDate] = useState(todayIst);
  const [movementLoading, setMovementLoading] = useState(false);

  const formRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);

  const imported = Boolean(editing && originalReceiptId(editing.id));
  const endpoint = `/api/v1/outlets/${encodeURIComponent(activeOutletId || '')}/independent-fuel-receipts`;

  const allocationTanks = useMemo(() => {
    if (!imported) return loaded?.tanks || [];
    return [
      ...(editing?.tanks || []),
      ...(loaded?.tanks || []).filter((t) => !editing?.tanks.some((x) => x.id === t.id)),
    ];
  }, [imported, editing, loaded]);

  const noActiveTanks = Boolean(loaded && loaded.tanks.length === 0);

  const tankTitle = (i: number) => {
    const tank = allocationTanks.find((t) => t.id === draft?.lines[i]?.tankId);
    return tank ? `Tank ${tank.tankNumber} · ${tank.productName}` : `Tank ${i + 1}`;
  };

  const issueLabel = (path: string) => {
    const parts = path.split('.');
    const label = FIELD_NAMES[parts[parts.length - 1]] || 'Receipt details';
    if (parts[0] === 'lines' && parts.length > 1) {
      return `${tankTitle(Number(parts[1]))}${parts.length > 4 ? ` (Date ${Number(parts[3]) + 1})` : ''} — ${label}`;
    }
    return label;
  };

  const validate = (review: boolean, skipReasonForNewLock = false): FormIssue[] => {
    if (!draft) return [];
    const parsed = independentReceiptSchema.safeParse(draft);
    const issues: FormIssue[] = parsed.success
      ? independentReceiptIssues(parsed.data, review)
      : parsed.error.issues.map((z) => {
          const path = z.path.join('.');
          const key = path.split('.').pop() || '';
          const quantity = ['invoiceQty', 'preDip', 'preWater', 'postDip', 'postWater', 'density', 'invoiceDensity', 'receivedQty', 'qty'].includes(key);
          return {
            path,
            message: quantity
              ? 'Type a number with up to 3 decimals (example: 4000 or 4000.5).'
              : key === 'tankId'
              ? 'Pick which fuel tank received this delivery.'
              : key === 'invoiceDate' || key === 'arrivalAt'
              ? `Enter a valid date${key === 'arrivalAt' ? ' and time.' : '.'}`
              : 'Please fill this field.',
          };
        });
    if (editing && !skipReasonForNewLock && reason.trim().length < 5) {
      issues.push({ path: 'reason', message: 'Pick a quick reason or type at least 5 characters.' });
    }
    return issues;
  };

  const validationIssues = validationMode === null ? [] : validate(validationMode, !editing);
  const messagesFor = (path: string) => validationIssues.filter((issue) => issue.path === path);
  const fieldId = (path: string) => `receipt-field-${path.replace(/\./g, '-')}`;

  const scrollEditorTop = () => {
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const goToStep = (next: EditorStep) => {
    setEditorStep(next);
    scrollEditorTop();
  };

  const focusField = (path: string) => {
    const targetStep = stepForIssuePath(path);
    const lineMatch = path.match(/^lines\.(\d+)\./);
    if (!showAllSections) setEditorStep(targetStep);
    if (lineMatch) setActiveTankIdx(Number(lineMatch[1]));

    window.setTimeout(() => {
      const el = document.getElementById(fieldId(path));
      if (!el) {
        formRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const target =
        el.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)') ||
        el;
      target.focus({ preventScroll: true });
    }, 60);
  };

  useEffect(() => {
    if (focusRequest && validationIssues.length) {
      focusField(validationIssues[0].path);
    }
  }, [focusRequest]);

  const receiptField = (
    label: string,
    child: React.ReactElement<any>,
    path: string,
    options?: { hint?: string; action?: React.ReactNode; className?: string }
  ) => {
    const problems = messagesFor(path);
    const id = fieldId(path);
    return (
      <div id={id} className={`min-w-0 space-y-1.5 scroll-mt-28 ${options?.className || ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <label htmlFor={`${id}-input`} className="text-xs font-semibold text-slate-700">
            {label}
          </label>
          {options?.action && <div className="flex items-center gap-1">{options.action}</div>}
        </div>
        {React.cloneElement(child, {
          id: `${id}-input`,
          className: `${child.props.className || ''}${problems.length ? ' !border-red-500 ring-1 ring-red-500' : ''}`,
          'aria-invalid': problems.length ? true : undefined,
          'aria-describedby': problems.length ? `${id}-error` : options?.hint ? `${id}-hint` : undefined,
        })}
        {options?.hint && !problems.length && (
          <p id={`${id}-hint`} className="text-xs text-slate-500">
            {options.hint}
          </p>
        )}
        {!!problems.length && (
          <p id={`${id}-error`} className="text-xs font-medium text-red-700">
            {problems.map((p) => p.message).join(' ')}
          </p>
        )}
      </div>
    );
  };

  const load = async () => {
    const n = ++seq.current;
    setBusy(true);
    setError('');
    setLoaded(null);
    setMovement(null);
    try {
      const res = await apiFetch<Register>(
        `${endpoint}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { cache: 'no-store' }
      );
      if (!alive.current || n !== seq.current) return;
      if (!res.success || !res.data || res.data.outletId !== activeOutletId) {
        setError(res.error?.message || 'Could not load receipts right now. Please tap Refresh.');
        return;
      }
      setLoaded(res.data);
    } finally {
      if (alive.current && n === seq.current) setBusy(false);
    }
  };

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      seq.current++;
    };
  }, [activeOutletId, from, to]);

  const change = (p: Partial<IndependentReceiptInput>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const changeLine = (i: number, p: Partial<IndependentLine>) =>
    setDraft((d) => (d ? { ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) } : d));

  const openEditor = (r?: IndependentReceiptRecord) => {
    setValidationMode(null);
    setError('');
    setSuccess('');
    setReason('');
    setOriginalView(null);
    setEditing(r || null);
    if (r) {
      const copy = JSON.parse(JSON.stringify(r.payload)) as IndependentReceiptInput;
      setDraft(copy);
      setEditorStep(firstIncompleteStep(copy));
    } else {
      const singleTankId = loaded?.tanks?.length === 1 ? loaded.tanks[0].id : '';
      setDraft(blankDraft(singleTankId));
      setEditorStep(1);
    }
    setActiveTankIdx(0);
    setShowAllSections(false);
    scrollEditorTop();
  };

  /**
   * Saves a draft, and when `review` is true:
   * - For an existing draft: PATCH with review=true, confirm=true.
   * - For a brand-new entry: POST draft first, then immediately PATCH with review=true
   *   so managers finish in one smooth click without duplicate records if step 2 fails.
   */
  const executeSave = async (review: boolean) => {
    if (!draft || busy || !canWrite || !loaded) return;
    const parsed = independentReceiptSchema.safeParse(draft);
    if (!parsed.success) {
      setValidationMode(review);
      setFocusRequest((n) => n + 1);
      return;
    }
    setConfirmConfig(null);
    setValidationMode(null);
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      let savedRecord = editing;

      if (!savedRecord) {
        const createRes = await apiFetch<IndependentReceiptRecord>(endpoint, {
          method: 'POST',
          body: JSON.stringify({ payload: parsed.data }),
        });
        if (!alive.current) return;
        if (!createRes.success || !createRes.data || createRes.data.outletId !== activeOutletId) {
          setError(createRes.error?.message || 'Could not save your receipt. Please check the entries and try again.');
          return;
        }
        savedRecord = createRes.data;
        if (!review) {
          setDraft(null);
          setEditing(null);
          setSuccess('Draft saved! You can tap "Open & finish" anytime to complete it.');
          await load();
          return;
        }
        // Keep the saved draft in state so a partial failure never creates a duplicate on retry.
        setEditing(savedRecord);
      }

      const finalReason = reason.trim().length >= 5
        ? reason.trim()
        : review
        ? 'Verified and finalized'
        : 'Updated draft details';

      const patchRes = await apiFetch<IndependentReceiptRecord>(
        `${endpoint}/${encodeURIComponent(savedRecord.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            payload: parsed.data,
            expectedRevision: savedRecord.revision,
            reason: finalReason,
            review,
            confirm: review,
          }),
        }
      );
      if (!alive.current) return;
      if (!patchRes.success || !patchRes.data || patchRes.data.outletId !== activeOutletId) {
        setError(
          review && !editing
            ? `Draft was saved safely, but finalizing stopped: ${patchRes.error?.message || 'please verify details and try again.'}`
            : patchRes.error?.message || 'Save was not confirmed. Please review and retry.'
        );
        return;
      }
      setDraft(null);
      setEditing(null);
      setReason('');
      setSuccess(
        review
          ? 'Receipt saved, verified, and completed! Check daily fuel preview below for DSR status.'
          : 'Draft updated and saved.'
      );
      await load();
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const requestSave = (review = false) => {
    if (!draft || busy || !canWrite || !loaded) return;
    const parsed = independentReceiptSchema.safeParse(draft);
    const issues = validate(review, !editing);
    if (issues.length || !parsed.success) {
      setError('');
      setValidationMode(review);
      setFocusRequest((n) => n + 1);
      return;
    }
    if (review) {
      if (!canReview) return;
      setConfirmConfig({
        title: `Complete & lock bill ${draft.invoiceNumber}?`,
        description:
          'Please double-check the tanker timings, dip readings, actual litres received, and delivery date. Once locked, only an admin can reopen this receipt.',
        confirmLabel: 'Yes, save & complete',
        tone: 'emerald',
        onConfirm: () => executeSave(true),
      });
      return;
    }
    void executeSave(false);
  };

  const requestAdminReceiptAction = (r: IndependentReceiptRecord, action: 'REOPEN' | 'ARCHIVE') => {
    if (!isGlobalAdmin || !activeOutletId || busy || draft) return;
    setConfirmConfig({
      title: action === 'REOPEN' ? `Open bill ${r.payload.invoiceNumber} for edit?` : `Delete bill ${r.payload.invoiceNumber}?`,
      description:
        action === 'REOPEN'
          ? 'This will reopen the completed receipt as a draft so you can change and re-lock it.'
          : 'This removes the receipt from the active register and updates linked reports.',
      confirmLabel: action === 'REOPEN' ? 'Open for edit' : 'Delete receipt',
      tone: action === 'REOPEN' ? 'primary' : 'danger',
      requireReason: true,
      reasonLabel: action === 'REOPEN' ? 'Reason for reopening' : 'Reason for deleting',
      reasonPlaceholder: 'Enter reason (minimum 5 characters)…',
      onConfirm: async (note) => {
        setConfirmConfig(null);
        const businessDate = r.payload.arrivalAt.slice(0, 10);
        const outletId = activeOutletId;
        const actionSeq = seq.current;
        setBusy(true);
        setError('');
        setSuccess('');
        try {
          const admin = '/api/v1/admin/operation-corrections';
          const state = await apiFetch<{
            records: { id: string; kind: string; snapshot: string; archiveBlockedReason?: string; reopenBlockedReason?: string }[];
          }>(`${admin}?${new URLSearchParams({ outletId, businessDate })}`, { cache: 'no-store' });
          if (!alive.current || seq.current !== actionSeq) return;
          const entry = state.data?.records.find((x) => x.kind === 'RECEIPT' && x.id === r.id);
          if (!state.success || !entry) {
            setError(state.error?.message || 'Receipt changed. Please tap Refresh.');
            return;
          }
          if (JSON.parse(entry.snapshot).revision !== r.revision) {
            setError('Receipt was updated elsewhere. Please tap Refresh.');
            return;
          }
          const blocker = action === 'REOPEN' ? entry.reopenBlockedReason : entry.archiveBlockedReason;
          if (blocker) {
            setError(blocker);
            return;
          }
          const res = await apiFetch(admin, {
            method: 'POST',
            body: JSON.stringify({
              outletId,
              businessDate,
              shiftId: null,
              kind: 'RECEIPT',
              recordId: r.id,
              expectedSnapshot: entry.snapshot,
              reason: note,
              action,
              confirm: true,
            }),
          });
          if (!alive.current || seq.current !== actionSeq) return;
          if (!res.success) {
            setError(res.error?.message || 'Action not confirmed.');
            return;
          }
          const refreshed = await apiFetch<Register>(
            `${endpoint}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
            { cache: 'no-store' }
          );
          if (!alive.current || seq.current !== actionSeq) return;
          if (!refreshed.success || !refreshed.data || refreshed.data.outletId !== outletId) {
            setError('Action saved. Tap Refresh to confirm.');
            return;
          }
          setLoaded(refreshed.data);
          setMovement(null);
          if (action === 'REOPEN') {
            const item = refreshed.data.records.find((x) => x.id === r.id && x.status === 'DRAFT');
            if (!item) {
              setError('Could not confirm reopened draft. Please tap Refresh.');
              return;
            }
            openEditor(item);
            setReason(note);
            setSuccess('Receipt opened for edit. Save and complete when done.');
          } else {
            setSuccess('Receipt deleted successfully.');
          }
        } catch {
          if (alive.current && seq.current === actionSeq) setError('Could not confirm outcome. Tap Refresh before retrying.');
        } finally {
          if (alive.current && seq.current === actionSeq) setBusy(false);
        }
      },
    });
  };

  const requestAdminLegacyAction = (r: LegacyFuelReceiptSummary, action: 'ARCHIVE' | 'REOPEN') => {
    if (!isGlobalAdmin || busy || draft || r.outletId !== activeOutletId) return;
    setConfirmConfig({
      title: action === 'ARCHIVE' ? `Delete old bill ${r.invoiceNumber}?` : `Open old bill ${r.invoiceNumber} for edit?`,
      description: 'This receipt and its linked tank dips will be updated together.',
      confirmLabel: action === 'ARCHIVE' ? 'Delete receipt' : 'Open for edit',
      tone: action === 'ARCHIVE' ? 'danger' : 'primary',
      requireReason: true,
      reasonLabel: 'Reason',
      reasonPlaceholder: 'Enter reason (minimum 5 characters)…',
      onConfirm: async (note) => {
        setConfirmConfig(null);
        const n = seq.current;
        setBusy(true);
        setError('');
        setSuccess('');
        try {
          const correction = '/api/v1/admin/operation-corrections';
          const q = new URLSearchParams({ outletId: r.outletId, businessDate: r.businessDate, shiftId: r.shiftId });
          const state = await apiFetch<{
            records: { id: string; kind: string; snapshot: string; archiveBlockedReason?: string; reopenBlockedReason?: string }[];
          }>(`${correction}?${q}`, { cache: 'no-store' });
          if (!alive.current || seq.current !== n) return;
          const entry = state.data?.records.find((x) => x.kind === 'LEGACY_RECEIPT' && x.id === r.id);
          const blocker = action === 'ARCHIVE' ? entry?.archiveBlockedReason : entry?.reopenBlockedReason;
          if (!state.success || !entry || blocker) {
            setError(blocker || state.error?.message || 'Receipt not available. Tap Refresh.');
            return;
          }
          const res = await apiFetch(correction, {
            method: 'POST',
            body: JSON.stringify({
              outletId: r.outletId,
              businessDate: r.businessDate,
              shiftId: r.shiftId,
              kind: 'LEGACY_RECEIPT',
              recordId: r.id,
              expectedSnapshot: entry.snapshot,
              reason: note,
              action,
              confirm: true,
            }),
          });
          if (!alive.current || seq.current !== n) return;
          if (!res.success) {
            setError(res.error?.message || 'Action not confirmed.');
            return;
          }
          if (action === 'REOPEN') {
            if (r.businessDate >= INDEPENDENT_RECEIPT_CUTOVER) {
              const continued = await apiFetch<IndependentReceiptRecord>(
                `${endpoint}/original/${encodeURIComponent(r.id)}/continue`,
                { method: 'POST', body: JSON.stringify({}) }
              );
              if (!alive.current || seq.current !== n) return;
              if (continued.success && continued.data) {
                openEditor(continued.data);
                setReason(note);
                setSuccess('Receipt opened for edit. Verify and save.');
                return;
              }
            }
            remember({ outletId: r.outletId, businessDate: r.businessDate, shiftId: r.shiftId, receiptId: r.id });
            navigate('fuel-receipts');
            return;
          }
          await load();
          setSuccess('Receipt deleted successfully.');
        } catch {
          if (alive.current && seq.current === n) setError('Could not confirm outcome. Tap Refresh before retrying.');
        } finally {
          if (alive.current && seq.current === n) setBusy(false);
        }
      },
    });
  };

  const executeOpenLegacy = async (r: LegacyFuelReceiptSummary, transfer: boolean) => {
    setConfirmConfig(null);
    setBusy(true);
    setError('');
    setOriginalView(null);
    try {
      if (transfer) {
        const res = await apiFetch<IndependentReceiptRecord>(
          `${endpoint}/original/${encodeURIComponent(r.id)}/continue`,
          { method: 'POST', body: JSON.stringify({}) }
        );
        if (!alive.current) return;
        if (!res.success || !res.data || res.data.outletId !== activeOutletId) {
          setError(res.error?.message || 'Could not move this bill here. Original record is unchanged.');
          return;
        }
        const saved = res.data;
        setLoaded((old) =>
          old
            ? {
                ...old,
                records: [saved, ...old.records.filter((x) => x.id !== saved.id)],
                legacyReceipts: (old.legacyReceipts || []).filter((x) => x.id !== r.id),
              }
            : old
        );
        if (saved.status === 'DRAFT') {
          openEditor(saved);
          setSuccess('Previous readings copied over! Check timings and finish the remaining steps.');
        } else {
          setSuccess('Receipt is already completed. You can download its PDF below.');
        }
      } else {
        const res = await apiFetch<OriginalReceiptEvidence>(
          `${endpoint}/original/${encodeURIComponent(r.id)}`,
          { cache: 'no-store' }
        );
        if (!alive.current) return;
        if (!res.success || !res.data || res.data.outletId !== activeOutletId) {
          setError(res.error?.message || 'Could not open this old receipt.');
          return;
        }
        setOriginalView(res.data);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const openLegacy = (r: LegacyFuelReceiptSummary) => {
    if (r.outletId !== activeOutletId || busy || draft) return;
    const pending = ['ARRIVED', 'VERIFIED', 'DECANTED'].includes(r.status);
    if (pending && r.businessDate < INDEPENDENT_RECEIPT_CUTOVER && canOpenLegacy) {
      remember({ outletId: r.outletId, businessDate: r.businessDate, shiftId: r.shiftId, receiptId: r.id });
      navigate('fuel-receipts');
      return;
    }
    const transfer = pending && r.businessDate >= INDEPENDENT_RECEIPT_CUTOVER && canWrite;
    if (transfer) {
      setConfirmConfig({
        title: `Finish bill ${r.invoiceNumber} here?`,
        description:
          'Its saved readings will be copied safely into this simple form so you can finish it. No data will be lost.',
        confirmLabel: 'Copy & continue',
        tone: 'primary',
        onConfirm: () => executeOpenLegacy(r, true),
      });
      return;
    }
    void executeOpenLegacy(r, false);
  };

  useEffect(() => {
    if (originalView) {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [Boolean(originalView)]);

  const exportPdf = async (records: IndependentReceiptRecord[], key: string) => {
    if (pdfBusyId) return;
    setPdfBusyId(key);
    setError('');
    try {
      const { independentReceiptPdf } = await import('../utils/independentReceiptPdf');
      const bytes = await independentReceiptPdf(
        records,
        activeOutlet?.name || '',
        activeOutlet?.roCode || '',
        records.length === 1 ? 'Individual receipt document' : `${from} to ${to} (includes drafts)`
      );
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download =
        records.length === 1
          ? `Fuel-receipt-${records[0].id}.pdf`
          : `Fuel-receipt-register-${from}-${to}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('Could not create PDF. Please try again.');
    } finally {
      if (alive.current) setPdfBusyId(null);
    }
  };

  const loadMovement = async () => {
    setMovement(null);
    setMovementError('');
    if (!loaded || movementDate < from || movementDate > to) {
      setMovementError('Pick a date that falls inside the date range loaded above.');
      return;
    }
    setMovementLoading(true);
    try {
      const res = await apiFetch<DailyFuelSummary>(
        `/api/v1/outlets/${encodeURIComponent(activeOutletId || '')}/fuel/daily-summary?businessDate=${encodeURIComponent(movementDate)}`,
        { cache: 'no-store' }
      );
      if (!alive.current) return;
      if (!res.success || !res.data || res.data.outletId !== activeOutletId || res.data.businessDate !== movementDate) {
        setMovementError(res.error?.message || 'Daily report not available for this date.');
        return;
      }
      setMovement(res.data);
    } finally {
      if (alive.current) setMovementLoading(false);
    }
  };

  const metrics = useMemo(() => {
    const records = loaded?.records || [];
    const legacy = loaded?.legacyReceipts || [];
    const pendingInd = records.filter((r) => r.status === 'DRAFT').length;
    const pendingLegacy = legacy.filter((r) => ['ARRIVED', 'VERIFIED', 'DECANTED'].includes(r.status)).length;
    const reviewed = records.filter((r) => r.status === 'REVIEWED').length;
    const invoiceVolume =
      records.reduce((s, r) => s + recordTotalInvoiceMilliunits(r), 0) +
      legacy.reduce((s, r) => s + (r.invoiceQuantityMilliunits || 0), 0);
    return {
      pendingTotal: pendingInd + pendingLegacy,
      pendingInd,
      pendingLegacy,
      reviewed,
      originalCount: legacy.length,
      invoiceVolume,
      totalCount: records.length + legacy.length,
    };
  }, [loaded]);

  const normalizedFilter = filter.trim().toLowerCase();

  const visible = useMemo(() => {
    if (quickFilter === 'ORIGINAL') return [];
    return (loaded?.records || []).filter((r) => {
      if (quickFilter === 'PENDING' && r.status !== 'DRAFT') return false;
      if (quickFilter === 'REVIEWED' && r.status !== 'REVIEWED') return false;
      if (specificStatus !== 'ALL' && r.status !== specificStatus) return false;
      if (!normalizedFilter) return true;
      return [r.payload.ttNumber, r.payload.invoiceNumber].some((x) => x.toLowerCase().includes(normalizedFilter));
    });
  }, [loaded, quickFilter, specificStatus, normalizedFilter]);

  const legacyVisible = useMemo(() => {
    if (quickFilter === 'REVIEWED') return [];
    return (loaded?.legacyReceipts || []).filter((r) => {
      if (quickFilter === 'PENDING' && !['ARRIVED', 'VERIFIED', 'DECANTED'].includes(r.status)) return false;
      if (specificStatus !== 'ALL') {
        if (specificStatus === 'DRAFT' && !['ARRIVED', 'VERIFIED', 'DECANTED'].includes(r.status)) return false;
        if (specificStatus !== 'DRAFT' && r.status !== specificStatus) return false;
      }
      if (!normalizedFilter) return true;
      return [r.ttNumber, r.invoiceNumber].some((x) => x.toLowerCase().includes(normalizedFilter));
    });
  }, [loaded, quickFilter, specificStatus, normalizedFilter]);

  const incoming = useMemo(() => {
    const map = new Map<string, { name: string; qty: number }>();
    for (const r of loaded?.records || []) {
      if (r.status !== 'REVIEWED') continue;
      for (const l of r.payload.lines) {
        const t = r.tanks.find((x) => x.id === l.tankId);
        if (!t) continue;
        for (const a of l.allocations) {
          if (a.date === movementDate) {
            const old = map.get(t.productId);
            const q = safeMilliunits(a.qty) ?? 0;
            map.set(t.productId, { name: t.productName, qty: (old?.qty || 0) + q });
          }
        }
      }
    }
    return map;
  }, [loaded, movementDate]);

  const allocatedTotal = useMemo(
    () => (draft?.lines || []).reduce((sum, l) => sum + (safeMilliunits(l.invoiceQty) ?? 0), 0),
    [draft]
  );

  const stepCounts = useMemo(() => {
    if (!draft) return { s1: 0, s2: 0, s3: 0 };
    let s1 = 0;
    if (!draft.ttNumber.trim()) s1++;
    if (!draft.invoiceNumber.trim()) s1++;
    if (!draft.invoiceDate) s1++;
    if (!draft.arrivalAt) s1++;
    const s2 = draft.lines.reduce((acc, l) => acc + lineMissingCountForStep2(l), 0);
    let s3 = 0;
    for (const l of draft.lines) {
      if (!computeLineAllocationStatus(l).balanced) s3++;
    }
    if (editing && reason.trim().length < 5) s3++;
    return { s1, s2, s3 };
  }, [draft, editing, reason]);

  const draftChecklist = useMemo(() => {
    if (!draft) return [];
    return [
      { label: 'Tanker no.', ok: Boolean(draft.ttNumber.trim()), path: 'ttNumber' },
      { label: 'Bill no.', ok: Boolean(draft.invoiceNumber.trim()), path: 'invoiceNumber' },
      { label: 'Arrival time', ok: Boolean(draft.arrivalAt), path: 'arrivalAt' },
      { label: 'Fuel tank', ok: draft.lines.every((l) => Boolean(l.tankId)), path: 'lines.0.tankId' },
    ];
  }, [draft]);

  const applyDatePreset = (preset: '30d' | '90d' | 'month' | 'dec1') => {
    if (draft || busy) return;
    const t = todayIst();
    setTo(t);
    if (preset === '30d') setFrom(dateOffsetFromToday(-30));
    if (preset === '90d') setFrom(defaultFromDate());
    if (preset === 'month') setFrom(monthStartIst());
    if (preset === 'dec1') setFrom(INDEPENDENT_RECEIPT_CUTOVER);
  };

  const toggleQuickFilter = (target: QuickFilter) => {
    setQuickFilter((prev) => (prev === target ? 'ALL' : target));
    setSpecificStatus('ALL');
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const unloadingDuration = draft ? computeUnloadingDuration(draft.startAt, draft.endAt) : null;
  const safeActiveTankIdx = draft ? Math.min(activeTankIdx, Math.max(0, draft.lines.length - 1)) : 0;

  const removeTankAt = (index: number) => {
    if (!draft) return;
    const target = draft.lines[index];
    const performRemove = () => {
      setConfirmConfig(null);
      change({ lines: draft.lines.filter((_, j) => j !== index) });
      setActiveTankIdx(Math.max(0, index - 1));
    };
    if (isLineBlank(target)) {
      performRemove();
      return;
    }
    setConfirmConfig({
      title: `Remove ${tankTitle(index)}?`,
      description: 'The dip readings and quantities entered for this tank will be removed.',
      confirmLabel: 'Remove tank',
      tone: 'danger',
      onConfirm: performRemove,
    });
  };

  const renderTankDetails = (l: IndependentLine, i: number) => {
    if (!draft) return null;
    const isInvoiceBasis = l.quantityBasis === 'INVOICE';
    const fuelDelta = computeDipDelta(l.preDip, l.postDip);
    const waterDelta = computeDipDelta(l.preWater, l.postWater);
    const densityDiff = computeDipDelta(l.invoiceDensity, l.density);
    const shortage = isInvoiceBasis ? null : computeShortageGain(l.invoiceQty, l.receivedQty);
    const invoiceLocked = imported && !canReview;
    const availableTanksForRow = allocationTanks.filter(
      (t) => !draft.lines.some((other, j) => j !== i && other.tankId === t.id)
    );
    const tankLocked = imported && !!editing?.tanks.some((t) => t.id === l.tankId);

    const handleSelectTank = (nextTank: string) => {
      if (tankLocked || nextTank === l.tankId) return;
      const apply = () => {
        setConfirmConfig(null);
        changeLine(i, {
          ...emptyIndependentLine(),
          tankId: nextTank,
          quantityBasis: l.quantityBasis,
          missingDipReason: l.tankId ? '' : l.missingDipReason,
        });
      };
      if (l.tankId && !isLineBlank(l)) {
        setConfirmConfig({
          title: 'Switch fuel tank?',
          description: 'Switching tanks clears the readings already typed for this row.',
          confirmLabel: 'Switch tank',
          tone: 'danger',
          onConfirm: apply,
        });
        return;
      }
      apply();
    };

    const invMilli = safeMilliunits(l.invoiceQty);

    return (
      <div key={i} className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-[#172B4D]">{tankTitle(i)}</h3>
            <p className="text-xs text-slate-500">
              {isInvoiceBasis
                ? 'Old delivery (Dec 1–15) · Dips optional if not available'
                : 'Fill bill litres, tank dip before & after unloading, density, and actual fuel received.'}
            </p>
          </div>
          {draft.lines.length > 1 && (!imported || !editing?.tanks.some((t) => t.id === l.tankId)) && (
            <button
              type="button"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
              onClick={() => removeTankAt(i)}
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove tank
            </button>
          )}
        </div>

        {/* 1. Easy clickable Tank Picker */}
        <div id={fieldId(`lines.${i}.tankId`)} className="space-y-2 scroll-mt-28">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Which tank received this fuel?</span>
            {tankLocked && <span className="text-xs text-slate-500">Locked from original bill</span>}
          </div>

          {availableTanksForRow.length <= 6 && !tankLocked ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {availableTanksForRow.map((t) => {
                const selected = l.tankId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectTank(t.id)}
                    className={`flex min-h-[52px] items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-[#17365D] bg-[#17365D] text-white'
                        : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">Tank {t.tankNumber}</div>
                      <div className={`text-xs truncate ${selected ? 'text-white/80' : 'text-slate-500'}`}>
                        {t.productName}
                      </div>
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              className={inputCls}
              disabled={tankLocked}
              value={l.tankId}
              onChange={(e) => handleSelectTank(e.target.value)}
            >
              <option value="">Select fuel tank…</option>
              {availableTanksForRow.map((t) => (
                <option key={t.id} value={t.id}>
                  Tank {t.tankNumber} · {t.productName}
                </option>
              ))}
            </select>
          )}
          {messagesFor(`lines.${i}.tankId`).length > 0 && (
            <p className="text-xs font-medium text-red-700">
              {messagesFor(`lines.${i}.tankId`).map((p) => p.message).join(' ')}
            </p>
          )}
        </div>

        {/* 2. Bill Quantity & Entry Type */}
        <div className="grid gap-4 sm:grid-cols-2">
          {receiptField(
            'Fuel quantity on bill / invoice (Litres)',
            <input
              className={`${inputCls} tabular-nums font-mono`}
              inputMode="decimal"
              placeholder="Example: 4000"
              disabled={invoiceLocked}
              value={l.invoiceQty}
              onChange={(e) => changeLine(i, { invoiceQty: e.target.value })}
            />,
            `lines.${i}.invoiceQty`,
            { hint: invoiceLocked ? 'Original bill quantity locked' : 'Check the printed tanker invoice.' }
          )}

          {receiptField(
            'Entry type',
            <select
              className={inputCls}
              value={l.quantityBasis || 'MEASURED'}
              onChange={(e) => changeLine(i, { quantityBasis: e.target.value as 'MEASURED' | 'INVOICE' })}
            >
              <option value="MEASURED">Normal delivery (with tank dips)</option>
              <option
                value="INVOICE"
                disabled={!historicalInvoiceBasisAllowed(draft.arrivalAt) && l.quantityBasis !== 'INVOICE'}
              >
                Old delivery (Dec 1–15, dips not available)
              </option>
            </select>,
            `lines.${i}.quantityBasis`,
            {
              hint: isInvoiceBasis
                ? 'You can leave dip readings blank.'
                : historicalInvoiceBasisAllowed(draft.arrivalAt)
                ? 'Switch only if dip slip was lost.'
                : 'Normal deliveries use tank dip readings.',
            }
          )}
        </div>

        {isInvoiceBasis &&
          receiptField(
            'Why are dip readings missing?',
            <input
              className={inputCls}
              placeholder="Example: Old delivery slip not recorded in register"
              value={l.missingDipReason || ''}
              onChange={(e) => changeLine(i, { missingDipReason: e.target.value })}
            />,
            `lines.${i}.missingDipReason`
          )}

        {/* 3. Before & After Dip Readings */}
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-bold text-[#172B4D]">
              Tank dip readings {isInvoiceBasis && <span className="font-normal text-slate-500">(optional)</span>}
            </h4>
            {(fuelDelta || waterDelta) && (
              <p className="text-xs font-medium text-slate-600 tabular-nums">
                {fuelDelta && (
                  <span>
                    Fuel rise: <strong className="text-[#172B4D]">{fuelDelta.formatted} mm</strong>
                  </span>
                )}
                {fuelDelta && waterDelta && <span className="mx-2 text-slate-300">·</span>}
                {waterDelta && (
                  <span>
                    Water change: <strong className="text-[#172B4D]">{waterDelta.formatted} mm</strong>
                  </span>
                )}
              </p>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* BEFORE */}
            <div className="rounded-lg bg-slate-50 p-4 space-y-3">
              <div className="text-xs font-bold text-[#17365D]">BEFORE unloading started</div>
              <div className="grid grid-cols-2 gap-3">
                {receiptField(
                  'Fuel dip (mm)',
                  <input
                    className={`${inputCls} tabular-nums font-mono`}
                    inputMode="decimal"
                    placeholder="e.g. 520"
                    value={l.preDip}
                    onChange={(e) => changeLine(i, { preDip: e.target.value })}
                  />,
                  `lines.${i}.preDip`
                )}
                {receiptField(
                  'Water dip (mm)',
                  <input
                    className={`${inputCls} tabular-nums font-mono`}
                    inputMode="decimal"
                    placeholder="0"
                    value={l.preWater}
                    onChange={(e) => changeLine(i, { preWater: e.target.value })}
                  />,
                  `lines.${i}.preWater`,
                  {
                    action: (
                      <button
                        type="button"
                        className={btnQuick}
                        onClick={() => changeLine(i, { preWater: '0' })}
                      >
                        0 (no water)
                      </button>
                    ),
                  }
                )}
              </div>
              {receiptField(
                'Time dip was taken',
                <input
                  className={`${inputCls} tabular-nums`}
                  type="datetime-local"
                  value={l.preAt}
                  onChange={(e) => changeLine(i, { preAt: e.target.value })}
                />,
                `lines.${i}.preAt`,
                {
                  action: (
                    <>
                      {draft.startAt && (
                        <button type="button" className={btnQuick} onClick={() => changeLine(i, { preAt: draft.startAt })}>
                          Use start
                        </button>
                      )}
                      <button type="button" className={btnQuick} onClick={() => changeLine(i, { preAt: nowIstDateTime() })}>
                        Now
                      </button>
                    </>
                  ),
                }
              )}
            </div>

            {/* AFTER */}
            <div className="rounded-lg bg-slate-50 p-4 space-y-3">
              <div className="text-xs font-bold text-[#17365D]">AFTER unloading finished</div>
              <div className="grid grid-cols-2 gap-3">
                {receiptField(
                  'Fuel dip (mm)',
                  <input
                    className={`${inputCls} tabular-nums font-mono`}
                    inputMode="decimal"
                    placeholder="e.g. 1420"
                    value={l.postDip}
                    onChange={(e) => changeLine(i, { postDip: e.target.value })}
                  />,
                  `lines.${i}.postDip`
                )}
                {receiptField(
                  'Water dip (mm)',
                  <input
                    className={`${inputCls} tabular-nums font-mono`}
                    inputMode="decimal"
                    placeholder="0"
                    value={l.postWater}
                    onChange={(e) => changeLine(i, { postWater: e.target.value })}
                  />,
                  `lines.${i}.postWater`,
                  {
                    action: (
                      <button
                        type="button"
                        className={btnQuick}
                        onClick={() => changeLine(i, { postWater: '0' })}
                      >
                        0 (no water)
                      </button>
                    ),
                  }
                )}
              </div>
              {receiptField(
                'Time dip was taken',
                <input
                  className={`${inputCls} tabular-nums`}
                  type="datetime-local"
                  value={l.postAt}
                  onChange={(e) => changeLine(i, { postAt: e.target.value })}
                />,
                `lines.${i}.postAt`,
                {
                  action: (
                    <>
                      {draft.endAt && (
                        <button type="button" className={btnQuick} onClick={() => changeLine(i, { postAt: draft.endAt })}>
                          Use end
                        </button>
                      )}
                      <button type="button" className={btnQuick} onClick={() => changeLine(i, { postAt: nowIstDateTime() })}>
                        Now
                      </button>
                    </>
                  ),
                }
              )}
            </div>
          </div>
        </div>

        {/* 4. Quality & Density */}
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-bold text-[#172B4D]">
              Density &amp; temperature {isInvoiceBasis && <span className="font-normal text-slate-500">(optional)</span>}
            </h4>
            {densityDiff && (
              <p className="text-xs font-medium text-slate-600 tabular-nums">
                Difference: <strong className="text-[#172B4D]">{densityDiff.formatted} kg/m³</strong>
              </p>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {receiptField(
              'Observed density (kg/m³)',
              <input
                className={`${inputCls} tabular-nums font-mono`}
                inputMode="decimal"
                placeholder="e.g. 740.5"
                value={l.density}
                onChange={(e) => changeLine(i, { density: e.target.value })}
              />,
              `lines.${i}.density`
            )}
            {receiptField(
              'Bill density (kg/m³)',
              <input
                className={`${inputCls} tabular-nums font-mono`}
                inputMode="decimal"
                placeholder="e.g. 740.0"
                value={l.invoiceDensity}
                onChange={(e) => changeLine(i, { invoiceDensity: e.target.value })}
              />,
              `lines.${i}.invoiceDensity`
            )}
            {receiptField(
              'Temperature (°C)',
              <input
                className={`${inputCls} tabular-nums font-mono`}
                inputMode="decimal"
                placeholder="e.g. 25"
                value={l.temperature}
                onChange={(e) => changeLine(i, { temperature: e.target.value })}
              />,
              `lines.${i}.temperature`
            )}
          </div>
        </div>

        {/* 5. Actual Received Fuel & Paper Reference */}
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-bold text-[#172B4D]">Final received quantity &amp; slip reference</h4>
            {shortage && (
              <p
                className={`text-xs font-semibold tabular-nums ${
                  shortage.tone === 'short'
                    ? 'text-red-700'
                    : shortage.tone === 'gain'
                    ? 'text-emerald-700'
                    : 'text-slate-600'
                }`}
              >
                {shortage.label}: {shortage.diffText} ({shortage.pctText})
              </p>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {receiptField(
              'Actual fuel received (Litres)',
              <input
                className={`${inputCls} tabular-nums font-mono`}
                inputMode="decimal"
                placeholder={isInvoiceBasis ? 'Leave blank for old delivery' : 'Example: 3980'}
                disabled={isInvoiceBasis && !l.receivedQty}
                value={l.receivedQty}
                onChange={(e) => changeLine(i, { receivedQty: e.target.value })}
              />,
              `lines.${i}.receivedQty`,
              {
                hint: isInvoiceBasis
                  ? 'Leave empty for invoice-only old deliveries.'
                  : 'Net litres that actually went into the tank.',
                action:
                  !isInvoiceBasis && invMilli !== null && invMilli > 0 ? (
                    <button
                      type="button"
                      className={btnQuick}
                      onClick={() => changeLine(i, { receivedQty: formatMilliunits(invMilli) })}
                    >
                      Same as bill
                    </button>
                  ) : undefined,
              }
            )}
            {receiptField(
              'Paper register / dip slip number',
              <input
                className={inputCls}
                placeholder="Example: Register page 12, slip #45"
                value={l.source}
                onChange={(e) => changeLine(i, { source: e.target.value })}
              />,
              `lines.${i}.source`,
              { hint: 'Where this delivery reading is written on paper.' }
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderAllocationSection = (l: IndependentLine, i: number) => {
    if (!draft) return null;
    const statusInfo = computeLineAllocationStatus(l);
    const allocErrors = messagesFor(`lines.${i}.allocations`);
    const defaultDate = draft.startAt.slice(0, 10) || draft.arrivalAt.slice(0, 10) || draft.invoiceDate;
    const targetText = statusInfo.targetMilliunits !== null ? formatLitres(statusInfo.targetMilliunits) : 'Not entered yet';

    const assignFullToStartDate = () => {
      if (!defaultDate || statusInfo.targetMilliunits === null || statusInfo.targetMilliunits <= 0) return;
      changeLine(i, {
        allocations: [{ date: defaultDate, qty: formatMilliunits(statusInfo.targetMilliunits) }],
      });
    };

    return (
      <div
        key={i}
        id={fieldId(`lines.${i}.allocations`)}
        tabIndex={-1}
        className={`rounded-lg p-4 space-y-3 scroll-mt-28 ${
          allocErrors.length ? 'bg-red-50 ring-1 ring-red-400' : 'bg-slate-50'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[#172B4D]">{tankTitle(i)}</h4>
            <p className="text-xs text-slate-600 tabular-nums">
              To assign: <strong>{targetText}</strong> · Entered:{' '}
              <strong>{formatLitres(statusInfo.allocatedMilliunits)}</strong> ·{' '}
              {statusInfo.balanced ? (
                <span className="font-semibold text-emerald-700">Ready (matches total)</span>
              ) : statusInfo.remainingMilliunits === null ? (
                <button
                  type="button"
                  onClick={() => goToStep(2)}
                  className="font-semibold text-[#17365D] underline underline-offset-2"
                >
                  Enter litres in Step 2 first
                </button>
              ) : statusInfo.remainingMilliunits > 0 ? (
                <span className="font-semibold text-amber-800">{formatLitres(statusInfo.remainingMilliunits)} left</span>
              ) : (
                <span className="font-semibold text-red-700">
                  Too high by {formatLitres(Math.abs(statusInfo.remainingMilliunits))}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Big easy one-click button for single-day deliveries */}
        {statusInfo.targetMilliunits !== null && statusInfo.targetMilliunits > 0 && defaultDate && !statusInfo.balanced && (
          <button
            type="button"
            onClick={assignFullToStartDate}
            className="inline-flex min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
          >
            <Check className="h-4 w-4" />
            Set full {formatLitres(statusInfo.targetMilliunits)} on {formatReadableDate(defaultDate)}
          </button>
        )}

        {allocErrors.length > 0 && (
          <p className="text-xs font-semibold text-red-700">{allocErrors.map((e) => e.message).join(' ')}</p>
        )}

        {l.allocations.length > 0 && (
          <div className="space-y-2">
            {l.allocations.map((a, j) => {
              const rowQty = safeMilliunits(a.qty) ?? 0;
              const canFillRemaining =
                statusInfo.remainingMilliunits !== null && statusInfo.remainingMilliunits !== 0;
              return (
                <div
                  key={j}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end rounded-md bg-white p-3"
                >
                  {receiptField(
                    'Delivery date',
                    <input
                      className={`${inputCls} tabular-nums`}
                      type="date"
                      value={a.date}
                      onChange={(e) =>
                        changeLine(i, {
                          allocations: l.allocations.map((x, k) => (k === j ? { ...x, date: e.target.value } : x)),
                        })
                      }
                    />,
                    `lines.${i}.allocations.${j}.date`
                  )}
                  {receiptField(
                    'Litres on this day',
                    <input
                      className={`${inputCls} tabular-nums font-mono`}
                      inputMode="decimal"
                      placeholder="0.000"
                      value={a.qty}
                      onChange={(e) =>
                        changeLine(i, {
                          allocations: l.allocations.map((x, k) => (k === j ? { ...x, qty: e.target.value } : x)),
                        })
                      }
                    />,
                    `lines.${i}.allocations.${j}.qty`,
                    {
                      action: canFillRemaining ? (
                        <button
                          type="button"
                          className={btnQuick}
                          onClick={() => {
                            const filled = rowQty + (statusInfo.remainingMilliunits || 0);
                            if (filled > 0) {
                              changeLine(i, {
                                allocations: l.allocations.map((x, k) =>
                                  k === j ? { ...x, qty: formatMilliunits(filled) } : x
                                ),
                              });
                            }
                          }}
                        >
                          Fill remaining
                        </button>
                      ) : undefined,
                    }
                  )}
                  <button
                    type="button"
                    aria-label="Remove date row"
                    className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700"
                    onClick={() =>
                      changeLine(i, {
                        allocations: l.allocations.filter((_, k) => k !== j),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4 sm:mr-0 mr-1" />
                    <span className="sm:hidden">Remove</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          disabled={l.allocations.length >= 31}
          onClick={() =>
            changeLine(i, {
              allocations: [...l.allocations, { date: defaultDate, qty: '' }],
            })
          }
        >
          <Plus className="h-3.5 w-3.5" />
          {l.allocations.length === 0 ? 'Enter date manually' : 'Split to another date (midnight delivery)'}
        </button>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 text-[#172B4D]">
      {/* Page Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#17365D]">
            Fuel Receipt &amp; Decantation
          </h1>
          <p className="text-sm text-slate-600">
            {activeOutlet?.name || 'Outlet'}
            <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
            <span className="tabular-nums">RO {activeOutlet?.roCode || '—'}</span>
            <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
            Record tanker deliveries in 3 easy steps
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnSecondary}
            disabled={busy || !!draft}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            className={btnSecondary}
            disabled={!visible.length || busy || Boolean(pdfBusyId)}
            onClick={() => void exportPdf(visible, 'ALL')}
          >
            <Download className="h-4 w-4" />
            {pdfBusyId === 'ALL' ? 'Preparing PDF…' : 'Export PDF'}
          </button>
          <button
            type="button"
            className={btnOrange}
            disabled={!loaded || busy || !!draft || !canWrite || noActiveTanks}
            onClick={() => openEditor()}
          >
            <Plus className="h-4 w-4" />
            New receipt
          </button>
        </div>
      </header>

      {/* Clear explanation if New receipt cannot be used */}
      {!draft && loaded && (!canWrite || noActiveTanks) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          {!canWrite
            ? 'You have view-only access to fuel receipts. Ask a manager to add or edit tanker deliveries.'
            : 'No active fuel tanks are configured for this outlet yet. Add a tank in Pump Infrastructure first.'}
        </div>
      )}

      {/* Summary Strip */}
      <section aria-label="Register summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => toggleQuickFilter('PENDING')}
          className={`rounded-xl border p-4 text-left transition-colors ${
            quickFilter === 'PENDING'
              ? 'border-[#17365D] bg-[#17365D]/[0.04]'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Drafts &amp; pending</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#172B4D]">
            {loaded ? metrics.pendingTotal : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loaded ? `${metrics.pendingInd} draft · ${metrics.pendingLegacy} old` : 'Loading…'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => toggleQuickFilter('REVIEWED')}
          className={`rounded-xl border p-4 text-left transition-colors ${
            quickFilter === 'REVIEWED'
              ? 'border-[#17365D] bg-[#17365D]/[0.04]'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Completed</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#172B4D]">
            {loaded ? metrics.reviewed : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Verified &amp; locked</p>
        </button>

        <button
          type="button"
          onClick={() => toggleQuickFilter('ORIGINAL')}
          className={`rounded-xl border p-4 text-left transition-colors ${
            quickFilter === 'ORIGINAL'
              ? 'border-[#17365D] bg-[#17365D]/[0.04]'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Old shift records</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#172B4D]">
            {loaded ? metrics.originalCount : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Tap to filter</p>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total fuel on bills</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#172B4D] truncate">
            {loaded ? formatLitres(metrics.invoiceVolume) : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loaded ? `Across ${metrics.totalCount} receipt${metrics.totalCount === 1 ? '' : 's'}` : 'Loading…'}
          </p>
        </div>
      </section>

      {/* Alerts */}
      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error" className="text-red-700 hover:text-red-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {success && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{success}</span>
          </div>
          <button type="button" onClick={() => setSuccess('')} aria-label="Dismiss notice" className="text-emerald-700 hover:text-emerald-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Read-only Original Receipt View */}
      {originalView && !draft && (
        <section ref={formRef} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-lg font-bold text-[#17365D]">
                Old receipt · Bill {originalView.payload.invoiceNumber}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {originalView.payload.ttNumber} · {legacyStatusLabel(originalView.status)} · {formatReadableDate(originalView.businessDate)} · View only
              </p>
            </div>
            <button type="button" className={btnSecondary} onClick={() => setOriginalView(null)}>
              <X className="h-4 w-4" /> Close
            </button>
          </div>
          <div className="p-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3 text-sm bg-slate-50 rounded-lg p-4">
              <div>
                <p className="text-xs text-slate-500">Arrived</p>
                <p className="font-semibold tabular-nums">{formatReadableIstDateTime(originalView.payload.arrivalAt)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Unloading started</p>
                <p className="font-semibold tabular-nums">{formatReadableIstDateTime(originalView.payload.startAt)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Unloading finished</p>
                <p className="font-semibold tabular-nums">{formatReadableIstDateTime(originalView.payload.endAt)}</p>
              </div>
            </div>
            <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
              {originalView.payload.lines.map((l) => {
                const evidence = originalView.readings.find((r) => r.tankId === l.tankId);
                const tank = originalView.tanks.find((t) => t.id === l.tankId);
                return (
                  <div key={l.tankId} className="py-4 space-y-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <strong className="text-[#172B4D]">
                        Tank {tank?.tankNumber ?? '—'} {tank?.productName ? `· ${tank.productName}` : ''}
                      </strong>
                      <span className="tabular-nums font-semibold text-slate-700">
                        Bill {l.invoiceQty} L
                        {evidence?.measuredReceivedQuantityMilliunits != null && (
                          <> · Received {formatLitres(evidence.measuredReceivedQuantityMilliunits)}</>
                        )}
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3 text-xs text-slate-600 tabular-nums">
                      <div>
                        <span className="font-semibold text-slate-700">Before unloading:</span> {l.preDip || '—'} mm · Water {l.preWater || '—'} mm
                        <div className="text-slate-500">Saved {formatReadableIstDateTime(evidence?.preRecordedAt)}</div>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">After unloading:</span> {l.postDip || '—'} mm · Water {l.postWater || '—'} mm
                        <div className="text-slate-500">Saved {formatReadableIstDateTime(evidence?.postRecordedAt)}</div>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">Quality:</span> Density {l.density || '—'} / bill {l.invoiceDensity || '—'} · {l.temperature || '—'} °C
                        <div className="text-slate-500">{evidence?.qualityStatus || 'Not recorded'}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Guided 3-Step Editor */}
      {draft && (
        <section ref={formRef} className="rounded-xl border border-slate-200 bg-white overflow-hidden scroll-mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-lg font-bold text-[#17365D]">
                {editing ? `Finish bill ${editing.payload.invoiceNumber}` : 'New tanker delivery'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {draft.lines.length} tank{draft.lines.length === 1 ? '' : 's'} · Total on bill:{' '}
                <strong>{formatLitres(allocatedTotal)}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
                onClick={() => setShowAllSections((v) => !v)}
              >
                {showAllSections ? 'Guided 3-step view' : 'Show all in one page'}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label="Close form"
                onClick={() =>
                  setConfirmConfig({
                    title: 'Close without saving?',
                    description: 'Any details you just typed will not be saved.',
                    confirmLabel: 'Discard & close',
                    tone: 'danger',
                    onConfirm: () => {
                      setConfirmConfig(null);
                      setDraft(null);
                      setEditing(null);
                      setValidationMode(null);
                    },
                  })
                }
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {imported && (
            <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
              Previous dip readings were copied automatically. Please check the unloading times and actual litres received before finishing.
            </div>
          )}

          {/* Step Tabs */}
          {!showAllSections && (
            <nav aria-label="Entry steps" className="grid grid-cols-3 border-b border-slate-200 bg-slate-50">
              {(
                [
                  { id: 1 as EditorStep, label: '1. Tanker & times', missing: stepCounts.s1 },
                  { id: 2 as EditorStep, label: '2. Tank & dips', missing: stepCounts.s2 },
                  { id: 3 as EditorStep, label: '3. Date & save', missing: stepCounts.s3 },
                ] as const
              ).map((step) => {
                const active = editorStep === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => goToStep(step.id)}
                    className={`flex min-h-[52px] flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 border-b-2 px-2 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[#C45E15] bg-white text-[#17365D]'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="truncate">{step.label}</span>
                    <span
                      className={`text-[11px] font-medium tabular-nums ${
                        step.missing === 0 ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {step.missing === 0 ? 'Done' : `${step.missing} left`}
                    </span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Validation Summary */}
          {validationIssues.length > 0 && (
            <section role="alert" className="border-b border-red-200 bg-red-50 px-5 py-3.5 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {validationIssues.length} item{validationIssues.length === 1 ? '' : 's'} need attention — tap any line to jump straight to it:
                </span>
              </div>
              <ul className="grid gap-1 sm:grid-cols-2">
                {validationIssues.map((issue, j) => (
                  <li key={`${issue.path}-${j}`}>
                    <button
                      type="button"
                      onClick={() => focusField(issue.path)}
                      className="text-left text-xs text-red-800 underline underline-offset-2 hover:text-red-950"
                    >
                      <strong>{issueLabel(issue.path)}:</strong> {issue.message}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <fieldset disabled={busy} className="p-5 sm:p-6 space-y-8">
            {/* Step 1: Tanker, Bill & Times */}
            {(showAllSections || editorStep === 1) && (
              <div className="space-y-6">
                {showAllSections && (
                  <h3 className="text-base font-bold text-[#17365D] border-b border-slate-200 pb-2">
                    1. Tanker, bill &amp; arrival times
                  </h3>
                )}

                <div className="grid gap-4 sm:grid-cols-3">
                  {receiptField(
                    'Tanker number (TT No.)',
                    <input
                      className={inputCls}
                      placeholder="Example: WB01AB1234"
                      value={draft.ttNumber}
                      onChange={(e) => change({ ttNumber: e.target.value })}
                    />,
                    'ttNumber',
                    { hint: 'Vehicle number printed on the tanker.' }
                  )}
                  {receiptField(
                    'Bill / Invoice number',
                    <input
                      className={inputCls}
                      disabled={imported}
                      placeholder="Example: INV-2026-0412"
                      value={draft.invoiceNumber}
                      onChange={(e) => change({ invoiceNumber: e.target.value })}
                    />,
                    'invoiceNumber',
                    { hint: imported ? 'Locked from original bill' : 'Check top corner of invoice paper.' }
                  )}
                  {receiptField(
                    'Bill date',
                    <input
                      className={`${inputCls} tabular-nums`}
                      type="date"
                      value={draft.invoiceDate}
                      onChange={(e) => change({ invoiceDate: e.target.value })}
                    />,
                    'invoiceDate'
                  )}
                </div>

                <div className="space-y-3 border-t border-slate-100 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-[#172B4D] flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      Tanker arrival &amp; unloading time (IST)
                    </h4>
                    {unloadingDuration && (
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          unloadingDuration.isError ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        Unloading time: {unloadingDuration.label}
                      </span>
                    )}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    {receiptField(
                      'When did tanker arrive?',
                      <input
                        className={`${inputCls} tabular-nums`}
                        type="datetime-local"
                        value={draft.arrivalAt}
                        onChange={(e) => change({ arrivalAt: e.target.value })}
                      />,
                      'arrivalAt',
                      {
                        action: (
                          <button type="button" className={btnQuick} onClick={() => change({ arrivalAt: nowIstDateTime() })}>
                            Now
                          </button>
                        ),
                      }
                    )}
                    {receiptField(
                      'When did unloading start?',
                      <input
                        className={`${inputCls} tabular-nums`}
                        type="datetime-local"
                        value={draft.startAt}
                        onChange={(e) => change({ startAt: e.target.value })}
                      />,
                      'startAt',
                      {
                        action: (
                          <>
                            {draft.arrivalAt && (
                              <button type="button" className={btnQuick} onClick={() => change({ startAt: draft.arrivalAt })}>
                                Same as arrival
                              </button>
                            )}
                            <button type="button" className={btnQuick} onClick={() => change({ startAt: nowIstDateTime() })}>
                              Now
                            </button>
                          </>
                        ),
                      }
                    )}
                    {receiptField(
                      'When did unloading finish?',
                      <input
                        className={`${inputCls} tabular-nums`}
                        type="datetime-local"
                        value={draft.endAt}
                        onChange={(e) => change({ endAt: e.target.value })}
                      />,
                      'endAt',
                      {
                        action: (
                          <button type="button" className={btnQuick} onClick={() => change({ endAt: nowIstDateTime() })}>
                            Now
                          </button>
                        ),
                      }
                    )}
                  </div>
                </div>

                {/* Seal check */}
                <div className="space-y-4 border-t border-slate-100 pt-5">
                  <div id={fieldId('seal')} className="space-y-2 scroll-mt-28">
                    <span className="block text-xs font-semibold text-slate-700">Were all tanker seals OK?</span>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(['UNKNOWN', 'INTACT', 'EXCEPTION'] as const).map((opt) => {
                        const active = draft.seal === opt;
                        const activeCls =
                          opt === 'EXCEPTION'
                            ? 'border-red-700 bg-red-700 text-white'
                            : opt === 'INTACT'
                            ? 'border-emerald-700 bg-emerald-700 text-white'
                            : 'border-[#17365D] bg-[#17365D] text-white';
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => change({ seal: opt })}
                            className={`flex min-h-[54px] flex-col items-start justify-center rounded-lg border px-3.5 py-2 text-left transition-colors ${
                              active
                                ? activeCls
                                : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50'
                            }`}
                          >
                            <span className="text-sm font-bold">{sealLabel(opt)}</span>
                            <span className={`text-xs ${active ? 'text-white/80' : 'text-slate-500'}`}>
                              {sealHint(opt)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {messagesFor('seal').length > 0 && (
                      <p className="text-xs font-medium text-red-700">
                        {messagesFor('seal').map((p) => p.message).join(' ')}
                      </p>
                    )}
                  </div>

                  {receiptField(
                    draft.seal === 'EXCEPTION' ? 'Describe the seal problem (required)' : 'Seal number / notes (optional)',
                    <input
                      className={inputCls}
                      placeholder={draft.seal === 'EXCEPTION' ? 'Write what looked broken or mismatched…' : 'Optional seal numbers'}
                      value={draft.sealNote}
                      onChange={(e) => change({ sealNote: e.target.value })}
                    />,
                    'sealNote'
                  )}
                </div>

                {!showAllSections && stepCounts.s1 === 0 && (
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                    <span className="font-semibold">Step 1 complete! Move to Step 2 to pick the tank and enter dips.</span>
                    <button
                      type="button"
                      onClick={() => goToStep(2)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      Go to Step 2 <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Tanks & Dips */}
            {(showAllSections || editorStep === 2) && (
              <div className="space-y-5">
                {showAllSections && (
                  <h3 className="text-base font-bold text-[#17365D] border-b border-slate-200 pb-2">
                    2. Fuel tank, dip readings &amp; quality
                  </h3>
                )}

                {!showAllSections ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      {draft.lines.map((line, i) => {
                        const tank = allocationTanks.find((t) => t.id === line.tankId);
                        const missing = lineMissingCountForStep2(line);
                        const selected = safeActiveTankIdx === i;
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setActiveTankIdx(i)}
                            className={`min-h-[42px] rounded-lg border px-3.5 py-2 text-left text-xs font-semibold transition-colors ${
                              selected
                                ? 'border-[#17365D] bg-[#17365D] text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span>{tank ? `Tank ${tank.tankNumber} · ${tank.productName}` : `Tank ${i + 1}`}</span>
                            <span
                              className={`ml-2 tabular-nums font-normal ${
                                selected ? 'text-white/80' : missing === 0 ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {missing === 0 ? 'Done' : `${missing} left`}
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        disabled={(imported && !canReview) || draft.lines.length >= 16}
                        onClick={() => {
                          const nextIdx = draft.lines.length;
                          change({ lines: [...draft.lines, emptyIndependentLine()] });
                          setActiveTankIdx(nextIdx);
                        }}
                        className="inline-flex min-h-[42px] items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add another tank
                      </button>
                    </div>

                    {draft.lines[safeActiveTankIdx] &&
                      renderTankDetails(draft.lines[safeActiveTankIdx], safeActiveTankIdx)}

                    {stepCounts.s2 === 0 && (
                      <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                        <span className="font-semibold">All tank readings look ready! Move to Step 3 to pick the delivery date and save.</span>
                        <button
                          type="button"
                          onClick={() => goToStep(3)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                        >
                          Go to Step 3 <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-8">
                    {draft.lines.map((l, i) => renderTankDetails(l, i))}
                    <button
                      type="button"
                      className={btnSecondary}
                      disabled={(imported && !canReview) || draft.lines.length >= 16}
                      onClick={() => change({ lines: [...draft.lines, emptyIndependentLine()] })}
                    >
                      <Plus className="h-4 w-4" /> Add another tank
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Step 3: Delivery Date & Save */}
            {(showAllSections || editorStep === 3) && (
              <div className="space-y-6">
                {showAllSections && (
                  <h3 className="text-base font-bold text-[#17365D] border-b border-slate-200 pb-2">
                    3. Delivery date &amp; finish
                  </h3>
                )}

                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-[#172B4D]">Which day was this fuel unloaded?</h4>
                  <p className="text-xs text-slate-600">
                    For a normal same-day delivery, just click the green button below. If unloading crossed midnight, split the litres between both dates.
                  </p>
                </div>

                <div className="space-y-4">
                  {draft.lines.map((l, i) => renderAllocationSection(l, i))}
                </div>

                <div className="grid gap-4 sm:grid-cols-2 border-t border-slate-100 pt-5">
                  {receiptField(
                    'Any extra notes? (optional)',
                    <textarea
                      rows={3}
                      className={inputCls}
                      placeholder="Write any observations about the delivery…"
                      value={draft.remarks}
                      onChange={(e) => change({ remarks: e.target.value })}
                    />,
                    'remarks'
                  )}

                  {editing && (
                    <div className="space-y-2">
                      {receiptField(
                        'Reason for update (required to save changes)',
                        <textarea
                          rows={3}
                          className={inputCls}
                          placeholder="Tap a quick option below or type briefly…"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />,
                        'reason'
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_REASONS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setReason(preset)}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                              reason === preset
                                ? 'border-[#17365D] bg-[#17365D] text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Simple Pre-Save Summary */}
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2.5 text-xs font-bold text-[#172B4D]">
                    Quick check before saving
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="px-4 py-2 font-semibold">Tank</th>
                          <th className="px-4 py-2 font-semibold text-right">Bill (L)</th>
                          <th className="px-4 py-2 font-semibold text-right">Received / Target (L)</th>
                          <th className="px-4 py-2 font-semibold text-right">Assigned (L)</th>
                          <th className="px-4 py-2 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {draft.lines.map((l, i) => {
                          const alloc = computeLineAllocationStatus(l);
                          const inv = safeMilliunits(l.invoiceQty);
                          return (
                            <tr key={i}>
                              <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{tankTitle(i)}</td>
                              <td className="px-4 py-2.5 text-right font-mono">
                                {inv !== null ? formatMilliunits(inv) : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono">
                                {alloc.targetMilliunits !== null ? formatMilliunits(alloc.targetMilliunits) : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono">
                                {formatMilliunits(alloc.allocatedMilliunits)}
                              </td>
                              <td className={`px-4 py-2.5 font-semibold ${alloc.balanced ? 'text-emerald-700' : 'text-amber-800'}`}>
                                {alloc.balanced ? 'Ready' : 'Click green button above'}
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
          </fieldset>

          {/* Draft minimum checklist */}
          <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-semibold text-slate-600">Minimum to save a draft:</span>
            {draftChecklist.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => focusField(item.path)}
                className={`inline-flex items-center gap-1 font-medium ${
                  item.ok ? 'text-emerald-700' : 'text-slate-500 underline decoration-dotted underline-offset-2 hover:text-[#17365D]'
                }`}
              >
                {item.ok ? <Check className="h-3.5 w-3.5" /> : <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />}
                {item.label}
              </button>
            ))}
          </div>

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5">
            <div className="flex items-center gap-2">
              {!showAllSections && editorStep > 1 && (
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={busy}
                  onClick={() => goToStep((editorStep - 1) as EditorStep)}
                >
                  <ArrowLeft className="h-4 w-4" /> Previous
                </button>
              )}
              {!showAllSections && editorStep < 3 && (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busy}
                  onClick={() => goToStep((editorStep + 1) as EditorStep)}
                >
                  Next step <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={btnSecondary}
                disabled={busy}
                onClick={() =>
                  setConfirmConfig({
                    title: 'Close without saving?',
                    description: 'Any details you just typed will not be saved.',
                    confirmLabel: 'Discard & close',
                    tone: 'danger',
                    onConfirm: () => {
                      setConfirmConfig(null);
                      setDraft(null);
                      setEditing(null);
                      setValidationMode(null);
                    },
                  })
                }
              >
                Cancel
              </button>
              <button
                type="button"
                className={btnSecondary}
                disabled={busy}
                onClick={() => requestSave(false)}
              >
                {busy ? 'Saving…' : 'Save draft'}
              </button>
              {canReview && (
                <button
                  type="button"
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                  disabled={busy}
                  onClick={() => requestSave(true)}
                >
                  <CheckCircle2 className="h-4 w-4" /> Save &amp; complete
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Register & Filters */}
      <section ref={listRef} className="rounded-xl border border-slate-200 bg-white overflow-hidden scroll-mt-6">
        <div className="space-y-4 border-b border-slate-200 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit" role="tablist" aria-label="Filter receipts by status">
              {(
                [
                  { id: 'ALL' as QuickFilter, label: 'All' },
                  { id: 'PENDING' as QuickFilter, label: `Drafts${loaded ? ` (${metrics.pendingTotal})` : ''}` },
                  { id: 'REVIEWED' as QuickFilter, label: `Completed${loaded ? ` (${metrics.reviewed})` : ''}` },
                  { id: 'ORIGINAL' as QuickFilter, label: `Old records${loaded ? ` (${metrics.originalCount})` : ''}` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={quickFilter === tab.id}
                  onClick={() => {
                    setQuickFilter(tab.id);
                    setSpecificStatus('ALL');
                  }}
                  className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    quickFilter === tab.id
                      ? 'bg-white text-[#17365D] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-1 lg:max-w-md">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Search tanker or bill number…"
                  aria-label="Search tanker or bill number"
                  className={`${inputCls} pl-9 ${filter ? 'pr-8' : ''}`}
                />
                {filter && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setFilter('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowMoreFilters((v) => !v)}
                className={btnSecondary}
                aria-expanded={showMoreFilters}
              >
                <Filter className="h-4 w-4" />
                Dates
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showMoreFilters ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>

          {showMoreFilters && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500 mr-1 flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" /> Quick range:
                </span>
                <button type="button" className={btnQuick} disabled={!!draft || busy} onClick={() => applyDatePreset('30d')}>
                  Last 30 days
                </button>
                <button type="button" className={btnQuick} disabled={!!draft || busy} onClick={() => applyDatePreset('90d')}>
                  Last 90 days
                </button>
                <button type="button" className={btnQuick} disabled={!!draft || busy} onClick={() => applyDatePreset('month')}>
                  This month
                </button>
                <button type="button" className={btnQuick} disabled={!!draft || busy} onClick={() => applyDatePreset('dec1')}>
                  From Dec 1
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs font-semibold text-slate-700">
                  <span>From date</span>
                  <input
                    className={`${inputCls} tabular-nums`}
                    type="date"
                    value={from}
                    onChange={(e) => {
                      if (!draft) setFrom(e.target.value);
                    }}
                    disabled={!!draft || busy}
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-slate-700">
                  <span>To date</span>
                  <input
                    className={`${inputCls} tabular-nums`}
                    type="date"
                    value={to}
                    onChange={(e) => {
                      if (!draft) setTo(e.target.value);
                    }}
                    disabled={!!draft || busy}
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-slate-700">
                  <span>Status</span>
                  <select
                    className={inputCls}
                    value={specificStatus}
                    onChange={(e) => setSpecificStatus(e.target.value)}
                  >
                    <option value="ALL">Any status</option>
                    <option value="DRAFT">Draft / Pending</option>
                    <option value="REVIEWED">Completed</option>
                    <option value="ARRIVED">Arrived (old)</option>
                    <option value="VERIFIED">Verified (old)</option>
                    <option value="DECANTED">Decanted (old)</option>
                    <option value="COMPLETED">Completed (old)</option>
                    <option value="CANCELLED">Cancelled (old)</option>
                  </select>
                </label>
              </div>
              <p className="text-xs text-slate-500">
                Unfinished drafts always stay visible. Showing {formatReadableDate(from)} to {formatReadableDate(to)}.
              </p>
            </div>
          )}
        </div>

        {/* Loading State */}
        {busy && !loaded && (
          <div className="divide-y divide-slate-100 p-5 space-y-3" aria-busy="true" aria-label="Loading receipts">
            {[1, 2, 3].map((k) => (
              <div key={k} className="py-3 first:pt-0 space-y-2 animate-pulse">
                <div className="h-4 w-56 rounded bg-slate-200" />
                <div className="h-3 w-80 max-w-full rounded bg-slate-100" />
                <div className="h-3 w-48 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        )}

        {/* Unavailable Legacy Warning */}
        {loaded && !Array.isArray(loaded.legacyReceipts) && (
          <div role="alert" className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
            Old shift receipts list is temporarily unavailable. Do not re-enter existing bills.
          </div>
        )}

        {/* Empty State */}
        {loaded && !busy && visible.length === 0 && legacyVisible.length === 0 && (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center space-y-3">
            <FileText className="h-8 w-8 text-slate-300" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800">No receipts found</p>
              <p className="text-xs text-slate-500 max-w-sm">
                {filter || quickFilter !== 'ALL' || specificStatus !== 'ALL'
                  ? 'Clear your search or switch status filter to see more receipts.'
                  : `No tanker deliveries recorded from ${formatReadableDate(from)} to ${formatReadableDate(to)}.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {(filter || quickFilter !== 'ALL' || specificStatus !== 'ALL') && (
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => {
                    setFilter('');
                    setQuickFilter('ALL');
                    setSpecificStatus('ALL');
                  }}
                >
                  Clear filters
                </button>
              )}
              {canWrite && !draft && !noActiveTanks && (
                <button type="button" className={btnOrange} onClick={() => openEditor()}>
                  <Plus className="h-4 w-4" /> Add first receipt
                </button>
              )}
            </div>
          </div>
        )}

        {/* Receipt List */}
        {(visible.length > 0 || legacyVisible.length > 0) && (
          <div className="divide-y divide-slate-200">
            {visible.map((r) => {
              const statusMeta = independentStatusMeta(r);
              const invTotal = recordTotalInvoiceMilliunits(r);
              const recTotal = recordTotalReceivedMilliunits(r);
              const statusColor =
                statusMeta.tone === 'emerald'
                  ? 'text-emerald-700'
                  : statusMeta.tone === 'blue'
                  ? 'text-[#17365D]'
                  : 'text-amber-800';
              return (
                <article
                  key={r.id}
                  className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <h3 className="text-sm font-bold text-[#172B4D]">
                        {r.payload.ttNumber}
                        <span className="mx-1.5 font-normal text-slate-300">·</span>
                        Bill {r.payload.invoiceNumber}
                      </h3>
                      <span className={`text-xs font-semibold ${statusColor}`}>
                        {r.status === 'DRAFT' ? 'Draft (not finished)' : statusMeta.label}
                      </span>
                    </div>

                    <p className="text-xs text-slate-500 tabular-nums">
                      Arrived {formatReadableIstDateTime(r.payload.arrivalAt)}
                      <span className="mx-1.5 text-slate-300">·</span>
                      {r.payload.lines.length} tank{r.payload.lines.length === 1 ? '' : 's'}
                      <span className="mx-1.5 text-slate-300">·</span>
                      Bill {formatLitres(invTotal)}
                      {recTotal !== null && (
                        <>
                          <span className="mx-1.5 text-slate-300">·</span>
                          Received {formatLitres(recTotal)}
                        </>
                      )}
                    </p>

                    <p className="text-xs text-slate-700 tabular-nums">
                      {r.payload.lines
                        .map((l) => {
                          const t = r.tanks.find((x) => x.id === l.tankId);
                          return `Tank ${t?.tankNumber ?? '—'}${t?.productName ? ` ${t.productName}` : ''}: ${l.invoiceQty || '0'} L${l.receivedQty ? ` (got ${l.receivedQty} L)` : ''}`;
                        })
                        .join('  ·  ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {r.status === 'DRAFT' && canWrite && (
                      <button
                        type="button"
                        className={btnPrimary}
                        disabled={busy || !!draft}
                        onClick={() => openEditor(r)}
                      >
                        Open &amp; finish
                      </button>
                    )}
                    <button
                      type="button"
                      className={btnSecondary}
                      disabled={Boolean(pdfBusyId)}
                      onClick={() => void exportPdf([r], r.id)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {pdfBusyId === r.id ? 'Preparing…' : 'PDF'}
                    </button>
                    {isGlobalAdmin && r.status === 'REVIEWED' && (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy || !!draft}
                        onClick={() => requestAdminReceiptAction(r, 'REOPEN')}
                      >
                        Open for edit
                      </button>
                    )}
                    {isGlobalAdmin && (
                      <button
                        type="button"
                        className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                        disabled={busy || !!draft}
                        onClick={() => requestAdminReceiptAction(r, 'ARCHIVE')}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </article>
              );
            })}

            {legacyVisible.map((r) => {
              const tone = legacyStatusTone(r.status);
              const colorCls =
                tone === 'emerald'
                  ? 'text-emerald-700'
                  : tone === 'red'
                  ? 'text-red-700'
                  : 'text-amber-800';
              const actionText =
                r.status === 'COMPLETED' || r.status === 'CANCELLED' || !canWrite
                  ? 'View details'
                  : r.businessDate >= INDEPENDENT_RECEIPT_CUTOVER
                  ? 'Open & finish'
                  : 'Continue old entry';
              return (
                <article
                  key={`legacy-${r.id}`}
                  className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <h3 className="text-sm font-bold text-[#172B4D]">
                        {r.ttNumber}
                        <span className="mx-1.5 font-normal text-slate-300">·</span>
                        Bill {r.invoiceNumber}
                      </h3>
                      <span className={`text-xs font-semibold ${colorCls}`}>
                        {legacyStatusLabel(r.status)}
                      </span>
                      <span className="text-xs text-slate-500">Old record</span>
                    </div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Date {formatReadableDate(r.businessDate)}
                      <span className="mx-1.5 text-slate-300">·</span>
                      Arrived {formatReadableIstDateTime(r.arrivalAt)}
                    </p>
                    <p className="text-xs text-slate-700 tabular-nums">
                      {r.tankCount} tank{r.tankCount === 1 ? '' : 's'} · Bill {formatLitres(r.invoiceQuantityMilliunits)}
                      {r.measuredReceivedQuantityMilliunits !== null &&
                        ` · Got ${formatLitres(r.measuredReceivedQuantityMilliunits)}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      className={btnSecondary}
                      disabled={busy || !!draft}
                      onClick={() => openLegacy(r)}
                    >
                      {actionText}
                    </button>
                    {isGlobalAdmin && (
                      <>
                        <button
                          type="button"
                          className={btnSecondary}
                          disabled={busy || !!draft}
                          onClick={() => requestAdminLegacyAction(r, 'REOPEN')}
                        >
                          Open for edit
                        </button>
                        <button
                          type="button"
                          className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                          disabled={busy || !!draft}
                          onClick={() => requestAdminLegacyAction(r, 'ARCHIVE')}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Daily Fuel Movement Preview */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#17365D]">Daily fuel check</h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Check total completed tanker fuel received on any date and compare it with that day&apos;s DSR report.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              <span>Date</span>
              <input
                className={`${inputCls} tabular-nums`}
                type="date"
                value={movementDate}
                onChange={(e) => {
                  setMovementDate(e.target.value);
                  setMovement(null);
                  setMovementError('');
                }}
              />
            </label>
            {hasPermission(PERMISSIONS.REPORTS_READ) && hasPermission(PERMISSIONS.SHIFTS_READ) && (
              <button
                type="button"
                className={btnSecondary}
                disabled={!loaded || busy || movementLoading}
                onClick={() => void loadMovement()}
              >
                {movementLoading ? 'Checking…' : 'Compare with DSR'}
              </button>
            )}
          </div>
        </div>

        {loaded && movementDate >= from && movementDate <= to ? (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Fuel</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Completed deliveries</th>
                  {movement && (
                    <>
                      <th className="px-4 py-2.5 font-semibold text-right">DSR received</th>
                      <th className="px-4 py-2.5 font-semibold text-right">DSR sold</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {(() => {
                  const dsrProducts = movement?.byProduct.filter((v) => v.unit === 'LITRE') || [];
                  const names = new Set<string>([
                    ...[...incoming.values()].map((v) => v.name),
                    ...dsrProducts.map((v) => v.productName),
                  ]);
                  if (names.size === 0) {
                    return (
                      <tr>
                        <td colSpan={movement ? 4 : 2} className="px-4 py-4 text-xs text-slate-500">
                          No completed deliveries on {formatReadableDate(movementDate)}.
                        </td>
                      </tr>
                    );
                  }
                  return [...names].map((name) => {
                    const inc = [...incoming.values()].find((v) => v.name === name);
                    const dsr = dsrProducts.find((v) => v.productName === name);
                    return (
                      <tr key={name}>
                        <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{name}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {inc ? formatLitres(inc.qty) : '0.000 L'}
                        </td>
                        {movement && (
                          <>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {!dsr || dsr.status === 'NO_ENTRY' ? 'Not recorded' : formatLitres(dsr.receiptsMilliunits)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {!dsr || !dsr.nozzleReadings.length ? 'Not recorded' : formatLitres(dsr.netSalesMilliunits)}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Open the Dates filter above to load a range that includes {formatReadableDate(movementDate)}.
          </p>
        )}

        {movementError && (
          <p role="alert" className="text-xs font-medium text-red-700">
            {movementError}
          </p>
        )}
        {movement && movement.businessDate === movementDate && (
          <p className="text-xs text-slate-600">
            <strong>DSR ({formatReadableDate(movement.businessDate)}):</strong>{' '}
            {movement.dayEntryStatus} ·{' '}
            {movement.dailyStockReconciliation?.status === 'CALCULATED'
              ? 'Measured receipts included in DSR.'
              : movement.dailyStockReconciliation?.status === 'PENDING'
              ? movement.dailyStockReconciliation.reason
              : 'Not calculated from independent receipts.'}
          </p>
        )}
      </section>

      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={busy}
        onClose={() => {
          if (!busy) setConfirmConfig(null);
        }}
      />
    </div>
  );
};

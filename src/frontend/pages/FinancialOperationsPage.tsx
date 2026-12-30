import React, { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  OperationalShift,
  ProductPrice,
  CreditParty,
  ShiftCollection,
  CashHandover,
  BankDeposit,
  ShiftFinancialSummary,
  Product,
  OutletProduct,
  CollectionType,
} from '../../shared/types';
import {
  Banknote,
  ArrowLeft,
  Scale,
  Tag,
  Users,
  Clock,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  Wallet,
  Landmark,
  AlertTriangle,
  TrendingUp,
  Lock,
  Trash2,
  CheckCircle,
  XCircle,
  CalendarCheck,
  X,
} from 'lucide-react';
import { formatPaiseToMoney } from '../../shared/financialUtils';
import { PERMISSIONS } from '../../shared/constants';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { resolveWorkbenchShift, toWorkbenchSelection, dedupeById } from '../utils/shiftWorkbench';
import { getLocalDateInputValue } from '../../shared/utils/dateUtils';
import { consumeWorkspaceSection } from '../components/layout/workspaceTaskCatalog';
import './financialReportsModern.css';
import './dailyOperationsModern.css';
import './financeCommandCentre.css';
import { financeStages, financeStageDetails, financeSalesProvisional, type FinanceStage } from '../utils/financeWorkflow';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';

const COLLECTION_TYPES: { value: CollectionType; label: string; short: string }[] = [
  { value: 'CASH', label: 'Physical Cash', short: 'Cash' },
  { value: 'UPI', label: 'UPI / QR Code', short: 'UPI' },
  { value: 'POS_CARD', label: 'POS Card Swipe', short: 'Card' },
  { value: 'FLEET_CARD', label: 'Fleet Card', short: 'Fleet' },
  { value: 'CREDIT_SALE', label: 'Credit Sale (Customer)', short: 'Credit' },
  { value: 'DIRECT_BANK_DROP', label: 'Direct Bank Drop', short: 'Bank Drop' },
];

const STAGE_FRIENDLY_LABELS: Record<FinanceStage, string> = {
  sales: 'Sales',
  collections: 'Collections',
  handovers: 'Cash Handover',
  deposits: 'Bank Deposits',
  reconciliation: 'Balance Check',
};

function formatShiftOption(s: OperationalShift): string {
  const status =
    s.deferredFinancialStatus === 'PENDING'
      ? 'Finance pending'
      : s.overallClosureStatus === 'PENDING'
      ? 'Final close pending'
      : s.overallClosureStatus === 'REVIEW_REQUIRED'
      ? 'Needs review'
      : s.status === 'OPEN'
      ? 'Open'
      : s.status === 'CLOSED'
      ? 'Closed'
      : 'Locked';
  return `${s.businessDate} · ${s.shiftTemplateName || s.shiftTemplateCode || s.shiftTemplateId} (${status})`;
}

function formatCollectionTypeLabel(type: CollectionType): string {
  return COLLECTION_TYPES.find((t) => t.value === type)?.short || type.replaceAll('_', ' ');
}

function formatBalanceText(variancePaise: number, varianceStr: string, provisional: boolean): { title: string; tone: 'ok' | 'short' | 'excess' | 'pending' } {
  if (provisional) return { title: `₹ ${varianceStr} (provisional)`, tone: 'pending' };
  if (variancePaise === 0) return { title: 'Balanced (₹ 0.00)', tone: 'ok' };
  const abs = formatPaiseToMoney(Math.abs(variancePaise));
  return variancePaise > 0
    ? { title: `Short ₹ ${abs}`, tone: 'short' }
    : { title: `Excess ₹ ${abs}`, tone: 'excess' };
}

const inputCls =
  'block w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D] tabular-nums placeholder:text-slate-400 focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15 disabled:bg-slate-100 disabled:text-slate-500';

export const FinancialOperationsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const { activeOutletId, accessibleOutlets: outlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;
  const { selection, remember, navigate } = useShiftWorkbench();
  const initialSelection = useRef(selection);
  const mounted = useRef(true);
  const selectedRef = useRef('');
  const requestRef = useRef(0);

  const [shiftListLoading, setShiftListLoading] = useState(true);
  const [shiftListError, setShiftListError] = useState('');
  const [shiftListRevision, setShiftListRevision] = useState(0);
  const [shiftsList, setShiftsList] = useState<OperationalShift[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const [selectedShift, setSelectedShift] = useState<OperationalShift | null>(null);

  const [activeTab, setActiveTab] = useState<FinanceStage | 'credit-parties' | 'prices'>('collections');
  useEffect(() => {
    const allowed = ['sales', 'collections', 'handovers', 'deposits', 'reconciliation', 'credit-parties', 'prices'] as const;
    const pick = (section: string | null) => {
      if (!section || !allowed.includes(section as (typeof allowed)[number])) return;
      if (section === 'collections' && !hasPermission(PERMISSIONS.COLLECTIONS_READ)) return;
      if (section === 'handovers' && !hasPermission(PERMISSIONS.CASH_HANDOVER_READ)) return;
      if (section === 'deposits' && !hasPermission(PERMISSIONS.BANK_DEPOSITS_READ)) return;
      if (section === 'credit-parties' && !hasPermission(PERMISSIONS.CREDIT_PARTIES_READ)) return;
      if (section === 'prices' && !hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)) return;
      setActiveTab(section as typeof activeTab);
    };
    pick(consumeWorkspaceSection('financials', allowed));
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ tab: string; section: string }>).detail;
      if (detail?.tab === 'financials') pick(detail.section);
    };
    window.addEventListener('iocl:workspace-task', handle);
    return () => window.removeEventListener('iocl:workspace-task', handle);
  }, [hasPermission]);

  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<ProductPrice[]>([]);
  const [creditParties, setCreditParties] = useState<CreditParty[]>([]);
  const [collections, setCollections] = useState<ShiftCollection[]>([]);
  const [handovers, setHandovers] = useState<CashHandover[]>([]);
  const [deposits, setDeposits] = useState<BankDeposit[]>([]);
  const [summary, setSummary] = useState<ShiftFinancialSummary | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadedSections, setLoadedSections] = useState({
    collections: false,
    handovers: false,
    deposits: false,
    prices: false,
    parties: false,
  });

  // Form states for friendly quick-fill
  const [collectionType, setCollectionType] = useState<CollectionType>('CASH');
  const [collectionAmount, setCollectionAmount] = useState('');
  const [handoverAmount, setHandoverAmount] = useState('');
  const [depositAmount, setDepositAmount] = useState('');

  const [savingAction, setSavingAction] = useState(false);
  const actionLock = useRef(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);

  // Modals
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [showEditPriceModal, setShowEditPriceModal] = useState(false);
  const [editingPrice, setEditingPrice] = useState<ProductPrice | null>(null);
  const [showPartyModal, setShowPartyModal] = useState(false);
  const [showCollectionModal, setShowCollectionModal] = useState(false);
  const [showHandoverModal, setShowHandoverModal] = useState(false);
  const [showDepositModal, setShowDepositModal] = useState(false);
  const [varianceReason, setVarianceReason] = useState('');
  const [financeConfirmed, setFinanceConfirmed] = useState(false);

  const canEnterFinance =
    selectedShift?.status === 'OPEN' ||
    (selectedShift?.status === 'CLOSED' && selectedShift.deferredFinancialStatus === 'PENDING');
  const financeDeferred =
    selectedShift?.status === 'CLOSED' && selectedShift.deferredFinancialStatus === 'PENDING';

  // Auto-dismiss success toast
  useEffect(() => {
    if (!actionSuccess) return;
    const t = setTimeout(() => setActionSuccess(null), 4500);
    return () => clearTimeout(t);
  }, [actionSuccess]);

  // Escape key closes open entry modals
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || actionLock.current) return;
      if (showCollectionModal) setShowCollectionModal(false);
      else if (showHandoverModal) setShowHandoverModal(false);
      else if (showDepositModal) setShowDepositModal(false);
      else if (showPartyModal) setShowPartyModal(false);
      else if (showPriceModal) setShowPriceModal(false);
      else if (showEditPriceModal) {
        setShowEditPriceModal(false);
        setEditingPrice(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCollectionModal, showHandoverModal, showDepositModal, showPartyModal, showPriceModal, showEditPriceModal]);

  const chooseShift = (shift: OperationalShift | null) => {
    if (shift && shift.outletId !== selectedOutletId) return;
    const id = shift?.id || '';
    if (selectedRef.current !== id) {
      selectedRef.current = id;
      requestRef.current++;
      setSelectedShift(null);
      setCollections([]);
      setHandovers([]);
      setDeposits([]);
      setSummary(null);
      setLoadedSections((prev) => ({ ...prev, collections: false, handovers: false, deposits: false }));
      setShowCollectionModal(false);
      setShowHandoverModal(false);
      setShowDepositModal(false);
      setFinanceConfirmed(false);
      setVarianceReason('');
      setActionError(null);
      setActionSuccess(null);
    }
    setSelectedShiftId(id);
    if (shift) {
      initialSelection.current = toWorkbenchSelection(shift);
      remember(toWorkbenchSelection(shift));
    }
  };

  // Resolve exact remembered shift only against this outlet's authorized shift list.
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const loadShifts = async () => {
      setShiftListLoading(true);
      setShiftListError('');
      try {
        const rememberedId =
          selectedRef.current ||
          (initialSelection.current?.outletId === selectedOutletId ? initialSelection.current.shiftId : null);
        const res = await apiFetch<OperationalShift[]>(
          `/api/v1/outlets/${selectedOutletId}/shifts${rememberedId ? '?includeShiftId=' + encodeURIComponent(rememberedId) : ''}`,
          { cache: 'no-store' },
        );
        if (cancelled) return;
        if (!res.success || !res.data) {
          setShiftsList([]);
          chooseShift(null);
          setShiftListError(res.error?.message || 'Could not load shifts for this pump.');
          return;
        }
        const available = dedupeById(
          res.data.filter((s) => s.outletId === selectedOutletId),
          (s) => s.id,
        );
        setShiftsList(available);
        const currentChoice = selectedRef.current
          ? available.find((s) => s.id === selectedRef.current) || null
          : resolveWorkbenchShift(available, selectedOutletId, initialSelection.current, 'latest');
        if (!currentChoice && initialSelection.current?.shiftId) {
          setShiftListError('That shift was not found for this pump. Please pick a shift from the list.');
        }
        chooseShift(currentChoice);
        if (currentChoice) initialSelection.current = toWorkbenchSelection(currentChoice);
      } finally {
        if (!cancelled) setShiftListLoading(false);
      }
    };
    if (selectedOutletId) loadShifts();
    return () => {
      cancelled = true;
      mounted.current = false;
      requestRef.current++;
    };
  }, [selectedOutletId, shiftListRevision]);

  const refreshData = async () => {
    if (!selectedOutletId || !mounted.current || selectedRef.current !== selectedShiftId) return;
    const request = ++requestRef.current;
    const current = () => mounted.current && request === requestRef.current && selectedRef.current===selectedShiftId;
    setLoadingData(true);
    setFinanceConfirmed(false);
    setActionError(null);

    const promises: Promise<any>[] = [
      apiFetch<ProductPrice[]>(`/api/v1/outlets/${selectedOutletId}/product-prices`),
      apiFetch<CreditParty[]>(`/api/v1/outlets/${selectedOutletId}/credit-parties`),
      apiFetch<OutletProduct[]>(`/api/v1/outlets/${selectedOutletId}/products`),
    ];
    if (selectedShiftId) {
      promises.push(apiFetch<OperationalShift>(`/api/v1/shifts/${selectedShiftId}`, { cache: 'no-store' }));
      promises.push(apiFetch<ShiftCollection[]>(`/api/v1/shifts/${selectedShiftId}/collections`));
      promises.push(apiFetch<CashHandover[]>(`/api/v1/shifts/${selectedShiftId}/cash-handovers`));
      promises.push(apiFetch<BankDeposit[]>(`/api/v1/shifts/${selectedShiftId}/bank-deposits`));
      promises.push(apiFetch<ShiftFinancialSummary>(`/api/v1/shifts/${selectedShiftId}/financial-summary`));
    }
    try {
      const results = await Promise.all(promises);
      if (!current()) return;
      setLoadedSections({
        prices: !!results[0].success,
        parties: !!results[1].success,
        collections: false,
        handovers: false,
        deposits: false,
      });
      setPrices(results[0].success && results[0].data ? results[0].data : []);
      setCreditParties(results[1].success && results[1].data ? results[1].data : []);
      const mapped: OutletProduct[] = results[2].success && results[2].data ? results[2].data : [];
      setProducts(
        mapped
          .filter((op) => op.status === 'ACTIVE' && op.product && op.product.status === 'ACTIVE')
          .map((op) => op.product)
          .filter((p): p is Product =>
            Boolean(p && ((p.unit === 'LITRE' && p.category !== 'CNG') || (p.category === 'CNG' && p.unit === 'KG'))),
          ),
      );
      if (selectedShiftId) {
        const verified =
          results[3]?.success &&
          results[3].data?.id === selectedShiftId &&
          results[3].data?.outletId === selectedOutletId &&
          shiftsList.some((s) => s.id === selectedShiftId && s.businessDate === results[3].data.businessDate);
        if (!verified) {
          setSelectedShift(null);
          setCollections([]);
          setHandovers([]);
          setDeposits([]);
          setSummary(null);
          setActionError('Could not verify this shift. Click Refresh before entering or editing amounts.');
          return;
        }
        const shift = results[3].data as OperationalShift;
        setSelectedShift(shift);
        setShiftsList((prev) => prev.map((s) => (s.id === shift.id ? shift : s)));
        setCollections(results[4].success && results[4].data ? results[4].data : []);
        setHandovers(results[5].success && results[5].data ? results[5].data : []);
        setDeposits(results[6].success && results[6].data ? results[6].data : []);
        const verifiedSummary =
          results[7].success &&
          results[7].data?.operationalShiftId === selectedShiftId &&
          results[7].data?.outletId === selectedOutletId
            ? results[7].data
            : null;
        setSummary(verifiedSummary);
        setLoadedSections((prev) => ({
          ...prev,
          collections: !!results[4].success,
          handovers: !!results[5].success,
          deposits: !!results[6].success,
        }));
        if (
          !verifiedSummary ||
          (hasPermission(PERMISSIONS.COLLECTIONS_READ) && !results[4].success) ||
          (hasPermission(PERMISSIONS.CASH_HANDOVER_READ) && !results[5].success) ||
          (hasPermission(PERMISSIONS.BANK_DEPOSITS_READ) && !results[6].success)
        ) {
          setActionError('Some amounts could not be loaded. Click Refresh to retry.');
        }
      }
    } catch {
      if (current()) {
        setSelectedShift(null);
        setCollections([]);
        setHandovers([]);
        setDeposits([]);
        setSummary(null);
        setLoadedSections({ collections: false, handovers: false, deposits: false, prices: false, parties: false });
        setActionError('Could not load finance records. Click Refresh and try again.');
      }
    } finally {
      if (current()) setLoadingData(false);
    }
  };

  useEffect(() => {
    refreshData();
  }, [selectedOutletId, selectedShiftId]);

  const handleUpdatePrice = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingPrice || !hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE)) return;
    const formData = new FormData(e.currentTarget);
    const res = await apiFetch(`/api/v1/product-prices/${editingPrice.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        productId: editingPrice.productId,
        pricePaisePerUnit: formData.get('price'),
        effectiveFrom: formData.get('effectiveFrom'),
        effectiveTo: formData.get('effectiveTo') || null,
      }),
    });
    if (res.success) {
      setActionSuccess('Fuel rate updated.');
      setShowEditPriceModal(false);
      setEditingPrice(null);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Could not update rate.');
    }
  };

  const withFinancialAction = async (operation: () => Promise<void>) => {
    if (
      actionLock.current ||
      loadingData ||
      !mounted.current ||
      !selectedShift ||
      selectedShift.id !== selectedRef.current ||
      selectedShift.outletId !== selectedOutletId
    ) {
      return;
    }
    actionLock.current=true;
    setSavingAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await operation();
    } catch {
      if (mounted.current) setActionError('Action failed. Please refresh before trying again.');
    } finally {
      actionLock.current = false;
      if (mounted.current) setSavingAction(false);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data = {
      collectionType: formData.get('collectionType'),
      amount: formData.get('amount'),
      creditPartyId: formData.get('creditPartyId') || null,
      provider: formData.get('provider') || null,
      referenceNumber: formData.get('referenceNumber') || null,
      collectedAt: new Date().toISOString(),
      notes: formData.get('notes') || null,
    };

    if (!canEnterFinance || !hasPermission(PERMISSIONS.COLLECTIONS_WRITE)) return;
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/collections`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (res.success) {
        setActionSuccess('Collection added.');
        setShowCollectionModal(false);
        setCollectionAmount('');
        await refreshData();
      } else {
        setActionError(res.error?.message || 'Could not save collection.');
      }
    });
  };

  const handleCreateHandover = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data = {
      amount: formData.get('amount'),
      handedOverAt: new Date().toISOString(),
      notes: formData.get('notes') || null,
    };

    if (!canEnterFinance || !hasPermission(PERMISSIONS.CASH_HANDOVER_WRITE)) return;
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/cash-handovers`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (res.success) {
        setActionSuccess('Cash handover recorded.');
        setShowHandoverModal(false);
        setHandoverAmount('');
        await refreshData();
      } else {
        setActionError(res.error?.message || 'Could not save cash handover.');
      }
    });
  };

  const handleCreateDeposit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data = {
      depositChannel: formData.get('depositChannel'),
      amount: formData.get('amount'),
      depositDate: formData.get('depositDate'),
      referenceNumber: formData.get('referenceNumber') || null,
      documentId: formData.get('documentId') || null,
    };

    if (!hasPermission(PERMISSIONS.BANK_DEPOSITS_WRITE)) return;
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/bank-deposits`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (res.success) {
        setActionSuccess('Bank deposit added.');
        setShowDepositModal(false);
        setDepositAmount('');
        await refreshData();
      } else {
        setActionError(res.error?.message || 'Could not save bank deposit.');
      }
    });
  };

  const handleAcknowledgeHandover = async (id: string, status: 'ACKNOWLEDGED' | 'DISPUTED') => {
    if (!hasPermission(PERMISSIONS.CASH_HANDOVER_ACKNOWLEDGE) || !handovers.some((h) => h.id === id && h.status === 'PENDING')) {
      return;
    }
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/cash-handovers/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (res.success) {
        setActionSuccess(status === 'ACKNOWLEDGED' ? 'Cash handover accepted.' : 'Cash handover marked as mismatch.');
        await refreshData();
      } else {
        setActionError(res.error?.message || 'Could not update handover status.');
      }
    });
  };

  const handleVerifyDeposit = async (id: string, status: 'VERIFIED' | 'REJECTED', reason?: string) => {
    if (!hasPermission(PERMISSIONS.BANK_DEPOSITS_VERIFY) || !deposits.some((d) => d.id === id && d.status === 'SUBMITTED')) {
      return;
    }
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/bank-deposits/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, rejectionReason: reason }),
      });
      if (res.success) {
        setConfirmConfig(null);
        setActionSuccess(status === 'VERIFIED' ? 'Bank deposit verified.' : 'Bank deposit rejected.');
        await refreshData();
      } else {
        setConfirmConfig(null);
        setActionError(res.error?.message || 'Could not update deposit status.');
      }
    });
  };

  const requestDeleteCollection = (c: ShiftCollection) => {
    if (!canEnterFinance || !hasPermission(PERMISSIONS.COLLECTIONS_WRITE)) return;
    setConfirmConfig({
      title: 'Delete this collection?',
      description: `Remove ${formatCollectionTypeLabel(c.collectionType)} entry of ₹ ${c.amountStr} from this shift?`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        await withFinancialAction(async () => {
          const res = await apiFetch(`/api/v1/collections/${c.id}`, { method: 'DELETE' });
          setConfirmConfig(null);
          if (res.success) {
            setActionSuccess('Collection deleted.');
            await refreshData();
          } else {
            setActionError(res.error?.message || 'Could not delete collection.');
          }
        });
      },
    });
  };

  const requestRejectDeposit = (d: BankDeposit) => {
    setConfirmConfig({
      title: 'Reject this bank deposit?',
      description: `Enter a short reason why the deposit of ₹ ${d.amountStr} (${d.depositDate}) is being rejected.`,
      confirmLabel: 'Reject Deposit',
      tone: 'danger',
      requireReason: true,
      reasonLabel: 'Reason for rejection',
      reasonPlaceholder: 'e.g. Slip amount does not match bank statement',
      minReasonLength: 3,
      onConfirm: async (reason) => {
        await handleVerifyDeposit(d.id, 'REJECTED', reason);
      },
    });
  };

  const canFinalizeFinance =
    financeDeferred &&
    hasPermission(PERMISSIONS.SHIFTS_CLOSE) &&
    hasPermission(PERMISSIONS.COLLECTIONS_WRITE) &&
    hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ);

  const finalizeFinance = async () => {
    if (
      !canFinalizeFinance ||
      !summary ||
      financeSalesProvisional(summary) ||
      !financeConfirmed ||
      (summary.variancePaise !== 0 && varianceReason.trim().length < 3)
    ) {
      return;
    }
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/finalize-finance`, {
        method: 'POST',
        body: JSON.stringify({ confirm: true, varianceReason: varianceReason.trim() || null }),
      });
      if (!res.success) {
        const message = res.error?.message || 'Could not finalize accounts. Refresh and try again.';
        await refreshData();
        setActionError(message);
        return;
      }
      setFinanceConfirmed(false);
      setVarianceReason('');
      await refreshData();
      setActionSuccess('Shift accounts finalized and locked.');
    });
  };

  const workflowBusy =
    savingAction ||
    loadingData ||
    shiftListLoading ||
    showCollectionModal ||
    showHandoverModal ||
    showDepositModal ||
    showPartyModal ||
    showPriceModal ||
    showEditPriceModal;

  const goBackToShift = () => {
    if (!workflowBusy && selectedShift) {
      remember(toWorkbenchSelection(selectedShift));
      navigate('daily-ops');
    }
  };

  const stageDetails = financeStageDetails(summary, selectedShift);
  const provisional = summary ? financeSalesProvisional(summary) : true;
  const stages = financeStages.filter((stage) =>
    stage.id === 'collections'
      ? hasPermission(PERMISSIONS.COLLECTIONS_READ)
      : stage.id === 'handovers'
      ? hasPermission(PERMISSIONS.CASH_HANDOVER_READ)
      : stage.id === 'deposits'
      ? hasPermission(PERMISSIONS.BANK_DEPOSITS_READ)
      : true,
  );
  const isMaster = activeTab === 'prices' || activeTab === 'credit-parties';
  const stageIndex = stages.findIndex((s) => s.id === activeTab);
  const currentStage = stages[stageIndex];
  const currentSectionLoaded =
    activeTab === 'collections'
      ? loadedSections.collections
      : activeTab === 'handovers'
      ? loadedSections.handovers
      : activeTab === 'deposits'
      ? loadedSections.deposits
      : activeTab === 'prices'
      ? loadedSections.prices
      : activeTab === 'credit-parties'
      ? loadedSections.parties
      : !!summary;
  const canRenderSection =
    currentSectionLoaded && !loadingData &&
    (isMaster || !!selectedShift) &&
    (activeTab === 'sales' ||
      activeTab === 'reconciliation' ||
      (activeTab === 'collections' && hasPermission(PERMISSIONS.COLLECTIONS_READ)) ||
      (activeTab === 'handovers' && hasPermission(PERMISSIONS.CASH_HANDOVER_READ)) ||
      (activeTab === 'deposits' && hasPermission(PERMISSIONS.BANK_DEPOSITS_READ)) ||
      (activeTab === 'prices' && hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)) ||
      (activeTab === 'credit-parties' && hasPermission(PERMISSIONS.CREDIT_PARTIES_READ)));

  const shiftLabel = selectedShift
    ? `${selectedShift.businessDate} · ${selectedShift.shiftTemplateName || selectedShift.shiftTemplateCode || selectedShift.shiftTemplateId}`
    : '';
  const selectedOutlet = outlets.find((o) => o.id === selectedOutletId);
  const verifiedShift =
    selectedShift?.id === selectedShiftId && selectedShift.outletId === selectedOutletId && !loadingData && !shiftListLoading
      ? selectedShift
      : null;
  const financeStatus = verifiedShift?.deferredFinancialStatus;

  const balanceInfo = summary
    ? formatBalanceText(summary.variancePaise, summary.varianceStr, provisional)
    : null;

  // Single clear status verdict banner
  const statusVerdict =
    loadingData || shiftListLoading
      ? { tone: 'neutral', title: 'Loading shift accounts…', detail: 'Please wait a moment.' }
      : shiftListError || actionError
      ? { tone: 'pending', title: 'Please check the notice below', detail: 'Click Refresh if any amount looks outdated.' }
      : !verifiedShift
      ? { tone: 'neutral', title: 'Choose a date & shift above', detail: 'Select a shift to add collections, cash handover, or deposits.' }
      : financeStatus === 'REVIEW_REQUIRED'
      ? { tone: 'pending', title: 'Admin review needed', detail: 'Editing is temporarily locked until reviewed.' }
      : !summary
      ? { tone: 'pending', title: 'Could not load shift totals', detail: 'Click Refresh to retry.' }
      : provisional
      ? { tone: 'pending', title: 'Meter readings not finished yet', detail: 'Sales total below is a preview. Finish readings in Shift & Readings before closing accounts.' }
      : financeDeferred
      ? { tone: 'pending', title: 'Accounts pending — add collections & close', detail: 'Fuel readings are done. Enter actual cash, UPI, card, or credit sales, then finish in Balance Check.' }
      : financeStatus === 'COMPLETED'
      ? { tone: 'ok', title: 'Accounts finished & locked', detail: 'All sales and collections for this shift are saved.' }
      : verifiedShift.status === 'OPEN'
      ? { tone: 'neutral', title: 'Shift is open', detail: 'You can add collections as money comes in, then close accounts later.' }
      : { tone: 'neutral', title: 'View only (closed shift)', detail: 'Saved amounts are shown below for reference.' };

  const verdictClass =
    statusVerdict.tone === 'ok'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : statusVerdict.tone === 'pending'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : 'border-slate-200 bg-white text-slate-800';

  const openCollectionModal = (presetType: CollectionType = 'CASH') => {
    setActionError(null);
    setCollectionType(presetType);
    setCollectionAmount('');
    setShowCollectionModal(true);
  };

  const openHandoverModal = () => {
    setActionError(null);
    setHandoverAmount('');
    setShowHandoverModal(true);
  };

  const openDepositModal = () => {
    setActionError(null);
    setDepositAmount('');
    setShowDepositModal(true);
  };

  return (
    <div className="finance-modern daily-command finance-command pb-14 max-w-[1400px] mx-auto space-y-4">
      {/* Compact Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#17365D]">
            <Banknote className="h-6 w-6 text-[#C45E15]" aria-hidden="true" />
            <span>Collections &amp; Finance</span>
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Track shift sales, add cash/UPI/card/credit collections, handovers, and bank deposits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasPermission(PERMISSIONS.SHIFTS_READ) && (
            <>
              <button
                type="button"
                disabled={workflowBusy}
                onClick={() => {
                  if (selectedShift) goBackToShift();
                  else navigate('daily-ops');
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Return to shift workbench
              </button>
              <button
                type="button"
                disabled={workflowBusy}
                onClick={() => navigate('date-progress')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Date Progress
              </button>
            </>
          )}
          <button
            type="button"
            disabled={workflowBusy}
            onClick={() => {
              if (!selectedShiftId) setShiftListRevision((v) => v + 1);
              else refreshData();
            }}
            aria-label="Refresh financial data"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      {/* Clean Picker Bar */}
      <section aria-label="Selected outlet and operational shift" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="finance-outlet" className="mb-1.5 block text-xs font-semibold text-slate-700">
              Pump / Outlet
            </label>
            <select
              id="finance-outlet"
              aria-label="Finance retail outlet"
              value={selectedOutletId}
              disabled={workflowBusy}
              onChange={(e) => setSelectedOutletId(e.target.value)}
              className="finance-select"
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.roCode} — {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="finance-shift" className="mb-1.5 block text-xs font-semibold text-slate-700">
              Date &amp; Shift
            </label>
            <select
              id="finance-shift"
              aria-label="Finance operational shift"
              value={selectedShiftId}
              disabled={workflowBusy}
              onChange={(e) => {
                setShiftListError('');
                chooseShift(shiftsList.find((s) => s.id === e.target.value) || null);
              }}
              className="finance-select"
            >
              <option value="">{shiftListLoading ? 'Loading shifts…' : 'Select Shift...'}</option>
              {shiftsList.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatShiftOption(s)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {shiftListError && (
          <p role="alert" className="mt-2.5 text-xs font-medium text-amber-800">
            {shiftListError}
          </p>
        )}
      </section>

      {/* Single Calm Status Verdict */}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${verdictClass}`}>
        <div className="flex items-start gap-2.5">
          {statusVerdict.tone === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          ) : statusVerdict.tone === 'pending' ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          ) : verifiedShift && verifiedShift.status !== 'OPEN' ? (
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          ) : (
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          )}
          <div>
            <p className="text-sm font-bold">{statusVerdict.title}</p>
            <p className="text-xs opacity-85">{statusVerdict.detail}</p>
          </div>
        </div>

        {verifiedShift && (
          <div className="text-xs opacity-80 tabular-nums">
            {selectedOutlet?.name ? `${selectedOutlet.name} · ` : ''}
            {verifiedShift.businessDate}
          </div>
        )}
      </div>

      {/* Global Inline Error */}
      {actionError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="rounded p-1 text-red-700 hover:bg-red-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 4-Figure Shift Snapshot Strip */}
      {!isMaster && summary && !loadingData && (
        <section aria-label="Financial shift overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <div className="text-xs font-medium text-slate-600">
              {provisional ? 'Sales so far (preview)' : 'Total shift sales'}
            </div>
            <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
              ₹ {summary.salesRevenue.authoritativeTotalStr}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <div className="text-xs font-medium text-slate-600">Total collected</div>
            <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
              ₹ {summary.collections.totalStr}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <div className="text-xs font-medium text-slate-600">Balance (Sales − Collected)</div>
            <div
              className={`mt-1 text-xl font-bold tabular-nums ${
                balanceInfo?.tone === 'ok'
                  ? 'text-emerald-700'
                  : balanceInfo?.tone === 'short'
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            >
              {balanceInfo?.tone === 'short' ? `Short ₹ ${summary.varianceStr}` : balanceInfo?.tone === 'excess' ? `Excess ₹ ${formatPaiseToMoney(Math.abs(summary.variancePaise))}` : `₹ ${summary.varianceStr}`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <div className="text-xs font-medium text-slate-600">Cash left to deposit</div>
            <div
              className={`mt-1 text-xl font-bold tabular-nums ${
                summary.cashDepositControl.pendingCashDepositPaise > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              ₹ {summary.cashDepositControl.pendingCashDepositStr}
            </div>
          </div>
        </section>
      )}

      {/* Clean Single-Row Section Tabs + Master Links */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Finance tasks" className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {stages.map((stage) => {
            const active = activeTab === stage.id;
            return (
              <button
                key={stage.id}
                role="tab"
                type="button"
                aria-selected={active}
                disabled={workflowBusy}
                onClick={() => setActiveTab(stage.id)}
                className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                  active
                    ? 'bg-white text-[#17365D] shadow-sm'
                    : 'text-slate-600 hover:text-[#17365D]'
                }`}
              >
                {STAGE_FRIENDLY_LABELS[stage.id]}
              </button>
            );
          })}
        </div>

        {(hasPermission(PERMISSIONS.CREDIT_PARTIES_READ) || hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)) && (
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission(PERMISSIONS.CREDIT_PARTIES_READ) && (
              <button
                type="button"
                aria-pressed={activeTab === 'credit-parties'}
                disabled={workflowBusy}
                onClick={() => setActiveTab('credit-parties')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'credit-parties'
                    ? 'border-[#17365D] bg-[#17365D] text-white'
                    : 'border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                }`}
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                Credit Customers
              </button>
            )}
            {hasPermission(PERMISSIONS.PRODUCT_PRICES_READ) && (
              <button
                type="button"
                aria-pressed={activeTab === 'prices'}
                disabled={workflowBusy}
                onClick={() => setActiveTab('prices')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'prices'
                    ? 'border-[#17365D] bg-[#17365D] text-white'
                    : 'border-slate-300 bg-white text-[#17365D] hover:bg-slate-50'
                }`}
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                Fuel Rates
              </button>
            )}
          </div>
        )}
      </div>

      {/* Loading / Unavailable state */}
      {!canRenderSection && (
        <div role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {loadingData || shiftListLoading
            ? 'Loading saved records…'
            : !isMaster && !selectedShift
            ? 'Select a date and shift above to continue.'
            : 'This section is not available for your role. Click Refresh to retry.'}
        </div>
      )}

      {/* Active Section Content */}
      {canRenderSection && (
        <div className="space-y-4">
          {/* COLLECTIONS TAB */}
          {activeTab === 'collections' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
                    <Wallet className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Shift Collections ({collections.length})</h2>
                    <p className="text-xs text-slate-600">
                      Add every payment collected: cash, UPI, card, fleet card, credit, or direct bank drop.
                    </p>
                  </div>
                </div>

                {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && (
                  <button
                    type="button"
                    disabled={savingAction || loadingData}
                    onClick={() => openCollectionModal('CASH')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#a94f10] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add Collection
                  </button>
                )}
              </div>

              <div className="p-5 space-y-5">
                {/* Quick-add payment shortcuts when editable */}
                {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Quick add:</span>
                    {COLLECTION_TYPES.map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        disabled={savingAction || loadingData}
                        onClick={() => openCollectionModal(t.value)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] transition-colors hover:border-[#17365D] hover:bg-slate-50 disabled:opacity-50"
                      >
                        + {t.short}
                      </button>
                    ))}
                  </div>
                )}

                {/* Payment breakdown strip */}
                {summary && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {[
                      ['Cash', summary.collections.cashStr],
                      ['UPI', summary.collections.upiStr],
                      ['POS Card', summary.collections.posCardStr],
                      ['Fleet Card', summary.collections.fleetCardStr],
                      ['Credit', summary.collections.creditSalesStr],
                      ['Bank Drop', summary.collections.directBankDropStr],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                        <div className="text-xs text-slate-500">{label}</div>
                        <div className="mt-0.5 text-sm font-bold text-[#17365D] tabular-nums">₹ {value}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Entries list */}
                {collections.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-10 px-4 text-center space-y-2">
                    <CreditCard className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
                    <p className="text-sm font-medium text-slate-700">No payments added for this shift yet</p>
                    <p className="text-xs text-slate-500">
                      Click any &quot;+ Cash&quot;, &quot;+ UPI&quot;, or &quot;Add Collection&quot; button above to start.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {collections.map((c) => (
                      <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#C45E15]">
                              {formatCollectionTypeLabel(c.collectionType)}
                            </div>
                            <div className="mt-0.5 text-xl font-bold text-[#17365D] tabular-nums">
                              ₹ {c.amountStr}
                            </div>
                          </div>
                          {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && (
                            <button
                              type="button"
                              onClick={() => requestDeleteCollection(c)}
                              aria-label="Delete collection"
                              title="Delete"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        {c.creditPartyNameSnapshot && (
                          <div className="text-xs text-slate-700">
                            Customer: <strong>{c.creditPartyNameSnapshot}</strong> ({c.creditPartyCodeSnapshot})
                          </div>
                        )}
                        <div className="text-xs text-slate-500 tabular-nums">
                          {new Date(c.collectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {c.provider ? ` · ${c.provider}` : ''}
                          {c.referenceNumber ? ` · Ref ${c.referenceNumber}` : ''}
                        </div>
                        {c.notes && <p className="text-xs text-slate-600">{c.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* SALES & RECONCILIATION TABS */}
          {(activeTab === 'sales' || activeTab === 'reconciliation') && summary && (
            <div className="space-y-4">
              {activeTab === 'reconciliation' && (
                <div
                  className={`flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-xl border p-5 ${
                    balanceInfo?.tone === 'ok'
                      ? 'border-emerald-200 bg-emerald-50'
                      : balanceInfo?.tone === 'short'
                      ? 'border-red-200 bg-red-50'
                      : 'border-amber-200 bg-amber-50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {balanceInfo?.tone === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <AlertTriangle
                        className={`mt-0.5 h-7 w-7 shrink-0 ${balanceInfo?.tone === 'short' ? 'text-red-700' : 'text-amber-700'}`}
                        aria-hidden="true"
                      />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-slate-700">
                        Sales vs Collected Difference
                      </div>
                      <div
                        className={`mt-0.5 text-2xl font-bold tabular-nums ${
                          balanceInfo?.tone === 'ok'
                            ? 'text-emerald-800'
                            : balanceInfo?.tone === 'short'
                            ? 'text-red-800'
                            : 'text-amber-900'
                        }`}
                      >
                        {balanceInfo?.title}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-700">
                        Sales ₹ {summary.salesRevenue.authoritativeTotalStr} − Collected ₹ {summary.collections.totalStr}
                        {provisional ? ' · Meter readings still incomplete' : ''}
                      </p>
                    </div>
                  </div>

                  {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && summary.variancePaise > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCollectionType('CASH');
                        setCollectionAmount(formatPaiseToMoney(summary.variancePaise));
                        setShowCollectionModal(true);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10] whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add Remaining ₹ {formatPaiseToMoney(summary.variancePaise)}
                    </button>
                  )}
                </div>
              )}

              <div className={activeTab === 'sales' ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
                {/* Sales Revenue */}
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#17365D]">
                      <TrendingUp className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-base font-bold text-[#17365D]">
                        {provisional ? 'Shift Sales (preview)' : 'Total Shift Sales'}
                      </h2>
                      <p className="text-xs text-slate-600">Calculated automatically from saved meter readings</p>
                    </div>
                  </div>

                  <div className="p-5 space-y-3">
                    {summary.salesRevenue.byProduct.map((p) => (
                      <div key={p.productId} className="flex items-center justify-between border-b border-slate-100 pb-2.5 text-sm">
                        <div>
                          <div className="font-semibold text-[#17365D]">{p.productName}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            {p.quantityStr} {p.unit} × ₹{p.pricePerUnitStr}
                          </div>
                        </div>
                        <div className="font-bold text-[#17365D] tabular-nums">₹ {p.revenueStr}</div>
                      </div>
                    ))}

                    {summary.salesRevenue.cngApplicable &&
                      (summary.salesRevenue.cngComplete ? (
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 text-sm">
                          <div>
                            <div className="font-semibold text-[#C45E15]">CNG (Gas)</div>
                            <div className="text-xs text-slate-500 tabular-nums">
                              {summary.salesRevenue.cngProduct
                                ? `${summary.salesRevenue.cngProduct.quantityStr} ${summary.salesRevenue.cngProduct.unit} × ₹${summary.salesRevenue.cngProduct.pricePerUnitStr}`
                                : 'CNG dispensed'}
                            </div>
                          </div>
                          <div className="font-bold text-[#C45E15] tabular-nums">₹ {summary.salesRevenue.cngTotalStr}</div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>CNG readings are not finished yet.</span>
                        </div>
                      ))}

                    <div className="space-y-1.5 pt-1 text-xs">
                      <div className="flex justify-between text-slate-600 tabular-nums">
                        <span>Fuel sales</span>
                        <span className="font-semibold text-[#17365D]">₹ {summary.salesRevenue.fuelTotalStr}</span>
                      </div>
                      {summary.salesRevenue.cngApplicable && summary.salesRevenue.cngComplete && (
                        <div className="flex justify-between text-slate-600 tabular-nums">
                          <span>CNG sales</span>
                          <span className="font-semibold text-[#C45E15]">₹ {summary.salesRevenue.cngTotalStr}</span>
                        </div>
                      )}
                      {summary.salesRevenue.lubeTotalStr != null && (
                        <div className="flex justify-between text-slate-600 tabular-nums">
                          <span>Lube sales</span>
                          <span className="font-semibold text-[#17365D]">₹ {summary.salesRevenue.lubeTotalStr}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 text-base font-bold text-[#17365D] tabular-nums">
                        <span>Total sales</span>
                        <span className={provisional ? 'text-amber-700' : 'text-emerald-700'}>
                          ₹ {summary.salesRevenue.authoritativeTotalStr}
                        </span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Collections Breakdown inside Balance Check */}
                {activeTab === 'reconciliation' && (
                  <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
                        <Wallet className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h2 className="text-base font-bold text-[#17365D]">Money Collected</h2>
                        <p className="text-xs text-slate-600">Breakdown by payment mode</p>
                      </div>
                    </div>
                    <div className="p-5 space-y-2.5 text-sm">
                      {[
                        ['Cash', summary.collections.cashStr],
                        ['UPI / QR', summary.collections.upiStr],
                        ['POS Cards', summary.collections.posCardStr],
                        ['Fleet Cards', summary.collections.fleetCardStr],
                        ['Credit Sales', summary.collections.creditSalesStr],
                        ['Direct Bank Drops', summary.collections.directBankDropStr],
                      ].map(([label, val]) => (
                        <div key={label} className="flex justify-between border-b border-slate-100 pb-2 tabular-nums">
                          <span className="text-slate-600">{label}</span>
                          <span className="font-semibold text-[#17365D]">₹ {val}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-2 text-base font-bold text-[#17365D] tabular-nums">
                        <span>Total collected</span>
                        <span className="text-emerald-700">₹ {summary.collections.totalStr}</span>
                      </div>
                    </div>
                  </section>
                )}
              </div>

              {/* Finalize Finance Panel when readings are closed */}
              {activeTab === 'reconciliation' && financeDeferred && (
                <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#17365D]">Finish &amp; lock accounts for this shift</h3>
                    <p className="mt-0.5 text-xs text-slate-700">
                      Fuel readings are closed. Add all real payments in Collections, explain any difference if needed, then click finish.
                    </p>
                  </div>
                  {canFinalizeFinance && (
                    <>
                      {summary.variancePaise !== 0 && (
                        <label className="block space-y-1 text-xs font-semibold text-slate-800">
                          <span>Reason for difference (Short / Excess)</span>
                          <textarea
                            value={varianceReason}
                            onChange={(e) => setVarianceReason(e.target.value)}
                            maxLength={500}
                            rows={2}
                            className={inputCls}
                            placeholder="Write briefly why the collected amount differs from sales"
                          />
                        </label>
                      )}
                      <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={financeConfirmed}
                          onChange={(e) => setFinanceConfirmed(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#17365D]"
                        />
                        <span>I have checked all payments and the balance above. Lock this shift&apos;s accounts.</span>
                      </label>
                      <button
                        type="button"
                        data-testid="finalize-deferred-finance"
                        disabled={
                          savingAction ||
                          loadingData ||
                          provisional ||
                          !financeConfirmed ||
                          (summary.variancePaise !== 0 && varianceReason.trim().length < 3)
                        }
                        onClick={finalizeFinance}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#C45E15] px-5 text-sm font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        {savingAction ? 'Finalizing…' : 'Finalize Accounts'}
                      </button>
                    </>
                  )}
                </section>
              )}

              {activeTab === 'reconciliation' && summary.varianceReason && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                  <strong className="text-[#17365D]">Saved difference reason:</strong> {summary.varianceReason}
                </div>
              )}
            </div>
          )}

          {/* CASH HANDOVER TAB */}
          {activeTab === 'handovers' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#17365D]">
                    <Banknote className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Cash Handover ({handovers.length})</h2>
                    <p className="text-xs text-slate-600">Record cash handed over to the supervisor or next shift staff</p>
                  </div>
                </div>
                {canEnterFinance && hasPermission(PERMISSIONS.CASH_HANDOVER_WRITE) && (
                  <button
                    type="button"
                    disabled={savingAction || loadingData}
                    onClick={openHandoverModal}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Record Handover
                  </button>
                )}
              </div>

              <div className="p-5">
                {handovers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-10 px-4 text-center text-sm text-slate-600">
                    No cash handovers recorded for this shift yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {handovers.map((h) => (
                      <div key={h.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-2xl font-bold text-[#17365D] tabular-nums">₹ {h.amountStr}</div>
                          <span
                            className={`text-xs font-semibold ${
                              h.status === 'ACKNOWLEDGED'
                                ? 'text-emerald-700'
                                : h.status === 'DISPUTED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {h.status === 'ACKNOWLEDGED' ? 'Accepted' : h.status === 'DISPUTED' ? 'Mismatch' : 'Waiting acceptance'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 space-y-0.5 tabular-nums">
                          <div>Given: {new Date(h.handedOverAt).toLocaleString()}</div>
                          {h.receivedAt && <div>Accepted: {new Date(h.receivedAt).toLocaleString()}</div>}
                        </div>
                        {h.status === 'PENDING' && hasPermission(PERMISSIONS.CASH_HANDOVER_ACKNOWLEDGE) && (
                          <div className="flex gap-2 border-t border-slate-200 pt-3">
                            <button
                              type="button"
                              disabled={savingAction || loadingData}
                              onClick={() => handleAcknowledgeHandover(h.id, 'ACKNOWLEDGED')}
                              className="flex-1 min-h-[38px] rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              Accept Cash
                            </button>
                            <button
                              type="button"
                              disabled={savingAction || loadingData}
                              onClick={() => handleAcknowledgeHandover(h.id, 'DISPUTED')}
                              className="flex-1 min-h-[38px] rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              Report Mismatch
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* BANK DEPOSITS TAB */}
          {activeTab === 'deposits' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#17365D]">
                    <Landmark className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Bank Deposits ({deposits.length})</h2>
                    <p className="text-xs text-slate-600">Submit bank / CMS deposits and confirm them once received</p>
                  </div>
                </div>
                {selectedShift && hasPermission(PERMISSIONS.BANK_DEPOSITS_WRITE) && (
                  <button
                    type="button"
                    disabled={savingAction || loadingData}
                    onClick={openDepositModal}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    New Deposit
                  </button>
                )}
              </div>

              <div className="p-5 space-y-4">
                {summary && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs text-slate-600">Cash collected</div>
                      <div className="mt-0.5 text-xl font-bold text-[#17365D] tabular-nums">
                        ₹ {summary.cashDepositControl.cashCollectedStr}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs text-slate-600">Verified in bank</div>
                      <div className="mt-0.5 text-xl font-bold text-emerald-700 tabular-nums">
                        ₹ {summary.cashDepositControl.verifiedCashDepositedStr}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs text-slate-600">Left to deposit</div>
                      <div
                        className={`mt-0.5 text-xl font-bold tabular-nums ${
                          summary.cashDepositControl.pendingCashDepositPaise > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        ₹ {summary.cashDepositControl.pendingCashDepositStr}
                      </div>
                    </div>
                  </div>
                )}

                <div
                  className="phase3-table-scroll overflow-x-auto rounded-lg border border-slate-200 bg-white"
                  role="region"
                  aria-label="Scrollable financial table"
                  tabIndex={0}
                >
                  <table className="phase3-data-table w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4">Channel</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Reference</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {deposits.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-sm text-slate-500">
                            No bank deposits added for this shift yet.
                          </td>
                        </tr>
                      )}
                      {deposits.map((d) => (
                        <tr key={d.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 tabular-nums whitespace-nowrap">{d.depositDate}</td>
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {d.depositChannel === 'BANK_BRANCH' ? 'Bank Branch' : 'Cash Drop / CMS'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#17365D] tabular-nums whitespace-nowrap">
                            ₹ {d.amountStr}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                d.status === 'VERIFIED'
                                  ? 'text-emerald-700'
                                  : d.status === 'REJECTED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {d.status === 'VERIFIED' ? 'Verified' : d.status === 'REJECTED' ? 'Rejected' : 'Pending check'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 truncate max-w-[160px]">
                            {d.referenceNumber || '—'}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {d.status === 'SUBMITTED' && hasPermission(PERMISSIONS.BANK_DEPOSITS_VERIFY) && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingAction || loadingData}
                                  onClick={() => handleVerifyDeposit(d.id, 'VERIFIED')}
                                  aria-label="Verify deposit"
                                  title="Verify"
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-700 hover:text-white transition-colors"
                                >
                                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Verify
                                </button>
                                <button
                                  type="button"
                                  disabled={savingAction || loadingData}
                                  onClick={() => requestRejectDeposit(d)}
                                  aria-label="Reject deposit"
                                  title="Reject"
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-red-50 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-700 hover:text-white transition-colors"
                                >
                                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Reject
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* CREDIT CUSTOMERS TAB */}
          {activeTab === 'credit-parties' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#17365D]">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Credit Customers ({creditParties.length})</h2>
                    <p className="text-xs text-slate-600">Regular customers allowed to take fuel on credit</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={workflowBusy}
                    onClick={() => setActiveTab('collections')}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
                  >
                    Back to Collections
                  </button>
                  {hasPermission(PERMISSIONS.CREDIT_PARTIES_WRITE) && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        setShowPartyModal(true);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10]"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add Customer
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5">
                {creditParties.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-10 px-4 text-center text-sm text-slate-600">
                    No credit customers added yet. Click &quot;Add Customer&quot; to create one.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {creditParties.map((p) => (
                      <div key={p.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-[#17365D]">{p.partyName}</div>
                          <span className={`text-xs font-semibold ${p.status === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-500'}`}>
                            {p.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">Code: {p.partyCode}</div>
                        <div className="text-xs text-slate-600">
                          {p.contactName || 'No contact name'}
                          {p.phone ? ` · ${p.phone}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* FUEL RATES TAB */}
          {activeTab === 'prices' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-[#C45E15]">
                    <Tag className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-[#17365D]">Fuel Rates</h2>
                    <p className="text-xs text-slate-600">Selling prices per litre (or per kg for CNG)</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={workflowBusy}
                    onClick={() => setActiveTab('collections')}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
                  >
                    Back to Collections
                  </button>
                  {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        setShowPriceModal(true);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10]"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Set New Rate
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 space-y-4">
                {(() => {
                  const todayStr = getLocalDateInputValue();
                  const pricedProductIdsToday = new Set(
                    prices
                      .filter((p) => p.status === 'ACTIVE' && p.effectiveFrom <= todayStr && (!p.effectiveTo || p.effectiveTo >= todayStr))
                      .map((p) => p.productId),
                  );
                  const missing = products.filter((p) => !pricedProductIdsToday.has(p.id));
                  return (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-xs ${
                        missing.length === 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-amber-200 bg-amber-50 text-amber-950'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 font-semibold">
                        {missing.length === 0 ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                        )}
                        {pricedProductIdsToday.size} of {products.length} products have today&apos;s rate set
                      </span>
                      {missing.length > 0 && <span>Missing: {missing.map((p) => p.name).join(', ')}</span>}
                    </div>
                  );
                })()}

                <div
                  className="phase3-table-scroll overflow-x-auto rounded-lg border border-slate-200 bg-white"
                  role="region"
                  aria-label="Scrollable financial table"
                  tabIndex={0}
                >
                  <table className="phase3-data-table w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="py-3 px-4">Product</th>
                        <th className="py-3 px-4">Rate</th>
                        <th className="py-3 px-4">From</th>
                        <th className="py-3 px-4">To</th>
                        <th className="py-3 px-4">Status</th>
                        {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
                          <th className="py-3 px-4 text-right">Edit</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {prices.map((p) => {
                        const prod = products.find((x) => x.id === p.productId);
                        return (
                          <tr key={p.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-semibold text-[#17365D]">{prod?.name || p.productId}</td>
                            <td className="py-3 px-4 font-bold text-[#C45E15] tabular-nums">
                              ₹ {formatPaiseToMoney(p.pricePaisePerUnit)}{' '}
                              <span className="text-xs font-normal text-slate-500">/ {prod?.unit || 'Unit'}</span>
                            </td>
                            <td className="py-3 px-4 tabular-nums">{p.effectiveFrom}</td>
                            <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                              {p.effectiveTo || 'Ongoing'}
                            </td>
                            <td className="py-3 px-4 text-xs font-semibold">
                              <span className={p.status === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-500'}>
                                {p.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPrice(p);
                                    setShowEditPriceModal(true);
                                  }}
                                  className="min-h-[34px] rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
                                >
                                  Edit
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Step Footer Navigation */}
      {!isMaster && currentStage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <button
            type="button"
            disabled={stageIndex === 0 || workflowBusy}
            onClick={() => setActiveTab(stages[stageIndex - 1].id)}
            className="min-h-[38px] text-xs font-semibold text-[#17365D] disabled:opacity-40"
          >
            ← Previous
          </button>
          <span className="text-xs text-slate-500 tabular-nums">
            {STAGE_FRIENDLY_LABELS[currentStage.id]} · Step {stageIndex + 1} of {stages.length}
            {!loadingData && stageDetails[currentStage.id] ? ` · ${stageDetails[currentStage.id]}` : ''}
          </span>
          {stageIndex < stages.length - 1 ? (
            <button
              type="button"
              disabled={workflowBusy}
              onClick={() => setActiveTab(stages[stageIndex + 1].id)}
              className="min-h-[38px] rounded-lg bg-[#17365D] px-4 text-xs font-semibold text-white hover:bg-[#1e4677] disabled:opacity-40"
            >
              Next: {STAGE_FRIENDLY_LABELS[stages[stageIndex + 1].id]} →
            </button>
          ) : hasPermission(PERMISSIONS.SHIFTS_READ) ? (
            <button
              type="button"
              disabled={workflowBusy || !selectedShift}
              onClick={goBackToShift}
              className="min-h-[38px] rounded-lg bg-[#17365D] px-4 text-xs font-semibold text-white hover:bg-[#1e4677] disabled:opacity-40"
            >
              Review shift closure
            </button>
          ) : (
            <span />
          )}
        </div>
      )}

      {/* COLLECTION MODAL */}
      {showCollectionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => { if (!actionLock.current) setShowCollectionModal(false); }} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={handleCreateCollection}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#17365D]">Add Collection</h2>
                <p className="text-xs text-slate-500">{shiftLabel}</p>
              </div>
              <button type="button" onClick={() => { if (!actionLock.current) setShowCollectionModal(false); }} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{actionError}</p>}

            <div className="space-y-3.5">
              {/* 1-tap Payment Mode Buttons */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">Payment mode</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {COLLECTION_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => setCollectionType(t.value)}
                      className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
                        collectionType === t.value
                          ? 'border-[#17365D] bg-[#17365D] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {t.short}
                    </button>
                  ))}
                </div>
                <select
                  name="collectionType"
                  value={collectionType}
                  onChange={(e) => setCollectionType(e.target.value as CollectionType)}
                  required
                  className={inputCls}
                >
                  {COLLECTION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="collection-amount-input" className="text-xs font-semibold text-slate-700">
                    Amount (₹) <span className="text-[#C45E15]">*</span>
                  </label>
                  {summary && summary.variancePaise > 0 && (
                    <button
                      type="button"
                      onClick={() => setCollectionAmount(formatPaiseToMoney(summary.variancePaise))}
                      className="text-xs font-semibold text-[#C45E15] hover:underline tabular-nums"
                    >
                      Fill remaining ₹ {formatPaiseToMoney(summary.variancePaise)}
                    </button>
                  )}
                </div>
                <input
                  id="collection-amount-input"
                  type="text"
                  name="amount"
                  inputMode="decimal"
                  required
                  autoFocus
                  value={collectionAmount}
                  onChange={(e) => setCollectionAmount(e.target.value)}
                  placeholder="0.00"
                  className={inputCls}
                />
              </div>

              {collectionType==='CREDIT_SALE' && (
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Credit Customer <span className="text-[#C45E15]">*</span></span>
                  <select name="creditPartyId" required className={inputCls}>
                    <option value="">Select customer</option>
                    {creditParties.filter((p) => p.status === 'ACTIVE').map((p) => (
                      <option key={p.id} value={p.id}>{p.partyName} ({p.partyCode})</option>
                    ))}
                  </select>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Bank / App <span className="font-normal text-slate-500">· Optional</span></span>
                  <input type="text" name="provider" placeholder="e.g. HDFC, PhonePe" className={inputCls} />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Ref / UTR No. <span className="font-normal text-slate-500">· Optional</span></span>
                  <input type="text" name="referenceNumber" placeholder="Last digits / ref" className={inputCls} />
                </label>
              </div>

              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Note <span className="font-normal text-slate-500">· Optional</span></span>
                <textarea name="notes" rows={2} placeholder="Any note for reference" className={inputCls} />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => { if (!actionLock.current) setShowCollectionModal(false); }} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={savingAction || loadingData} className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50">
                {savingAction ? 'Saving…' : 'Save Collection'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HANDOVER MODAL */}
      {showHandoverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => { if (!actionLock.current) setShowHandoverModal(false); }} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={handleCreateHandover}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#17365D]">Record Cash Handover</h2>
                <p className="text-xs text-slate-500">{shiftLabel}</p>
              </div>
              <button type="button" onClick={() => { if (!actionLock.current) setShowHandoverModal(false); }} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{actionError}</p>}

            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="handover-amount-input" className="text-xs font-semibold text-slate-700">
                    Cash Amount (₹) <span className="text-[#C45E15]">*</span>
                  </label>
                  {summary && summary.collections.cashPaise > 0 && (
                    <button
                      type="button"
                      onClick={() => setHandoverAmount(summary.collections.cashStr)}
                      className="text-xs font-semibold text-[#C45E15] hover:underline tabular-nums"
                    >
                      Fill cash ₹ {summary.collections.cashStr}
                    </button>
                  )}
                </div>
                <input
                  id="handover-amount-input"
                  type="text"
                  name="amount"
                  inputMode="decimal"
                  required
                  autoFocus
                  value={handoverAmount}
                  onChange={(e) => setHandoverAmount(e.target.value)}
                  placeholder="0.00"
                  className={inputCls}
                />
              </div>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Handed over to / Note <span className="font-normal text-slate-500">· Optional</span></span>
                <textarea name="notes" rows={2} placeholder="e.g. Given to shift supervisor" className={inputCls} />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => { if (!actionLock.current) setShowHandoverModal(false); }} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={savingAction || loadingData} className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50">
                {savingAction ? 'Saving…' : 'Confirm Handover'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DEPOSIT MODAL */}
      {showDepositModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => { if (!actionLock.current) setShowDepositModal(false); }} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={handleCreateDeposit}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#17365D]">New Bank Deposit</h2>
                <p className="text-xs text-slate-500">{shiftLabel}</p>
              </div>
              <button type="button" onClick={() => { if (!actionLock.current) setShowDepositModal(false); }} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{actionError}</p>}

            <div className="space-y-3">
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Where deposited?</span>
                <select name="depositChannel" required className={inputCls}>
                  <option value="BANK_BRANCH">Bank Branch</option>
                  <option value="CASH_DROP_BOX">Cash Drop Box / CMS</option>
                </select>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label htmlFor="deposit-amount-input" className="text-xs font-semibold text-slate-700">
                      Amount (₹) <span className="text-[#C45E15]">*</span>
                    </label>
                    {summary && summary.cashDepositControl.pendingCashDepositPaise > 0 && (
                      <button
                        type="button"
                        onClick={() => setDepositAmount(summary.cashDepositControl.pendingCashDepositStr)}
                        className="text-xs font-semibold text-[#C45E15] hover:underline tabular-nums whitespace-nowrap"
                      >
                        Fill ₹ {summary.cashDepositControl.pendingCashDepositStr}
                      </button>
                    )}
                  </div>
                  <input
                    id="deposit-amount-input"
                    type="text"
                    name="amount"
                    inputMode="decimal"
                    required
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    placeholder="0.00"
                    className={inputCls}
                  />
                </div>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Deposit date</span>
                  <input type="date" name="depositDate" required defaultValue={getLocalDateInputValue()} className={inputCls} />
                </label>
              </div>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Slip / Ref No. <span className="font-normal text-slate-500">· Optional</span></span>
                <input type="text" name="referenceNumber" placeholder="Bank receipt number" className={inputCls} />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Document ID <span className="font-normal text-slate-500">· Optional</span></span>
                <input type="text" name="documentId" placeholder="If slip is uploaded in Documents" className={inputCls} />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => { if (!actionLock.current) setShowDepositModal(false); }} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={savingAction || loadingData} className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10] disabled:opacity-50">
                {savingAction ? 'Saving…' : 'Submit Deposit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD CREDIT CUSTOMER MODAL */}
      {showPartyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => setShowPartyModal(false)} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={async (e) => {
              e.preventDefault();
              setActionError(null);
              const formData = new FormData(e.currentTarget);
              const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/credit-parties`, {
                method: 'POST',
                body: JSON.stringify({
                  partyCode: formData.get('partyCode'),
                  partyName: formData.get('partyName'),
                  contactName: formData.get('contactName'),
                  phone: formData.get('phone'),
                  status: 'ACTIVE',
                }),
              });
              if (res.success) {
                setShowPartyModal(false);
                setActionSuccess('Credit customer added.');
                refreshData();
              } else {
                setActionError(res.error?.message || 'Could not add customer.');
              }
            }}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#17365D]">Add Credit Customer</h2>
              <button type="button" onClick={() => setShowPartyModal(false)} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{actionError}</p>}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Customer Code <span className="text-[#C45E15]">*</span></span>
                  <input name="partyCode" required placeholder="e.g. CUST-01" className={inputCls} />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Customer Name <span className="text-[#C45E15]">*</span></span>
                  <input name="partyName" required placeholder="e.g. Sharma Transport" className={inputCls} />
                </label>
              </div>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Contact Person <span className="font-normal text-slate-500">· Optional</span></span>
                <input name="contactName" className={inputCls} />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Phone Number <span className="font-normal text-slate-500">· Optional</span></span>
                <input name="phone" className={inputCls} />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => setShowPartyModal(false)} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10]">Save Customer</button>
            </div>
          </form>
        </div>
      )}

      {/* SET NEW PRICE MODAL */}
      {showPriceModal && hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => setShowPriceModal(false)} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={async (e) => {
              e.preventDefault();
              setActionError(null);
              const formData = new FormData(e.currentTarget);
              const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/product-prices`, {
                method: 'POST',
                body: JSON.stringify({
                  productId: formData.get('productId'),
                  pricePaisePerUnit: formData.get('price'),
                  effectiveFrom: formData.get('effectiveFrom'),
                  effectiveTo: formData.get('effectiveTo') || null,
                }),
              });
              if (res.success) {
                setShowPriceModal(false);
                setActionSuccess('Fuel rate saved.');
                refreshData();
              } else {
                setActionError(res.error?.message || 'Could not save rate.');
              }
            }}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#17365D]">Set New Fuel Rate</h2>
              <button type="button" onClick={() => setShowPriceModal(false)} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{actionError}</p>}
            <div className="space-y-3">
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Product</span>
                <select name="productId" required className={inputCls}>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.code}) — ₹ / {p.unit}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Rate (₹ per Litre / KG) <span className="text-[#C45E15]">*</span></span>
                <input name="price" type="text" inputMode="decimal" required placeholder="0.00" className={inputCls} />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Start Date</span>
                  <input name="effectiveFrom" type="date" required defaultValue={getLocalDateInputValue()} className={inputCls} />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>End Date <span className="font-normal text-slate-500">· Optional</span></span>
                  <input name="effectiveTo" type="date" className={inputCls} />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => setShowPriceModal(false)} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10]">Save Rate</button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT PRICE MODAL */}
      {showEditPriceModal && editingPrice && hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => { setShowEditPriceModal(false); setEditingPrice(null); }} />
          <form
            role="dialog"
            aria-modal="true"
            onSubmit={handleUpdatePrice}
            className="iocl-scroll-panel relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#17365D]">Edit Fuel Rate</h2>
              <button type="button" onClick={() => { setShowEditPriceModal(false); setEditingPrice(null); }} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3">
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Product</span>
                <input
                  type="text"
                  disabled
                  value={products.find((p) => p.id === editingPrice.productId)?.name || editingPrice.productId}
                  className={inputCls}
                />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Rate (₹ per Litre / KG) <span className="text-[#C45E15]">*</span></span>
                <input
                  name="price"
                  type="text"
                  inputMode="decimal"
                  required
                  defaultValue={formatPaiseToMoney(editingPrice.pricePaisePerUnit)}
                  className={inputCls}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>Start Date</span>
                  <input name="effectiveFrom" type="date" required defaultValue={editingPrice.effectiveFrom} className={inputCls} />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-slate-700">
                  <span>End Date <span className="font-normal text-slate-500">· Optional</span></span>
                  <input name="effectiveTo" type="date" defaultValue={editingPrice.effectiveTo || ''} className={inputCls} />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => { setShowEditPriceModal(false); setEditingPrice(null); }} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-lg bg-[#C45E15] px-5 text-xs font-semibold text-white hover:bg-[#a94f10]">Save Changes</button>
            </div>
          </form>
        </div>
      )}

      {/* In-App Confirm / Reason Dialog */}
      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={savingAction}
        onClose={() => {
          if (!savingAction) setConfirmConfig(null);
        }}
      />

      {/* Non-blocking Toast Feedback */}
      {actionSuccess && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm font-medium text-emerald-900 shadow-lg"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{actionSuccess}</span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            aria-label="Close message"
            className="ml-1 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Shirt,
  BarChart3,
  Package,
  FileText,
  History,
  RefreshCw,
} from 'lucide-react';
import type {
  HrStaff,
  HrUniformItem,
  HrUniformVariant,
  HrUniformStockSummary,
  HrUniformStockTransaction,
  HrUniformIssue,
  HrUniformReportSummary,
} from '../../../shared/types';
import { apiFetch } from '../../services/api';
import {
  buildUniformItemQueryParams,
  buildUniformVariantQueryParams,
  buildUniformTransactionQueryParams,
  buildUniformIssueQueryParams,
  buildUniformHistoryQueryParams,
  validateUniformDateRange,
  getUniformErrorMessage,
} from './hrUniformUi';
import { HrUniformOverview } from './HrUniformOverview';
import { HrUniformInventoryView } from './HrUniformInventoryView';
import { HrUniformLedgerView } from './HrUniformLedgerView';
import { HrUniformIssuesView } from './HrUniformIssuesView';
import { HrUniformHistoryView } from './HrUniformHistoryView';
import { HrUniformItemModal } from './HrUniformItemModal';
import { HrUniformVariantModal } from './HrUniformVariantModal';
import { HrUniformStockTransactionModal } from './HrUniformStockTransactionModal';
import { HrUniformIssueModal } from './HrUniformIssueModal';
import { HrUniformReturnModal } from './HrUniformReturnModal';
import { HrUniformReplacementModal } from './HrUniformReplacementModal';

export interface HrUniformManagementPanelProps {
  outletId: string;
  staffList: HrStaff[];
  canWriteInventory: boolean;
  canWriteIssue: boolean;
  showFeedback: (type: 'success' | 'error', message: string) => void;
  uniformRefreshKey?: number;
}

export type UniformSubTab = 'overview' | 'inventory' | 'ledger' | 'issues' | 'history';

export const HrUniformManagementPanel: React.FC<HrUniformManagementPanelProps> = ({
  outletId,
  staffList,
  canWriteInventory,
  canWriteIssue,
  showFeedback,
  uniformRefreshKey = 0,
}) => {
  const [subTab, setSubTab] = useState<UniformSubTab>('overview');

  // Stale request tracking (Outlet ref & Monotonically increasing request sequence numbers)
  const activeOutletRef = useRef<string>(outletId);
  const summaryReqSeqRef = useRef<number>(0);
  const inventoryReqSeqRef = useRef<number>(0);
  const ledgerReqSeqRef = useRef<number>(0);
  const issuesReqSeqRef = useRef<number>(0);
  const historyReqSeqRef = useRef<number>(0);
  const refMetadataLoadedOutletRef = useRef<string>('');

  useEffect(() => {
    activeOutletRef.current = outletId;
  }, [outletId]);

  // Data States
  const [reportSummary, setReportSummary] = useState<HrUniformReportSummary | null>(null);
  const [stockSummary, setStockSummary] = useState<HrUniformStockSummary[]>([]);
  const [items, setItems] = useState<HrUniformItem[]>([]);
  const [variants, setVariants] = useState<HrUniformVariant[]>([]);
  const [transactions, setTransactions] = useState<HrUniformStockTransaction[]>([]);
  const [issues, setIssues] = useState<HrUniformIssue[]>([]);
  const [history, setHistory] = useState<HrUniformIssue[]>([]);

  // Loading States
  const [isLoadingSummary, setIsLoadingSummary] = useState<boolean>(false);
  const [isLoadingInventory, setIsLoadingInventory] = useState<boolean>(false);
  const [isLoadingLedger, setIsLoadingLedger] = useState<boolean>(false);
  const [isLoadingIssues, setIsLoadingIssues] = useState<boolean>(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [isRefreshingActiveTab, setIsRefreshingActiveTab] = useState<boolean>(false);

  // Filter States
  const [inventoryFilters, setInventoryFilters] = useState({
    category: '',
    status: '',
    search: '',
    selectedItemId: '',
  });

  const [ledgerFilters, setLedgerFilters] = useState({
    variantId: '',
    transactionType: '',
    fromDate: '',
    toDate: '',
  });

  const [issueFilters, setIssueFilters] = useState({
    staffId: '',
    itemId: '',
    variantId: '',
    status: '',
    fromDate: '',
    toDate: '',
  });

  const [historyFilters, setHistoryFilters] = useState({
    staffId: '',
    fromDate: '',
    toDate: '',
  });

  // Modal States for Phase 5C-2B Write Operations
  const [isItemModalOpen, setIsItemModalOpen] = useState<boolean>(false);
  const [itemModalMode, setItemModalMode] = useState<'create' | 'edit'>('create');
  const [selectedItemForEdit, setSelectedItemForEdit] = useState<HrUniformItem | null>(null);

  const [isVariantModalOpen, setIsVariantModalOpen] = useState<boolean>(false);
  const [variantModalMode, setVariantModalMode] = useState<'create' | 'edit'>('create');
  const [selectedVariantForEdit, setSelectedVariantForEdit] = useState<HrUniformVariant | null>(null);
  const [initialItemIdForVariant, setInitialItemIdForVariant] = useState<string | undefined>(undefined);

  const [isStockModalOpen, setIsStockModalOpen] = useState<boolean>(false);
  const [initialVariantIdForStock, setInitialVariantIdForStock] = useState<string | undefined>(undefined);

  // Modal States for Phase 5C-2C Lifecycle Operations
  const [isIssueModalOpen, setIsIssueModalOpen] = useState<boolean>(false);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState<boolean>(false);
  const [selectedIssueForReturn, setSelectedIssueForReturn] = useState<HrUniformIssue | null>(null);
  const [isReplacementModalOpen, setIsReplacementModalOpen] = useState<boolean>(false);
  const [selectedIssueForReplacement, setSelectedIssueForReplacement] = useState<HrUniformIssue | null>(null);

  // 1. Fetch Report Summary & Stock Summary (Overview) -> Promise<boolean>
  const fetchSummaryData = useCallback(
    async (currentOutletId: string): Promise<boolean> => {
      if (!currentOutletId) return false;
      const seq = ++summaryReqSeqRef.current;
      setIsLoadingSummary(true);

      try {
        const [sumRes, stockRes] = await Promise.all([
          apiFetch<HrUniformReportSummary>(
            `/api/v1/outlets/${currentOutletId}/hr/uniform/reports/summary`
          ),
          apiFetch<HrUniformStockSummary[]>(
            `/api/v1/outlets/${currentOutletId}/hr/uniform/stock-summary`
          ),
        ]);

        // Same-outlet and race condition check
        if (activeOutletRef.current !== currentOutletId || summaryReqSeqRef.current !== seq) {
          return false;
        }

        let hasError = false;
        let errorMessage = '';

        if (sumRes.success && sumRes.data) {
          setReportSummary(sumRes.data);
        } else {
          hasError = true;
          setReportSummary(null);
          errorMessage = getUniformErrorMessage(sumRes.error);
        }

        if (stockRes.success && Array.isArray(stockRes.data)) {
          setStockSummary(stockRes.data);
        } else {
          hasError = true;
          setStockSummary([]);
          if (!errorMessage) {
            errorMessage = getUniformErrorMessage(stockRes.error);
          }
        }

        if (hasError && errorMessage) {
          showFeedback('error', errorMessage);
          return false;
        }

        return true;
      } catch (err) {
        if (activeOutletRef.current === currentOutletId && summaryReqSeqRef.current === seq) {
          setReportSummary(null);
          setStockSummary([]);
          showFeedback('error', getUniformErrorMessage(err));
        }
        return false;
      } finally {
        if (activeOutletRef.current === currentOutletId && summaryReqSeqRef.current === seq) {
          setIsLoadingSummary(false);
        }
      }
    },
    [showFeedback]
  );

  // 2. Fetch Inventory (Items, Variants using backend filter, Stock Summary) -> Promise<boolean>
  const fetchInventoryData = useCallback(
    async (
      currentOutletId: string,
      filters: typeof inventoryFilters
    ): Promise<boolean> => {
      if (!currentOutletId) return false;
      const seq = ++inventoryReqSeqRef.current;
      setIsLoadingInventory(true);

      try {
        const itemQs = buildUniformItemQueryParams({
          category: filters.category,
          status: filters.status,
          search: filters.search,
        });

        // Backend variant filtering with itemId contract
        const varQs = buildUniformVariantQueryParams({
          itemId: filters.selectedItemId,
        });

        const [itemsRes, varRes, stockRes] = await Promise.all([
          apiFetch<HrUniformItem[]>(
            `/api/v1/outlets/${currentOutletId}/hr/uniform/items${itemQs}`
          ),
          apiFetch<HrUniformVariant[]>(
            `/api/v1/outlets/${currentOutletId}/hr/uniform/variants${varQs}`
          ),
          apiFetch<HrUniformStockSummary[]>(
            `/api/v1/outlets/${currentOutletId}/hr/uniform/stock-summary`
          ),
        ]);

        if (activeOutletRef.current !== currentOutletId || inventoryReqSeqRef.current !== seq) {
          return false;
        }

        // Invalidate reference cache so entering Ledger or Staff Issues reloads complete reference metadata
        refMetadataLoadedOutletRef.current = '';

        let hasError = false;
        let errorMessage = '';

        if (itemsRes.success && Array.isArray(itemsRes.data)) {
          setItems(itemsRes.data);
        } else {
          hasError = true;
          setItems([]);
          errorMessage = getUniformErrorMessage(itemsRes.error);
        }

        if (varRes.success && Array.isArray(varRes.data)) {
          setVariants(varRes.data);
        } else {
          hasError = true;
          setVariants([]);
          if (!errorMessage) {
            errorMessage = getUniformErrorMessage(varRes.error);
          }
        }

        if (stockRes.success && Array.isArray(stockRes.data)) {
          setStockSummary(stockRes.data);
        } else {
          hasError = true;
          setStockSummary([]);
          if (!errorMessage) {
            errorMessage = getUniformErrorMessage(stockRes.error);
          }
        }

        if (hasError && errorMessage) {
          showFeedback('error', errorMessage);
          return false;
        }

        return true;
      } catch (err) {
        if (activeOutletRef.current === currentOutletId && inventoryReqSeqRef.current === seq) {
          setItems([]);
          setVariants([]);
          setStockSummary([]);
          showFeedback('error', getUniformErrorMessage(err));
        }
        return false;
      } finally {
        if (activeOutletRef.current === currentOutletId && inventoryReqSeqRef.current === seq) {
          setIsLoadingInventory(false);
        }
      }
    },
    [showFeedback]
  );

  // 3. Fetch Stock Transactions Ledger -> Promise<boolean>
  const fetchLedgerData = useCallback(
    async (
      currentOutletId: string,
      filters: typeof ledgerFilters
    ): Promise<boolean> => {
      if (!currentOutletId) return false;

      const seq = ++ledgerReqSeqRef.current;

      // Block invalid date range before calling API & clear visible dataset
      const dateCheck = validateUniformDateRange(filters.fromDate, filters.toDate);
      if (!dateCheck.isValid) {
        setTransactions([]);
        setIsLoadingLedger(false);
        return false;
      }

      setIsLoadingLedger(true);

      try {
        const qs = buildUniformTransactionQueryParams(filters);
        const res = await apiFetch<HrUniformStockTransaction[]>(
          `/api/v1/outlets/${currentOutletId}/hr/uniform/stock-transactions${qs}`
        );

        if (activeOutletRef.current !== currentOutletId || ledgerReqSeqRef.current !== seq) {
          return false;
        }

        if (!res.success) {
          setTransactions([]);
          showFeedback('error', getUniformErrorMessage(res.error));
          return false;
        }

        setTransactions(Array.isArray(res.data) ? res.data : []);
        return true;
      } catch (err) {
        if (activeOutletRef.current === currentOutletId && ledgerReqSeqRef.current === seq) {
          setTransactions([]);
          showFeedback('error', getUniformErrorMessage(err));
        }
        return false;
      } finally {
        if (activeOutletRef.current === currentOutletId && ledgerReqSeqRef.current === seq) {
          setIsLoadingLedger(false);
        }
      }
    },
    [showFeedback]
  );

  // 4. Fetch Staff Issues -> Promise<boolean>
  const fetchIssuesData = useCallback(
    async (
      currentOutletId: string,
      filters: typeof issueFilters
    ): Promise<boolean> => {
      if (!currentOutletId) return false;

      const seq = ++issuesReqSeqRef.current;

      // Block invalid date range before calling API & clear visible dataset
      const dateCheck = validateUniformDateRange(filters.fromDate, filters.toDate);
      if (!dateCheck.isValid) {
        setIssues([]);
        setIsLoadingIssues(false);
        return false;
      }

      setIsLoadingIssues(true);

      try {
        const qs = buildUniformIssueQueryParams(filters);
        const res = await apiFetch<HrUniformIssue[]>(
          `/api/v1/outlets/${currentOutletId}/hr/uniform/issues${qs}`
        );

        if (activeOutletRef.current !== currentOutletId || issuesReqSeqRef.current !== seq) {
          return false;
        }

        if (!res.success) {
          setIssues([]);
          showFeedback('error', getUniformErrorMessage(res.error));
          return false;
        }

        setIssues(Array.isArray(res.data) ? res.data : []);
        return true;
      } catch (err) {
        if (activeOutletRef.current === currentOutletId && issuesReqSeqRef.current === seq) {
          setIssues([]);
          showFeedback('error', getUniformErrorMessage(err));
        }
        return false;
      } finally {
        if (activeOutletRef.current === currentOutletId && issuesReqSeqRef.current === seq) {
          setIsLoadingIssues(false);
        }
      }
    },
    [showFeedback]
  );

  // 5. Fetch Staff History -> Promise<boolean>
  const fetchHistoryData = useCallback(
    async (
      currentOutletId: string,
      filters: typeof historyFilters
    ): Promise<boolean> => {
      if (!currentOutletId) return false;

      const seq = ++historyReqSeqRef.current;

      // Block invalid date range before calling API & clear visible dataset
      const dateCheck = validateUniformDateRange(filters.fromDate, filters.toDate);
      if (!dateCheck.isValid) {
        setHistory([]);
        setIsLoadingHistory(false);
        return false;
      }

      setIsLoadingHistory(true);

      try {
        const qs = buildUniformHistoryQueryParams(filters);
        const res = await apiFetch<HrUniformIssue[]>(
          `/api/v1/outlets/${currentOutletId}/hr/uniform/reports/staff-history${qs}`
        );

        if (activeOutletRef.current !== currentOutletId || historyReqSeqRef.current !== seq) {
          return false;
        }

        if (!res.success) {
          setHistory([]);
          showFeedback('error', getUniformErrorMessage(res.error));
          return false;
        }

        setHistory(Array.isArray(res.data) ? res.data : []);
        return true;
      } catch (err) {
        if (activeOutletRef.current === currentOutletId && historyReqSeqRef.current === seq) {
          setHistory([]);
          showFeedback('error', getUniformErrorMessage(err));
        }
        return false;
      } finally {
        if (activeOutletRef.current === currentOutletId && historyReqSeqRef.current === seq) {
          setIsLoadingHistory(false);
        }
      }
    },
    [showFeedback]
  );

  // Dedicated reference-data loader for items & variants (without touching inventory filters or stock-summary)
  const fetchReferenceMetadata = useCallback(
    async (currentOutletId: string): Promise<boolean> => {
      if (!currentOutletId) return false;
      try {
        const [itemsRes, varRes] = await Promise.all([
          apiFetch<HrUniformItem[]>(`/api/v1/outlets/${currentOutletId}/hr/uniform/items`),
          apiFetch<HrUniformVariant[]>(`/api/v1/outlets/${currentOutletId}/hr/uniform/variants`),
        ]);

        if (activeOutletRef.current !== currentOutletId) return false;

        // Explicitly handle failure of either request; must not return true if either failed
        if (!itemsRes.success || !varRes.success) {
          return false;
        }

        if (Array.isArray(itemsRes.data)) {
          setItems(itemsRes.data);
        }
        if (Array.isArray(varRes.data)) {
          setVariants(varRes.data);
        }
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  // 6. Outlet Switching Cleanup
  useEffect(() => {
    if (!outletId) return;

    // Invalidate all active in-flight requests from previous outlet
    summaryReqSeqRef.current++;
    inventoryReqSeqRef.current++;
    ledgerReqSeqRef.current++;
    issuesReqSeqRef.current++;
    historyReqSeqRef.current++;
    refMetadataLoadedOutletRef.current = '';

    // Clear stale state immediately
    setReportSummary(null);
    setStockSummary([]);
    setItems([]);
    setVariants([]);
    setTransactions([]);
    setIssues([]);
    setHistory([]);

    // Reset filters
    setInventoryFilters({ category: '', status: '', search: '', selectedItemId: '' });
    setLedgerFilters({ variantId: '', transactionType: '', fromDate: '', toDate: '' });
    setIssueFilters({ staffId: '', itemId: '', variantId: '', status: '', fromDate: '', toDate: '' });
    setHistoryFilters({ staffId: '', fromDate: '', toDate: '' });

    // Close and reset mutation modals on outlet switch
    setIsItemModalOpen(false);
    setSelectedItemForEdit(null);
    setItemModalMode('create');

    setIsVariantModalOpen(false);
    setSelectedVariantForEdit(null);
    setInitialItemIdForVariant(undefined);
    setVariantModalMode('create');

    setIsStockModalOpen(false);
    setInitialVariantIdForStock(undefined);

    // Close and reset lifecycle mutation modals on outlet switch
    setIsIssueModalOpen(false);
    setIsReturnModalOpen(false);
    setSelectedIssueForReturn(null);
    setIsReplacementModalOpen(false);
    setSelectedIssueForReplacement(null);
  }, [outletId]);

  // 7. Non-overlapping Single Effect Per Sub-View (Eliminates Duplicate Fetches)
  // Overview
  useEffect(() => {
    if (outletId && subTab === 'overview') {
      fetchSummaryData(outletId);
    }
  }, [outletId, subTab, uniformRefreshKey, fetchSummaryData]);

  // Inventory
  useEffect(() => {
    if (outletId && subTab === 'inventory') {
      fetchInventoryData(outletId, inventoryFilters);
    }
  }, [outletId, subTab, inventoryFilters, uniformRefreshKey, fetchInventoryData]);

  // Isolated Reference Metadata Loader for Ledger and Issues (prevents duplicate Ledger/Issues queries)
  useEffect(() => {
    let isCancelled = false;

    if (outletId && (subTab === 'ledger' || subTab === 'issues')) {
      if (refMetadataLoadedOutletRef.current !== outletId) {
        fetchReferenceMetadata(outletId).then(success => {
          if (isCancelled) return;
          if (success && activeOutletRef.current === outletId) {
            refMetadataLoadedOutletRef.current = outletId;
          } else {
            refMetadataLoadedOutletRef.current = '';
          }
        });
      }
    }

    return () => {
      isCancelled = true;
    };
  }, [outletId, subTab, fetchReferenceMetadata]);

  // Stock Ledger
  useEffect(() => {
    if (outletId && subTab === 'ledger') {
      fetchLedgerData(outletId, ledgerFilters);
    }
  }, [outletId, subTab, ledgerFilters, uniformRefreshKey, fetchLedgerData]);

  // Staff Issues (also ensures authoritative stock-summary is available for lifecycle operations)
  useEffect(() => {
    if (outletId && subTab === 'issues') {
      fetchIssuesData(outletId, issueFilters);
      fetchSummaryData(outletId);
    }
  }, [outletId, subTab, issueFilters, uniformRefreshKey, fetchIssuesData, fetchSummaryData]);

  // Staff History
  useEffect(() => {
    if (outletId && subTab === 'history') {
      fetchHistoryData(outletId, historyFilters);
    }
  }, [outletId, subTab, historyFilters, uniformRefreshKey, fetchHistoryData]);

  // Asynchronous Refresh Handler (Only shows success on actual completion)
  const handleRefreshClick = async () => {
    if (!outletId || isRefreshingActiveTab) return;
    setIsRefreshingActiveTab(true);

    let success = false;
    if (subTab === 'overview') {
      success = await fetchSummaryData(outletId);
    } else if (subTab === 'inventory') {
      success = await fetchInventoryData(outletId, inventoryFilters);
    } else if (subTab === 'ledger') {
      const metaSuccess = await fetchReferenceMetadata(outletId);
      if (metaSuccess && activeOutletRef.current === outletId) {
        refMetadataLoadedOutletRef.current = outletId;
      } else {
        refMetadataLoadedOutletRef.current = '';
      }
      success = await fetchLedgerData(outletId, ledgerFilters);
    } else if (subTab === 'issues') {
      const metaSuccess = await fetchReferenceMetadata(outletId);
      if (metaSuccess && activeOutletRef.current === outletId) {
        refMetadataLoadedOutletRef.current = outletId;
      } else {
        refMetadataLoadedOutletRef.current = '';
      }
      fetchSummaryData(outletId);
      success = await fetchIssuesData(outletId, issueFilters);
    } else if (subTab === 'history') {
      success = await fetchHistoryData(outletId, historyFilters);
    }

    setIsRefreshingActiveTab(false);
    if (success) {
      showFeedback('success', 'Uniform data refreshed.');
    }
  };

  // Mutation Handlers
  const handleOpenAddItem = () => {
    if (!canWriteInventory) return;
    setItemModalMode('create');
    setSelectedItemForEdit(null);
    setIsItemModalOpen(true);
  };

  const handleOpenEditItem = (itemToEdit: HrUniformItem) => {
    if (!canWriteInventory) return;
    setItemModalMode('edit');
    setSelectedItemForEdit(itemToEdit);
    setIsItemModalOpen(true);
  };

  const handleItemSuccess = (savedItem: HrUniformItem, mode: 'create' | 'edit') => {
    setIsItemModalOpen(false);
    showFeedback(
      'success',
      mode === 'create'
        ? `Uniform item "${savedItem.itemCode}" created successfully.`
        : `Uniform item "${savedItem.itemCode}" updated successfully.`
    );
    // Invalidate reference cache so subsequent Ledger/Issues views reload authoritative metadata
    refMetadataLoadedOutletRef.current = '';
    fetchInventoryData(outletId, inventoryFilters);
    fetchSummaryData(outletId);
  };

  const handleOpenAddVariant = (initialItemId?: string) => {
    if (!canWriteInventory) return;
    setVariantModalMode('create');
    setSelectedVariantForEdit(null);
    setInitialItemIdForVariant(initialItemId);
    setIsVariantModalOpen(true);
  };

  const handleOpenEditVariant = (variantToEdit: HrUniformVariant) => {
    if (!canWriteInventory) return;
    setVariantModalMode('edit');
    setSelectedVariantForEdit(variantToEdit);
    setInitialItemIdForVariant(undefined);
    setIsVariantModalOpen(true);
  };

  const handleVariantSuccess = (savedVariant: HrUniformVariant, mode: 'create' | 'edit') => {
    setIsVariantModalOpen(false);
    showFeedback(
      'success',
      mode === 'create'
        ? `Uniform size variant "${savedVariant.sizeLabel}" created successfully.`
        : `Uniform size variant "${savedVariant.sizeLabel}" updated successfully.`
    );
    // Invalidate reference cache so subsequent Ledger/Issues views reload authoritative metadata
    refMetadataLoadedOutletRef.current = '';
    fetchInventoryData(outletId, inventoryFilters);
    fetchSummaryData(outletId);
  };

  const handleOpenRecordStock = (variantId?: string) => {
    if (!canWriteInventory) return;
    setInitialVariantIdForStock(variantId);
    setIsStockModalOpen(true);
  };

  const handleStockSuccess = async (transaction: HrUniformStockTransaction) => {
    setIsStockModalOpen(false);
    showFeedback(
      'success',
      `Stock transaction (${transaction.transactionType}) recorded successfully.`
    );
    // Always refresh authoritative report summary and stock summary
    fetchSummaryData(outletId);

    // Only refresh filtered inventory when inventory tab is active to avoid clobbering ledger metadata
    if (subTab === 'inventory') {
      fetchInventoryData(outletId, inventoryFilters);
    } else if (subTab === 'ledger') {
      fetchLedgerData(outletId, ledgerFilters);
      if (refMetadataLoadedOutletRef.current !== outletId) {
        const metadataSuccess = await fetchReferenceMetadata(outletId);
        if (metadataSuccess && activeOutletRef.current === outletId) {
          refMetadataLoadedOutletRef.current = outletId;
        }
      }
    }
  };

  // Lifecycle Handlers (Gated strictly by canWriteIssue)
  const handleOpenIssueUniform = () => {
    if (!canWriteIssue) return;
    setIsIssueModalOpen(true);
  };

  const handleOpenReturnUniform = (issue: HrUniformIssue) => {
    if (!canWriteIssue || issue.status !== 'ISSUED') return;
    setSelectedIssueForReturn(issue);
    setIsReturnModalOpen(true);
  };

  const handleOpenReplaceUniform = (issue: HrUniformIssue) => {
    if (!canWriteIssue || issue.status !== 'ISSUED') return;
    setSelectedIssueForReplacement(issue);
    setIsReplacementModalOpen(true);
  };

  const handleIssueSuccess = (_newIssue: HrUniformIssue) => {
    setIsIssueModalOpen(false);
    showFeedback('success', 'Uniform issued successfully.');
    fetchIssuesData(outletId, issueFilters);
    fetchSummaryData(outletId);
    fetchHistoryData(outletId, historyFilters);
  };

  const handleReturnSuccess = (_updatedIssue: HrUniformIssue) => {
    setIsReturnModalOpen(false);
    setSelectedIssueForReturn(null);
    showFeedback('success', 'Uniform return processed successfully.');
    fetchIssuesData(outletId, issueFilters);
    fetchSummaryData(outletId);
    fetchHistoryData(outletId, historyFilters);
  };

  const handleReplacementSuccess = (_result: any) => {
    setIsReplacementModalOpen(false);
    setSelectedIssueForReplacement(null);
    showFeedback('success', 'Uniform replacement processed successfully.');
    fetchIssuesData(outletId, issueFilters);
    fetchSummaryData(outletId);
    fetchHistoryData(outletId, historyFilters);
  };

  return (
    <div className="space-y-6">
      {/* Sub-Tabs Navigation Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setSubTab('overview')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 shrink-0 border ${
              subTab === 'overview'
                ? 'bg-[#17365D] text-white border-[#17365D] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:text-[#17365D] hover:bg-slate-50'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('inventory')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 shrink-0 border ${
              subTab === 'inventory'
                ? 'bg-[#17365D] text-white border-[#17365D] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:text-[#17365D] hover:bg-slate-50'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Inventory Master</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 shrink-0 border ${
              subTab === 'ledger'
                ? 'bg-[#17365D] text-white border-[#17365D] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:text-[#17365D] hover:bg-slate-50'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Stock Ledger</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('issues')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 shrink-0 border ${
              subTab === 'issues'
                ? 'bg-[#17365D] text-white border-[#17365D] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:text-[#17365D] hover:bg-slate-50'
            }`}
          >
            <Shirt className="w-3.5 h-3.5" />
            <span>Staff Issues</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 shrink-0 border ${
              subTab === 'history'
                ? 'bg-[#17365D] text-white border-[#17365D] shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:text-[#17365D] hover:bg-slate-50'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Staff History</span>
          </button>
        </div>

        {/* Quick Refresh Active Sub-Tab */}
        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            type="button"
            onClick={handleRefreshClick}
            disabled={isRefreshingActiveTab || !outletId}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-[#17365D] hover:bg-slate-50 transition flex items-center gap-1.5 text-xs font-medium disabled:opacity-50"
            title="Refresh active view"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshingActiveTab ? 'animate-spin text-[#C45E15]' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-View Content */}
      {subTab === 'overview' && (
        <HrUniformOverview
          summary={reportSummary}
          stockSummary={stockSummary}
          isLoading={isLoadingSummary}
        />
      )}

      {subTab === 'inventory' && (
        <HrUniformInventoryView
          items={items}
          variants={variants}
          stockSummary={stockSummary}
          isLoading={isLoadingInventory}
          filters={inventoryFilters}
          onFilterChange={(k, v) => setInventoryFilters(prev => ({ ...prev, [k]: v }))}
          onClearFilters={() =>
            setInventoryFilters({ category: '', status: '', search: '', selectedItemId: '' })
          }
          canWriteInventory={canWriteInventory}
          onAddItem={handleOpenAddItem}
          onEditItem={handleOpenEditItem}
          onAddVariant={handleOpenAddVariant}
          onEditVariant={handleOpenEditVariant}
          onRecordStock={handleOpenRecordStock}
        />
      )}

      {subTab === 'ledger' && (
        <HrUniformLedgerView
          transactions={transactions}
          variants={variants}
          items={items}
          isLoading={isLoadingLedger}
          filters={ledgerFilters}
          onFilterChange={(k, v) => setLedgerFilters(prev => ({ ...prev, [k]: v }))}
          onClearFilters={() =>
            setLedgerFilters({ variantId: '', transactionType: '', fromDate: '', toDate: '' })
          }
          canWriteInventory={canWriteInventory}
          onRecordStock={() => handleOpenRecordStock()}
        />
      )}

      {subTab === 'issues' && (
        <HrUniformIssuesView
          issues={issues}
          staffList={staffList}
          items={items}
          variants={variants}
          isLoading={isLoadingIssues}
          filters={issueFilters}
          onFilterChange={(k, v) => setIssueFilters(prev => ({ ...prev, [k]: v }))}
          onClearFilters={() =>
            setIssueFilters({
              staffId: '',
              itemId: '',
              variantId: '',
              status: '',
              fromDate: '',
              toDate: '',
            })
          }
          canWriteIssue={canWriteIssue}
          onIssueUniform={handleOpenIssueUniform}
          onReturnUniform={handleOpenReturnUniform}
          onReplaceUniform={handleOpenReplaceUniform}
        />
      )}

      {subTab === 'history' && (
        <HrUniformHistoryView
          history={history}
          staffList={staffList}
          isLoading={isLoadingHistory}
          filters={historyFilters}
          onFilterChange={(k, v) => setHistoryFilters(prev => ({ ...prev, [k]: v }))}
          onClearFilters={() =>
            setHistoryFilters({ staffId: '', fromDate: '', toDate: '' })
          }
        />
      )}

      {/* Mutation Modals (Gated strictly by canWriteInventory) */}
      {canWriteInventory && (
        <>
          <HrUniformItemModal
            isOpen={isItemModalOpen}
            mode={itemModalMode}
            outletId={outletId}
            item={selectedItemForEdit}
            onClose={() => setIsItemModalOpen(false)}
            onSuccess={handleItemSuccess}
          />
          <HrUniformVariantModal
            isOpen={isVariantModalOpen}
            mode={variantModalMode}
            outletId={outletId}
            variant={selectedVariantForEdit}
            items={items}
            initialItemId={initialItemIdForVariant}
            onClose={() => setIsVariantModalOpen(false)}
            onSuccess={handleVariantSuccess}
          />
          <HrUniformStockTransactionModal
            isOpen={isStockModalOpen}
            outletId={outletId}
            variants={variants}
            stockSummary={stockSummary}
            initialVariantId={initialVariantIdForStock}
            onClose={() => setIsStockModalOpen(false)}
            onSuccess={handleStockSuccess}
          />
        </>
      )}

      {/* Lifecycle Mutation Modals (Gated strictly by canWriteIssue) */}
      {canWriteIssue && (
        <>
          <HrUniformIssueModal
            isOpen={isIssueModalOpen}
            outletId={outletId}
            staffList={staffList}
            items={items}
            variants={variants}
            stockSummary={stockSummary}
            onClose={() => setIsIssueModalOpen(false)}
            onSuccess={handleIssueSuccess}
          />
          <HrUniformReturnModal
            isOpen={isReturnModalOpen}
            outletId={outletId}
            issue={selectedIssueForReturn}
            onClose={() => {
              setIsReturnModalOpen(false);
              setSelectedIssueForReturn(null);
            }}
            onSuccess={handleReturnSuccess}
          />
          <HrUniformReplacementModal
            isOpen={isReplacementModalOpen}
            outletId={outletId}
            issue={selectedIssueForReplacement}
            items={items}
            variants={variants}
            stockSummary={stockSummary}
            onClose={() => {
              setIsReplacementModalOpen(false);
              setSelectedIssueForReplacement(null);
            }}
            onSuccess={handleReplacementSuccess}
          />
        </>
      )}
    </div>
  );
};

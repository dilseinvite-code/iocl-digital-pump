import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './operationsModern.css';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Building2,
  RefreshCw,
  Layers,
  Users,
  FileText,
  CreditCard,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import type {
  RetailOutlet,
  NfrSummary,
  NfrSpace,
  NfrVendor,
  NfrLease,
  NfrRentDue,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { PERMISSIONS, PermissionCode } from '../../shared/constants';
import { apiFetch } from '../services/api';
import {
  NfrWorkspaceTab,
  NfrFilterState,
  getResetNfrFilters,
  getNfrTabResetTargets,
  buildNfrSpaceQueryParams,
  buildNfrVendorQueryParams,
  buildNfrLeaseQueryParams,
  buildNfrRentDueQueryParams,
} from '../components/nfr/nfrUi';
import { NfrSummaryPanel } from '../components/nfr/NfrSummaryPanel';
import { NfrSpacesPanel } from '../components/nfr/NfrSpacesPanel';
import { NfrSpaceModal } from '../components/nfr/NfrSpaceModal';
import { NfrVendorsPanel } from '../components/nfr/NfrVendorsPanel';
import { NfrVendorModal } from '../components/nfr/NfrVendorModal';
import { NfrLeasesPanel } from '../components/nfr/NfrLeasesPanel';
import { NfrLeaseModal } from '../components/nfr/NfrLeaseModal';
import { NfrLeaseDetailPanel } from '../components/nfr/NfrLeaseDetailPanel';
import { NfrLeaseTerminateModal } from '../components/nfr/NfrLeaseTerminateModal';
import { NfrRentDuesPanel } from '../components/nfr/NfrRentDuesPanel';
import { NfrRentDueGenerateModal } from '../components/nfr/NfrRentDueGenerateModal';
import { NfrRentDueDetailPanel } from '../components/nfr/NfrRentDueDetailPanel';
import { NfrRentPaymentModal } from '../components/nfr/NfrRentPaymentModal';

import { useActiveOutlet } from '../context/ActiveOutletContext';

export const NfrOperationsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canReadNfr = hasPermission(PERMISSIONS.NFR_READ as PermissionCode);

  // Outlets
  const { activeOutletId, accessibleOutlets: outlets, loading: isLoadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;

  // Stale Request Protection Ref
  const requestSequence = useRef(0);
  const requestController = useRef<AbortController | null>(null);

  // Active Tab
  const [activeTab, setActiveTab] = useState<NfrWorkspaceTab>('spaces');

  // Core Data
  const [summary, setSummary] = useState<NfrSummary | null>(null);
  const [spaces, setSpaces] = useState<NfrSpace[]>([]);
  const [vendors, setVendors] = useState<NfrVendor[]>([]);
  const [leases, setLeases] = useState<NfrLease[]>([]);
  const [rentDues, setRentDues] = useState<NfrRentDue[]>([]);

  // Loading States
  const [isLoadingSummary, setIsLoadingSummary] = useState<boolean>(false);
  const [pendingLists, setPendingLists] = useState<Record<NfrWorkspaceTab,boolean>>({spaces:false,vendors:false,leases:false,'rent-dues':false});
  const [loadErrors,setLoadErrors]=useState<Partial<Record<NfrWorkspaceTab|'summary',string>>>({});
  const isLoadingList=pendingLists[activeTab];
  const isRefreshing=isLoadingSummary||Object.values(pendingLists).some(Boolean);

  // Feedback Notification
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Filters
  const [filters, setFilters] = useState<NfrFilterState>(getResetNfrFilters());

  // Modals & Drawers State
  const [isSpaceModalOpen, setIsSpaceModalOpen] = useState(false);
  const [editingSpace, setEditingSpace] = useState<NfrSpace | null>(null);

  const [isVendorModalOpen, setIsVendorModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<NfrVendor | null>(null);

  const [isLeaseModalOpen, setIsLeaseModalOpen] = useState(false);
  const [editingLease, setEditingLease] = useState<NfrLease | null>(null);

  const [selectedLeaseId, setSelectedLeaseId] = useState<string | null>(null);
  const [leaseDetailRefreshKey, setLeaseDetailRefreshKey] = useState<number>(0);

  const [terminatingLease, setTerminatingLease] = useState<NfrLease | null>(null);
  const [generatingDueLease, setGeneratingDueLease] = useState<NfrLease | null>(null);

  const [selectedDueId, setSelectedDueId] = useState<string | null>(null);
  const [rentDueDetailRefreshKey, setRentDueDetailRefreshKey] = useState<number>(0);
  const [payingDue, setPayingDue] = useState<NfrRentDue | null>(null);

  // Helper to show auto-dismissing notifications
  const showFeedback = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  // Internal tab switch handler with state isolation
  const handleTabChange = (nextTab: NfrWorkspaceTab) => {
    const targets = getNfrTabResetTargets(nextTab);
    if (targets.closeLeaseUi) {
      setSelectedLeaseId(null);
      setEditingLease(null);
      setIsLeaseModalOpen(false);
      setTerminatingLease(null);
      setGeneratingDueLease(null);
    }
    if (targets.closeRentDueUi) {
      setSelectedDueId(null);
      setPayingDue(null);
    }
    if (targets.closeSpaceModal) {
      setIsSpaceModalOpen(false);
      setEditingSpace(null);
    }
    if (targets.closeVendorModal) {
      setIsVendorModalOpen(false);
      setEditingVendor(null);
    }
    setActiveTab(nextTab);
  };

  // A generation is created on EVERY initial load, filter change or refresh.
  // Each section finishes independently, and obsolete requests cannot overwrite new data.
  const loadWorkspaceData = useCallback(async (outletId: string, currentFilters: NfrFilterState) => {
    if (!outletId) return;
    const sequence=++requestSequence.current;
    requestController.current?.abort();
    const controller=new AbortController();
    requestController.current=controller;
    const current=()=>requestSequence.current===sequence;
    setLoadErrors({});
    setIsLoadingSummary(true);
    setPendingLists({spaces:true,vendors:true,leases:true,'rent-dues':true});
    const load=async <T,>(key:NfrWorkspaceTab|'summary',path:string,apply:(data:T)=>void,validate:(data:unknown)=>boolean)=>{
      try {
        const res=await apiFetch<T>(`/api/v1/outlets/${outletId}/nfr/${path}`,{cache:'no-store',signal:controller.signal});
        if(!current())return;
        if(!res.success||res.data==null||!validate(res.data))throw new Error(controller.signal.aborted?'Request timed out. Please retry.':res.error?.message||'Could not retrieve saved records.');
        apply(res.data);
      }catch(err){
        if(current())setLoadErrors(prev=>({...prev,[key]:err instanceof Error?err.message:'Could not retrieve saved records.'}));
      }finally{
        if(current()){
          if(key==='summary')setIsLoadingSummary(false);
          else setPendingLists(prev=>({...prev,[key]:false}));
        }
      }
    };
    const timeout=setTimeout(()=>controller.abort(),30000);
    try{
      await Promise.all([
        load<NfrSummary>('summary','summary',setSummary,data=>typeof data==='object'&&!Array.isArray(data)),
        load<NfrSpace[]>('spaces','spaces'+buildNfrSpaceQueryParams(currentFilters.spaces),setSpaces,Array.isArray),
        load<NfrVendor[]>('vendors','vendors'+buildNfrVendorQueryParams(currentFilters.vendors),setVendors,Array.isArray),
        load<NfrLease[]>('leases','leases'+buildNfrLeaseQueryParams(currentFilters.leases),setLeases,Array.isArray),
        load<NfrRentDue[]>('rent-dues','rent-dues'+buildNfrRentDueQueryParams(currentFilters.rentDues),setRentDues,Array.isArray),
      ]);
    }finally{clearTimeout(timeout);}
  }, []);

  useEffect(() => {
    if (!selectedOutletId || !canReadNfr) return;
    void loadWorkspaceData(selectedOutletId, filters);
    return ()=>{requestSequence.current++;requestController.current?.abort();};
  }, [selectedOutletId, filters, canReadNfr, loadWorkspaceData]);

  // Handle Outlet Change with Instant State Reset
  const handleOutletChange = (newOutletId: string) => {
    if (newOutletId === selectedOutletId) return;

    // Immediately set ref before updating state to drop any in-flight requests
    requestSequence.current++;
    requestController.current?.abort();

    // Clear all panel data and open states immediately
    setSummary(null);
    setSpaces([]);
    setVendors([]);
    setLeases([]);
    setRentDues([]);

    setIsSpaceModalOpen(false);
    setEditingSpace(null);
    setIsVendorModalOpen(false);
    setEditingVendor(null);
    setIsLeaseModalOpen(false);
    setEditingLease(null);
    setSelectedLeaseId(null);
    setTerminatingLease(null);
    setGeneratingDueLease(null);
    setSelectedDueId(null);
    setPayingDue(null);
    setFeedback(null);

    // Reset filters
    setFilters(getResetNfrFilters());

    setSelectedOutletId(newOutletId);
  };

  // Refresh current workspace
  const handleRefresh = () => {
    if (selectedOutletId) {
      loadWorkspaceData(selectedOutletId, filters);
      setLeaseDetailRefreshKey((k) => k + 1);
      setRentDueDetailRefreshKey((k) => k + 1);
    }
  };

  // Access check
  if (!canReadNfr) {
    return (
      <div className="p-6">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center max-w-lg mx-auto">
          <ShieldAlert className="w-12 h-12 text-amber-500 mx-auto mb-4" />
          <h2 className="text-lg font-bold text-[#17365D] mb-2">Access Restricted</h2>
          <p className="text-sm text-[#64748B]">
            You do not have permission to view Non-Fuel Revenue (NFR) and Lease Management operations. Contact your administrator if you require access.
          </p>
        </div>
      </div>
    );
  }

  const selectedPayingLease = payingDue ? leases.find((l) => l.id === payingDue.leaseId) : undefined;
  const selectedPayingSpace = selectedPayingLease
    ? spaces.find((s) => s.id === selectedPayingLease.spaceId)
    : undefined;
  const selectedPayingVendor = selectedPayingLease
    ? vendors.find((v) => v.id === selectedPayingLease.vendorId)
    : undefined;

  return (
    <div className="operations-modern daily-command workspace-command p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Top Header & Outlet Selector */}
      <div className="workspace-command-heading bg-white border border-[#E2E8F0] rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-500">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-[#17365D]">
                NFR & Lease Operations
              </h1>
              <p className="text-xs text-[#64748B] mt-0.5">
                Manage commercial spaces, vendor agreements, and monthly rent ledger collections.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 w-full md:w-auto">
            {/* Outlet Selector */}
            <div className="flex-1 md:w-64">
              <select
                value={selectedOutletId}
                onChange={(e) => handleOutletChange(e.target.value)}
                disabled={isLoadingOutlets || outlets.length === 0}
                className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl text-xs font-medium text-[#334155] focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.roCode})
                  </option>
                ))}
              </select>
            </div>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              title="Refresh NFR Workspace"
              className="p-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#475569] border border-[#D7E0EA] rounded-xl transition disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-amber-700' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Global Feedback Banner */}
        {feedback && (
          <div
            className={`mt-4 p-3 rounded-xl flex items-center gap-2.5 text-xs border ${
              feedback.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-800'
                : 'bg-rose-500/10 border-rose-500/20 text-rose-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>
      <WorkspaceCommandContext module="nfr" />

      {/* NFR Financial & Operational Summary */}
      {loadErrors.summary ? <div role="alert" className="rounded-xl border border-red-200 bg-white p-4 text-sm text-red-800">NFR summary unavailable: {loadErrors.summary} <button type="button" onClick={handleRefresh} className="ml-2 underline font-semibold">Retry</button></div> : <NfrSummaryPanel summary={summary} loading={isLoadingSummary} />}

      {/* Tabs Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-1.5 shadow-sm">
        <div className="workspace-command-tabs flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            aria-pressed={activeTab === 'spaces'}
              onClick={() => handleTabChange('spaces')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'spaces'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-[#64748B] hover:text-[#334155] hover:bg-[#F1F5F9]'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>NFR Spaces ({pendingLists['spaces']?'…':loadErrors['spaces']?'Unavailable':spaces.length})</span>
          </button>

          <button
            type="button"
            aria-pressed={activeTab === 'vendors'}
              onClick={() => handleTabChange('vendors')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'vendors'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-[#64748B] hover:text-[#334155] hover:bg-[#F1F5F9]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Vendors ({pendingLists['vendors']?'…':loadErrors['vendors']?'Unavailable':vendors.length})</span>
          </button>

          <button
            type="button"
            aria-pressed={activeTab === 'leases'}
              onClick={() => handleTabChange('leases')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'leases'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-[#64748B] hover:text-[#334155] hover:bg-[#F1F5F9]'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Lease Agreements ({pendingLists['leases']?'…':loadErrors['leases']?'Unavailable':leases.length})</span>
          </button>

          <button
            type="button"
            aria-pressed={activeTab === 'rent-dues'}
              onClick={() => handleTabChange('rent-dues')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'rent-dues'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-[#64748B] hover:text-[#334155] hover:bg-[#F1F5F9]'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Rent Dues & Collections ({pendingLists['rent-dues']?'…':loadErrors['rent-dues']?'Unavailable':rentDues.length})</span>
          </button>
        </div>
      </div>

      {/* Tab Panels */}
      {loadErrors[activeTab] ? <div role="alert" className="rounded-xl border border-red-200 bg-white p-4 text-sm text-red-800">Could not load {activeTab}: {loadErrors[activeTab]} <button type="button" onClick={handleRefresh} className="ml-2 underline font-semibold">Retry</button></div> : <div>
        {activeTab === 'spaces' && (
          <NfrSpacesPanel
            spaces={spaces}
            loading={isLoadingList}
            filters={filters.spaces}
            onFilterChange={(newF: Partial<{ nfrType: string; status: string }>) =>
              setFilters((prev) => ({ ...prev, spaces: { ...prev.spaces, ...newF } }))
            }
            onResetFilters={() =>
              setFilters((prev) => ({
                ...prev,
                spaces: { nfrType: '', status: '' },
              }))
            }
            onCreateSpace={() => {
              setEditingSpace(null);
              setIsSpaceModalOpen(true);
            }}
            onEditSpace={(space: NfrSpace) => {
              setEditingSpace(space);
              setIsSpaceModalOpen(true);
            }}
          />
        )}

        {activeTab === 'vendors' && (
          <NfrVendorsPanel
            vendors={vendors}
            loading={isLoadingList}
            filters={filters.vendors}
            onFilterChange={(newF: Partial<{ search: string; status: string }>) =>
              setFilters((prev) => ({ ...prev, vendors: { ...prev.vendors, ...newF } }))
            }
            onResetFilters={() =>
              setFilters((prev) => ({
                ...prev,
                vendors: { search: '', status: '' },
              }))
            }
            onCreateVendor={() => {
              setEditingVendor(null);
              setIsVendorModalOpen(true);
            }}
            onEditVendor={(vendor: NfrVendor) => {
              setEditingVendor(vendor);
              setIsVendorModalOpen(true);
            }}
          />
        )}

        {activeTab === 'leases' && (
          <NfrLeasesPanel
            leases={leases}
            spaces={spaces}
            vendors={vendors}
            isLoading={isLoadingList}
            filters={filters.leases}
            onFilterChange={(newF) =>
              setFilters((prev) => ({ ...prev, leases: { ...prev.leases, ...newF } }))
            }
            onResetFilters={() =>
              setFilters((prev) => ({
                ...prev,
                leases: {
                  spaceId: '',
                  vendorId: '',
                  status: '',
                  nfrType: '',
                  expiredOnly: false,
                },
              }))
            }
            onCreateLease={() => {
              setEditingLease(null);
              setIsLeaseModalOpen(true);
            }}
            onEditLease={(lease) => {
              setEditingLease(lease);
              setIsLeaseModalOpen(true);
            }}
            onTerminateLease={(lease) => {
              setTerminatingLease(lease);
            }}
            onSelectLease={(lease) => {
              setSelectedLeaseId(lease.id);
            }}
            onGenerateDue={(lease) => {
              setGeneratingDueLease(lease);
            }}
          />
        )}

        {activeTab === 'rent-dues' && (
          <NfrRentDuesPanel
            rentDues={rentDues}
            leases={leases}
            spaces={spaces}
            vendors={vendors}
            isLoading={isLoadingList}
            filters={filters.rentDues}
            onFilterChange={(newF) =>
              setFilters((prev) => ({ ...prev, rentDues: { ...prev.rentDues, ...newF } }))
            }
            onResetFilters={() =>
              setFilters((prev) => ({
                ...prev,
                rentDues: {
                  leaseId: '',
                  vendorId: '',
                  spaceId: '',
                  billingMonth: '',
                  paymentStatus: '',
                  overdueOnly: false,
                  fromDate: '',
                  toDate: '',
                },
              }))
            }
            onSelectDue={(due) => {
              setSelectedDueId(due.id);
            }}
            onRecordPayment={(due) => {
              setPayingDue(due);
            }}
          />
        )}
      </div>}

      {/* Space Modal (Create/Edit) */}
      <NfrSpaceModal
        isOpen={isSpaceModalOpen}
        spaceToEdit={editingSpace}
        outletId={selectedOutletId}
        onClose={() => {
          setIsSpaceModalOpen(false);
          setEditingSpace(null);
        }}
        onSuccess={(msg: string) => {
          setIsSpaceModalOpen(false);
          setEditingSpace(null);
          showFeedback('success', msg);
          loadWorkspaceData(selectedOutletId, filters);
        }}
      />

      {/* Vendor Modal (Create/Edit) */}
      <NfrVendorModal
        isOpen={isVendorModalOpen}
        vendorToEdit={editingVendor}
        outletId={selectedOutletId}
        onClose={() => {
          setIsVendorModalOpen(false);
          setEditingVendor(null);
        }}
        onSuccess={(msg: string) => {
          setIsVendorModalOpen(false);
          setEditingVendor(null);
          showFeedback('success', msg);
          loadWorkspaceData(selectedOutletId, filters);
        }}
      />

      {/* Lease Modal (Create/Edit) */}
      <NfrLeaseModal
        isOpen={isLeaseModalOpen}
        leaseToEdit={editingLease}
        outletId={selectedOutletId}
        spaces={spaces}
        vendors={vendors}
        onClose={() => {
          setIsLeaseModalOpen(false);
          setEditingLease(null);
        }}
        onSuccess={(msg: string) => {
          setIsLeaseModalOpen(false);
          setEditingLease(null);
          showFeedback('success', msg);
          loadWorkspaceData(selectedOutletId, filters);
          setLeaseDetailRefreshKey((k) => k + 1);
        }}
        onConflict={() => {
          setIsLeaseModalOpen(false);
          setEditingLease(null);
          loadWorkspaceData(selectedOutletId, filters);
        }}
      />

      {/* Lease Detail Drawer */}
      {selectedLeaseId && (
        <NfrLeaseDetailPanel
          leaseId={selectedLeaseId}
          outletId={selectedOutletId}
          refreshKey={leaseDetailRefreshKey}
          spaces={spaces}
          vendors={vendors}
          onClose={() => setSelectedLeaseId(null)}
          onEditLease={(lease) => {
            setEditingLease(lease);
            setIsLeaseModalOpen(true);
          }}
          onTerminateLease={(lease) => {
            setTerminatingLease(lease);
          }}
          onGenerateDue={(lease) => {
            setGeneratingDueLease(lease);
          }}
        />
      )}

      {/* Lease Terminate Modal */}
      {terminatingLease && (
        <NfrLeaseTerminateModal
          lease={terminatingLease}
          onClose={() => setTerminatingLease(null)}
          onSuccess={(msg) => {
            setTerminatingLease(null);
            showFeedback('success', msg);
            loadWorkspaceData(selectedOutletId, filters);
            setLeaseDetailRefreshKey((k) => k + 1);
          }}
          onConflict={() => {
            setTerminatingLease(null);
            loadWorkspaceData(selectedOutletId, filters);
            setLeaseDetailRefreshKey((k) => k + 1);
          }}
        />
      )}

      {/* Rent Due Generate Modal */}
      {generatingDueLease && (
        <NfrRentDueGenerateModal
          lease={generatingDueLease}
          spaces={spaces}
          vendors={vendors}
          onClose={() => setGeneratingDueLease(null)}
          onSuccess={(msg) => {
            setGeneratingDueLease(null);
            showFeedback('success', msg);
            loadWorkspaceData(selectedOutletId, filters);
          }}
        />
      )}

      {/* Rent Due Detail Drawer */}
      {selectedDueId && (
        <NfrRentDueDetailPanel
          dueId={selectedDueId}
          outletId={selectedOutletId}
          refreshKey={rentDueDetailRefreshKey}
          leases={leases}
          spaces={spaces}
          vendors={vendors}
          onClose={() => setSelectedDueId(null)}
          onRecordPayment={(due) => {
            setPayingDue(due);
          }}
        />
      )}

      {/* Rent Payment Modal */}
      {payingDue && (
        <NfrRentPaymentModal
          due={payingDue}
          outletId={selectedOutletId}
          lease={selectedPayingLease}
          space={selectedPayingSpace}
          vendor={selectedPayingVendor}
          onClose={() => setPayingDue(null)}
          onSuccess={(msg) => {
            setPayingDue(null);
            showFeedback('success', msg);
            loadWorkspaceData(selectedOutletId, filters);
            setRentDueDetailRefreshKey((k) => k + 1);
          }}
          onConflict={() => {
            setPayingDue(null);
            loadWorkspaceData(selectedOutletId, filters);
            setRentDueDetailRefreshKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
};

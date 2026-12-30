import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './operationsModern.css';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Wrench,
  Building2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  Plus,
  ActivitySquare,
  Cpu,
  Activity,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../services/api';
import { PERMISSIONS } from '../../shared/constants';
import {
  EquipmentHealthSummary,
  EquipmentAsset,
  EquipmentTarget,
  EquipmentBreakdownTicket,
} from '../../shared/types';
import { EquipmentHealthPanel } from '../components/equipment/EquipmentHealthPanel';
import { EquipmentTicketsPanel } from '../components/equipment/EquipmentTicketsPanel';
import { EquipmentAssetsPanel } from '../components/equipment/EquipmentAssetsPanel';
import { DgDailyLogPanel } from '../components/equipment/DgDailyLogPanel';
import { EquipmentTicketCreateModal } from '../components/equipment/EquipmentTicketCreateModal';
import { getEquipmentErrorMessage } from '../components/equipment/equipmentUi';
import { useActiveOutlet } from '../context/ActiveOutletContext';

export const EquipmentOperationsPage: React.FC = () => {
  const { hasPermission } = useAuth();

  const canRead = hasPermission(PERMISSIONS.EQUIPMENT_READ);
  const canWriteAssets = hasPermission(PERMISSIONS.EQUIPMENT_ASSETS_WRITE);
  const canCreateTicket = hasPermission(PERMISSIONS.EQUIPMENT_TICKETS_CREATE);
  const canManageTicket = hasPermission(PERMISSIONS.EQUIPMENT_TICKETS_MANAGE);
  const canSignoffTicket = hasPermission(PERMISSIONS.EQUIPMENT_TICKETS_SIGNOFF);

  const { activeOutletId, accessibleOutlets: outlets, loading: loadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;

  const [healthSummary, setHealthSummary] = useState<EquipmentHealthSummary | null>(null);
  const [assets, setAssets] = useState<EquipmentAsset[]>([]);
  const [targets, setTargets] = useState<EquipmentTarget[]>([]);
  const [tickets, setTickets] = useState<EquipmentBreakdownTicket[]>([]);

  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterPriority, setFilterPriority] = useState<string>('');
  const [filterEquipmentType, setFilterEquipmentType] = useState<string>('');

  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'tickets' | 'assets' | 'dg_logs'>('tickets');

  const [isCreateTicketOpen, setIsCreateTicketOpen] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const activeOutletReqRef = useRef<string>('');

  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => setSuccessMessage(null), 4500);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  const buildTicketQuery = (status: string, priority: string, eqType: string) => {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    if (priority) params.append('priority', priority);
    if (eqType) params.append('equipmentType', eqType);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  };

  const loadOutletEquipmentData = useCallback(
    async (
      outletId: string,
      curStatus = filterStatus,
      curPriority = filterPriority,
      curEqType = filterEquipmentType,
      isSilent = false
    ) => {
      if (!outletId || !canRead) return;

      activeOutletReqRef.current = outletId;
      if (!isSilent) {
        setLoadingData(true);
      }

      try {
        const ticketQs = buildTicketQuery(curStatus, curPriority, curEqType);
        const [healthRes, assetsRes, targetsRes, ticketsRes] = await Promise.allSettled([
          apiFetch<EquipmentHealthSummary>(`/api/v1/outlets/${outletId}/equipment/health-summary`),
          apiFetch<EquipmentAsset[]>(`/api/v1/outlets/${outletId}/equipment/assets`),
          apiFetch<EquipmentTarget[]>(`/api/v1/outlets/${outletId}/equipment/targets`),
          apiFetch<EquipmentBreakdownTicket[]>(`/api/v1/outlets/${outletId}/equipment/tickets${ticketQs}`),
        ]);

        if (activeOutletReqRef.current !== outletId) {
          return;
        }

        if (healthRes.status === 'fulfilled' && healthRes.value.success && healthRes.value.data) {
          setHealthSummary(healthRes.value.data);
        }

        if (assetsRes.status === 'fulfilled' && assetsRes.value.success && assetsRes.value.data) {
          setAssets(assetsRes.value.data);
        }

        if (targetsRes.status === 'fulfilled' && targetsRes.value.success && targetsRes.value.data) {
          setTargets(targetsRes.value.data);
        }

        if (ticketsRes.status === 'fulfilled' && ticketsRes.value.success && ticketsRes.value.data) {
          setTickets(ticketsRes.value.data);
        }
      } catch (err: any) {
        if (activeOutletReqRef.current === outletId) {
          setErrorMessage(getEquipmentErrorMessage(err));
        }
      } finally {
        if (activeOutletReqRef.current === outletId) {
          setLoadingData(false);
        }
      }
    },
    [canRead, filterStatus, filterPriority, filterEquipmentType]
  );

  const handleOutletChange = (outletId: string) => {
    setSelectedOutletId(outletId);
    setHealthSummary(null);
    setAssets([]);
    setTargets([]);
    setTickets([]);
    setFilterStatus('');
    setFilterPriority('');
    setFilterEquipmentType('');
    setIsCreateTicketOpen(false);
    setErrorMessage(null);
  };

  useEffect(() => {
    if (selectedOutletId && canRead) {
      loadOutletEquipmentData(selectedOutletId);
    }
  }, [selectedOutletId, canRead, loadOutletEquipmentData]);

  const handleRefreshTicketsAndHealth = async () => {
    if (!selectedOutletId) return;
    try {
      const ticketQs = buildTicketQuery(filterStatus, filterPriority, filterEquipmentType);
      const [healthRes, ticketsRes] = await Promise.allSettled([
        apiFetch<EquipmentHealthSummary>(`/api/v1/outlets/${selectedOutletId}/equipment/health-summary`),
        apiFetch<EquipmentBreakdownTicket[]>(`/api/v1/outlets/${selectedOutletId}/equipment/tickets${ticketQs}`),
      ]);
      if (healthRes.status === 'fulfilled' && healthRes.value.success && healthRes.value.data) {
        setHealthSummary(healthRes.value.data);
      }
      if (ticketsRes.status === 'fulfilled' && ticketsRes.value.success && ticketsRes.value.data) {
        setTickets(ticketsRes.value.data);
      }
    } catch {
      setErrorMessage('Could not refresh breakdown tickets. Please try again.');
    }
  };

  const handleRefreshAssetsAndTargets = async () => {
    if (!selectedOutletId) return;
    try {
      const [assetsRes, targetsRes, healthRes] = await Promise.allSettled([
        apiFetch<EquipmentAsset[]>(`/api/v1/outlets/${selectedOutletId}/equipment/assets`),
        apiFetch<EquipmentTarget[]>(`/api/v1/outlets/${selectedOutletId}/equipment/targets`),
        apiFetch<EquipmentHealthSummary>(`/api/v1/outlets/${selectedOutletId}/equipment/health-summary`),
      ]);
      if (assetsRes.status === 'fulfilled' && assetsRes.value.success && assetsRes.value.data) {
        setAssets(assetsRes.value.data);
      }
      if (targetsRes.status === 'fulfilled' && targetsRes.value.success && targetsRes.value.data) {
        setTargets(targetsRes.value.data);
      }
      if (healthRes.status === 'fulfilled' && healthRes.value.success && healthRes.value.data) {
        setHealthSummary(healthRes.value.data);
      }
    } catch {
      setErrorMessage('Could not refresh assets list. Please try again.');
    }
  };

  const handleFilterStatusChange = (newStatus: string) => {
    setFilterStatus(newStatus);
    setActiveTab('tickets');
    if (selectedOutletId) {
      loadOutletEquipmentData(selectedOutletId, newStatus, filterPriority, filterEquipmentType, true);
    }
  };

  const handleFilterPriorityChange = (newPriority: string) => {
    setFilterPriority(newPriority);
    setActiveTab('tickets');
    if (selectedOutletId) {
      loadOutletEquipmentData(selectedOutletId, filterStatus, newPriority, filterEquipmentType, true);
    }
  };

  const handleFilterEquipmentTypeChange = (newType: string) => {
    setFilterEquipmentType(newType);
    setActiveTab('tickets');
    if (selectedOutletId) {
      loadOutletEquipmentData(selectedOutletId, filterStatus, filterPriority, newType, true);
    }
  };

  const handleClearFilters = () => {
    setFilterStatus('');
    setFilterPriority('');
    setFilterEquipmentType('');
    setActiveTab('tickets');
    if (selectedOutletId) {
      loadOutletEquipmentData(selectedOutletId, '', '', '', true);
    }
  };

  if (!canRead) {
    return (
      <div className="p-6 md:p-8 max-w-7xl mx-auto">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center max-w-xl mx-auto">
          <div className="w-11 h-11 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-center mx-auto mb-4 text-rose-700">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-bold text-[#17365D] mb-2">Access Restricted</h2>
          <p className="text-sm text-[#64748B]">
            You do not have permission (<code className="text-amber-800 font-semibold text-xs">equipment.read</code>) to view equipment assets and breakdown operations. Please contact your system administrator.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="operations-modern daily-command workspace-command p-4 md:p-6 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="workspace-command-heading flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-[#E2E8F0]">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 bg-orange-50 border border-orange-200 rounded-lg flex items-center justify-center text-[#C45E15] shrink-0">
            <Wrench className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#17365D] tracking-tight">
              Equipment & Breakdowns
            </h1>
            <p className="text-xs text-[#64748B] mt-0.5">
              Track breakdown tickets, technician repairs, auxiliary assets, and DG daily runs
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-[#F8FAFC] px-3 py-2 rounded-lg border border-[#CBD5E1]">
            <Building2 className="w-4 h-4 text-[#64748B] shrink-0" />
            <select
              value={selectedOutletId}
              onChange={(e) => handleOutletChange(e.target.value)}
              disabled={loadingOutlets || outlets.length === 0}
              aria-label="Select outlet"
              className="bg-transparent text-xs font-semibold text-[#17365D] focus:outline-none cursor-pointer max-w-[200px] truncate"
            >
              {loadingOutlets ? (
                <option value="">Loading Outlets...</option>
              ) : outlets.length === 0 ? (
                <option value="">No Accessible Outlets</option>
              ) : (
                outlets.map((outlet) => (
                  <option key={outlet.id} value={outlet.id} className="bg-white text-[#17365D]">
                    {outlet.name} ({outlet.roCode})
                  </option>
                ))
              )}
            </select>
          </div>

          <button
            type="button"
            onClick={() => selectedOutletId && loadOutletEquipmentData(selectedOutletId)}
            disabled={loadingData || !selectedOutletId}
            className="p-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] disabled:opacity-50 text-[#475569] hover:text-[#17365D] rounded-lg border border-[#CBD5E1] transition-colors cursor-pointer"
            title="Refresh Equipment Data"
            aria-label="Refresh equipment data"
          >
            <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin text-[#C45E15]' : ''}`} />
          </button>

          {canCreateTicket && selectedOutletId && (
            <button
              type="button"
              onClick={() => setIsCreateTicketOpen(true)}
              className="px-4 py-2 bg-[#C45E15] hover:bg-[#A64F11] text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Report Breakdown</span>
            </button>
          )}
        </div>
      </div>

      <WorkspaceCommandContext module="equipment" />

      {/* Error Banner */}
      {errorMessage && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-rose-800 hover:bg-rose-100 text-xs font-semibold px-2 py-1 rounded-md cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* No Outlets Empty State */}
      {!loadingOutlets && outlets.length === 0 && (
        <div className="p-12 text-center bg-white border border-[#E2E8F0] rounded-xl">
          <Building2 className="w-9 h-9 text-[#94A3B8] mx-auto mb-3" />
          <h3 className="text-base font-bold text-[#17365D] mb-1">No Accessible Outlets</h3>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            You do not currently have access to any retail outlets. Please check your role assignments.
          </p>
        </div>
      )}

      {selectedOutletId && (
        <>
          <EquipmentHealthPanel
            summary={healthSummary}
            loading={loadingData && !healthSummary}
            activeStatus={filterStatus}
            activePriority={filterPriority}
            activeEquipmentType={filterEquipmentType}
            onSelectStatus={handleFilterStatusChange}
            onSelectPriority={handleFilterPriorityChange}
            onSelectEquipmentType={handleFilterEquipmentTypeChange}
            onResetFilters={handleClearFilters}
          />

          {/* Clean Enterprise Tabs */}
          <div className="workspace-command-tabs flex flex-wrap items-center gap-1 border-b border-[#E2E8F0]">
            {[
              {
                id: 'tickets' as const,
                label: 'Breakdowns & Tickets',
                icon: ActivitySquare,
                count: tickets.length,
              },
              {
                id: 'assets' as const,
                label: 'Auxiliary Assets',
                icon: Cpu,
                count: assets.length,
              },
              {
                id: 'dg_logs' as const,
                label: 'DG Daily Operations',
                icon: Activity,
                count: null,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer -mb-px ${
                    isActive
                      ? 'border-[#C45E15] text-[#17365D]'
                      : 'border-transparent text-[#64748B] hover:text-[#17365D]'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-[#C45E15]' : 'text-[#64748B]'}`} />
                  <span>{tab.label}</span>
                  {tab.count !== null && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                        isActive ? 'bg-orange-50 text-[#C45E15]' : 'bg-[#F1F5F9] text-[#475569]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div>
            {activeTab === 'tickets' && (
              <EquipmentTicketsPanel
                tickets={tickets}
                loading={loadingData}
                outletId={selectedOutletId}
                targets={targets}
                canCreateTicket={canCreateTicket}
                canManage={canManageTicket}
                canSignoff={canSignoffTicket}
                filterStatus={filterStatus}
                filterPriority={filterPriority}
                filterEquipmentType={filterEquipmentType}
                onFilterStatusChange={handleFilterStatusChange}
                onFilterPriorityChange={handleFilterPriorityChange}
                onFilterEquipmentTypeChange={handleFilterEquipmentTypeChange}
                onClearFilters={handleClearFilters}
                onRefreshData={handleRefreshTicketsAndHealth}
              />
            )}

            {activeTab === 'assets' && (
              <EquipmentAssetsPanel
                outletId={selectedOutletId}
                assets={assets}
                isLoading={loadingData}
                canWriteAssets={canWriteAssets}
                onRefresh={handleRefreshAssetsAndTargets}
                onAssetSaved={() => {
                  setSuccessMessage('Equipment asset saved successfully.');
                  handleRefreshAssetsAndTargets();
                }}
              />
            )}

            {activeTab === 'dg_logs' && <DgDailyLogPanel outletId={selectedOutletId} />}
          </div>
        </>
      )}

      {/* Single Primary Report Breakdown Modal */}
      {isCreateTicketOpen && selectedOutletId && (
        <EquipmentTicketCreateModal
          isOpen={isCreateTicketOpen}
          onClose={() => setIsCreateTicketOpen(false)}
          outletId={selectedOutletId}
          targets={targets}
          onTicketCreated={(createdTicket) => {
            setSuccessMessage(
              createdTicket
                ? `Breakdown ticket #${createdTicket.id.slice(0, 8)} reported.`
                : 'Breakdown ticket reported.'
            );
            handleRefreshTicketsAndHealth();
          }}
        />
      )}

      {/* Toast Notification */}
      {successMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-emerald-800 text-white text-xs font-medium shadow-lg"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{successMessage}</span>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            aria-label="Dismiss notification"
            className="ml-1 text-emerald-200 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

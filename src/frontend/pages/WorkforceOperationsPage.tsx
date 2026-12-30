import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './operationsModern.css';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Users,
  Building2,
  RefreshCw,
  Tag,
  Layers,
  Calendar,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  ClipboardCheck,
  Fuel,
  MapPin,
  Shirt,
} from 'lucide-react';
import type {
  RetailOutlet,
  HrManpowerSummary,
  HrStaff,
  HrDesignation,
  HrManpowerSanction,
  HrRosterAssignment,
  ShiftTemplate,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { PERMISSIONS, PermissionCode } from '../../shared/constants';
import { apiFetch } from '../services/api';
import {
  HrWorkspaceTab,
  HrFilterState,
  getResetHrFilters,
  getHrTabResetTargets,
  buildHrDesignationQueryParams,
  buildHrStaffQueryParams,
  buildHrRosterQueryParams,
  validateHrJoinedDateRange,
  validateHrRosterDateRange,
  canRequestHrStaffList,
  canRequestHrRosterList,
  getHrErrorMessage,
} from '../components/hr/hrUi';
import { HrManpowerSummaryPanel } from '../components/hr/HrManpowerSummaryPanel';
import { AdminDeleteDialog, type AdminDeleteTarget } from '../components/common/AdminDeleteDialog';
import { HrStaffPanel } from '../components/hr/HrStaffPanel';
import { HrStaffModal } from '../components/hr/HrStaffModal';
import { HrStaffDetailPanel } from '../components/hr/HrStaffDetailPanel';
import { HrDesignationsPanel } from '../components/hr/HrDesignationsPanel';
import { HrDesignationModal } from '../components/hr/HrDesignationModal';
import { HrManpowerPanel } from '../components/hr/HrManpowerPanel';
import { HrManpowerSanctionModal } from '../components/hr/HrManpowerSanctionModal';
import { HrRosterPanel } from '../components/hr/HrRosterPanel';
import { HrRosterModal } from '../components/hr/HrRosterModal';
import { HrRosterDetailPanel } from '../components/hr/HrRosterDetailPanel';
import { HrRosterCancelModal } from '../components/hr/HrRosterCancelModal';
import { HrAttendancePanel } from '../components/hr/HrAttendancePanel';
import { HrGeofencePanel } from '../components/hr/HrGeofencePanel';
import { HrNozzleAssignmentsPanel } from '../components/hr/HrNozzleAssignmentsPanel';
import { HrUniformManagementPanel } from '../components/hr/HrUniformManagementPanel';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { GroupedWorkspaceNav } from '../components/common/GroupedWorkspaceNav';

export const WorkforceOperationsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const [deleteTarget, setDeleteTarget] = useState<AdminDeleteTarget | null>(null);

  // Permission flags
  const canReadHr = hasPermission(PERMISSIONS.HR_READ as PermissionCode);
  const canWriteStaff = hasPermission(PERMISSIONS.HR_STAFF_WRITE as PermissionCode);
  const canCreateStaff = canWriteStaff || hasPermission(PERMISSIONS.HR_STAFF_CREATE);
  const canWriteManpower = hasPermission(PERMISSIONS.HR_MANPOWER_WRITE as PermissionCode);
  const canWriteRoster = hasPermission(PERMISSIONS.HR_ROSTER_WRITE as PermissionCode);
  const canReadShiftTemplates = hasPermission(PERMISSIONS.SHIFT_TEMPLATES_READ as PermissionCode);
  const canReadAttendance = hasPermission(PERMISSIONS.HR_ATTENDANCE_READ as PermissionCode);
  const canWriteAttendance = hasPermission(PERMISSIONS.HR_ATTENDANCE_WRITE as PermissionCode);
  const canWriteGeofence = hasPermission(PERMISSIONS.HR_GEOFENCE_WRITE as PermissionCode);
  const canWriteNozzleAssignment = hasPermission(PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE as PermissionCode);
  const canReadNozzles = hasPermission(PERMISSIONS.NOZZLES_READ as PermissionCode);
  const canReadUniform = hasPermission(PERMISSIONS.HR_UNIFORM_READ as PermissionCode);
  const canWriteUniformInventory = hasPermission(PERMISSIONS.HR_UNIFORM_INVENTORY_WRITE as PermissionCode);
  const canWriteUniformIssue = hasPermission(PERMISSIONS.HR_UNIFORM_ISSUE_WRITE as PermissionCode);

  // Outlets
  const { activeOutletId, accessibleOutlets: outlets, loading: isLoadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  useEffect(() => { setDeleteTarget(null); }, [selectedOutletId]);
  const setSelectedOutletId = setActiveOutletId;

  // Stale Request Protection Ref
  const activeOutletReqRef = useRef<string>('');
  const loadSequences=useRef({core:0,staff:0,designations:0,roster:0});
  const scopeRef=useRef(selectedOutletId);
  scopeRef.current=selectedOutletId;

  // Active Tab
  const [activeTab, setActiveTab] = useState<HrWorkspaceTab>('staff');

  // Master Reference Data (Unfiltered)
  const [staffReferenceList, setStaffReferenceList] = useState<HrStaff[]>([]);
  const [designationReferenceList, setDesignationReferenceList] = useState<HrDesignation[]>([]);

  // Filtered Display Data
  const [staffList, setStaffList] = useState<HrStaff[]>([]);
  const [designationList, setDesignationList] = useState<HrDesignation[]>([]);
  const [rosterList, setRosterList] = useState<HrRosterAssignment[]>([]);

  // Core Data
  const [summary, setSummary] = useState<HrManpowerSummary | null>(null);
  const [sanctions, setSanctions] = useState<HrManpowerSanction[]>([]);
  const [shiftTemplates, setShiftTemplates] = useState<ShiftTemplate[]>([]);

  // Loading States
  const [isLoadingCore, setIsLoadingCore] = useState<boolean>(false);
  const [isLoadingStaff, setIsLoadingStaff] = useState<boolean>(false);
  const [isLoadingDesignations, setIsLoadingDesignations] = useState<boolean>(false);
  const [isLoadingRoster, setIsLoadingRoster] = useState<boolean>(false);
  const [isRefreshingAll, setIsRefreshingAll] = useState<boolean>(false);

  // Feedback Notification
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Filters
  const [filters, setFilters] = useState<HrFilterState>(getResetHrFilters());

  // Modals & Detail Drawers State
  // Staff
  const [isStaffModalOpen, setIsStaffModalOpen] = useState(false);
  const [staffModalMode, setStaffModalMode] = useState<'create' | 'edit'>('create');
  const [editingStaff, setEditingStaff] = useState<HrStaff | null>(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [staffDetailRefreshKey, setStaffDetailRefreshKey] = useState<number>(0);

  // Designation
  const [isDesignationModalOpen, setIsDesignationModalOpen] = useState(false);
  const [designationModalMode, setDesignationModalMode] = useState<'create' | 'edit'>('create');
  const [editingDesignation, setEditingDesignation] = useState<HrDesignation | null>(null);

  // Manpower Sanctions
  const [isSanctionModalOpen, setIsSanctionModalOpen] = useState(false);
  const [sanctionModalMode, setSanctionModalMode] = useState<'create' | 'edit'>('create');
  const [editingSanction, setEditingSanction] = useState<HrManpowerSanction | null>(null);
  const [initialSanctionDesignationId, setInitialSanctionDesignationId] = useState<string | null>(null);

  // Roster
  const [isRosterModalOpen, setIsRosterModalOpen] = useState(false);
  const [rosterModalMode, setRosterModalMode] = useState<'create' | 'edit'>('create');
  const [editingRoster, setEditingRoster] = useState<HrRosterAssignment | null>(null);
  const [selectedRosterId, setSelectedRosterId] = useState<string | null>(null);
  const [rosterDetailRefreshKey, setRosterDetailRefreshKey] = useState<number>(0);
  const [cancellingRoster, setCancellingRoster] = useState<HrRosterAssignment | null>(null);

  // Phase 5B & 5C Refresh Keys
  const [attendanceRefreshKey, setAttendanceRefreshKey] = useState<number>(0);
  const [geofenceRefreshKey, setGeofenceRefreshKey] = useState<number>(0);
  const [nozzleAssignmentRefreshKey, setNozzleAssignmentRefreshKey] = useState<number>(0);
  const [uniformRefreshKey, setUniformRefreshKey] = useState<number>(0);

  // Helper to show auto-dismissing notifications
  const showFeedback = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback(prev => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  // Internal tab switch handler with state isolation
  const handleTabChange = (nextTab: HrWorkspaceTab) => {
    const targets = getHrTabResetTargets(nextTab);
    if (targets.closeStaffUi) {
      setSelectedStaffId(null);
      setEditingStaff(null);
      setIsStaffModalOpen(false);
    }
    if (targets.closeDesignationUi) {
      setEditingDesignation(null);
      setIsDesignationModalOpen(false);
    }
    if (targets.closeManpowerUi) {
      setEditingSanction(null);
      setInitialSanctionDesignationId(null);
      setIsSanctionModalOpen(false);
    }
    if (targets.closeRosterUi) {
      setSelectedRosterId(null);
      setEditingRoster(null);
      setIsRosterModalOpen(false);
      setCancellingRoster(null);
    }
    setActiveTab(nextTab);
  };

  // 2. Focused Loaders (Instruction 11 & 12)
  const loadHrCoreData = useCallback(
    async (outletId: string) => {
      if (!outletId || !canReadHr) return;

      activeOutletReqRef.current = outletId;
      const seq=++loadSequences.current.core;
      const current=()=>scopeRef.current===outletId&&activeOutletReqRef.current===outletId&&loadSequences.current.core===seq;
      setIsLoadingCore(true);

      const summaryPromise = apiFetch<HrManpowerSummary>(
        `/api/v1/outlets/${outletId}/hr/manpower-summary`
      );
      const staffRefPromise = apiFetch<HrStaff[]>(`/api/v1/outlets/${outletId}/hr/staff`);
      const desigRefPromise = apiFetch<HrDesignation[]>('/api/v1/hr/designations?status=ACTIVE');
      const sanctionsPromise = apiFetch<HrManpowerSanction[]>(
        `/api/v1/outlets/${outletId}/hr/manpower-sanctions`
      );
      const shiftTemplatesPromise = canReadShiftTemplates
        ? apiFetch<ShiftTemplate[]>('/api/v1/shift-templates?status=ACTIVE')
        : Promise.resolve({ success: false, data: [] });

      try {
        const [
          summaryRes,
          staffRefRes,
          desigRefRes,
          sanctionsRes,
          shiftTemplatesRes,
        ] = await Promise.allSettled([
          summaryPromise,
          staffRefPromise,
          desigRefPromise,
          sanctionsPromise,
          shiftTemplatesPromise,
        ]);

        if (!current()) return;

        if (summaryRes.status === 'fulfilled' && summaryRes.value.success && summaryRes.value.data) {
          setSummary(summaryRes.value.data);
        } else {
          setSummary(null);
        }

        if (
          staffRefRes.status === 'fulfilled' &&
          staffRefRes.value.success &&
          Array.isArray(staffRefRes.value.data)
        ) {
          setStaffReferenceList(staffRefRes.value.data);
        } else {
          setStaffReferenceList([]);
        }

        if (
          desigRefRes.status === 'fulfilled' &&
          desigRefRes.value.success &&
          Array.isArray(desigRefRes.value.data)
        ) {
          setDesignationReferenceList(desigRefRes.value.data);
        } else {
          setDesignationReferenceList([]);
        }

        if (
          sanctionsRes.status === 'fulfilled' &&
          sanctionsRes.value.success &&
          Array.isArray(sanctionsRes.value.data)
        ) {
          setSanctions(sanctionsRes.value.data);
        } else {
          setSanctions([]);
        }

        if (
          shiftTemplatesRes.status === 'fulfilled' &&
          shiftTemplatesRes.value.success &&
          Array.isArray(shiftTemplatesRes.value.data)
        ) {
          setShiftTemplates(shiftTemplatesRes.value.data);
        } else {
          setShiftTemplates([]);
        }
      } catch (err: any) {
        if (current()) {
          showFeedback('error', getHrErrorMessage(err));
        }
      } finally {
        if (current()) {
          setIsLoadingCore(false);
        }
      }
    },
    [canReadHr, canReadShiftTemplates, showFeedback]
  );

  const loadFilteredStaff = useCallback(
    async (outletId: string, staffFilters: HrFilterState['staff']) => {
      if (!outletId || !canReadHr) return;

      if (!canRequestHrStaffList(staffFilters)) {
        showFeedback('error', 'Joined From date cannot be after Joined To date.');
        return;
      }

      activeOutletReqRef.current = outletId;
      const seq=++loadSequences.current.staff;
      const current=()=>scopeRef.current===outletId&&activeOutletReqRef.current===outletId&&loadSequences.current.staff===seq;
      setIsLoadingStaff(true);
      const query = buildHrStaffQueryParams(staffFilters);

      try {
        const res = await apiFetch<HrStaff[]>(`/api/v1/outlets/${outletId}/hr/staff${query}`);
        if (!current()) return;
        if (res.success && Array.isArray(res.data)) {
          setStaffList(res.data);
        } else {
          setStaffList([]);
        }
      } catch (err: any) {
        if (current()) {
          showFeedback('error', getHrErrorMessage(err));
        }
      } finally {
        if (current()) {
          setIsLoadingStaff(false);
        }
      }
    },
    [canReadHr, showFeedback]
  );

  const loadFilteredDesignations = useCallback(
    async (outletId: string, desigFilters: HrFilterState['designations']) => {
      if (!outletId || !canReadHr) return;

      activeOutletReqRef.current = outletId;
      const seq=++loadSequences.current.designations;
      const current=()=>scopeRef.current===outletId&&activeOutletReqRef.current===outletId&&loadSequences.current.designations===seq;
      setIsLoadingDesignations(true);
      const query = buildHrDesignationQueryParams(desigFilters);

      try {
        const res = await apiFetch<HrDesignation[]>(
          `/api/v1/hr/designations${query}`
        );
        if (!current()) return;
        if (res.success && Array.isArray(res.data)) {
          setDesignationList(res.data);
        } else {
          setDesignationList([]);
        }
      } catch (err: any) {
        if (current()) {
          showFeedback('error', getHrErrorMessage(err));
        }
      } finally {
        if (current()) {
          setIsLoadingDesignations(false);
        }
      }
    },
    [canReadHr, showFeedback]
  );

  const loadFilteredRoster = useCallback(
    async (outletId: string, rosterFilters: HrFilterState['roster']) => {
      if (!outletId || !canReadHr) return;

      if (!canRequestHrRosterList(rosterFilters)) {
        showFeedback('error', 'From date cannot be after To date.');
        return;
      }

      activeOutletReqRef.current = outletId;
      const seq=++loadSequences.current.roster;
      const current=()=>scopeRef.current===outletId&&activeOutletReqRef.current===outletId&&loadSequences.current.roster===seq;
      setIsLoadingRoster(true);
      const query = buildHrRosterQueryParams(rosterFilters);

      try {
        const res = await apiFetch<HrRosterAssignment[]>(
          `/api/v1/outlets/${outletId}/hr/roster${query}`
        );
        if (!current()) return;
        if (res.success && Array.isArray(res.data)) {
          setRosterList(res.data);
        } else {
          setRosterList([]);
        }
      } catch (err: any) {
        if (current()) {
          showFeedback('error', getHrErrorMessage(err));
        }
      } finally {
        if (current()) {
          setIsLoadingRoster(false);
        }
      }
    },
    [canReadHr, showFeedback]
  );

  // 3. Trigger initial core and filtered data load on outlet change
  useEffect(() => {
    if (selectedOutletId) {
      loadHrCoreData(selectedOutletId);
    }
  }, [selectedOutletId, loadHrCoreData]);

  // Effect for staff filter changes
  useEffect(() => {
    if (selectedOutletId) {
      loadFilteredStaff(selectedOutletId, filters.staff);
    }
  }, [selectedOutletId, filters.staff, loadFilteredStaff]);

  // Effect for designation filter changes
  useEffect(() => {
    if (selectedOutletId) {
      loadFilteredDesignations(selectedOutletId, filters.designations);
    }
  }, [selectedOutletId, filters.designations, loadFilteredDesignations]);

  // Effect for roster filter changes
  useEffect(() => {
    if (selectedOutletId) {
      loadFilteredRoster(selectedOutletId, filters.roster);
    }
  }, [selectedOutletId, filters.roster, loadFilteredRoster]);

  // Handle Outlet Change with complete state reset (Instruction 17)
  const handleOutletChange = (newOutletId: string) => {
    if (newOutletId === selectedOutletId) return;

    activeOutletReqRef.current = newOutletId;

    setSummary(null);
    setStaffReferenceList([]);
    setStaffList([]);
    setDesignationReferenceList([]);
    setDesignationList([]);
    setSanctions([]);
    setRosterList([]);
    setShiftTemplates([]);

    setSelectedStaffId(null);
    setEditingStaff(null);
    setIsStaffModalOpen(false);
    setDeleteTarget(null);

    setEditingDesignation(null);
    setIsDesignationModalOpen(false);

    setEditingSanction(null);
    setInitialSanctionDesignationId(null);
    setIsSanctionModalOpen(false);

    setSelectedRosterId(null);
    setEditingRoster(null);
    setIsRosterModalOpen(false);
    setCancellingRoster(null);

    setFeedback(null);
    setFilters(getResetHrFilters());
    setStaffDetailRefreshKey(0);
    setRosterDetailRefreshKey(0);
    setUniformRefreshKey(0);

    setSelectedOutletId(newOutletId);
  };

  // Filter change handlers
  const handleStaffFilterChange = (key: string, value: string) => {
    setFilters(prev => ({
      ...prev,
      staff: {
        ...prev.staff,
        [key]: value,
      },
    }));
  };

  const handleDesignationFilterChange = (key: string, value: string) => {
    setFilters(prev => ({
      ...prev,
      designations: {
        ...prev.designations,
        [key]: value,
      },
    }));
  };

  const handleRosterFilterChange = (key: string, value: string) => {
    setFilters(prev => ({
      ...prev,
      roster: {
        ...prev.roster,
        [key]: value,
      },
    }));
  };

  // Date range validations
  const staffDateValidation = validateHrJoinedDateRange(
    filters.staff.joinedFrom,
    filters.staff.joinedTo
  );
  const rosterDateValidation = validateHrRosterDateRange(
    filters.roster.fromDate,
    filters.roster.toDate
  );

  // Mutation success handlers
  const handleStaffSaved = (saved: HrStaff) => {
    showFeedback(
      'success',
      `Staff member ${saved.fullName} (${saved.employeeCode}) saved successfully.`
    );
    setStaffDetailRefreshKey(k => k + 1);
    if (selectedOutletId) {
      loadHrCoreData(selectedOutletId);
      loadFilteredStaff(selectedOutletId, filters.staff);
    }
  };

  const handleDesignationSaved = (saved: HrDesignation) => {
    showFeedback(
      'success',
      `Designation ${saved.name} (${saved.code}) saved successfully.`
    );
    if (selectedOutletId) {
      loadHrCoreData(selectedOutletId);
      loadFilteredDesignations(selectedOutletId, filters.designations);
    }
  };

  const handleSanctionSaved = (saved: HrManpowerSanction) => {
    showFeedback('success', 'Manpower sanction saved successfully.');
    setInitialSanctionDesignationId(null);
    if (selectedOutletId) {
      loadHrCoreData(selectedOutletId);
    }
  };

  const handleRosterSaved = (saved: HrRosterAssignment) => {
    showFeedback('success', 'Shift roster assignment saved successfully.');
    setRosterDetailRefreshKey(k => k + 1);
    if (selectedOutletId) {
      loadFilteredRoster(selectedOutletId, filters.roster);
    }
  };

  const handleRosterCancelled = (cancelled: HrRosterAssignment) => {
    showFeedback('success', 'Shift roster assignment cancelled.');
    setRosterDetailRefreshKey(k => k + 1);
    if (selectedOutletId) {
      loadFilteredRoster(selectedOutletId, filters.roster);
    }
  };

  // Access restricted guard
  if (!canReadHr) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-700 mb-4 shadow-sm">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-[#17365D] mb-2">Access Restricted</h2>
        <p className="text-xs text-[#64748B] max-w-md mb-6 leading-relaxed">
          You do not have the required permissions (<code>hr.read</code>) to access the Workforce & Shift Roster management workspace.
        </p>
      </div>
    );
  }

  return (
    <div className="operations-modern daily-command workspace-command min-h-screen bg-[#F8FAFC] text-[#17365D] p-4 sm:p-6 lg:p-8">
      {/* Workspace Header */}
      <div className="workspace-command-heading flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E2E8F0] pb-6">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#C45E15] shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-[#17365D] tracking-tight">
                Workforce & Shift Roster
              </h1>
              
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Manage staff, daily shift duties and uniform inventory.
            </p>
          </div>
        </div>

        {/* Outlet Selector & Refresh Button */}
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="relative flex-1 min-w-0 sm:min-w-[280px]">
            <Building2 className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
            <select
              aria-label="Workforce retail outlet"
              value={selectedOutletId}
              onChange={e => handleOutletChange(e.target.value)}
              disabled={isLoadingOutlets || outlets.length === 0}
              className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#17365D] focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500 disabled:opacity-50 appearance-none shadow-sm cursor-pointer"
            >
              {outlets.map(o => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.roCode})
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={async () => {
              if (selectedOutletId) {
                setIsRefreshingAll(true);
                await Promise.all([
                  loadHrCoreData(selectedOutletId),
                  loadFilteredStaff(selectedOutletId, filters.staff),
                  loadFilteredDesignations(selectedOutletId, filters.designations),
                  loadFilteredRoster(selectedOutletId, filters.roster),
                ]);
                if (activeTab === 'attendance') setAttendanceRefreshKey(k => k + 1);
                if (activeTab === 'geofence') setGeofenceRefreshKey(k => k + 1);
                if (activeTab === 'nozzle-assignment') setNozzleAssignmentRefreshKey(k => k + 1);
                if (activeTab === 'uniforms') setUniformRefreshKey(k => k + 1);
                setIsRefreshingAll(false);
                showFeedback('success', 'Workspace refreshed successfully.');
              }
            }}
            disabled={isRefreshingAll || !selectedOutletId}
            className="p-2.5 rounded-xl bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569] hover:text-[#17365D] transition disabled:opacity-50 shadow-sm"
            title="Refresh Workspace Data"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshingAll ? 'animate-spin text-[#B8530D]' : ''}`} />
          </button>
        </div>
      </div>
      <WorkspaceCommandContext module="workforce" />

      {/* Feedback Banner (Error) & Toast (Success) */}
      {feedback?.type === 'error' && (
        <div
          role="alert"
          className="mt-4 p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 flex items-center gap-2.5 text-xs font-medium shadow-sm"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
          <span>{feedback.message}</span>
        </div>
      )}
      {feedback?.type === 'success' && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm p-3.5 rounded-xl border border-emerald-200 bg-white text-emerald-900 flex items-center gap-2.5 text-xs font-semibold shadow-lg"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Authoritative Manpower Summary Panel */}
      {activeTab==='manpower'?<HrManpowerSummaryPanel summary={summary} isLoading={isLoadingCore} />:<details className="rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-[#17365D]">View manpower overview</summary><div className="p-4"><HrManpowerSummaryPanel summary={summary} isLoading={isLoadingCore} /></div></details>}

      {/* Internal Navigation Tabs */}
      <GroupedWorkspaceNav<HrWorkspaceTab> label="Workforce navigation" active={activeTab} onChange={handleTabChange}
        disabled={isStaffModalOpen || isDesignationModalOpen || isSanctionModalOpen || isRosterModalOpen || !!cancellingRoster}
        groups={[
          {id:'people',label:'People & Staffing',items:[
            {id:'staff',label:'Staff Directory',icon:Users},
            {id:'manpower',label:'Manpower Allocation',icon:Layers},
            {id:'designations',label:'Designations',icon:Tag}]},
          {id:'duties',label:'Shift Duties',items:[
            {id:'roster',label:'Shift Roster',icon:Calendar},
            ...(canReadAttendance ? [{id:'attendance' as const,label:'Attendance',icon:ClipboardCheck},{id:'nozzle-assignment' as const,label:'Nozzle Assignment',icon:Fuel}] : [])]},
          {id:'uniforms',label:'Uniforms',items:canReadUniform?[{id:'uniforms',label:'Uniform Management',icon:Shirt}]:[]},
          {id:'settings',label:'Attendance Settings',items:canReadAttendance?[{id:'geofence',label:'Geofence',icon:MapPin}]:[]},
        ]} />

      {/* Main Tab Panels Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          className={
            (activeTab === 'staff' && selectedStaffId) || (activeTab === 'roster' && selectedRosterId)
              ? 'lg:col-span-7 xl:col-span-8 space-y-6'
              : 'lg:col-span-12 space-y-6'
          }
        >
          {deleteTarget && userCtx?.isGlobalAdmin && <AdminDeleteDialog key={deleteTarget.endpoint} target={deleteTarget}
            onClose={()=>setDeleteTarget(null)}
            onDeleted={()=>{
              showFeedback('success', deleteTarget.name+' ('+deleteTarget.code+') permanently deleted.');
              setDeleteTarget(null);setSelectedStaffId(null);
              if(selectedOutletId){void loadHrCoreData(selectedOutletId);void loadFilteredStaff(selectedOutletId,filters.staff);}
            }}/>}
          {/* TAB 1: STAFF DIRECTORY */}
          {activeTab === 'staff' && (
            <HrStaffPanel
              staffList={staffList}
              designations={designationReferenceList}
              isLoading={isLoadingStaff}
              canWriteStaff={canWriteStaff}
              canCreateStaff={canCreateStaff}
              onDeleteStaff={userCtx?.isGlobalAdmin ? staff => {
                if (staff.outletId !== selectedOutletId) return;
                setDeleteTarget({endpoint: '/api/v1/outlets/'+encodeURIComponent(staff.outletId)+'/hr/staff/'+encodeURIComponent(staff.id), name:staff.fullName, code:staff.employeeCode, kind:'employee'});
              } : undefined}
              filters={filters.staff}
              onFilterChange={handleStaffFilterChange}
              onClearFilters={() =>
                setFilters(prev => ({ ...prev, staff: getResetHrFilters().staff }))
              }
              dateRangeError={staffDateValidation.error}
              onAddStaff={() => {
                setStaffModalMode('create');
                setEditingStaff(null);
                setIsStaffModalOpen(true);
              }}
              onViewStaff={staff => setSelectedStaffId(staff.id)}
              onEditStaff={staff => {
                setStaffModalMode('edit');
                setEditingStaff(staff);
                setIsStaffModalOpen(true);
              }}
              selectedStaffId={selectedStaffId}
            />
          )}

          {/* TAB 2: DESIGNATIONS */}
          {activeTab === 'designations' && (
            <HrDesignationsPanel
              designations={designationList}
              isLoading={isLoadingDesignations}
              canWriteDesignation={canWriteStaff}
              filters={filters.designations}
              onFilterChange={handleDesignationFilterChange}
              onClearFilters={() =>
                setFilters(prev => ({
                  ...prev,
                  designations: getResetHrFilters().designations,
                }))
              }
              onAddDesignation={() => {
                setDesignationModalMode('create');
                setEditingDesignation(null);
                setIsDesignationModalOpen(true);
              }}
              onEditDesignation={d => {
                setDesignationModalMode('edit');
                setEditingDesignation(d);
                setIsDesignationModalOpen(true);
              }}
            />
          )}

          {/* TAB 3: MANPOWER ALLOCATION */}
          {activeTab === 'manpower' && (
            <HrManpowerPanel
              summary={summary}
              sanctions={sanctions}
              designations={designationReferenceList}
              isLoading={isLoadingCore}
              canWriteManpower={canWriteManpower}
              onAddSanction={() => {
                setSanctionModalMode('create');
                setEditingSanction(null);
                setInitialSanctionDesignationId(null);
                setIsSanctionModalOpen(true);
              }}
              onEditSanction={s => {
                setSanctionModalMode('edit');
                setEditingSanction(s);
                setInitialSanctionDesignationId(null);
                setIsSanctionModalOpen(true);
              }}
              onSetSanctionForDesignation={designationId => {
                setSanctionModalMode('create');
                setEditingSanction(null);
                setInitialSanctionDesignationId(designationId);
                setIsSanctionModalOpen(true);
              }}
            />
          )}

          {/* TAB 4: SHIFT ROSTER */}
          {activeTab === 'roster' && (
            <HrRosterPanel
              rosterList={rosterList}
              staffList={staffReferenceList}
              designations={designationReferenceList}
              shiftTemplates={shiftTemplates}
              isLoading={isLoadingRoster}
              canWriteRoster={canWriteRoster}
              canReadShiftTemplates={canReadShiftTemplates}
              filters={filters.roster}
              onFilterChange={handleRosterFilterChange}
              onClearFilters={() =>
                setFilters(prev => ({ ...prev, roster: getResetHrFilters().roster }))
              }
              dateRangeError={rosterDateValidation.error}
              onAddRoster={() => {
                setRosterModalMode('create');
                setEditingRoster(null);
                setIsRosterModalOpen(true);
              }}
              onViewRoster={r => setSelectedRosterId(r.id)}
              onEditRoster={r => {
                setRosterModalMode('edit');
                setEditingRoster(r);
                setIsRosterModalOpen(true);
              }}
              onCancelRoster={r => setCancellingRoster(r)}
              selectedRosterId={selectedRosterId}
            />
          )}

          {activeTab === 'attendance' && canReadAttendance && (
            <HrAttendancePanel
              outletId={selectedOutletId}
              canWriteAttendance={canWriteAttendance}
              staffList={staffReferenceList}
              shiftTemplates={shiftTemplates}
              showFeedback={showFeedback}
              attendanceRefreshKey={attendanceRefreshKey}
            />
          )}

          {activeTab === 'geofence' && canReadAttendance && (
            <HrGeofencePanel
              outletId={selectedOutletId}
              canWriteGeofence={canWriteGeofence}
              selectedOutlet={outlets.find(o => o.id === selectedOutletId)}
              showFeedback={showFeedback}
              geofenceRefreshKey={geofenceRefreshKey}
            />
          )}

          {activeTab === 'nozzle-assignment' && canReadAttendance && (
            <HrNozzleAssignmentsPanel
              outletId={selectedOutletId}
              canWriteNozzleAssignment={canWriteNozzleAssignment}
              staffList={staffReferenceList}
              shiftTemplates={shiftTemplates}
              showFeedback={showFeedback}
              nozzleAssignmentRefreshKey={nozzleAssignmentRefreshKey}
            />
          )}

          {activeTab === 'uniforms' && canReadUniform && (
            <HrUniformManagementPanel
              outletId={selectedOutletId}
              staffList={staffReferenceList}
              canWriteInventory={canWriteUniformInventory}
              canWriteIssue={canWriteUniformIssue}
              showFeedback={showFeedback}
              uniformRefreshKey={uniformRefreshKey}
            />
          )}
        </div>

        {/* Right Side / Drawer Detail Panels */}
        {activeTab === 'staff' && selectedStaffId && (
          <div className="lg:col-span-5 xl:col-span-4 sticky top-6">
            <HrStaffDetailPanel
              staffId={selectedStaffId}
              outletId={selectedOutletId}
              refreshKey={staffDetailRefreshKey}
              onClose={() => setSelectedStaffId(null)}
              onEdit={staff => {
                setStaffModalMode('edit');
                setEditingStaff(staff);
                setIsStaffModalOpen(true);
              }}
              canEditStaff={canWriteStaff}
            />
          </div>
        )}

        {activeTab === 'roster' && selectedRosterId && (
          <div className="lg:col-span-5 xl:col-span-4 sticky top-6">
            <HrRosterDetailPanel
              rosterId={selectedRosterId}
              outletId={selectedOutletId}
              refreshKey={rosterDetailRefreshKey}
              onClose={() => setSelectedRosterId(null)}
              onEdit={r => {
                setRosterModalMode('edit');
                setEditingRoster(r);
                setIsRosterModalOpen(true);
              }}
              onCancelAssignment={r => setCancellingRoster(r)}
              canEditRoster={canWriteRoster}
            />
          </div>
        )}
      </div>

      {/* Modals */}
      <HrStaffModal
        isOpen={isStaffModalOpen}
        mode={staffModalMode}
        outletId={selectedOutletId}
        staff={editingStaff}
        designations={designationReferenceList}
        onClose={() => setIsStaffModalOpen(false)}
        onSuccess={handleStaffSaved}
      />

      <HrDesignationModal
        isOpen={isDesignationModalOpen}
        mode={designationModalMode}
        outletId={selectedOutletId}
        designation={editingDesignation}
        onClose={() => setIsDesignationModalOpen(false)}
        onSuccess={handleDesignationSaved}
      />

      <HrManpowerSanctionModal
        isOpen={isSanctionModalOpen}
        mode={sanctionModalMode}
        outletId={selectedOutletId}
        sanction={editingSanction}
        designations={designationReferenceList}
        existingSanctions={sanctions}
        initialDesignationId={initialSanctionDesignationId}
        onClose={() => {
          setIsSanctionModalOpen(false);
          setInitialSanctionDesignationId(null);
        }}
        onSuccess={handleSanctionSaved}
      />

      <HrRosterModal
        isOpen={isRosterModalOpen}
        mode={rosterModalMode}
        outletId={selectedOutletId}
        roster={editingRoster}
        staffList={staffReferenceList}
        shiftTemplates={shiftTemplates}
        canReadShiftTemplates={canReadShiftTemplates}
        existingRosterList={rosterList}
        canAssignNozzles={canWriteNozzleAssignment && canReadNozzles}
        onRangeSuccess={days=>{showFeedback('success',days+' duty days saved successfully.');setRosterDetailRefreshKey(k=>k+1);setNozzleAssignmentRefreshKey(k=>k+1);if(selectedOutletId)void loadFilteredRoster(selectedOutletId,filters.roster);}}
        onClose={() => setIsRosterModalOpen(false)}
        onSuccess={handleRosterSaved}
      />

      <HrRosterCancelModal
        isOpen={!!cancellingRoster}
        roster={cancellingRoster}
        onClose={() => setCancellingRoster(null)}
        onSuccess={handleRosterCancelled}
      />
    </div>
  );
};

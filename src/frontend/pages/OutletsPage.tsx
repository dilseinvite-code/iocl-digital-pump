import { outletTypeDisplay } from '../../shared/outletTypeDisplay';
import { hasSubordinateRole } from '../../shared/constants';
import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './adminModern.css';
import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { RetailOutlet, User, State, Division, SalesArea } from '../../shared/types';
import { PERMISSIONS } from '../../shared/constants';
import { SectionSearchBar } from '../components/common/SectionSearchBar';
import { DealerMasterExcelImporter } from '../components/outlets/DealerMasterExcelImporter';
import { reconcilePendingDealerRows } from '../../shared/dealerMasterPendingSetup';
import type {PendingSetupRecord} from '../../shared/dealerMasterPendingSetup';
import {DealerPendingSetupEditor} from '../components/outlets/DealerPendingSetupEditor';
import type {DealerDraftContents,DealerDraftMeta,DealerDraftRow} from '../../shared/dealerMasterDraft';
import {classifyDealerSite} from '../../shared/dealerMasterImport';
import { filterOutletsForSearch } from '../utils/sectionSearchHelpers';
import {
  Building2,
  Plus,
  MapPin,
  UserPlus,
  Filter,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Pencil,
  Trash2,
  RefreshCw,
  Eye,
  EyeOff,
  SlidersHorizontal,
} from 'lucide-react';
import { ShiftModeAdminModal } from '../components/outlets/ShiftModeAdminModal';
import {
  fetchOutletShiftModes,
  saveOutletShiftMode,
} from '../services/outletShiftModes';
import {
  getEffectiveOutletMode,
  getShiftModeShortLabel,
  type OutletShiftModeSetting,
  type ShiftReadingMode,
} from '../../shared/shiftReadingMode';

export const OutletsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const [outlets, setOutlets] = useState<RetailOutlet[]>([]);
  const [users, setUsers] = useState<(User & {roles?: string[]})[]>([]);
  const [loading, setLoading] = useState(true);
  const [directoryError,setDirectoryError]=useState<string|null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [showExcelImporter, setShowExcelImporter] = useState(()=>Boolean(userCtx?.isGlobalScope&&userCtx.roles.includes('ADMIN')&&hasPermission(PERMISSIONS.OUTLETS_CREATE)&&new URLSearchParams(window.location.search).get('dealerImport')==='1'));
  const [pendingHistory,setPendingHistory]=useState<DealerDraftMeta[]>([]);
  const [pendingDraft,setPendingDraft]=useState<{draftId:string;contents:DealerDraftContents}|null>(null);
  const [pendingLoading,setPendingLoading]=useState(false);
  const [pendingError,setPendingError]=useState('');
  const [pendingSearch,setPendingSearch]=useState('');
  const [pendingEdits,setPendingEdits]=useState<Record<string,PendingSetupRecord>>({});
  const [pendingSelected,setPendingSelected]=useState<DealerDraftRow|null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [selectedOutlet, setSelectedOutlet] = useState<RetailOutlet | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<RetailOutlet | null>(null);
  // Soft-hide / visibility management states
  const [showHidden, setShowHidden] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [directoryLayout, setDirectoryLayout] = useState<'GRID' | 'LIST'>('GRID');
  const [hideModalOpen, setHideModalOpen] = useState(false);
  const [outletToHide, setOutletToHide] = useState<RetailOutlet | null>(null);
  const [hidingLoading, setHidingLoading] = useState(false);
  const [creatingOutlet, setCreatingOutlet] = useState(false);
  const [updatingOutlet, setUpdatingOutlet] = useState(false);
  const [assigningUser, setAssigningUser] = useState(false);
  const [restoringOutletId, setRestoringOutletId] = useState<string | null>(null);

  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [shiftModes, setShiftModes] = useState<Record<string, OutletShiftModeSetting>>({});
  const [shiftModeModalOpen, setShiftModeModalOpen] = useState(false);
  const [editShiftMode, setEditShiftMode] = useState<ShiftReadingMode>('ADVANCE_SHIFTS');

  // Initial form states for new outlet (no hardcoded defaults)
  const initialFormState = {
    roCode: '',
    name: '',
    outletType: 'COCO' as '' | 'COCO' | 'CODO' | 'A_SITE',
    stateId: '',
    divisionId: '',
    salesAreaId: '',
    address: '',
    city: '',
    district: '',
    pincode: '',
    status: 'ACTIVE' as 'ACTIVE' | 'INACTIVE',
  };

  const [form, setForm] = useState(initialFormState);
  const [editForm, setEditForm] = useState(initialFormState);

  // Cascading hierarchy data and loading states for Register Modal
  const [states, setStates] = useState<State[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [salesAreas, setSalesAreas] = useState<SalesArea[]>([]);

  const [loadingStates, setLoadingStates] = useState(false);
  const [loadingDivisions, setLoadingDivisions] = useState(false);
  const [loadingSalesAreas, setLoadingSalesAreas] = useState(false);

  // Cascading hierarchy data and loading states for Edit Modal
  const [editDivisions, setEditDivisions] = useState<Division[]>([]);
  const [editSalesAreas, setEditSalesAreas] = useState<SalesArea[]>([]);

  const [loadingEditDivisions, setLoadingEditDivisions] = useState(false);
  const [loadingEditSalesAreas, setLoadingEditSalesAreas] = useState(false);

  // Form state for assignment
  const [assignUserId, setAssignUserId] = useState('');
  const [assignType, setAssignType] = useState<'DEALER' | 'CSP' | 'INSPECTOR'>('DEALER');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canManageArchive = Boolean(
    userCtx?.isGlobalScope && hasPermission(PERMISSIONS.OUTLETS_UPDATE)
  );

  const canBrowsePending=Boolean(userCtx?.isGlobalScope&&
    hasPermission(PERMISSIONS.OUTLETS_READ)&&hasPermission(PERMISSIONS.OUTLETS_CREATE)&&
    hasPermission(PERMISSIONS.OUTLETS_UPDATE));

  const canManageShiftModes = Boolean(
    hasPermission(PERMISSIONS.OUTLETS_SHIFT_MODE_MANAGE)
  );

  // Existing D1 draft APIs restrict these records to the creator/global admin.
  // This projection is read-only and never creates or edits operational outlets.
  async function loadPendingDraft(id?:string){
    setPendingLoading(true);setPendingError('');
    try{
      let draftId=id;
      if(!draftId){
        const list=await apiFetch<DealerDraftMeta[]>('/api/v1/outlets/dealer-master/drafts',{cache:'no-store'});
        if(!list.success||!Array.isArray(list.data))
          throw Error(list.error?.message||'Could not load your saved Dealer Master drafts.');
        setPendingHistory(list.data);
        draftId=list.data[0]?.id;
      }
      if(!draftId){setPendingDraft(null);setPendingEdits({});return;}
      const res=await apiFetch<{draftId:string;contents:DealerDraftContents}>(
        '/api/v1/outlets/dealer-master/drafts/'+encodeURIComponent(draftId),{cache:'no-store'});
      if(!res.success||!res.data||res.data.contents.schemaVersion!==1||
          res.data.contents.businessColumns.length!==26||
          !Array.isArray(res.data.contents.rows))
        throw Error(res.error?.message||'Saved Dealer Master source could not be verified.');
      setPendingDraft(res.data);
      const pending=await apiFetch<PendingSetupRecord[]>(
        '/api/v1/outlets/dealer-master/drafts/'+encodeURIComponent(draftId)+'/pending-setup',
        {cache:'no-store'});
      if(pending.success&&Array.isArray(pending.data)){
        setPendingEdits(Object.fromEntries(pending.data.map(item=>[item.roCode,item])));
      }else{
        setPendingEdits({});
        setPendingError(pending.error?.message||'Pending editing storage is not ready yet.');
      }
    }catch(e){setPendingDraft(null);setPendingEdits({});
      setPendingError(e instanceof Error?e.message:'Pending data unavailable');}
    finally{setPendingLoading(false);}
  }

  const openPendingOutlet=(row:DealerDraftRow)=>{
    if(outlets.some(o=>o.roCode.trim()===row.roCode.trim())){
      setPendingError('This RO Code is already registered. Refresh Pending Setup.');return;
    }
    const fields=row.fields,classified=classifyDealerSite(fields['PRICE GROUP DESCRIPTION(SITE)']||'');
    setErrorMsg(null);setSuccessMsg(null);
    const saved=pendingEdits[row.roCode]?.values;
    setForm({...initialFormState,roCode:row.roCode,
      name:saved?.name||fields['CUSTOMER  NAME (NAME OF  RO)']||'',
      address:saved?.address||fields.ADDRESS||'',district:saved?.district||fields.DISTRICT||'',
      city:saved?.city??row.city??'',pincode:saved?.pincode??row.pincode??'',
      outletType:saved?.outletType||classified||'',
      stateId:saved?.stateId||'',divisionId:saved?.divisionId||'',salesAreaId:saved?.salesAreaId||''});
    setDivisions([]);setSalesAreas([]);setModalOpen(true);
  };

  const fetchOutlets = async () => {
    setLoading(true);
    const endpoint = canManageArchive ? '/api/v1/outlets?includeArchived=true' : '/api/v1/outlets';
    setDirectoryError(null);
    try {
      const res=await apiFetch<RetailOutlet[]>(endpoint);
      if(res.success && Array.isArray(res.data))setOutlets(res.data);
      else {setOutlets([]);setDirectoryError(res.error?.message||'Unable to load the outlet directory.');}
    } catch {setOutlets([]);setDirectoryError('Unable to load the outlet directory. Check your connection.');}
    finally {setLoading(false);}
  };

  const fetchUsers = async () => {
    const res = await apiFetch<(User & {roles?: string[]})[]>('/api/v1/users');
    if (res.success && res.data) {
      setUsers(res.data);
    }
  };

  // Fetch ACTIVE State Offices for the modals
  const fetchStates = async () => {
    setLoadingStates(true);
    const res = await apiFetch<State[]>('/api/v1/hierarchy/states');
    if (res.success && res.data) {
      setStates(res.data.filter((s) => s.status === 'ACTIVE'));
    } else {
      setErrorMsg(res.error?.message || 'Failed to load State Offices');
    }
    setLoadingStates(false);
  };

  useEffect(() => {
    fetchOutlets();
    fetchUsers();
    fetchStates();
    fetchOutletShiftModes()
      .then((res) => setShiftModes(res.settings))
      .catch(() => {});
  }, []);

  useEffect(()=>{if(canBrowsePending)void loadPendingDraft();},[canBrowsePending]);

  const openCreateModal = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setForm(initialFormState);
    setDivisions([]);
    setSalesAreas([]);
    setModalOpen(true);
  };

  const openEditModal = async (ro: RetailOutlet) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingOutlet(ro);
    setEditForm({
      roCode: ro.roCode,
      name: ro.name,
      outletType: ro.outletType,
      stateId: ro.stateId,
      divisionId: ro.divisionId,
      salesAreaId: ro.salesAreaId,
      address: ro.address,
      city: ro.city,
      district: ro.district,
      pincode: ro.pincode,
      status: ro.status as any,
    });
    setEditShiftMode(getEffectiveOutletMode(shiftModes, ro.id));

    setEditModalOpen(true);

    // Pre-load divisions for ro.stateId and sales areas for ro.divisionId
    if (ro.stateId) {
      setLoadingEditDivisions(true);
      const divRes = await apiFetch<Division[]>(
        `/api/v1/hierarchy/divisions?stateId=${encodeURIComponent(ro.stateId)}`
      );
      if (divRes.success && divRes.data) {
        setEditDivisions(divRes.data.filter((d) => d.status === 'ACTIVE'));
      }
      setLoadingEditDivisions(false);
    }

    if (ro.divisionId) {
      setLoadingEditSalesAreas(true);
      const saRes = await apiFetch<SalesArea[]>(
        `/api/v1/hierarchy/sales-areas?divisionId=${encodeURIComponent(ro.divisionId)}`
      );
      if (saRes.success && saRes.data) {
        setEditSalesAreas(saRes.data.filter((sa) => sa.status === 'ACTIVE'));
      }
      setLoadingEditSalesAreas(false);
    }
  };

  const handleStateChange = async (selectedStateId: string) => {
    setForm((prev) => ({
      ...prev,
      stateId: selectedStateId,
      divisionId: '',
      salesAreaId: '',
    }));
    setDivisions([]);
    setSalesAreas([]);

    if (!selectedStateId) return;

    setLoadingDivisions(true);
    const res = await apiFetch<Division[]>(
      `/api/v1/hierarchy/divisions?stateId=${encodeURIComponent(selectedStateId)}`
    );
    if (res.success && res.data) {
      setDivisions(res.data.filter((d) => d.status === 'ACTIVE'));
    } else {
      setErrorMsg(res.error?.message || 'Failed to load Division Offices');
    }
    setLoadingDivisions(false);
  };

  const handleDivisionChange = async (selectedDivisionId: string) => {
    setForm((prev) => ({
      ...prev,
      divisionId: selectedDivisionId,
      salesAreaId: '',
    }));
    setSalesAreas([]);

    if (!selectedDivisionId) return;

    setLoadingSalesAreas(true);
    const res = await apiFetch<SalesArea[]>(
      `/api/v1/hierarchy/sales-areas?divisionId=${encodeURIComponent(selectedDivisionId)}`
    );
    if (res.success && res.data) {
      setSalesAreas(res.data.filter((sa) => sa.status === 'ACTIVE'));
    } else {
      setErrorMsg(res.error?.message || 'Failed to load Sales Areas');
    }
    setLoadingSalesAreas(false);
  };

  const handleEditStateChange = async (selectedStateId: string) => {
    setEditForm((prev) => ({
      ...prev,
      stateId: selectedStateId,
      divisionId: '',
      salesAreaId: '',
    }));
    setEditDivisions([]);
    setEditSalesAreas([]);

    if (!selectedStateId) return;

    setLoadingEditDivisions(true);
    const res = await apiFetch<Division[]>(
      `/api/v1/hierarchy/divisions?stateId=${encodeURIComponent(selectedStateId)}`
    );
    if (res.success && res.data) {
      setEditDivisions(res.data.filter((d) => d.status === 'ACTIVE'));
    } else {
      setErrorMsg(res.error?.message || 'Failed to load Division Offices');
    }
    setLoadingEditDivisions(false);
  };

  const handleEditDivisionChange = async (selectedDivisionId: string) => {
    setEditForm((prev) => ({
      ...prev,
      divisionId: selectedDivisionId,
      salesAreaId: '',
    }));
    setEditSalesAreas([]);

    if (!selectedDivisionId) return;

    setLoadingEditSalesAreas(true);
    const res = await apiFetch<SalesArea[]>(
      `/api/v1/hierarchy/sales-areas?divisionId=${encodeURIComponent(selectedDivisionId)}`
    );
    if (res.success && res.data) {
      setEditSalesAreas(res.data.filter((sa) => sa.status === 'ACTIVE'));
    } else {
      setErrorMsg(res.error?.message || 'Failed to load Sales Areas');
    }
    setLoadingEditSalesAreas(false);
  };

  const handleCreateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingOutlet) return;
    setErrorMsg(null);

    if (!form.outletType) {
      setErrorMsg('Please select the verified outlet type before registering.');
      return;
    }
    if (!form.city.trim() || !/^\d{6}$/.test(form.pincode.trim())) {
      setErrorMsg('Verified City and six-digit PIN are required to register an active outlet. Save Pending Setup instead.');
      return;
    }
    if (!form.stateId || !form.divisionId || !form.salesAreaId) {
      setErrorMsg('Please select State Office, Division Office, and Sales Area.');
      return;
    }

    setCreatingOutlet(true);
    try {
      const res = await apiFetch<RetailOutlet>('/api/v1/outlets', {
        method: 'POST',
        body: JSON.stringify({
          roCode: form.roCode.trim(),
          name: form.name.trim(),
          outletType: form.outletType,
          stateId: form.stateId,
          divisionId: form.divisionId,
          salesAreaId: form.salesAreaId,
          address: form.address.trim(),
          city: form.city.trim(),
          district: form.district.trim(),
          pincode: form.pincode.trim(),
          status: form.status,
        }),
      });

      if (res.success) {
        setModalOpen(false);
        setForm(initialFormState);
        setDivisions([]);
        setSalesAreas([]);
        setSuccessMsg('Retail outlet registered successfully.');
        fetchOutlets();
      } else {
        setErrorMsg(res.error?.message || 'Failed to create retail outlet');
      }
    } finally {
      setCreatingOutlet(false);
    }
  };

  const handleUpdateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOutlet || updatingOutlet) return;
    setErrorMsg(null);

    if (!editForm.stateId || !editForm.divisionId || !editForm.salesAreaId) {
      setErrorMsg('Please select State Office, Division Office, and Sales Area.');
      return;
    }

    setUpdatingOutlet(true);
    try {
      const res = await apiFetch<RetailOutlet>(`/api/v1/outlets/${editingOutlet.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          outletType: editForm.outletType,
          stateId: editForm.stateId,
          divisionId: editForm.divisionId,
          salesAreaId: editForm.salesAreaId,
          address: editForm.address.trim(),
          city: editForm.city.trim(),
          district: editForm.district.trim(),
          pincode: editForm.pincode.trim(),
          status: editForm.status,
        }),
      });

      if (res.success) {
        if (canManageShiftModes && editShiftMode !== getEffectiveOutletMode(shiftModes, editingOutlet.id)) {
          try {
            const savedMode = await saveOutletShiftMode(editingOutlet.id, editShiftMode);
            setShiftModes((prev) => ({ ...prev, [editingOutlet.id]: savedMode }));
          } catch (modeErr: any) {
            setErrorMsg(modeErr?.message || 'Outlet updated, but shift mode could not be saved.');
            fetchOutlets();
            return;
          }
        }
        setEditModalOpen(false);
        setEditingOutlet(null);
        setSuccessMsg('Retail outlet updated successfully.');
        fetchOutlets();
      } else {
        setErrorMsg(res.error?.message || 'Failed to update retail outlet');
      }
    } finally {
      setUpdatingOutlet(false);
    }
  };

  const handleAssignUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOutlet || assigningUser) return;
    setAssigningUser(true);
    setErrorMsg(null);

    try {
      const res = await apiFetch(`/api/v1/outlets/${selectedOutlet.id}/assignments`, {
        method: 'POST',
        body: JSON.stringify({
          userId: assignUserId,
          assignmentType: assignType,
        }),
      });

      if (res.success) {
        setAssignModalOpen(false);
        setSuccessMsg('Personnel assigned successfully.');
        fetchOutlets();
      } else {
        setErrorMsg(res.error?.message || 'Failed to assign user to outlet');
      }
    } finally {
      setAssigningUser(false);
    }
  };

  const openHideConfirm = (ro: RetailOutlet) => {
    setOutletToHide(ro);
    setErrorMsg(null);
    setHideModalOpen(true);
  };

  const handleHideOutlet = async () => {
    if (!outletToHide || hidingLoading) return;
    setHidingLoading(true);
    setErrorMsg(null);

    try {
      const res = await apiFetch<RetailOutlet>(`/api/v1/outlets/${outletToHide.id}/directory-visibility`, {
        method: 'PATCH',
        body: JSON.stringify({ hidden: true }),
      });

      if (res.success) {
        setHideModalOpen(false);
        setOutletToHide(null);
        setSuccessMsg('Retail outlet hidden from directory. Database records and history were preserved.');
        fetchOutlets();
      } else {
        setErrorMsg(res.error?.message || 'Failed to archive retail outlet.');
      }
    } finally {
      setHidingLoading(false);
    }
  };

  const handleRestoreOutlet = async (ro: RetailOutlet) => {
    if (restoringOutletId) return;
    setRestoringOutletId(ro.id);
    setErrorMsg(null);
    try {
      const res = await apiFetch<RetailOutlet>(`/api/v1/outlets/${ro.id}/restore`, {
        method: 'POST',
      });

      if (res.success) {
        setSuccessMsg(`Retail outlet ${ro.name} (${ro.roCode}) restored to active status.`);
        fetchOutlets();
      } else {
        setErrorMsg(res.error?.message || 'Failed to restore retail outlet.');
      }
    } finally {
      setRestoringOutletId(null);
    }
  };

  const isOutletArchived = (o: RetailOutlet) =>
    Boolean(o.isArchived || o.lifecycleStatus === 'ARCHIVED' || o.directoryHidden);

  const archivedCount = useMemo(
    () => outlets.filter((o) => isOutletArchived(o)).length,
    [outlets]
  );

  const visibilityFilteredOutlets = useMemo(() => {
    return showHidden ? outlets : outlets.filter((o) => !isOutletArchived(o));
  }, [outlets, showHidden]);

  const displayedOutlets = useMemo(() => {
    return filterOutletsForSearch(
      visibilityFilteredOutlets,
      searchQuery,
      showHidden
    );
  }, [visibilityFilteredOutlets, searchQuery, showHidden]);

  // The authoritative directory includes archived/hidden matches for global admins.
  // Never count an existing RO Code as a new pending record.
  const {pendingRows,existingMatches,invalidRows,duplicateRows} = reconcilePendingDealerRows(
    pendingDraft?.contents.rows||[],
    new Set(outlets.map(o=>o.roCode.trim())),
  );
  const pendingShown=pendingRows.filter(row=>{
    const q=pendingSearch.trim().toLowerCase();
    return !q||[row.roCode,row.fields['CUSTOMER  NAME (NAME OF  RO)'],row.fields.DISTRICT,
      row.fields.SALESOFFICE,row.fields['SALES AREA NAME']]
      .some(v=>(v||'').toLowerCase().includes(q));
  });

  return (
    <div className="admin-modern daily-command workspace-command pb-10 max-w-[1500px] mx-auto">
      {/* Page Header */}
      <div className="workspace-command-heading option4-hero flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 sm:p-7">
        <img className="option4-station-art" src="/option4-fuel-station.svg" alt="" aria-hidden="true" />
        <div className="option4-hero-content max-w-2xl">
          <span className="option4-eyebrow">Outlet Setup / Retail Outlets</span>
          <div className="mt-3 flex items-center gap-2">
            <Building2 className="w-6 h-6 text-orange-500" />
            <h1 className="text-2xl font-extrabold text-[#17365D] sm:text-3xl">Retail <span className="text-[#FF7139]">Outlets</span></h1>
          </div>
          <p className="text-xs text-[#64748B] mt-1">
            IOCL retail outlets · Access scope:{' '}
            <span className="font-mono text-[#B8530D] font-bold">{userCtx?.primaryScope}</span>
          </p>
        </div>

        {hasPermission(PERMISSIONS.OUTLETS_CREATE) && (
          <>
          <button type="button" onClick={() => setShowExcelImporter(v => !v)} className="px-4 py-2 border border-slate-300 rounded-lg bg-white text-[#17365D] text-xs font-bold self-start sm:self-auto">
            {showExcelImporter ? 'Hide Excel Import' : 'Excel Import & Sync'}
          </button>
          <button
            onClick={openCreateModal}
            className="px-4 py-2 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white text-xs font-bold rounded-lg shadow-lg shadow-orange-500/20 flex items-center gap-2 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Register New Outlet</span>
          </button>
          </>
        )}
      </div>
      <WorkspaceCommandContext module="outlets" />

      {showExcelImporter && hasPermission(PERMISSIONS.OUTLETS_CREATE) && <DealerMasterExcelImporter onCompleted={() => void fetchOutlets()} />}

      {canBrowsePending&&!loading&&!directoryError&&(
        <section data-testid="dealer-pending-setup" aria-label="Pending Setup retail outlets"
          className="option4-panel p-4 space-y-3">
          <div className="flex flex-wrap justify-between items-start gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#17365D]">
                Pending Setup · {pendingLoading?'Loading…':pendingRows.length} new RO candidates
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Source-only records saved in D1. Not yet operational, and no lease, rent or
                existing outlet record is changed. Save known details now; complete City/PIN and hierarchy whenever ready.
              </p>
            </div>
            <button type="button" disabled={pendingLoading} onClick={()=>void loadPendingDraft()}
              className="rounded-lg px-3 py-2 border text-xs font-semibold bg-white">
              Refresh Pending Setup
            </button>
          </div>
          {pendingError&&<p role="alert" className="text-xs text-red-700">{pendingError}</p>}
          {pendingHistory.length>0&&<div className="flex flex-wrap gap-2 items-center text-xs">
            <label htmlFor="pending-source">Saved Excel draft</label>
            <select id="pending-source" value={pendingDraft?.draftId||''}
              disabled={pendingLoading} onChange={e=>void loadPendingDraft(e.target.value)}
              className="bg-white border rounded-md p-2 max-w-full">
              {pendingHistory.map(d=><option key={d.id} value={d.id}>
                {d.fileName} · {d.rowCount} rows · {new Date(d.createdAt).toLocaleString()}
              </option>)}
            </select>
            {pendingDraft&&<span className="text-slate-500">
              {existingMatches} existing RO Code matches excluded
            </span>}
          </div>}
          {pendingDraft&&(invalidRows>0||duplicateRows>0)&&
            <p role="alert" className="text-xs text-amber-800">
              {invalidRows} invalid RO Code rows and {duplicateRows} duplicate source rows require review.
              These are not counted as existing outlet matches.
            </p>}
          {!pendingLoading&&!pendingError&&!pendingDraft&&
            <p className="text-xs text-slate-500">Save a 26-column Excel draft first in Excel Import &amp; Sync.</p>}
          {pendingDraft&&pendingRows.length>0&&<>
            <label className="block text-xs text-slate-600">
              Search Pending Setup
              <input value={pendingSearch} onChange={e=>setPendingSearch(e.target.value)}
                placeholder="RO Code, outlet, district, office, area"
                className="block w-full rounded-md border px-3 py-2 mt-1 bg-white"/>
            </label>
            <p className="text-xs text-slate-500">
              {pendingShown.length} matching rows · All 26 original fields remain available in the saved draft.
              Save Pending Setup stores edits separately in D1. Register Outlet still requires verified City/PIN and hierarchy.
            </p>
            <div className="rounded-xl border max-h-[450px] overflow-auto">
              <table className="w-full min-w-[800px] text-xs text-left">
                <thead className="bg-[#E8EEF8] sticky top-0">
                  <tr><th className="p-2">RO Code</th><th className="p-2">Outlet / Source fields</th>
                    <th className="p-2">Office / Area</th><th className="p-2">City / PIN</th>
                    <th className="p-2">Status / Action</th></tr>
                </thead>
                <tbody className="divide-y">
                {pendingShown.map(row=><tr key={row.roCode} className="align-top">
                  <td className="p-2 font-bold font-mono">{row.roCode}</td>
                  <td className="p-2 max-w-[360px]">
                    <div className="font-semibold">{row.fields['CUSTOMER  NAME (NAME OF  RO)']}</div>
                    <div className="text-slate-500">{row.fields.DISTRICT||'District not provided'}</div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-blue-700">View 26 fields</summary>
                      <dl className="bg-slate-50 border rounded-md p-2 mt-1">
                        {pendingDraft.contents.businessColumns.map(key=><div key={key} className="grid grid-cols-2 gap-2 py-1 border-b">
                          <dt className="font-semibold">{key}</dt>
                          <dd className="break-words">{row.fields[key]||'—'}</dd>
                        </div>)}
                      </dl>
                    </details>
                  </td>
                  <td className="p-2">{row.fields.SALESOFFICE||'—'}<div className="text-slate-500">
                    {row.fields['SALES AREA NAME']||'—'}</div></td>
                  <td className="p-2">
                    {(pendingEdits[row.roCode]?.values.city||row.city)&&
                      (pendingEdits[row.roCode]?.values.pincode||row.pincode)
                        ?(pendingEdits[row.roCode]?.values.city||row.city)+' / '+
                          (pendingEdits[row.roCode]?.values.pincode||row.pincode)
                        :'Pending verification'}
                  </td>
                  <td className="p-2"><span className="block text-amber-800 font-bold mb-2">
                    {pendingEdits[row.roCode]?'SETUP SAVED':'PENDING SETUP'}
                  </span>
                    <button type="button" onClick={()=>setPendingSelected(row)}
                      className="bg-[#17365D] text-white font-semibold rounded-lg px-3 py-2">
                      {pendingEdits[row.roCode]?'Edit Saved Setup':'Save/Edit Pending'}
                    </button>
                    <button type="button" onClick={()=>void openPendingOutlet(row)}
                      className="border border-slate-300 bg-white font-semibold rounded-lg px-3 py-2 mt-1">
                      Register Outlet
                    </button>
                  </td>
                </tr>)}
                </tbody>
              </table>
            </div>
          </>}
          {pendingDraft&&!pendingRows.length&&!pendingLoading&&
            <p className="text-xs text-slate-500">No unmatched RO Codes remain in this saved draft.</p>}
        </section>
      )}

      {pendingSelected&&pendingDraft&&
        <DealerPendingSetupEditor
          key={pendingDraft.draftId+':'+pendingSelected.roCode}
          draftId={pendingDraft.draftId} row={pendingSelected}
          saved={pendingEdits[pendingSelected.roCode]}
          onClose={()=>setPendingSelected(null)}
          onSaved={record=>{
            setPendingEdits(prev=>({...prev,[record.roCode]:record}));
            setPendingSelected(null);setPendingError('');
            setSuccessMsg('Pending Setup saved for RO '+record.roCode+
              '. City/PIN can be edited later; no operational outlet was created.');
          }}
        />}

      {/* Success Banner */}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-[#64748B] hover:text-[#17365D] text-xs">
            Dismiss
          </button>
        </div>
      )}

      {/* Directory overview: scoped counts and search controls in one toolbar. */}
      <section aria-label="Outlet directory overview" className="option4-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[#475569]">
            <span><strong className="text-[#17365D]">{loading||directoryError?'—':visibilityFilteredOutlets.length}</strong> visible outlets</span>
            {canManageArchive&&<span><strong className="text-[#17365D]">{loading||directoryError?'—':archivedCount}</strong> archived</span>}
          </div>
          {canManageArchive&&<label className="inline-flex items-center gap-2 text-sm text-[#475569]">
            <input type="checkbox" checked={showHidden} onChange={e=>setShowHidden(e.target.checked)} className="w-4 h-4 rounded border-slate-300" />
            Show Archived Outlets
          </label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#17365D]">Browse retail outlets</h2>
          <div className="flex flex-wrap items-center gap-2">
            {canManageShiftModes && (
              <button
                type="button"
                onClick={() => setShiftModeModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D7E0EA] bg-white px-3 py-2 text-xs font-bold text-[#17365D] hover:bg-[#F1F5F9] transition-colors"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#C45E15]" />
                <span>Shift Modes (Easy / Advance)</span>
              </button>
            )}
                <div className="inline-flex rounded-lg border border-[#D7E0EA] bg-[#F8FAFC] p-1" role="group" aria-label="Directory layout">
                  <button type="button" aria-pressed={directoryLayout === 'GRID'} onClick={() => setDirectoryLayout('GRID')}
                    className={`rounded-md px-4 py-2 text-xs font-bold transition-colors ${directoryLayout === 'GRID' ? 'bg-[#2354C6] text-white shadow-sm' : 'text-[#526477] hover:bg-white'}`}>Cards</button>
                  <button type="button" aria-pressed={directoryLayout === 'LIST'} onClick={() => setDirectoryLayout('LIST')}
                    className={`rounded-md px-4 py-2 text-xs font-bold transition-colors ${directoryLayout === 'LIST' ? 'bg-[#2354C6] text-white shadow-sm' : 'text-[#526477] hover:bg-white'}`}>List</button>
                </div>
          </div>
              </div>
              <SectionSearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search outlet name, RO code, city, sales area..."
                resultCount={loading||directoryError?undefined:displayedOutlets.length}
                totalCount={loading||directoryError?undefined:visibilityFilteredOutlets.length}
              />
            </section>
            <>

            {/* Outlet Cards / Table */}
            {loading ? (
              <div className="py-12 text-center text-xs text-[#64748B] font-mono animate-pulse">
                Loading scoped retail outlets...
              </div>
            ) : directoryError ? (<div role="alert" className="rounded-xl border border-red-200 bg-white p-5 text-sm text-red-800"><p>{directoryError}</p><button type="button" onClick={()=>void fetchOutlets()} className="mt-3 rounded-lg bg-[#17365D] px-4 py-2 text-white font-semibold">Retry</button></div>) : displayedOutlets.length === 0 ? (
              <div className="py-12 text-center border border-dashed border-[#E2E8F0] rounded-2xl p-8 bg-white/50 space-y-3">
                <Building2 className="w-10 h-10 text-slate-600 mx-auto" />
                <p className="text-sm font-semibold text-[#475569]">{searchQuery.trim() ? 'No matching retail outlets within your authorized scope.' : 'No Retail Outlets Accessible'}</p>
                <p className="text-xs text-[#64748B] max-w-md mx-auto">
                  {showHidden
                    ? `No retail outlets match your assigned organizational scope (${userCtx?.primaryScope}).`
                    : `No active visible retail outlets match your assigned organizational scope (${userCtx?.primaryScope}). Turn on "Show Archived Outlets" to include archived outlets.`}
                </p>
              </div>
            ) : (
              <div className={directoryLayout === 'LIST' ? 'outlets-directory-list grid grid-cols-1 gap-3' : 'outlets-directory-grid grid grid-cols-1 lg:grid-cols-2 gap-4'}>
                {displayedOutlets.map((ro) => (
                  <div
                    key={ro.id}
                    className={`outlet-directory-card bg-white border rounded-2xl p-4 space-y-3 shadow-sm transition-all ${
                      ro.directoryHidden
                        ? 'border-rose-900/40 bg-white/90'
                        : 'border-[#E2E8F0] hover:border-[#D7E0EA]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="option4-outlet-icon flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#FF7139]" aria-hidden="true"><Building2 className="h-5 w-5" /></span>
                          <span className="font-extrabold text-sm text-[#17365D]">{ro.name}</span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-orange-500/10 text-[#B8530D] border border-orange-500/30">
                            {outletTypeDisplay(ro.outletType)}
                          </span>
                          {isOutletArchived(ro) && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-700 border border-rose-500/40">
                              ARCHIVED
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-[#64748B] mt-1">
                          RO Code: <span className="text-[#17365D] font-bold">{ro.roCode}</span>
                        </div>
                        {isOutletArchived(ro) && (ro.archivedAt || ro.directoryHiddenAt) && (
                          <div className="text-[11px] font-mono text-rose-800/80 mt-1">
                            Archived At: {new Date((ro.archivedAt || ro.directoryHiddenAt)!).toLocaleString()}
                            {(ro.archivedBy || ro.directoryHiddenBy) ? ` • By: ${ro.archivedBy || ro.directoryHiddenBy}` : ''}
                          </div>
                        )}
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                          ro.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-700 border border-emerald-500/30'
                            : 'bg-[#F1F5F9] text-[#64748B]'
                        }`}
                      >
                        {ro.status}
                      </span>
                    </div>

                    {/* Hierarchy Info */}
                    <div className="outlet-hierarchy p-3 rounded-xl bg-[#F1F5F9]/60 border border-[#D7E0EA]/50 text-[11px] font-mono space-y-1 text-[#475569]">
                      <div className="flex justify-between">
                        <span className="text-[#64748B]">State Office:</span>
                        <span className="text-[#334155] font-semibold">{ro.stateName || ro.stateId}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#64748B]">Division Office:</span>
                        <span className="text-[#334155] font-semibold">
                          {ro.divisionName || ro.divisionId}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#64748B]">Sales Area:</span>
                        <span className="text-[#334155] font-semibold">
                          {ro.salesAreaName || ro.salesAreaId}
                        </span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-[#D7E0EA]/60">
                        <span className="text-[#64748B]">Reading Mode:</span>
                        <span
                          className={`font-bold ${
                            getEffectiveOutletMode(shiftModes, ro.id) === 'EASY_24H'
                              ? 'text-emerald-700'
                              : 'text-[#17365D]'
                          }`}
                        >
                          {getShiftModeShortLabel(getEffectiveOutletMode(shiftModes, ro.id))}
                        </span>
                      </div>
                    </div>

                    {/* Address */}
                    <div className="text-xs text-[#64748B] flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#64748B] shrink-0 mt-0.5" />
                      <span>
                        {ro.address}, {ro.city}, {ro.district} - {ro.pincode}
                      </span>
                    </div>

                    {/* User Assignments & Actions */}
                    <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap gap-2 items-center justify-between">
                      <div className="text-xs font-mono text-[#64748B]">
                        Assigned Personnel:{' '}
                        <span className="text-[#17365D] font-bold">{ro.assignedUsersCount || 0}</span>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap justify-end">
                        {hasPermission(PERMISSIONS.OUTLETS_UPDATE) && (
                          <>
                            {!isOutletArchived(ro) && (
                              <>
                                <button
                                  onClick={() => openEditModal(ro)}
                                  className="px-2.5 py-1 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] hover:text-[#17365D] border border-[#D7E0EA] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[#B8530D]" />
                                  <span>Edit Outlet</span>
                                </button>

                                <button
                                  onClick={() => {
                                    setSelectedOutlet(ro);
                                    setErrorMsg(null);
                                    setAssignModalOpen(true);
                                  }}
                                  className="px-2.5 py-1 bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] hover:text-[#17365D] border border-[#D7E0EA] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                                >
                                  <UserPlus className="w-3.5 h-3.5 text-[#B8530D]" />
                                  <span>Assign Personnel</span>
                                </button>
                              </>
                            )}

                            {isOutletArchived(ro) ? (
                              <button
                                onClick={() => handleRestoreOutlet(ro)}
                                className="px-2.5 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 hover:text-emerald-900 border border-emerald-500/30 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                                title="Restore Retail Outlet"
                              >
                                <RefreshCw className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Restore Outlet</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => openHideConfirm(ro)}
                                className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-800 hover:text-rose-900 border border-rose-500/30 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                                title="Archive Retail Outlet"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                                <span>Archive</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>

      {/* Register New Outlet Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-[#17365D]">Register Retail Outlet</h2>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCreateOutlet} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">RO Code</label>
                  <input
                    type="text"
                    required
                    placeholder="RO-110025"
                    value={form.roCode}
                    onChange={(e) => setForm({ ...form, roCode: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[#475569] font-semibold mb-1">Outlet Type</label>
                  <select
                    required
                    value={form.outletType}
                    onChange={(e) => setForm({ ...form, outletType: e.target.value as any })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  >
                    <option value="">-- Select Outlet Type --</option>
                    <option value="COCO">COCO (Company Owned)</option>
                    <option value="CODO">CODO (Company Owned Dealer Operated)</option>
                    <option value="A_SITE">DODO</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[#475569] font-semibold mb-1">Outlet Name</label>
                <input
                  type="text"
                  required
                  placeholder="New Town Fuel Station"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                />
              </div>

              {/* Cascading Organizational Hierarchy Selection */}
              <div className="space-y-3 p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#B8530D]">
                    Organizational Hierarchy Allocation
                  </span>
                  {(loadingStates || loadingDivisions || loadingSalesAreas) && (
                    <span className="flex items-center gap-1.5 text-[10px] text-[#64748B] font-mono">
                      <Loader2 className="w-3 h-3 animate-spin text-[#B8530D]" />
                      Loading hierarchy...
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[#475569] font-semibold mb-1">
                    State Office <span className="text-[#B8530D]">*</span>
                  </label>
                  <select
                    required
                    value={form.stateId}
                    onChange={(e) => handleStateChange(e.target.value)}
                    disabled={loadingStates}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {loadingStates ? 'Loading state offices...' : '-- Select State Office --'}
                    </option>
                    {states.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#475569] font-semibold mb-1">
                      Division Office <span className="text-[#B8530D]">*</span>
                    </label>
                    <select
                      required
                      value={form.divisionId}
                      onChange={(e) => handleDivisionChange(e.target.value)}
                      disabled={!form.stateId || loadingDivisions}
                      className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {loadingDivisions
                          ? 'Loading divisions...'
                          : !form.stateId
                          ? '-- Select State Office First --'
                          : '-- Select Division Office --'}
                      </option>
                      {divisions.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#475569] font-semibold mb-1">
                      Sales Area <span className="text-[#B8530D]">*</span>
                    </label>
                    <select
                      required
                      value={form.salesAreaId}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, salesAreaId: e.target.value }))
                      }
                      disabled={!form.divisionId || loadingSalesAreas}
                      className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {loadingSalesAreas
                          ? 'Loading sales areas...'
                          : !form.divisionId
                          ? '-- Select Division First --'
                          : '-- Select Sales Area --'}
                      </option>
                      {salesAreas.map((sa) => (
                        <option key={sa.id} value={sa.id}>
                          {sa.name} ({sa.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[#475569] font-semibold mb-1">Address</label>
                <input
                  type="text"
                  required
                  placeholder="Plot 12, Action Area I"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">City</label>
                  <input
                    type="text"
                    required
                    placeholder="Enter verified City"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">District</label>
                  <input
                    type="text"
                    required
                    placeholder="Kolkata"
                    value={form.district}
                    onChange={(e) => setForm({ ...form, district: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">Pincode</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="Enter verified six-digit PIN"
                    value={form.pincode}
                    onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={creatingOutlet}
                  onClick={() => {
                    setModalOpen(false);
                    setErrorMsg(null);
                  }}
                  className="px-4 py-2 bg-[#F1F5F9] text-[#475569] rounded-lg font-semibold hover:bg-[#E8EEF5] transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingOutlet}
                  className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-lg font-bold shadow-md transition-colors disabled:opacity-50"
                >
                  {creatingOutlet ? 'Registering...' : 'Register Outlet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Retail Outlet Modal */}
      {editModalOpen && editingOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#17365D]">Edit Retail Outlet</h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Update outlet master details & organizational hierarchy allocation.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-orange-500/10 text-[#B8530D] border border-orange-500/30">
                {editForm.roCode}
              </span>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleUpdateOutlet} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">RO Code (Read-Only)</label>
                  <input
                    type="text"
                    disabled
                    value={editForm.roCode}
                    className="w-full px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#64748B] font-mono cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-[#475569] font-semibold mb-1">Outlet Type</label>
                  <select
                    value={editForm.outletType}
                    onChange={(e) => setEditForm({ ...editForm, outletType: e.target.value as any })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  >
                    <option value="COCO">COCO (Company Owned)</option>
                    <option value="CODO">CODO (Company Owned Dealer Operated)</option>
                    <option value="A_SITE">DODO</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[#475569] font-semibold mb-1">Status</label>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value as any })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[#475569] font-semibold mb-1">Outlet Name</label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                />
              </div>

              {canManageShiftModes && (
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#17365D]">
                      Shift Reading Mode
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      Existing shifts stay untouched
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label="Outlet shift reading mode">
                    <button
                      type="button"
                      aria-pressed={editShiftMode === 'EASY_24H'}
                      onClick={() => setEditShiftMode('EASY_24H')}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        editShiftMode === 'EASY_24H'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="block text-xs font-bold">Easy Mode · 24-Hour Slot</span>
                      <span className="block text-[10px] text-slate-600 mt-0.5">
                        One daily reading for dips &amp; nozzle meters.
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={editShiftMode === 'ADVANCE_SHIFTS'}
                      onClick={() => setEditShiftMode('ADVANCE_SHIFTS')}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        editShiftMode === 'ADVANCE_SHIFTS'
                          ? 'border-[#17365D] bg-[#EFF4FA] text-[#17365D]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="block text-xs font-bold">Advance Mode · Shift-Wise</span>
                      <span className="block text-[10px] text-slate-600 mt-0.5">
                        Separate Morning / Evening / Night slots.
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Cascading Organizational Hierarchy Reallocation */}
              <div className="space-y-3 p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#B8530D]">
                    Organizational Hierarchy Reallocation
                  </span>
                  {(loadingStates || loadingEditDivisions || loadingEditSalesAreas) && (
                    <span className="flex items-center gap-1.5 text-[10px] text-[#64748B] font-mono">
                      <Loader2 className="w-3 h-3 animate-spin text-[#B8530D]" />
                      Loading hierarchy...
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[#475569] font-semibold mb-1">
                    State Office <span className="text-[#B8530D]">*</span>
                  </label>
                  <select
                    required
                    value={editForm.stateId}
                    onChange={(e) => handleEditStateChange(e.target.value)}
                    disabled={loadingStates}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {loadingStates ? 'Loading state offices...' : '-- Select State Office --'}
                    </option>
                    {states.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#475569] font-semibold mb-1">
                      Division Office <span className="text-[#B8530D]">*</span>
                    </label>
                    <select
                      required
                      value={editForm.divisionId}
                      onChange={(e) => handleEditDivisionChange(e.target.value)}
                      disabled={!editForm.stateId || loadingEditDivisions}
                      className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {loadingEditDivisions
                          ? 'Loading divisions...'
                          : !editForm.stateId
                          ? '-- Select State Office First --'
                          : '-- Select Division Office --'}
                      </option>
                      {editDivisions.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#475569] font-semibold mb-1">
                      Sales Area <span className="text-[#B8530D]">*</span>
                    </label>
                    <select
                      required
                      value={editForm.salesAreaId}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, salesAreaId: e.target.value }))
                      }
                      disabled={!editForm.divisionId || loadingEditSalesAreas}
                      className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {loadingEditSalesAreas
                          ? 'Loading sales areas...'
                          : !editForm.divisionId
                          ? '-- Select Division First --'
                          : '-- Select Sales Area --'}
                      </option>
                      {editSalesAreas.map((sa) => (
                        <option key={sa.id} value={sa.id}>
                          {sa.name} ({sa.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[#475569] font-semibold mb-1">Address</label>
                <input
                  type="text"
                  required
                  value={editForm.address}
                  onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={editForm.city}
                    onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">District</label>
                  <input
                    type="text"
                    required
                    value={editForm.district}
                    onChange={(e) => setEditForm({ ...editForm, district: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[#475569] font-semibold mb-1">Pincode</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={editForm.pincode}
                    onChange={(e) => setEditForm({ ...editForm, pincode: e.target.value })}
                    className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  disabled={updatingOutlet}
                  onClick={() => {
                    setEditModalOpen(false);
                    setEditingOutlet(null);
                    setErrorMsg(null);
                  }}
                  className="px-4 py-2 bg-[#F1F5F9] text-[#475569] rounded-lg font-semibold hover:bg-[#E8EEF5] transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingOutlet || loadingEditDivisions || loadingEditSalesAreas}
                  className="px-4 py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-lg font-bold shadow-md transition-colors"
                >
                  {updatingOutlet ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign User to Outlet Modal */}
      {assignModalOpen && selectedOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[#17365D]">Assign Personnel to Outlet</h2>
            <p className="text-xs text-[#64748B]">
              Assigning Dealer/CSP to{' '}
              <span className="text-[#B8530D] font-bold">{selectedOutlet.name}</span> (
              {selectedOutlet.roCode})
            </p>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <p className="text-xs rounded-lg bg-blue-50 p-2 text-[#17365D]">For Dealer Manager or CSP Manager accounts, assign / revoke outlet access in Administration → Access Scopes.</p>
            <form onSubmit={handleAssignUser} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#475569] font-semibold mb-1">Select User</label>
                <select
                  required
                  value={assignUserId}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                >
                  <option value="">-- Choose User --</option>
                  {users.filter(u=>!hasSubordinateRole(u.roles||[])).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.empCode}) - {u.email}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#475569] font-semibold mb-1">Assignment Type</label>
                <select
                  value={assignType}
                  onChange={(e) => setAssignType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg text-[#17365D] font-mono"
                >
                  <option value="DEALER">DEALER (Retail Outlet Franchisee)</option>
                  <option value="CSP">CSP (Customer Service Provider)</option>
                  <option value="INSPECTOR">INSPECTOR (Field Compliance Officer)</option>
                </select>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={assigningUser}
                  onClick={() => setAssignModalOpen(false)}
                  className="px-4 py-2 bg-[#F1F5F9] text-[#475569] rounded-lg font-semibold hover:bg-[#E8EEF5] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigningUser}
                  className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-lg font-bold shadow-md disabled:opacity-50"
                >
                  {assigningUser ? 'Assigning...' : 'Confirm Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hide Retail Outlet Confirmation Modal */}
      {hideModalOpen && outletToHide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/20">
                <Trash2 className="w-5 h-5 text-rose-700" />
              </div>
              <h2 className="text-lg font-bold text-[#17365D]">Archive Retail Outlet?</h2>
            </div>

            <p className="text-xs text-[#475569] leading-relaxed">
              This will archive the retail outlet and immediately revoke operational and user access across the system. Historical data is preserved and can be restored by an administrator at any time.
            </p>

            <div className="p-3 rounded-xl bg-[#F1F5F9]/70 border border-[#D7E0EA]/60 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#64748B] font-medium">Name:</span>
                <span className="text-[#17365D] font-bold">{outletToHide.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B] font-medium">RO Code:</span>
                <span className="text-[#17365D] font-mono font-bold">{outletToHide.roCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B] font-medium">Type:</span>
                <span className="text-[#B8530D] font-mono font-bold">{outletTypeDisplay(outletToHide.outletType)}</span>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={hidingLoading}
                onClick={() => {
                  setHideModalOpen(false);
                  setOutletToHide(null);
                  setErrorMsg(null);
                }}
                className="px-4 py-2 bg-[#F1F5F9] text-[#475569] rounded-lg font-semibold hover:bg-[#E8EEF5] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={hidingLoading}
                onClick={handleHideOutlet}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg font-bold shadow-md transition-colors flex items-center gap-2"
              >
                {hidingLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Hide Outlet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ShiftModeAdminModal
        open={shiftModeModalOpen}
        onClose={() => setShiftModeModalOpen(false)}
        outlets={outlets}
        canCreateTemplate={hasPermission(PERMISSIONS.SHIFT_TEMPLATES_WRITE)}
        initialSettings={shiftModes}
        onSettingsChanged={setShiftModes}
      />
    </div>
  );
};


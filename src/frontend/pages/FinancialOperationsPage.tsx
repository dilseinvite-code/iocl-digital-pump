import React, { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  RetailOutlet,
  OperationalShift,
  ProductPrice,
  CreditParty,
  ShiftCollection,
  CashHandover,
  BankDeposit,
  ShiftFinancialSummary,
  Product,
  OutletProduct,
  CollectionType
} from '../../shared/types';
import {
  Banknote,
  GitBranch,
  ArrowLeft,
  ClipboardList,
  Scale,
  Tag,
  Users,
  Building2,
  Clock,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  Wallet,
  Landmark,
  ShieldCheck,
  AlertTriangle,
  ArrowUpRight,
  TrendingUp,
  FileText,
  UserPlus,
  History,
  Lock,
  ChevronRight,
  Trash2,
  CheckCircle,
  XCircle,
  Camera,
  Info
} from 'lucide-react';
import { formatPaiseToMoney } from '../../shared/financialUtils';
import { PERMISSIONS } from '../../shared/constants';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { resolveWorkbenchShift, toWorkbenchSelection } from '../utils/shiftWorkbench';
import { getLocalDateInputValue } from '../../shared/utils/dateUtils';
import {consumeWorkspaceSection} from '../components/layout/workspaceTaskCatalog';
import './financialReportsModern.css';
import './dailyOperationsModern.css';
import './financeCommandCentre.css';
import { outletHierarchy, scopeLabel } from '../utils/commandCentre';
import { financeStages, financeStageDetails, financeSalesProvisional, type FinanceStage } from '../utils/financeWorkflow';

export const FinancialOperationsPage: React.FC = () => {
  const { userCtx, hasPermission } = useAuth();
  const { activeOutletId, accessibleOutlets: outlets, loading: loadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;
  const {selection, remember, navigate} = useShiftWorkbench();
  const initialSelection = useRef(selection);
  const mounted = useRef(true);
  const selectedRef = useRef('');
  const requestRef = useRef(0);
  const [shiftListLoading,setShiftListLoading] = useState(true);
  const [shiftListError,setShiftListError] = useState('');
  const [shiftListRevision,setShiftListRevision] = useState(0);
  const [shiftsList, setShiftsList] = useState<OperationalShift[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const [selectedShift, setSelectedShift] = useState<OperationalShift | null>(null);

  const [activeTab, setActiveTab] = useState<FinanceStage | 'credit-parties' | 'prices'>('sales');
  useEffect(()=>{
    const allowed=['sales','collections','handovers','deposits','reconciliation','credit-parties','prices'] as const;
    const pick=(section:string|null)=>{
      if(!section||!allowed.includes(section as typeof allowed[number]))return;
      if(section==='collections'&&!hasPermission(PERMISSIONS.COLLECTIONS_READ))return;
      if(section==='handovers'&&!hasPermission(PERMISSIONS.CASH_HANDOVER_READ))return;
      if(section==='deposits'&&!hasPermission(PERMISSIONS.BANK_DEPOSITS_READ))return;
      if(section==='credit-parties'&&!hasPermission(PERMISSIONS.CREDIT_PARTIES_READ))return;
      if(section==='prices'&&!hasPermission(PERMISSIONS.PRODUCT_PRICES_READ))return;
      setActiveTab(section as typeof activeTab);
    };
    pick(consumeWorkspaceSection('financials',allowed));
    const handle=(event:Event)=>{
      const detail=(event as CustomEvent<{tab:string;section:string}>).detail;
      if(detail?.tab==='financials')pick(detail.section);
    };
    window.addEventListener('iocl:workspace-task',handle);
    return ()=>window.removeEventListener('iocl:workspace-task',handle);
  },[hasPermission]);

  const [products, setProducts] = useState<Product[]>([]);
  const [outletProducts, setOutletProducts] = useState<OutletProduct[]>([]);
  const [prices, setPrices] = useState<ProductPrice[]>([]);
  const [creditParties, setCreditParties] = useState<CreditParty[]>([]);
  const [collections, setCollections] = useState<ShiftCollection[]>([]);
  const [handovers, setHandovers] = useState<CashHandover[]>([]);
  const [deposits, setDeposits] = useState<BankDeposit[]>([]);
  const [summary, setSummary] = useState<ShiftFinancialSummary | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadedSections,setLoadedSections] = useState({collections:false,handovers:false,deposits:false,prices:false,parties:false});
  const [collectionType,setCollectionType] = useState<CollectionType>('CASH');
  const [savingAction,setSavingAction] = useState(false);
  const actionLock=useRef(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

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
  const canEnterFinance = selectedShift?.status === 'OPEN' || (selectedShift?.status === 'CLOSED' && selectedShift.deferredFinancialStatus === 'PENDING');
  const financeDeferred = selectedShift?.status === 'CLOSED' && selectedShift.deferredFinancialStatus === 'PENDING';

  const chooseShift = (shift: OperationalShift | null) => {
    if(shift && shift.outletId!==selectedOutletId)return;
    const id=shift?.id || '';
    if(selectedRef.current!==id) {
      selectedRef.current=id;requestRef.current++;
      setSelectedShift(null);setCollections([]);setHandovers([]);setDeposits([]);setSummary(null);
      setLoadedSections(prev=>({...prev,collections:false,handovers:false,deposits:false}));
      setShowCollectionModal(false);setShowHandoverModal(false);setShowDepositModal(false);
      setFinanceConfirmed(false);setVarianceReason('');setActionError(null);setActionSuccess(null);
    }
    setSelectedShiftId(id);
    if(shift){initialSelection.current=toWorkbenchSelection(shift);remember(toWorkbenchSelection(shift));}
  };
  // Resolve exact remembered shift only against this outlet's authorized shift list.
  useEffect(() => {
    mounted.current=true;
    let cancelled=false;
    const loadShifts = async () => {
      setShiftListLoading(true);setShiftListError('');
      try {
        const rememberedId = selectedRef.current || (initialSelection.current?.outletId===selectedOutletId ? initialSelection.current.shiftId : null);
        const res=await apiFetch<OperationalShift[]>(`/api/v1/outlets/${selectedOutletId}/shifts${rememberedId?'?includeShiftId='+encodeURIComponent(rememberedId):''}`,{cache:'no-store'});
        if(cancelled)return;
        if(!res.success||!res.data){setShiftsList([]);chooseShift(null);setShiftListError(res.error?.message||'Could not verify shifts.');return;}
        const available=res.data.filter(s=>s.outletId===selectedOutletId);
        setShiftsList(available);
        const currentChoice=selectedRef.current ? available.find(s=>s.id===selectedRef.current) || null : resolveWorkbenchShift(available,selectedOutletId,initialSelection.current,'latest');
        const chosen=currentChoice;
        if(!chosen&&initialSelection.current?.shiftId)setShiftListError('Selected shift is unavailable for this outlet and date. Choose a shift explicitly.');
        chooseShift(chosen);
        if(chosen)initialSelection.current=toWorkbenchSelection(chosen);
      } finally {if(!cancelled)setShiftListLoading(false);}
    };
    if(selectedOutletId)loadShifts();
    return ()=>{cancelled=true;mounted.current=false;requestRef.current++;};
  },[selectedOutletId,shiftListRevision]);

  const refreshData = async () => {
    if (!selectedOutletId || !mounted.current || selectedRef.current!==selectedShiftId) return;
    const request=++requestRef.current;
    const current=()=>mounted.current && request===requestRef.current && selectedRef.current===selectedShiftId;
    setLoadingData(true);
    setFinanceConfirmed(false);
    setActionError(null);

    const promises: Promise<any>[] = [];
    promises.push(apiFetch<ProductPrice[]>(`/api/v1/outlets/${selectedOutletId}/product-prices`));
    promises.push(apiFetch<CreditParty[]>(`/api/v1/outlets/${selectedOutletId}/credit-parties`));
    promises.push(apiFetch<OutletProduct[]>(`/api/v1/outlets/${selectedOutletId}/products`));
    if (selectedShiftId) {
      promises.push(apiFetch<OperationalShift>(`/api/v1/shifts/${selectedShiftId}`,{cache:'no-store'}));
      promises.push(apiFetch<ShiftCollection[]>(`/api/v1/shifts/${selectedShiftId}/collections`));
      promises.push(apiFetch<CashHandover[]>(`/api/v1/shifts/${selectedShiftId}/cash-handovers`));
      promises.push(apiFetch<BankDeposit[]>(`/api/v1/shifts/${selectedShiftId}/bank-deposits`));
      promises.push(apiFetch<ShiftFinancialSummary>(`/api/v1/shifts/${selectedShiftId}/financial-summary`));
    }
    try {
      const results = await Promise.all(promises);
      if(!current())return;
      setLoadedSections({prices:!!results[0].success,parties:!!results[1].success,collections:false,handovers:false,deposits:false});
      setPrices(results[0].success && results[0].data ? results[0].data : []);
      setCreditParties(results[1].success && results[1].data ? results[1].data : []);
      const mapped:OutletProduct[]=results[2].success && results[2].data ? results[2].data : [];
      setOutletProducts(mapped);
      setProducts(mapped.filter(op=>op.status==='ACTIVE' && op.product && op.product.status==='ACTIVE')
        .map(op=>op.product).filter((p):p is Product=>Boolean(p && ((p.unit==='LITRE' && p.category!=='CNG') || (p.category==='CNG' && p.unit==='KG')))));
      if (selectedShiftId) {
        const verified=results[3]?.success && results[3].data?.id===selectedShiftId && results[3].data?.outletId===selectedOutletId
          && shiftsList.some(s=>s.id===selectedShiftId && s.businessDate===results[3].data.businessDate);
        if(!verified) {
          setSelectedShift(null);setCollections([]);setHandovers([]);setDeposits([]);setSummary(null);
          setActionError('Could not verify selected shift. No shift records can be edited until refreshed.');
          return;
        }
        const shift=results[3].data as OperationalShift;
        setSelectedShift(shift);
        setShiftsList(prev=>prev.map(s=>s.id===shift.id?shift:s));
        setCollections(results[4].success && results[4].data ? results[4].data : []);
        setHandovers(results[5].success && results[5].data ? results[5].data : []);
        setDeposits(results[6].success && results[6].data ? results[6].data : []);
        const verifiedSummary = results[7].success && results[7].data?.operationalShiftId===selectedShiftId && results[7].data?.outletId===selectedOutletId ? results[7].data : null;
        setSummary(verifiedSummary);
        setLoadedSections(prev=>({...prev,collections:!!results[4].success,handovers:!!results[5].success,deposits:!!results[6].success}));
        if(!verifiedSummary || (hasPermission(PERMISSIONS.COLLECTIONS_READ)&&!results[4].success || hasPermission(PERMISSIONS.CASH_HANDOVER_READ)&&!results[5].success || hasPermission(PERMISSIONS.BANK_DEPOSITS_READ)&&!results[6].success))setActionError('Some financial records could not be loaded. Refresh before relying on these figures.');
      }
    } catch(err) {
      if(current()){setSelectedShift(null);setCollections([]);setHandovers([]);setDeposits([]);setSummary(null);setLoadedSections({collections:false,handovers:false,deposits:false,prices:false,parties:false});setActionError('Could not load financial data. Refresh and try again.');}
    } finally {if(current())setLoadingData(false);}
  };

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
      setActionSuccess('Product price updated successfully');
      setShowEditPriceModal(false);
      setEditingPrice(null);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to update product price');
    }
  };

  useEffect(() => {
    refreshData();
  }, [selectedOutletId, selectedShiftId]);

  const withFinancialAction = async (operation:()=>Promise<void>) => {
    if(actionLock.current || loadingData || !mounted.current || !selectedShift || selectedShift.id!==selectedRef.current || selectedShift.outletId!==selectedOutletId) return;
    actionLock.current=true;setSavingAction(true);setActionError(null);setActionSuccess(null);
    try {await operation();}
    catch {if(mounted.current)setActionError('Action failed. Refresh saved records before retrying.');}
    finally {actionLock.current=false;if(mounted.current)setSavingAction(false);}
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

    if(!canEnterFinance || !hasPermission(PERMISSIONS.COLLECTIONS_WRITE))return;
    await withFinancialAction(async()=>{
    const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/collections`, {
      method: 'POST',
      body: JSON.stringify(data),
    });

    if (res.success) {
      setActionSuccess('Collection recorded');
      setShowCollectionModal(false);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to record collection');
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

    if(!canEnterFinance || !hasPermission(PERMISSIONS.CASH_HANDOVER_WRITE))return;
    await withFinancialAction(async()=>{
    const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/cash-handovers`, {
      method: 'POST',
      body: JSON.stringify(data),
    });

    if (res.success) {
      setActionSuccess('Handover recorded');
      setShowHandoverModal(false);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to record handover');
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

    if(!hasPermission(PERMISSIONS.BANK_DEPOSITS_WRITE))return;
    await withFinancialAction(async()=>{
    const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/bank-deposits`, {
      method: 'POST',
      body: JSON.stringify(data),
    });

    if (res.success) {
      setActionSuccess('Deposit submitted');
      setShowDepositModal(false);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to submit deposit');
    }
    });
  };

  const handleAcknowledgeHandover = async (id: string, status: 'ACKNOWLEDGED' | 'DISPUTED') => {
    if(!hasPermission(PERMISSIONS.CASH_HANDOVER_ACKNOWLEDGE) || !handovers.some(h=>h.id===id && h.status==='PENDING'))return;
    await withFinancialAction(async()=>{
    const res = await apiFetch(`/api/v1/cash-handovers/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });

    if (res.success) {
      setActionSuccess(`Handover ${status.toLowerCase()}`);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to update handover status');
    }
    });
  };

  const handleVerifyDeposit = async (id: string, status: 'VERIFIED' | 'REJECTED', reason?: string) => {
    if(!hasPermission(PERMISSIONS.BANK_DEPOSITS_VERIFY) || !deposits.some(d=>d.id===id && d.status==='SUBMITTED'))return;
    await withFinancialAction(async()=>{
    const res = await apiFetch(`/api/v1/bank-deposits/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, rejectionReason: reason }),
    });

    if (res.success) {
      setActionSuccess(`Deposit ${status.toLowerCase()}`);
      await refreshData();
    } else {
      setActionError(res.error?.message || 'Failed to update deposit status');
    }
    });
  };

  const canFinalizeFinance = financeDeferred && hasPermission(PERMISSIONS.SHIFTS_CLOSE) &&
    hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ);
  const finalizeFinance = async () => {
    if (!canFinalizeFinance || !summary || financeSalesProvisional(summary) || !financeConfirmed ||
        (summary.variancePaise !== 0 && varianceReason.trim().length < 3)) return;
    await withFinancialAction(async () => {
      const res = await apiFetch(`/api/v1/shifts/${selectedShiftId}/finalize-finance`, {
        method: 'POST', body: JSON.stringify({confirm:true, varianceReason:varianceReason.trim() || null}),
      });
      if (!res.success) {
        const message = res.error?.message || 'Financial finalization could not be confirmed. Refresh before retrying.';
        await refreshData();
        setActionError(message);
        return;
      }
      setFinanceConfirmed(false);
      setVarianceReason('');
      await refreshData();
      setActionSuccess('Financial reconciliation finalized. Fuel and collection records are locked.');
    });
  };
  const workflowBusy = savingAction || loadingData || shiftListLoading || showCollectionModal || showHandoverModal || showDepositModal || showPartyModal || showPriceModal || showEditPriceModal;
  const goBackToShift = () => { if(!workflowBusy && selectedShift){remember(toWorkbenchSelection(selectedShift));navigate('daily-ops');} };
  const stageDetails=financeStageDetails(summary,selectedShift);
  const provisional=summary?financeSalesProvisional(summary):true;
  const stages=financeStages.filter(stage=>stage.id==='collections'?hasPermission(PERMISSIONS.COLLECTIONS_READ):stage.id==='handovers'?hasPermission(PERMISSIONS.CASH_HANDOVER_READ):stage.id==='deposits'?hasPermission(PERMISSIONS.BANK_DEPOSITS_READ):true);
  const isMaster=activeTab==='prices'||activeTab==='credit-parties';
  const stageIndex=stages.findIndex(s=>s.id===activeTab);
  const currentStage=stages[stageIndex];
  const currentSectionLoaded=activeTab==='collections'?loadedSections.collections:activeTab==='handovers'?loadedSections.handovers:activeTab==='deposits'?loadedSections.deposits:activeTab==='prices'?loadedSections.prices:activeTab==='credit-parties'?loadedSections.parties:!!summary;
  const canRenderSection=currentSectionLoaded && !loadingData && (isMaster || !!selectedShift) && (activeTab==='sales'||activeTab==='reconciliation'||activeTab==='collections'&&hasPermission(PERMISSIONS.COLLECTIONS_READ)||activeTab==='handovers'&&hasPermission(PERMISSIONS.CASH_HANDOVER_READ)||activeTab==='deposits'&&hasPermission(PERMISSIONS.BANK_DEPOSITS_READ)||activeTab==='prices'&&hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)||activeTab==='credit-parties'&&hasPermission(PERMISSIONS.CREDIT_PARTIES_READ));
  const shiftLabel=selectedShift ? selectedShift.businessDate+' · '+(selectedShift.shiftTemplateName||selectedShift.shiftTemplateCode||selectedShift.shiftTemplateId)+' · '+selectedShift.status : '';
  const selectedOutlet=outlets.find(o=>o.id===selectedOutletId);
  const verifiedShift = selectedShift?.id===selectedShiftId && selectedShift.outletId===selectedOutletId && !loadingData && !shiftListLoading ? selectedShift : null;
  const financeStatus=verifiedShift?.deferredFinancialStatus;
  const attention = loadingData||shiftListLoading
    ? {tone:'info',title:'Loading financial records',detail:'Retrieving saved data for the selected outlet and operational shift.'}
    : shiftListError||actionError
    ? {tone:'attention',title:'Review operation feedback',detail:'Review the message below. Refresh before relying on records that could not be verified.'}
    : !verifiedShift
    ? {tone:'info',title:'Choose an operational shift',detail:'Select a verified shift to review sales, collections and reconciliation.'}
    : financeStatus==='REVIEW_REQUIRED'
    ? {tone:'attention',title:'Financial review required',detail:'Closure evidence requires authorized review. Collection edits remain locked.'}
    : !summary
    ? {tone:'attention',title:'Financial summary unavailable',detail:'Refresh to verify saved financial records before relying on figures.'}
    : provisional
    ? {tone:'attention',title:'Sales evidence incomplete',detail:'Revenue is provisional. Review saved operational evidence before final reconciliation.'}
    : financeDeferred
    ? {tone:'attention',title:'Financial reconciliation pending',detail:'Fuel operations are closed. Record actual collections and reconcile independently using the existing controls.'}
    : financeStatus==='COMPLETED'
    ? {tone:'clear',title:'Financial reconciliation completed',detail:'Collection records are locked. Saved financial records remain available for review.'}
    : verifiedShift.status==='OPEN'
    ? {tone:'info',title:'Open shift · financial preview',detail:'Review sales and record actual collections where permitted. Finalization follows the existing shift rules.'}
    : {tone:'info',title:'Read-only shift',detail:'Review saved sales and collection records. Existing closure controls still apply.'};
  const stageVisuals={
    sales:{icon:TrendingUp,color:'blue'},
    collections:{icon:CreditCard,color:'cyan'},
    handovers:{icon:Wallet,color:'purple'},
    deposits:{icon:Landmark,color:'indigo'},
    reconciliation:{icon:Scale,color:'orange'},
  } as const;
  return (
    <div className="finance-modern daily-command finance-command pb-10 max-w-[1500px] mx-auto">
      <header className="dc-heading">
        <div><p className="dc-eyebrow"><span/> INDIANOIL WORKSPACE / FINANCE &amp; REPORTS</p>
          <h1>Financial Operations</h1>
          <p className="dc-muted">Revenue, collections, cash custody, deposits and financial reconciliation.</p>
        </div>
        <button type="button" disabled={workflowBusy}
          onClick={() => {if(!selectedShiftId)setShiftListRevision(v=>v+1);else refreshData();}}
          aria-label="Refresh financial data" className="finance-refresh">
          <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`}/> Refresh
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
        <div className="finance-context-controls">
          <div>
            <label htmlFor="finance-outlet">Retail Outlet</label>
            <select
              id="finance-outlet"
              aria-label="Finance retail outlet"
              value={selectedOutletId}
              disabled={workflowBusy}
              onChange={(e) => setSelectedOutletId(e.target.value)}
              className="finance-select"
            >
              {outlets.map(o => (
                <option key={o.id} value={o.id}>{o.roCode} — {o.name}</option>
              ))}
            </select>

          </div>
          <div>
            <label htmlFor="finance-shift">Operational Shift</label>
            <select
              id="finance-shift"
              aria-label="Finance operational shift"
              value={selectedShiftId}
              disabled={workflowBusy}
              onChange={(e) => {setShiftListError('');chooseShift(shiftsList.find(s=>s.id===e.target.value)||null);}}
              className="finance-select"
            >
              <option value="">{shiftListLoading?'Loading shifts…':'Select Shift...'}</option>
              {shiftsList.map(s => (
                <option key={s.id} value={s.id}>{s.businessDate} · {s.shiftTemplateName || s.shiftTemplateCode || s.shiftTemplateId} ({s.deferredFinancialStatus === 'PENDING' ? 'READINGS CLOSED · FINANCE PENDING' : s.overallClosureStatus === 'PENDING' ? 'FINANCE COMPLETE · RECEIPTS PENDING' : s.overallClosureStatus === 'REVIEW_REQUIRED' ? 'REVIEW REQUIRED' : s.status})</option>
              ))}
            </select>

          </div>
        </div>
        {shiftListError&&<p role="alert" className="mt-3 text-sm text-amber-800">{shiftListError}</p>}
      </section>
      <div className="dc-hero-grid">
        <section className="dc-hero" aria-label="Current financial shift">
          <div className="dc-hero-content">
            <span className="dc-hero-tag"><ClipboardList size={14} aria-hidden="true"/> {verifiedShift?'SELECTED OPERATIONAL SHIFT':'FINANCE WORKSPACE'}</span>
            <div className="dc-hero-title">
              <div><h2>{verifiedShift?(verifiedShift.shiftTemplateName||verifiedShift.shiftTemplateCode||verifiedShift.shiftTemplateId):(selectedOutlet?.name||'Choose a verified shift')}</h2>
                <p>{verifiedShift?verifiedShift.businessDate+' · '+(selectedOutlet?.name||'Selected outlet'):'Financial records are linked to a verified operational shift.'}</p></div>
              <span className="dc-hero-art" aria-hidden="true"><Banknote size={58}/></span>
            </div>
            <div className="finance-hero-footer">
              <span className="finance-shift-status" data-tone={verifiedShift?.status==='OPEN'?'open':'neutral'}>{verifiedShift?.status==='OPEN'?<Clock size={13}/>:verifiedShift?<Lock size={13}/>:<Clock size={13}/>} {verifiedShift?('OPERATIONS '+verifiedShift.status):(loadingData||shiftListLoading?'LOADING':selectedShiftId?'SHIFT NOT VERIFIED':'NO SHIFT SELECTED')}</span>
              {verifiedShift && financeStatus && <span className="finance-shift-status" data-tone={financeStatus==='COMPLETED'?'open':financeStatus==='PENDING'||financeStatus==='REVIEW_REQUIRED'?'pending':'neutral'}>FINANCE {financeStatus.replaceAll('_',' ')}</span>}
              {hasPermission(PERMISSIONS.SHIFTS_READ) && <button type="button" disabled={workflowBusy} onClick={()=>{if(selectedShift)goBackToShift();else navigate('daily-ops');}} className="finance-back-link"><ArrowLeft size={14}/> Return to shift workbench</button>}
            </div>
          </div>
        </section>
        <section aria-label="Financial attention centre" className="dc-attention" data-tone={attention.tone}>
          <div className="dc-attention-top"><span className="dc-attention-icon">{attention.tone==='attention'?<AlertTriangle size={20}/>:attention.tone==='clear'?<CheckCircle2 size={20}/>:<ClipboardList size={20}/>}</span>
            <div><div className="dc-attention-kicker">FINANCIAL RECORD STATUS</div><p className="dc-attention-context">Selected outlet · selected shift</p></div>
          </div>
          <h3>{attention.title}</h3><p>{attention.detail}</p>
          <div className="dc-attention-footer"><ShieldCheck size={15}/><span>Financial finalization follows the existing reconciliation and permission checks.</span></div>
        </section>
      </div>

      {(hasPermission(PERMISSIONS.CREDIT_PARTIES_READ)||hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)||isMaster)&&<section aria-label="Financial master records" className="dc-panel finance-master-nav">
        <div><h2>Master records</h2><p>Outlet-level customers and prices</p></div>
        <div className="finance-master-actions">
          {hasPermission(PERMISSIONS.CREDIT_PARTIES_READ)&&<button type="button" aria-pressed={activeTab==='credit-parties'} disabled={workflowBusy} onClick={()=>setActiveTab('credit-parties')} className="finance-master-link"><Users size={15}/> Credit Customers</button>}
          {hasPermission(PERMISSIONS.PRODUCT_PRICES_READ)&&<button type="button" aria-pressed={activeTab==='prices'} disabled={workflowBusy} onClick={()=>setActiveTab('prices')} className="finance-master-link"><Tag size={15}/> Price Master</button>}
          {isMaster&&<button type="button" disabled={workflowBusy} onClick={()=>setActiveTab('sales')} className="rounded-lg bg-[#17365D] px-3 py-2 text-xs font-semibold text-white">Return to finance workflow</button>}
        </div>
      </section>}

      {!isMaster && <section aria-label="Financial workflow" className="dc-panel finance-workflow">
        <div className="finance-workflow-heading"><div><h2>Shift financial workflow</h2><p>Choose any applicable task. Existing backend rules govern financial reconciliation and shift closure.</p></div>
          <span className="finance-workflow-count">{stages.length} tasks available</span></div>
        <div className="finance-task-grid">
          {stages.map((stage,index)=>{const visual=stageVisuals[stage.id];const Icon=visual.icon;return <button type="button" key={stage.id} aria-pressed={activeTab===stage.id} disabled={workflowBusy} onClick={()=>setActiveTab(stage.id)} className="finance-task" data-color={visual.color}>
            <span className="finance-task-top"><span className="dc-card-icon"><Icon size={19} aria-hidden="true"/></span><span className="finance-task-number">{String(index+1).padStart(2,'0')}</span></span>
            <span className="finance-task-title">{index+1}. {stage.label}</span>
            <span className="finance-task-description">{stage.description}</span>
            <span className="finance-task-status">{loadingData?'Loading…':stageDetails[stage.id]}</span>
          </button>})}
        </div>
      </section>}

      {/* Read-only shift overview: all values come from the existing financial-summary response. */}
      {!isMaster && summary && !loadingData && (
        <section aria-label="Financial shift overview" className="finance-metric-grid">
          {[
            { label: provisional ? 'Sales (provisional)' : 'Authoritative Sales', value: summary.salesRevenue.authoritativeTotalStr, tone: 'text-[#17365D]', color:provisional?'orange':'blue', icon:TrendingUp },
            { label: 'Total Collections', value: summary.collections.totalStr, tone: 'text-[#17365D]', color:'cyan', icon:Wallet },
            { label: 'Sales vs Collections Variance', value: summary.varianceStr,
              tone: !provisional && summary.variancePaise === 0 ? 'text-emerald-700' : 'text-amber-800', color:!provisional&&summary.variancePaise===0?'green':'orange', icon:Scale },
            { label: 'Pending Cash Deposit', value: summary.cashDepositControl.pendingCashDepositStr,
              tone: summary.cashDepositControl.pendingCashDepositPaise > 0 ? 'text-amber-800' : 'text-emerald-700', color:summary.cashDepositControl.pendingCashDepositPaise>0?'orange':'green', icon:Landmark },
          ].map(metric => {const Icon=metric.icon;return (
            <div key={metric.label} className="finance-metric" data-color={metric.color}>
              <span className="dc-card-icon"><Icon size={18} aria-hidden="true"/></span>
              <div className="finance-metric-label">{metric.label}</div>
              <div className={`finance-metric-value ${metric.tone}`}>₹ {metric.value}</div>
            </div>
          )})}
        </section>
      )}

      {/* A financial preview can be provisional while nozzle evidence is incomplete. */}
      {!isMaster && summary && provisional && (
        <div role="status" aria-label="Incomplete sales evidence" className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-sm flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Sales evidence incomplete or unverified.</strong>{' '}
            {summary.salesRevenue.readingCoverage?.status==='INCOMPLETE' && `${summary.salesRevenue.readingCoverage.missingNozzleIds.length} nozzle(s) lack a valid reading or unavailability record. `}
            {summary.salesRevenue.pendingComponents?.length>0 && `Pending components: ${summary.salesRevenue.pendingComponents.join(', ')}. `}
            Financial totals shown are provisional; do not treat them as final reconciliation.
          </span>
        </div>
      )}

      {/* Notifications */}
      {actionSuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> <span>{actionSuccess}</span>
        </div>
      )}
      {actionError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4" /> <span>{actionError}</span>
        </div>
      )}

      {!canRenderSection && <div role="status" className="phase3-surface finance-record-state p-5 text-sm text-slate-600">{loadingData||shiftListLoading?'Loading saved records…':!isMaster&&!selectedShift?'Select a verified shift to continue.':'This section is unavailable. Check permissions and refresh.'}</div>}
      {/* Main Content */}
      {canRenderSection && <div className="space-y-6">
        {activeTab === 'collections' && (
          <div className="dc-detail-panel finance-detail-panel space-y-4">
            <div className="dc-detail-heading finance-panel-heading">
              <div className="dc-detail-title"><span className="dc-detail-icon" data-color="cyan"><Wallet size={20} aria-hidden="true"/></span><div><h2>Shift Collections</h2><p>Recorded payment methods and collection entries for this shift</p></div></div>
              {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && (
                <button
                  disabled={savingAction || loadingData} onClick={() => {setActionError(null);setCollectionType('CASH');setShowCollectionModal(true);}}
                  className="px-3 py-1.5 bg-[#17365D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Collection
                </button>
              )}
            </div>

            {summary&&<div className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="mb-3 text-sm font-semibold text-[#17365D]">Recorded payment breakdown</h3><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{[
              ['Cash',summary.collections.cashStr],['POS card',summary.collections.posCardStr],['UPI',summary.collections.upiStr],
              ['Fleet card',summary.collections.fleetCardStr],['Credit sales',summary.collections.creditSalesStr],['Direct bank drop',summary.collections.directBankDropStr]
            ].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 p-3"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 font-semibold tabular-nums text-[#17365D]">₹ {value}</div></div>)}</div></div>}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {collections.map(c => (
                <div key={c.id} className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-2 relative group">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#F1F5F9] text-[#B8530D] border border-[#D7E0EA] uppercase">
                      {c.collectionType.replace('_', ' ')}
                    </span>
                    <span className="text-xs text-[#64748B] font-mono">
                      {new Date(c.collectedAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="text-xl font-bold text-[#17365D] font-mono">
                    ₹ {c.amountStr}
                  </div>
                  {c.creditPartyNameSnapshot && (
                    <div className="text-xs text-[#64748B] flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-blue-400" />
                      {c.creditPartyNameSnapshot} ({c.creditPartyCodeSnapshot})
                    </div>
                  )}
                  {c.provider && (
                    <div className="text-[10px] text-[#64748B]">
                      {c.provider} {c.referenceNumber && `• ${c.referenceNumber}`}
                    </div>
                  )}
                  {canEnterFinance && hasPermission(PERMISSIONS.COLLECTIONS_WRITE) && (
                    <button
                      onClick={async () => {
                        if (!canEnterFinance || !hasPermission(PERMISSIONS.COLLECTIONS_WRITE)) return;
                        if (confirm('Delete this collection?')) await withFinancialAction(async()=>{
                          const res=await apiFetch(`/api/v1/collections/${c.id}`, {method:'DELETE'});
                          if(res.success){setActionSuccess('Collection deleted');await refreshData();}
                          else setActionError(res.error?.message||'Could not delete collection');
                        });
                      }}
                      className="absolute top-2 right-2 p-1.5 text-slate-600 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              {collections.length === 0 && (
                <div className="md:col-span-2 lg:col-span-3 py-12 text-center text-[#64748B] italic bg-[#F8FAFC] border border-dashed border-[#CBD5E1] rounded-2xl">
                  No collections recorded for this shift
                </div>
              )}
            </div>
          </div>
        )}

        {(activeTab === 'sales' || activeTab === 'reconciliation') && summary && (
          <div className="space-y-6">
            <div className={activeTab==='sales'?'grid grid-cols-1 gap-6':'grid grid-cols-1 md:grid-cols-2 gap-6'}>
              {/* Sales Revenue */}
              <div className="dc-detail-panel finance-detail-panel space-y-4">
                <div className="dc-detail-heading finance-panel-heading">
                  <div className="dc-detail-title"><span className="dc-detail-icon" data-color="blue"><TrendingUp size={20}/></span><div><h2>{provisional?'Sales revenue (provisional)':'Authoritative Sales Revenue'}</h2><p>Revenue from saved operational readings and included components</p></div></div>
                </div>
                <div className="space-y-3">
                  {summary.salesRevenue.byProduct.map(p => (
                    <div key={p.productId} className="flex items-center justify-between text-xs border-b border-[#E2E8F0] pb-2">
                      <div className="font-mono">
                        <div className="text-[#17365D] font-bold">{p.productName}</div>
                        <div className="text-[#64748B]">{p.quantityStr} {p.unit} @ ₹{p.pricePerUnitStr}</div>
                      </div>
                      <div className="text-[#17365D] font-bold font-mono text-sm">₹{p.revenueStr}</div>
                    </div>
                  ))}

                  {/* CNG Row / Card if applicable */}
                  {summary.salesRevenue.cngApplicable && (
                    summary.salesRevenue.cngComplete ? (
                      <div className="flex items-center justify-between text-xs border-b border-[#E2E8F0] pb-2 bg-orange-500/5 -mx-2 px-2 py-1.5 rounded-lg border border-orange-500/20">
                        <div className="font-mono">
                          <div className="text-[#B8530D] font-bold flex items-center gap-1.5">
                            <span>CNG</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-500/20 text-[#B8530D] font-normal">Gas</span>
                          </div>
                          <div className="text-[#64748B]">
                            {summary.salesRevenue.cngProduct
                              ? `${summary.salesRevenue.cngProduct.quantityStr} ${summary.salesRevenue.cngProduct.unit} × ₹${summary.salesRevenue.cngProduct.pricePerUnitStr}/${summary.salesRevenue.cngProduct.unit}`
                              : 'CNG Dispensed'}
                          </div>
                        </div>
                        <div className="text-[#B8530D] font-bold font-mono text-sm">
                          ₹{summary.salesRevenue.cngTotalStr}
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2 text-xs text-amber-700">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>CNG operational data is incomplete.</span>
                      </div>
                    )
                  )}

                  {/* Revenue Summary Totals */}
                  <div className="pt-2 space-y-1.5 border-t border-[#E2E8F0] font-mono text-xs">
                    <div className="flex justify-between text-[#64748B]">
                      <span>Fuel Revenue:</span>
                      <span className="text-[#17365D] font-bold">₹{summary.salesRevenue.fuelTotalStr}</span>
                    </div>
                    {summary.salesRevenue.cngApplicable && summary.salesRevenue.cngComplete && (
                      <div className="flex justify-between text-[#B8530D]">
                        <span>CNG Revenue:</span>
                        <span className="font-bold">₹{summary.salesRevenue.cngTotalStr}</span>
                      </div>
                    )}
                    {summary.salesRevenue.lubeTotalStr != null && (
                      <div className="flex justify-between text-indigo-700">
                        <span>Lube Revenue:</span>
                        <span className="font-bold">₹{summary.salesRevenue.lubeTotalStr}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between font-bold text-[#17365D] text-base pt-1.5 border-t border-[#E2E8F0]">
                      <span>{provisional?'Recorded sales subtotal (provisional):':'Authoritative Sales Total:'}</span>
                      <span className={provisional?"text-amber-800":"text-emerald-700"}>₹{summary.salesRevenue.authoritativeTotalStr}</span>
                    </div>
                  </div>

                  {/* Component Completeness Visibility */}
                  <div className="pt-3 border-t border-[#E2E8F0]">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] mb-2">
                      Component Completeness
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center text-[11px] font-mono">
                      <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[#64748B] text-[10px]">Fuel</div>
                        <div className="text-emerald-700 font-bold mt-0.5">
                          {summary.salesRevenue.includedComponents?.includes('FUEL') ? 'Included' : 'Pending'}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[#64748B] text-[10px]">CNG</div>
                        <div className={`font-bold mt-0.5 ${
                          !summary.salesRevenue.cngApplicable
                            ? 'text-[#64748B]'
                            : summary.salesRevenue.cngComplete
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}>
                          {!summary.salesRevenue.cngApplicable
                            ? 'Not Applicable'
                            : summary.salesRevenue.cngComplete
                            ? 'Included'
                            : 'Pending'}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[#64748B] text-[10px]">Lube</div>
                        <div className="text-emerald-700 font-bold mt-0.5">
                          {summary.salesRevenue.includedComponents?.includes('LUBE') ? 'Included' : 'Pending'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Collections Summary */}
              {activeTab==='reconciliation' && <div className="dc-detail-panel finance-detail-panel space-y-4">
                <div className="dc-detail-heading finance-panel-heading">
                  <div className="dc-detail-title"><span className="dc-detail-icon" data-color="cyan"><Wallet size={20}/></span><div><h2>Collections Breakdown</h2><p>Actual recorded payments by payment method</p></div></div>
                </div>
                <div className="space-y-3">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">Cash:</span>
                    <span className="text-[#17365D]">₹{summary.collections.cashStr}</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">POS Cards:</span>
                    <span className="text-[#17365D]">₹{summary.collections.posCardStr}</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">UPI Payments:</span>
                    <span className="text-[#17365D]">₹{summary.collections.upiStr}</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">Fleet Cards:</span>
                    <span className="text-[#17365D]">₹{summary.collections.fleetCardStr}</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">Credit Sales:</span>
                    <span className="text-[#17365D]">₹{summary.collections.creditSalesStr}</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-[#64748B]">Direct Bank Drops:</span>
                    <span className="text-[#17365D]">₹{summary.collections.directBankDropStr}</span>
                  </div>
                  <div className="pt-2 flex items-center justify-between font-bold text-[#17365D] text-lg font-mono border-t border-[#E2E8F0]">
                    <span>TOTAL</span>
                    <span className="text-emerald-700">₹{summary.collections.totalStr}</span>
                  </div>
                </div>
              </div>}
            </div>

            {/* Variance & Status */}
            {activeTab==='reconciliation' && <div className={`p-6 rounded-2xl border-2 flex flex-col md:flex-row items-center justify-between gap-6 ${
              !provisional && summary.variancePaise === 0 ? 'bg-emerald-500/5 border-emerald-500/20' : 
              summary.variancePaise > 0 ? 'bg-rose-500/5 border-rose-500/20' : 'bg-amber-500/5 border-amber-200'
            }`}>
              <div className="flex items-center gap-4">
                <div className={`p-4 rounded-2xl ${
                  !provisional && summary.variancePaise === 0 ? 'bg-emerald-500/20 text-emerald-700' :
                  summary.variancePaise > 0 ? 'bg-rose-500/20 text-rose-700' : 'bg-amber-500/20 text-amber-700'
                }`}>
                  {!provisional && summary.variancePaise === 0 ? <CheckCircle2 className="w-8 h-8" /> : <AlertTriangle className="w-8 h-8" />}
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#64748B] font-mono">Sales vs Collections Variance</div>
                  <div className={`text-3xl font-bold font-mono ${
                    !provisional && summary.variancePaise === 0 ? 'text-emerald-700' :
                    summary.variancePaise > 0 ? 'text-rose-700' : 'text-amber-700'
                  }`}>
                    ₹ {summary.varianceStr}
                  </div>
                  <div className="text-xs font-bold text-[#64748B] uppercase tracking-widest mt-1">
                    Status: {provisional ? 'PROVISIONAL' : canEnterFinance ? 'PREVIEW — '+(summary.varianceStatus||'PENDING') : summary.varianceStatus || 'PENDING'}
                  </div>
                </div>
              </div>

              <div className="max-w-xs text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3">
                <div className="font-semibold text-[#475569] flex items-center gap-1.5 mb-1">
                  <Info className="w-3.5 h-3.5 text-[#B8530D]" />
                  <span>Authoritative Finalization</span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#64748B]">
                  {financeDeferred ? 'Operational records are locked. Review real collection entries, explain any difference, then finalize financial reconciliation.' : selectedShift?.deferredFinancialStatus === 'COMPLETED' ? 'Financial reconciliation is completed and collections are locked.' : selectedShift?.deferredFinancialStatus === 'REVIEW_REQUIRED' ? 'Financial closure evidence requires authorized review. Collection edits are locked.' : 'For an open shift, complete operational entries in Daily Operations. Previously finalized shifts remain read-only.'}
                </p>
              </div>
            </div>

            }
            {activeTab==='reconciliation' && financeDeferred && (
              <div className="finance-finalization rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <h3 className="font-semibold text-[#17365D]">Operations closed · financial reconciliation pending</h3>
                <p className="text-xs text-slate-600">Record actual collections in the Collections tab. Do not enter dummy payments. The next operational shift can continue independently.</p>
                {canFinalizeFinance && <>
                  {summary.variancePaise !== 0 && <label className="block text-sm font-semibold">Verified variance reason
                    <textarea value={varianceReason} onChange={e=>setVarianceReason(e.target.value)} maxLength={500}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" placeholder="Explain the actual shortage or excess" />
                  </label>}
                  <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={financeConfirmed} onChange={e=>setFinanceConfirmed(e.target.checked)} />
                    I have reviewed the actual recorded collections and the variance, and confirm finalization.</label>
                  <button type="button" data-testid="finalize-deferred-finance" disabled={savingAction || loadingData || provisional || !financeConfirmed || (summary.variancePaise !== 0 && varianceReason.trim().length < 3)}
                    onClick={finalizeFinance} className="rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    {savingAction?'Finalizing…':'Finalize Financial Reconciliation'}
                  </button>
                </>}
              </div>
            )}
            {activeTab==='reconciliation' && summary.varianceReason && (
              <div className="bg-[#F8FAFC] border border-[#E2E8F0] p-4 rounded-xl">
                 <div className="text-[10px] font-bold text-[#64748B] uppercase font-mono mb-1">Variance Reason</div>
                 <div className="text-sm text-[#475569] italic">"{summary.varianceReason}"</div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'handovers' && (
          <div className="dc-detail-panel finance-detail-panel space-y-4">
            <div className="dc-detail-heading finance-panel-heading">
              <div className="dc-detail-title"><span className="dc-detail-icon" data-color="purple"><Wallet size={20} aria-hidden="true"/></span><div><h2>Cash Handovers</h2><p>Cash custody transfer and acknowledgement records</p></div></div>
              {canEnterFinance && hasPermission(PERMISSIONS.CASH_HANDOVER_WRITE) && (
                <button
                  disabled={savingAction || loadingData} onClick={() => {setActionError(null);setShowHandoverModal(true);}}
                  className="px-3 py-1.5 bg-[#17365D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Record Handover
                </button>
              )}
            </div>

            {handovers.length===0&&<p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No cash handovers recorded for this shift.</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {handovers.map(h => (
                <div key={h.id} className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="text-2xl font-bold text-[#17365D] font-mono">₹ {h.amountStr}</div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wider ${
                      h.status === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-500/30' :
                      h.status === 'ACKNOWLEDGED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                      'bg-rose-50 text-rose-700 border-rose-200'
                    }`}>
                      {h.status}
                    </span>
                  </div>
                  <div className="text-xs text-[#64748B] space-y-1">
                    <div>Handed over at: {new Date(h.handedOverAt).toLocaleString()}</div>
                    {h.receivedAt && <div>Acknowledged at: {new Date(h.receivedAt).toLocaleString()}</div>}
                  </div>
                  {h.status === 'PENDING' && hasPermission(PERMISSIONS.CASH_HANDOVER_ACKNOWLEDGE) && (
                    <div className="flex gap-2 pt-2 border-t border-[#E2E8F0]">
                      <button
                        disabled={savingAction || loadingData} onClick={() => handleAcknowledgeHandover(h.id, 'ACKNOWLEDGED')}
                        className="flex-1 px-3 py-2 bg-emerald-600/20 text-emerald-700 rounded-lg text-[10px] font-bold border border-emerald-600/30 hover:bg-emerald-700 hover:text-white transition-all"
                      >
                        Acknowledge Receipt
                      </button>
                      <button
                         onClick={() => handleAcknowledgeHandover(h.id, 'DISPUTED')}
                        className="flex-1 px-3 py-2 bg-rose-600/20 text-rose-700 rounded-lg text-[10px] font-bold border border-rose-600/30 hover:bg-rose-700 hover:text-white transition-all"
                      >
                        Dispute Amount
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'deposits' && (
          <div className="dc-detail-panel finance-detail-panel space-y-4">
            <div className="dc-detail-heading finance-panel-heading">
              <div className="dc-detail-title"><span className="dc-detail-icon" data-color="indigo"><Landmark size={20} aria-hidden="true"/></span><div><h2>Bank Deposits</h2><p>Submitted and verified bank deposit records</p></div></div>
              {selectedShift && hasPermission(PERMISSIONS.BANK_DEPOSITS_WRITE) && <button
                disabled={savingAction || loadingData} onClick={() => {setActionError(null);setShowDepositModal(true);}}
                className="px-3 py-1.5 bg-[#17365D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> New Deposit
              </button>}
            </div>

            {summary && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col md:flex-row items-center justify-between gap-6 mb-6">
                <div>
                  <div className="text-[10px] font-bold text-[#64748B] uppercase tracking-widest font-mono">Cash Collected (Sales)</div>
                  <div className="text-2xl font-bold text-[#17365D] font-mono">₹ {summary.cashDepositControl.cashCollectedStr}</div>
                </div>
                <div className="w-px h-10 bg-[#F1F5F9] hidden md:block" />
                <div>
                  <div className="text-[10px] font-bold text-[#64748B] uppercase tracking-widest font-mono">Verified in Bank</div>
                  <div className="text-2xl font-bold text-emerald-700 font-mono">₹ {summary.cashDepositControl.verifiedCashDepositedStr}</div>
                </div>
                <div className="w-px h-10 bg-[#F1F5F9] hidden md:block" />
                <div>
                  <div className="text-[10px] font-bold text-[#64748B] uppercase tracking-widest font-mono">Pending Deposit</div>
                  <div className={`text-2xl font-bold font-mono ${summary.cashDepositControl.pendingCashDepositPaise > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    ₹ {summary.cashDepositControl.pendingCashDepositStr}
                  </div>
                </div>
              </div>
            )}

            <div className="phase3-table-scroll overflow-x-auto bg-white border border-[#E2E8F0] rounded-2xl" role="region" aria-label="Scrollable financial table" tabIndex={0}>
              <table className="phase3-data-table w-full text-left text-xs">
                <thead className="bg-[#F1F5F9] text-[#64748B] font-mono uppercase text-[10px] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Reference</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {deposits.length===0&&<tr><td colSpan={6} className="p-5 text-center text-slate-600">No bank deposits recorded for this shift.</td></tr>}
                  {deposits.map(d => (
                    <tr key={d.id} className="hover:bg-[#F1F5F9]/30">
                      <td className="py-3 px-4 font-mono">{d.depositDate}</td>
                      <td className="py-3 px-4">
                        <span className="text-[10px] font-bold text-[#64748B] uppercase">{d.depositChannel.replace('_', ' ')}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-[#17365D] font-mono">₹ {d.amountStr}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          d.status === 'SUBMITTED' ? 'bg-amber-50 text-amber-700' :
                          d.status === 'VERIFIED' ? 'bg-emerald-50 text-emerald-700' :
                          'bg-rose-50 text-rose-700'
                        }`}>
                          {d.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#64748B] font-mono truncate max-w-[120px]">{d.referenceNumber || '—'}</td>
                      <td className="py-3 px-4">
                        {d.status === 'SUBMITTED' && hasPermission(PERMISSIONS.BANK_DEPOSITS_VERIFY) && (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              disabled={savingAction || loadingData} onClick={() => handleVerifyDeposit(d.id, 'VERIFIED')}
                              className="p-1.5 bg-emerald-600/20 text-emerald-700 rounded-lg hover:bg-emerald-700 hover:text-white transition-all"
                              title="Verify"
                            >
                              <CheckCircle className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => {
                                const reason = prompt('Rejection Reason:');
                                if (reason) handleVerifyDeposit(d.id, 'REJECTED', reason);
                              }}
                              className="p-1.5 bg-rose-600/20 text-rose-700 rounded-lg hover:bg-rose-700 hover:text-white transition-all"
                              title="Reject"
                            >
                              <XCircle className="w-4 h-4" />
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
        )}

        {activeTab === 'credit-parties' && (
          <div className="dc-detail-panel finance-detail-panel space-y-4">
            <div className="dc-detail-heading finance-panel-heading">
              <div className="dc-detail-title"><span className="dc-detail-icon" data-color="blue"><Users size={20} aria-hidden="true"/></span><div><h2>Credit Customers / Parties</h2><p>Outlet-level customer records for credit sales</p></div></div>
              {hasPermission(PERMISSIONS.CREDIT_PARTIES_WRITE) && <button
                onClick={() => setShowPartyModal(true)}
                className="px-3 py-1.5 bg-[#17365D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Add Party
              </button>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {creditParties.map(p => (
                <div key={p.id} className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-[#17365D]">{p.partyName}</div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      p.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F1F5F9] text-[#64748B]'
                    }`}>
                      {p.status}
                    </span>
                  </div>
                  <div className="text-xs text-[#64748B] font-mono">Code: {p.partyCode}</div>
                  <div className="text-xs text-[#64748B]">Contact: {p.contactName || 'N/A'} • {p.phone || 'N/A'}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'prices' && (
          <div className="dc-detail-panel finance-detail-panel space-y-4">
            <div className="dc-detail-heading finance-panel-heading">
              <div className="dc-detail-title"><span className="dc-detail-icon" data-color="orange"><Tag size={20} aria-hidden="true"/></span><div><h2>Product Price Master</h2><p>Outlet selling prices and effective dates</p></div></div>
              {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
                <button
                  onClick={() => setShowPriceModal(true)}
                  className="px-3 py-1.5 bg-[#17365D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Set New Price
                </button>
              )}
            </div>

            {/* Price Coverage Summary */}
            {(() => {
              const todayStr = getLocalDateInputValue();
              const pricedProductIdsToday = new Set(
                prices
                  .filter(p => p.status === 'ACTIVE' && p.effectiveFrom <= todayStr && (!p.effectiveTo || p.effectiveTo >= todayStr))
                  .map(p => p.productId)
              );
              const unpricedMappedProducts = products.filter(p => !pricedProductIdsToday.has(p.id));
              const priceCoveragePct = products.length > 0 ? Math.round((pricedProductIdsToday.size / products.length) * 100) : 100;
              return (
                <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-xl border ${priceCoveragePct === 100 ? 'bg-emerald-50 border-emerald-500/20 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                      {priceCoveragePct === 100 ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
                    </div>
                    <div>
                      <div className="text-xs font-bold text-[#17365D]">Price Coverage Status (Outlet Mapped Active Products)</div>
                      <div className="text-[11px] text-[#64748B]">
                        {pricedProductIdsToday.size} of {products.length} products have active price configured for today ({priceCoveragePct}%)
                      </div>
                    </div>
                  </div>
                  {unpricedMappedProducts.length > 0 && (
                    <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
                      <span className="font-bold">Missing today:</span> {unpricedMappedProducts.map(p => p.name).join(', ')}
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="phase3-table-scroll overflow-x-auto bg-white border border-[#E2E8F0] rounded-2xl" role="region" aria-label="Scrollable financial table" tabIndex={0}>
              <table className="phase3-data-table w-full text-left text-xs">
                <thead className="bg-[#F1F5F9] text-[#64748B] font-mono uppercase text-[10px] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Price / Unit</th>
                    <th className="py-3 px-4">Effective From</th>
                    <th className="py-3 px-4">Effective To</th>
                    <th className="py-3 px-4">Status</th>
                    {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && <th className="py-3 px-4 text-center">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {prices.map(p => {
                    const matchedProduct = products.find(prod => prod.id === p.productId);
                    const unit = matchedProduct?.unit || 'Unit';
                    const name = matchedProduct?.name || p.productId;
                    return (
                      <tr key={p.id} className="hover:bg-[#F1F5F9]/30">
                        <td className="py-3 px-4 text-[#17365D] font-bold">{name}</td>
                        <td className="py-3 px-4 font-mono font-bold text-sm text-[#B8530D]">
                          ₹ {formatPaiseToMoney(p.pricePaisePerUnit)}{' '}
                          <span className="text-[10px] text-[#64748B] font-normal">/ {unit}</span>
                        </td>
                        <td className="py-3 px-4 font-mono">{p.effectiveFrom}</td>
                        <td className="py-3 px-4 font-mono">{p.effectiveTo || 'Active Indefinitely'}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            p.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F1F5F9] text-[#64748B]'
                          }`}>
                            {p.status}
                          </span>
                        </td>
                        {hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
                          <td className="py-3 px-4 text-center">
                            <button
                              onClick={() => { setEditingPrice(p); setShowEditPriceModal(true); }}
                              className="px-2.5 py-1 bg-[#F1F5F9] hover:bg-[#17365D] hover:text-white text-[#475569] rounded-lg text-[10px] font-bold transition-all"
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
        )}
      </div>}
      {!isMaster && currentStage && <div className="finance-task-footer flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white border border-slate-200 p-3"><button type="button" disabled={stageIndex===0||workflowBusy} onClick={()=>setActiveTab(stages[stageIndex-1].id)} className="text-sm font-semibold text-[#17365D] disabled:opacity-40">Previous task</button><span className="text-xs text-slate-500">{currentStage.label} · {stageIndex+1} of {stages.length}</span>{stageIndex<stages.length-1?<button type="button" disabled={workflowBusy} onClick={()=>setActiveTab(stages[stageIndex+1].id)} className="rounded-lg bg-[#17365D] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Next: {stages[stageIndex+1].label}</button>:hasPermission(PERMISSIONS.SHIFTS_READ)?<button type="button" disabled={workflowBusy||!selectedShift} onClick={goBackToShift} className="rounded-lg bg-[#17365D] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Review shift closure</button>:<span/>}</div>}

      {/* MODALS */}
      
      {showCollectionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => {if(!actionLock.current)setShowCollectionModal(false);}} />
          <form onSubmit={handleCreateCollection} className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[#17365D]">Record Shift Collection</h2><p className="text-xs font-semibold text-slate-600">{shiftLabel}</p>{actionError&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800">{actionError}</p>}
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Collection Type</label>
                <select name="collectionType" value={collectionType} onChange={e=>setCollectionType(e.target.value as CollectionType)} required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]">
                  <option value="CASH">Physical Cash</option>
                  <option value="POS_CARD">POS Card Swipe</option>
                  <option value="UPI">UPI / QR Code</option>
                  <option value="FLEET_CARD">Fleet Card</option>
                  <option value="CREDIT_SALE">Credit Sale (Authorized Party)</option>
                  <option value="DIRECT_BANK_DROP">Direct Bank Drop</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Amount (₹)</label>
                <input type="text" name="amount" inputMode="decimal" required placeholder="0.00" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono" />
              </div>
              {collectionType==='CREDIT_SALE' && <div>
                <label className="block text-xs text-[#64748B] mb-1">Credit Party (Required)</label>
                <select name="creditPartyId" required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]">
                  <option value="">Select credit party</option>
                  {creditParties.filter(p => p.status === 'ACTIVE').map(p => (
                    <option key={p.id} value={p.id}>{p.partyName} ({p.partyCode})</option>
                  ))}
                </select>
              </div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Provider (e.g. HDFC)</label>
                  <input type="text" name="provider" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Ref / Auth Code</label>
                  <input type="text" name="referenceNumber" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Notes</label>
                <textarea name="notes" rows={2} className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => {if(!actionLock.current)setShowCollectionModal(false);}} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" disabled={savingAction || loadingData} className="px-5 py-2 bg-[#17365D] text-white rounded-xl text-xs font-bold shadow-sm">Record Collection</button>
            </div>
          </form>
        </div>
      )}

      {showHandoverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => {if(!actionLock.current)setShowHandoverModal(false);}} />
          <form onSubmit={handleCreateHandover} className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[#17365D]">Log Cash Handover</h2><p className="text-xs font-semibold text-slate-600">{shiftLabel}</p>{actionError&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800">{actionError}</p>}
            <p className="text-xs text-[#64748B]">Record physical custody transfer of cash to supervisor or next staff.</p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Amount (₹)</label>
                <input type="text" name="amount" inputMode="decimal" required placeholder="0.00" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono" />
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Notes</label>
                <textarea name="notes" rows={2} placeholder="Handed over to Supervisor..." className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => {if(!actionLock.current)setShowHandoverModal(false);}} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" disabled={savingAction || loadingData} className="px-5 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-lg shadow-emerald-600/20">Confirm Handover</button>
            </div>
          </form>
        </div>
      )}

      {showDepositModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => {if(!actionLock.current)setShowDepositModal(false);}} />
          <form onSubmit={handleCreateDeposit} className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[#17365D]">New Bank Deposit Submission</h2><p className="text-xs font-semibold text-slate-600">{shiftLabel}</p>{actionError&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800">{actionError}</p>}
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Deposit Channel</label>
                <select name="depositChannel" required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]">
                  <option value="BANK_BRANCH">Bank Branch (Manual)</option>
                  <option value="CASH_DROP_BOX">Cash Drop Box / CMS</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                 <div>
                  <label className="block text-xs text-[#64748B] mb-1">Amount (₹)</label>
                  <input type="text" name="amount" inputMode="decimal" required placeholder="0.00" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Deposit Date</label>
                  <input type="date" name="depositDate" required defaultValue={getLocalDateInputValue()} className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Reference / Acknowledgement #</label>
                <input type="text" name="referenceNumber" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
              </div>
              <div className="p-4 border border-dashed border-[#D7E0EA] rounded-xl flex flex-col items-center gap-2 text-[#64748B]">
                <Camera className="w-6 h-6" />
                <span className="text-[10px]">Attach Bank Slip / Proof (via Document Vault)</span>
                <input type="text" name="documentId" placeholder="Document ID (Optional)" className="w-full bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2 py-1 text-[10px]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => {if(!actionLock.current)setShowDepositModal(false);}} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" disabled={savingAction || loadingData} className="px-5 py-2 bg-blue-600 text-[#17365D] rounded-xl text-xs font-bold">Submit Deposit</button>
            </div>
          </form>
        </div>
      )}

      {showPartyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => setShowPartyModal(false)} />
          <form 
            onSubmit={async (e) => {
              e.preventDefault();
              const formData = new FormData(e.currentTarget);
              const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/credit-parties`, {
                method: 'POST',
                body: JSON.stringify({
                  partyCode: formData.get('partyCode'),
                  partyName: formData.get('partyName'),
                  contactName: formData.get('contactName'),
                  phone: formData.get('phone'),
                  status: 'ACTIVE'
                })
              });
              if (res.success) { setShowPartyModal(false); refreshData(); }
            }}
            className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-lg font-bold text-[#17365D]">Register Credit Party</h2>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Party Code</label>
                  <input name="partyCode" required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Party Name</label>
                  <input name="partyName" required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Contact Person</label>
                <input name="contactName" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Phone Number</label>
                <input name="phone" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPartyModal(false)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-[#17365D] text-white rounded-xl text-xs font-bold">Register Party</button>
            </div>
          </form>
        </div>
      )}

      {showPriceModal && hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => setShowPriceModal(false)} />
          <form 
            onSubmit={async (e) => {
              e.preventDefault();
              const formData = new FormData(e.currentTarget);
              const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/product-prices`, {
                method: 'POST',
                body: JSON.stringify({
                  productId: formData.get('productId'),
                  pricePaisePerUnit: formData.get('price'),
                  effectiveFrom: formData.get('effectiveFrom'),
                  effectiveTo: formData.get('effectiveTo') || null
                })
              });
              if (res.success) { setShowPriceModal(false); refreshData(); } else { setActionError(res.error?.message || 'Failed to configure price'); }
            }}
            className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-lg font-bold text-[#17365D]">Configure Product Price</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Product</label>
                <select name="productId" required className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D]">
                  {products.map(p => (
                    <option key={p.id} value={p.id}>{p.name} ({p.code}) — ₹ / {p.unit}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Selling Price (₹ / Unit)</label>
                <input name="price" type="text" inputMode="decimal" required placeholder="0.00" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono" />
                <span className="text-[10px] text-[#64748B] mt-1 block">Specify ₹/LITRE for liquid fuels or ₹/KG for CNG</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Effective From</label>
                  <input name="effectiveFrom" type="date" required defaultValue={getLocalDateInputValue()} className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]" />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Effective To (Optional)</label>
                  <input name="effectiveTo" type="date" className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPriceModal(false)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-[#17365D] text-white rounded-xl text-xs font-bold">Set Price</button>
            </div>
          </form>
        </div>
      )}

      {showEditPriceModal && editingPrice && hasPermission(PERMISSIONS.PRODUCT_PRICES_WRITE) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => { setShowEditPriceModal(false); setEditingPrice(null); }} />
          <form onSubmit={handleUpdatePrice} className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-[#17365D]">Edit Product Price</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Product</label>
                <input
                  type="text"
                  disabled
                  value={products.find(p => p.id === editingPrice.productId)?.name || editingPrice.productId}
                  className="w-full bg-[#F1F5F9]/50 border border-[#D7E0EA]/50 rounded-xl px-3 py-2 text-[#475569] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B] mb-1">Selling Price (₹ / Unit)</label>
                <input
                  name="price"
                  type="text"
                  inputMode="decimal"
                  required
                  defaultValue={formatPaiseToMoney(editingPrice.pricePaisePerUnit)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-[#17365D] font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Effective From</label>
                  <input
                    name="effectiveFrom"
                    type="date"
                    required
                    defaultValue={editingPrice.effectiveFrom}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Effective To (Optional)</label>
                  <input
                    name="effectiveTo"
                    type="date"
                    defaultValue={editingPrice.effectiveTo || ''}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowEditPriceModal(false); setEditingPrice(null); }} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-[#17365D] text-white rounded-xl text-xs font-bold shadow-sm">Save Changes</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

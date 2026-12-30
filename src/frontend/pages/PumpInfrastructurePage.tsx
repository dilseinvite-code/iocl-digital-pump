import { CngConfigurationPanel } from '../components/cng/CngConfigurationPanel';
import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './adminModern.css';
import React, { useState, useEffect, useRef } from 'react';
import { apiFetch, clearApiCache } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { outletTypeDisplay } from '../../shared/outletTypeDisplay';
import {
  RetailOutlet,
  Product,
  OutletProduct,
  Tank,
  TankCalibrationChart,
  TankCalibrationPoint,
  TankCalibrationDryRunReport,
  GlobalTankCalibrationTemplate,
  Dispenser,
  Nozzle,
  NozzleDiagnosticItem,
  OutletNozzleDiagnosticsReport,
  ShiftTemplate,
} from '../../shared/types';
import {
  Building2,
  Fuel,
  Gauge,
  Layers,
  Clock,
  Plus,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Check,
  X,
  MapPin,
  Flame,
  Sliders,
  ChevronRight,
  Edit2,
  Trash2,
  Upload,
  Network,
  AlertTriangle,
  CheckCircle,
  Lock,
  GitBranch,
  FileSpreadsheet,
  FlaskConical,
  SlidersHorizontal,
  Search,
  Info,
} from 'lucide-react';
import { ShiftModeAdminModal } from '../components/outlets/ShiftModeAdminModal';
import {
  getDuTypeLabel,
  getAvailableNozzleNumbers,
  getTanksForProduct,
  getActiveLiquidOutletProducts,
  resolveNozzleFormState,
  getDuUtilization,
  buildFuelMappingTree,
  getPumpInfrastructureErrorMessage,
  getProductCategoryBadgeClass,
  filterTanksForEditNozzle,
  findTankProduct,
  getTankCalibrationStatus,
  getTankCardCalibrationStatus,
  getCalibrationModalPhase,
  formatCalibrationDisplay,
  validateSingleCalibrationPoint,
  parseBulkCalibrationText,
  buildCalibrationImportPreview,
  analyzeCalibrationChartDiagnostics,
  parseDryRunCheckpointsText,
  buildSampleDryRunCheckpointsText,
  evaluateCalibrationDryRunClient,
  ClientDryRunReport,
} from '../components/pump/pumpInfrastructureUi';
import { PERMISSIONS } from '../../shared/constants';
import { ForecourtView, ForecourtBuilder } from '../components/pump/ForecourtView';
import { PublicFuelAdmin } from '../components/pump/PublicFuelAdmin';
import { QrCode } from 'lucide-react';
import { SimpleGlobalCalibrationManager } from '../components/pump/SimpleGlobalCalibrationManager';
import { reviewReusableGlobalChart } from '../components/pump/reusableGlobalChart';
import { ExistingFiftyKlCalibration } from '../components/pump/ExistingFiftyKlCalibration';
import { ConfirmedFiftyKlCalibration } from '../components/pump/ConfirmedFiftyKlCalibration';
import { isConfirmedFiftyKlTarget } from '../../shared/confirmedFiftyKlReference';
import { GLOBAL_TANK_CAPACITIES_LITRES } from '../../shared/globalTankTypes';
import {isOperatorSuppliedReference,isOperatorSuppliedSourceMetadata} from '../../shared/operatorSuppliedCalibration';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { GroupedWorkspaceNav } from '../components/common/GroupedWorkspaceNav';
import {consumeWorkspaceSection} from '../components/layout/workspaceTaskCatalog';

type PdfRemapPreview = {
  ready:boolean;code:string|null;message:string|null;alreadyApplied:boolean;
  tankId:string;tankNumber:number;capacityLitres:number;safeFillCapacityLitres:number;
  sourceCode:string|null;sourceTemplateId:string|null;sourceReadings:number;
  sourceMaxVolumeLitres:number|null;previousActiveChartId:string|null;
  previousActiveRevisionNumber:number|null;previousHistoricalReadings:number;
  openShiftPresent:boolean;
};
type PendingQuickTank = {
  id: string; outletId: string; name: string; capacityLitres: number;
  templateId: string; status: 'PENDING_FUEL'; createdAt: string;
};

export const PumpInfrastructurePage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const canPublishFuel = hasPermission(PERMISSIONS.OUTLETS_UPDATE) && hasPermission(PERMISSIONS.TANK_STOCK_READ);
  const canViewForecourt = hasPermission(PERMISSIONS.TANKS_READ) && hasPermission(PERMISSIONS.DISPENSERS_READ) && hasPermission(PERMISSIONS.NOZZLES_READ);
  const canWriteProducts = hasPermission(PERMISSIONS.OUTLET_PRODUCTS_WRITE);
  const canWriteTanks = hasPermission(PERMISSIONS.TANKS_WRITE);
  const canWriteDispensers = hasPermission(PERMISSIONS.DISPENSERS_WRITE);
  const canWriteNozzles = hasPermission(PERMISSIONS.NOZZLES_WRITE);
  const canWriteShifts = hasPermission(PERMISSIONS.SHIFT_TEMPLATES_WRITE);
  const canWriteTankCalibration = hasPermission(PERMISSIONS.TANK_CALIBRATION_WRITE);
  const canApproveCalibrationChart = canWriteTankCalibration && canWriteTanks;
  const canReadTankCalibration =
    hasPermission(PERMISSIONS.TANK_CALIBRATION_READ) || canWriteTankCalibration;

  const { activeOutletId, accessibleOutlets: outlets, loading: loadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;

  // Active Sub-tab
  const [activeTab, setActiveTab] = useState<'products' | 'tanks' | 'globalCalibration' | 'dispensers' | 'nozzles' | 'shifts' | 'fuelMapping' | 'visualLayout' | 'visualSetup' | 'publicFuel'>('products');
  useEffect(()=>{
    const allowed=['products','tanks','globalCalibration','dispensers','nozzles','shifts','fuelMapping','visualLayout','visualSetup','publicFuel'] as const;
    const pick=(section:string|null)=>{
      if(!section||!allowed.includes(section as typeof allowed[number]))return;
      if(section==='publicFuel'&&!canPublishFuel)return;
      if(section==='globalCalibration'&&!canReadTankCalibration)return;
      if((section==='visualLayout'||section==='visualSetup')&&!canViewForecourt)return;
      setActiveTab(section as typeof activeTab);
    };
    pick(consumeWorkspaceSection('pump-infra',allowed));
    const handle=(event:Event)=>{
      const detail=(event as CustomEvent<{tab:string;section:string}>).detail;
      if(detail?.tab==='pump-infra')pick(detail.section);
    };
    window.addEventListener('iocl:workspace-task',handle);
    return ()=>window.removeEventListener('iocl:workspace-task',handle);
  },[canReadTankCalibration,canViewForecourt,canPublishFuel]);

  // Outlet-specific data
  const [catalogProducts, setCatalogProducts] = useState<Product[]>([]);
  const [outletProducts, setOutletProducts] = useState<OutletProduct[]>([]);
  const [tanks, setTanks] = useState<Tank[]>([]);
  const [pendingQuickTanks, setPendingQuickTanks] = useState<PendingQuickTank[]>([]);
  const [pendingFuelSelection, setPendingFuelSelection] = useState<Record<string,string>>({});
  const [finalizingPendingId, setFinalizingPendingId] = useState<string|null>(null);
  const [dispensers, setDispensers] = useState<Dispenser[]>([]);
  const [nozzles, setNozzles] = useState<Nozzle[]>([]);
  const [nozzleDiagnostics, setNozzleDiagnostics] = useState<OutletNozzleDiagnosticsReport | null>(null);
  const [shiftTemplates, setShiftTemplates] = useState<ShiftTemplate[]>([]);

  const [loadingData, setLoadingData] = useState(false);
  const [calibrationSummaryLoading, setCalibrationSummaryLoading] = useState(false);
  const [forecourtLoadedOutlet, setForecourtLoadedOutlet] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [nozzleSearch, setNozzleSearch] = useState('');

  // Modals
  const [shiftModeModalOpen, setShiftModeModalOpen] = useState(false);
  const [modalType, setModalType] = useState<
    | 'mapProduct'
    | 'addTank'
    | 'editTank'
    | 'tankCalibration'
    | 'addDispenser'
    | 'editDispenser'
    | 'addNozzle'
    | 'editNozzle'
    | 'addShift'
    | 'editShift'
    | null
  >(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Tank Calibration Chart states
  const [tankCalibrationByTankId, setTankCalibrationByTankId] = useState<Record<string, TankCalibrationPoint[]>>({});
  const [tankChartStatusByTankId, setTankChartStatusByTankId] = useState<
    Record<string, { status: TankCalibrationChart['status'] | null; pointsCount: number }>
  >({});
  const [calibratingTank, setCalibratingTank] = useState<Tank | null>(null);
  const [loadingCalibrationTankId, setLoadingCalibrationTankId] = useState<string | null>(null);
  const [loadedCalibrationTankId, setLoadedCalibrationTankId] = useState<string | null>(null);
  const chartRequestSequence = useRef(0);
  const [calCharts, setCalCharts] = useState<TankCalibrationChart[]>([]);
  const [calActiveChart, setCalActiveChart] = useState<TankCalibrationChart | null>(null);
  const [calSelectedChart, setCalSelectedChart] = useState<TankCalibrationChart | null>(null);
  const [calGlobalSource, setCalGlobalSource] = useState<GlobalTankCalibrationTemplate | null>(null);
  const [pdfRemapPreview,setPdfRemapPreview]=useState<PdfRemapPreview|null>(null);
  const [pdfRemapLoading,setPdfRemapLoading]=useState(false);
  const [pdfRemapNotice,setPdfRemapNotice]=useState('');
  const [calShowAdvanced, setCalShowAdvanced] = useState(false);
  const [initialGlobalChartCode, setInitialGlobalChartCode] = useState('');
  const [calModalPoints, setCalModalPoints] = useState<TankCalibrationPoint[]>([]);
  const [calEditingPoint, setCalEditingPoint] = useState<TankCalibrationPoint | null>(null);
  const [calDipInput, setCalDipInput] = useState('');
  const [calVolumeInput, setCalVolumeInput] = useState('');
  const [calShowBulkImport, setCalShowBulkImport] = useState(false);
  const [calBulkText, setCalBulkText] = useState('');
  const [calAllowOverCapacity, setCalAllowOverCapacity] = useState(false);
  const [calDiameterMmInput, setCalDiameterMmInput] = useState('');
  const [calLengthMmInput, setCalLengthMmInput] = useState('');
  const [calMaxDipMmInput, setCalMaxDipMmInput] = useState('');
  const [calSourceFileName, setCalSourceFileName] = useState('');
  const [calReferenceDocument, setCalReferenceDocument] = useState('');
  const [calEffectiveFrom, setCalEffectiveFrom] = useState('');
  const [calNotes, setCalNotes] = useState('');
  const [calSaveMode, setCalSaveMode] = useState<'ACTIVE' | 'DRAFT'>('DRAFT');
  const [confirmChartActivation, setConfirmChartActivation] = useState(false);
  const [calShowPreview, setCalShowPreview] = useState(false);

  // Dry-Run Comparison states
  const [calShowDryRun, setCalShowDryRun] = useState(false);
  const [calDryRunText, setCalDryRunText] = useState('');
  const [calDryRunTolerance, setCalDryRunTolerance] = useState('0.500');
  const [calDryRunSource, setCalDryRunSource] = useState<'SAVED_CHART' | 'CSV_PREVIEW'>('SAVED_CHART');
  const [calDryRunReport, setCalDryRunReport] = useState<TankCalibrationDryRunReport | ClientDryRunReport | null>(null);

  // Form states
  const [selectedProductId, setSelectedProductId] = useState('');
  const [tankNumber, setTankNumber] = useState(1);
  const [tankName, setTankName] = useState('');
  const [tankCapacity, setTankCapacity] = useState(20000);
  const [tankSafeFill, setTankSafeFill] = useState(19000);
  const [tankMinOperating, setTankMinOperating] = useState(1000);

  // Edit Tank states
  const [editingTank, setEditingTank] = useState<Tank | null>(null);
  const [editTankName, setEditTankName] = useState('');
  const [editTankProductId, setEditTankProductId] = useState('');
  const [editTankCapacity, setEditTankCapacity] = useState(20000);
  const [editTankSafeFill, setEditTankSafeFill] = useState(19000);
  const [editTankMinOperating, setEditTankMinOperating] = useState(1000);
  const [editTankStatus, setEditTankStatus] = useState<'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'DECOMMISSIONED'>('ACTIVE');
  const [showRemovedTanks,setShowRemovedTanks]=useState(false);
  const [changingTankStatusId,setChangingTankStatusId]=useState<string|null>(null);
  const [confirmTankPhysicalCompatibility, setConfirmTankPhysicalCompatibility] = useState(false);
  const [confirmTankOperatingLimits, setConfirmTankOperatingLimits] = useState(false);

  const [dispNumber, setDispNumber] = useState(1);
  const [dispName, setDispName] = useState('');
  const [dispManufacturer, setDispManufacturer] = useState('');
  const [dispModel, setDispModel] = useState('');
  const [dispSerial, setDispSerial] = useState('');
  const [dispNozzleCapacity, setDispNozzleCapacity] = useState<2 | 4 | 6>(6);
  const [dispStatus, setDispStatus] = useState<'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'DECOMMISSIONED'>('ACTIVE');
  const [dispCommissionedAt, setDispCommissionedAt] = useState('');
  const [editingDispenser, setEditingDispenser] = useState<Dispenser | null>(null);

  const [nozzleDispenserId, setNozzleDispenserId] = useState('');
  const [nozzleNumber, setNozzleNumber] = useState(1);
  const [nozzleProductId, setNozzleProductId] = useState('');
  const [nozzleTankId, setNozzleTankId] = useState('');

  // Edit Nozzle states
  const [editingNozzle, setEditingNozzle] = useState<Nozzle | null>(null);
  const [editNozzleProductId, setEditNozzleProductId] = useState('');
  const [editNozzleTankId, setEditNozzleTankId] = useState('');
  const [editNozzleStatus, setEditNozzleStatus] = useState<'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'DECOMMISSIONED'>('ACTIVE');

  // Shift Template states
  const [shiftCode, setShiftCode] = useState('');
  const [shiftName, setShiftName] = useState('');
  const [shiftStart, setShiftStart] = useState('06:00');
  const [shiftEnd, setShiftEnd] = useState('14:00');
  const [shiftSeq, setShiftSeq] = useState(1);

  // Edit Shift Template states
  const [editingShift, setEditingShift] = useState<ShiftTemplate | null>(null);
  const [editShiftName, setEditShiftName] = useState('');
  const [editShiftStart, setEditShiftStart] = useState('06:00');
  const [editShiftEnd, setEditShiftEnd] = useState('14:00');
  const [editShiftSeq, setEditShiftSeq] = useState(1);
  const [editShiftStatus, setEditShiftStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');

  // Load Catalog Products once
  useEffect(() => {
    const loadCatalog = async () => {
      const res = await apiFetch<Product[]>('/api/v1/products');
      if (res.success && res.data) {
        setCatalogProducts(res.data);
      }
    };
    loadCatalog();
  }, []);

  // Load outlet operational data whenever selected outlet changes
  const outletLoadSequence = useRef(0);
  const loadOutletData = async () => {
    const sequence = ++outletLoadSequence.current;
    setCalibrationSummaryLoading(false);
    setForecourtLoadedOutlet(null);
    if (!selectedOutletId) {
      setLoadingData(false);
      setOutletProducts([]);
      setTanks([]);
      setPendingQuickTanks([]);
      setTankCalibrationByTankId({});
      setTankChartStatusByTankId({});
      setDispensers([]);
      setNozzles([]);
      setNozzleDiagnostics(null);
      setShiftTemplates([]);
      return;
    }
    setLoadingData(true);
    setError(null);

    // Clear stale data prior to fetching
    setOutletProducts([]);
    setTanks([]);
    setPendingQuickTanks([]);
    setTankCalibrationByTankId({});
      setTankChartStatusByTankId({});
    setDispensers([]);
    setNozzles([]);
    setNozzleDiagnostics(null);
    setShiftTemplates([]);

    const [pRes, tRes, dRes, nRes, diagRes, sRes, pendingRes] = await Promise.all([
      apiFetch<OutletProduct[]>(`/api/v1/outlets/${selectedOutletId}/products`),
      apiFetch<Tank[]>(`/api/v1/outlets/${selectedOutletId}/tanks`),
      apiFetch<Dispenser[]>(`/api/v1/outlets/${selectedOutletId}/dispensers`),
      apiFetch<Nozzle[]>(`/api/v1/outlets/${selectedOutletId}/nozzles`),
      apiFetch<OutletNozzleDiagnosticsReport>(`/api/v1/outlets/${selectedOutletId}/nozzles/diagnostics`),
      apiFetch<ShiftTemplate[]>('/api/v1/shift-templates'),
      apiFetch<PendingQuickTank[]>(`/api/v1/outlets/${selectedOutletId}/pending-tanks`),
    ]);

    if (sequence !== outletLoadSequence.current) return;
    const failures: string[] = [];
    if (pRes.success && pRes.data) setOutletProducts(pRes.data); else failures.push('products');
    if (tRes.success && tRes.data) setTanks(tRes.data); else failures.push('tanks');
    if (dRes.success && dRes.data) setDispensers(dRes.data); else failures.push('dispensers');
    if (nRes.success && nRes.data) setNozzles(nRes.data); else failures.push('nozzles');
    if (diagRes.success && diagRes.data) setNozzleDiagnostics(diagRes.data);
    if (sRes.success && sRes.data) setShiftTemplates(sRes.data); else failures.push('shift templates');
    if (pendingRes.success && pendingRes.data) setPendingQuickTanks(pendingRes.data); else failures.push('pending tank registrations');

    if (pRes.success && pRes.data && tRes.success && tRes.data && dRes.success && dRes.data && nRes.success && nRes.data) setForecourtLoadedOutlet(selectedOutletId);

    if (failures.length > 0) {
      setError(`Failed to load ${failures.join(', ')} for the selected outlet.`);
    }

    // Infrastructure is usable as soon as the core topology and diagnostics arrive.
    // Card badges need only chart metadata, not every dip-to-volume point.
    setLoadingData(false);
    const calibrationTanks = canReadTankCalibration && tRes.success && tRes.data ? tRes.data : [];
    if (!calibrationTanks.length) {
      setCalibrationSummaryLoading(false);
      return;
    }
    setCalibrationSummaryLoading(true);
    try {
      const statusMap: Record<string, {status: TankCalibrationChart['status'] | null; pointsCount: number}> = {};
      // Bound concurrency; a slow calibration lookup must not delay the workspace.
      for (let i=0; i<calibrationTanks.length; i+=4) {
        if (sequence !== outletLoadSequence.current) return;
        const entries = await Promise.all(calibrationTanks.slice(i,i+4).map(async tank => {
          const res = await apiFetch<{activeChart: TankCalibrationChart | null; charts: TankCalibrationChart[]}>(
            `/api/v1/tanks/${tank.id}/calibration/charts`, {cache:'no-store'}
          );
          if (!res.success || !res.data || !Array.isArray(res.data.charts)) return null;
          const chart = res.data.activeChart ?? res.data.charts[0] ?? null;
          return {id:tank.id,status:chart?.status ?? null,count:chart?.pointsCount ?? 0};
        }));
        if (sequence !== outletLoadSequence.current) return;
        for (const entry of entries) if (entry) statusMap[entry.id]={status:entry.status,pointsCount:entry.count};
        // Do not overwrite a newer chart-modal result while the background request finishes.
        setTankChartStatusByTankId(prev=>({...statusMap,...prev}));
      }
    } finally {
      if (sequence === outletLoadSequence.current) setCalibrationSummaryLoading(false);
    }
  };

  useEffect(() => {
    loadOutletData();
  }, [selectedOutletId, canReadTankCalibration]);

  // Reset dependent fields when outlet changes
  useEffect(() => {
    setNozzleDispenserId('');
    setNozzleNumber(1);
    setNozzleProductId('');
    setNozzleTankId('');
  }, [selectedOutletId]);

  const selectedOutlet = outlets.find(o => o.id === selectedOutletId);

  // Form Submissions
  const handleMapProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/products`, {
        method: 'POST',
        body: JSON.stringify({ productId: selectedProductId, status: 'ACTIVE' }),
      });

      if (res.success) {
        setModalType(null);
        setSuccessMsg('Product mapped to outlet');
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleAddTank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;
    setModalError(null);
    if (!tankName.trim()) { setModalError('Enter a tank name.'); return; }
    setModalSubmitting(true);
    try {
      const res = await apiFetch<PendingQuickTank>(`/api/v1/outlets/${selectedOutletId}/tanks/quick-register`, {
        method: 'POST',
        body: JSON.stringify({ name: tankName.trim(), capacityLitres: tankCapacity }),
      });
      if (!res.success) {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
        return;
      }
      setModalType(null);
      setSuccessMsg(`${tankName.trim()} registered with its ${tankCapacity/1000} KL global chart. Fuel grade can be mapped separately; no live readings changed.`);
      setTimeout(() => setSuccessMsg(null), 7000);
      await loadOutletData();
    } catch (e: any) {
      setModalError(e?.message || 'Could not register the tank.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const finalizeQuickTank = async (pending: PendingQuickTank) => {
    const productId = pendingFuelSelection[pending.id];
    if (!productId) { setError('Select the correct fuel grade before mapping this tank.'); return; }
    if (finalizingPendingId) return;
    setError(null);
    setFinalizingPendingId(pending.id);
    try {
      const res = await apiFetch<{id:string; tankNumber:number; calibrationStatus?: 'ACTIVE' | 'DRAFT'}>(`/api/v1/outlets/${selectedOutletId}/pending-tanks/${encodeURIComponent(pending.id)}/finalize`, {
        method: 'POST', body: JSON.stringify({ productId }),
      });
      if (!res.success) { setError(getPumpInfrastructureErrorMessage(res.error)); return; }
      setSuccessMsg(res.data?.calibrationStatus === 'ACTIVE'
        ? `Tank #${res.data.tankNumber} saved with its approved global calibration. Set the tank's operational status when ready.`
        : `Tank #${res.data?.tankNumber} saved with a linked DRAFT chart. The source must be approved before operational use.`);
      setTimeout(() => setSuccessMsg(null), 9000);
      await loadOutletData();
    } catch (e: any) {
      setError(e?.message || 'Fuel mapping failed. No live stock data changed.');
    } finally {
      setFinalizingPendingId(null);
    }
  };

  const handleAddDispenser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch(`/api/v1/outlets/${selectedOutletId}/dispensers`, {
        method: 'POST',
        body: JSON.stringify({
          dispenserNumber: Number(dispNumber),
          name: dispName,
          manufacturer: dispManufacturer || null,
          model: dispModel || null,
          serialNumber: dispSerial || null,
          nozzleCapacity: Number(dispNozzleCapacity),
          status: dispStatus,
          commissionedAt: dispCommissionedAt ? new Date(dispCommissionedAt).toISOString() : null,
        }),
      });

      if (res.success) {
        setModalType(null);
        setSuccessMsg('Dispensing Unit (DU) registered successfully');
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const openEditDispenser = (d: Dispenser) => {
    setEditingDispenser(d);
    setDispNumber(d.dispenserNumber);
    setDispName(d.name);
    setDispManufacturer(d.manufacturer || '');
    setDispModel(d.model || '');
    setDispSerial(d.serialNumber || '');
    setDispNozzleCapacity(((d.nozzleCapacity || 6) as 2 | 4 | 6));
    setDispStatus((d.status as any) || 'ACTIVE');
    setDispCommissionedAt(d.commissionedAt ? d.commissionedAt.split('T')[0] : '');
    setModalError(null);
    setModalType('editDispenser');
  };

  const handleEditDispenser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDispenser || modalSubmitting) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch(`/api/v1/dispensers/${editingDispenser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: dispName,
          manufacturer: dispManufacturer || null,
          model: dispModel || null,
          serialNumber: dispSerial || null,
          nozzleCapacity: Number(dispNozzleCapacity),
          status: dispStatus,
          commissionedAt: dispCommissionedAt ? new Date(dispCommissionedAt).toISOString() : null,
        }),
      });

      if (res.success) {
        setModalType(null);
        setEditingDispenser(null);
        setSuccessMsg('Dispensing Unit (DU) updated successfully');
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const openAddNozzleModal = (preferredDispenserId?: string, preferredNozzleNumber?: number) => {
    if (dispensers.length === 0 || tanks.length === 0) {
      setError('Please add at least one Dispenser (DU) and Underground Tank first');
      return;
    }
    const resolved = resolveNozzleFormState(dispensers, nozzles, outletProducts, tanks, {
      dispenserId: preferredDispenserId || null,
      nozzleNumber: preferredNozzleNumber || null,
    });

    setNozzleDispenserId(resolved.dispenserId);
    setNozzleNumber(resolved.nozzleNumber);
    setNozzleProductId(resolved.productId);
    setNozzleTankId(resolved.tankId);
    setModalError(null);
    setModalType('addNozzle');
  };

  const handleNozzleDispenserChange = (newDispId: string) => {
    setModalError(null);
    const resolved = resolveNozzleFormState(dispensers, nozzles, outletProducts, tanks, {
      dispenserId: newDispId,
      productId: nozzleProductId,
      tankId: nozzleTankId,
    });
    setNozzleDispenserId(resolved.dispenserId);
    setNozzleNumber(resolved.nozzleNumber);
  };

  const handleNozzleProductChange = (newProdId: string) => {
    setModalError(null);
    setNozzleProductId(newProdId);
    const matchingTanks = getTanksForProduct(tanks, newProdId).filter(t => t.status === 'ACTIVE');
    const isCurrentValid = matchingTanks.some(t => t.id === nozzleTankId);
    if (!isCurrentValid) {
      setNozzleTankId(matchingTanks[0]?.id || '');
    }
  };

  const handleAddNozzle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const resolved = resolveNozzleFormState(dispensers, nozzles, outletProducts, tanks, {
        dispenserId: nozzleDispenserId,
        nozzleNumber: Number(nozzleNumber),
        productId: nozzleProductId,
        tankId: nozzleTankId,
      });

      const hasOrphanAtSlot = nozzleDiagnostics?.orphanNozzles?.some(
        o => o.dispenserId === resolved.dispenserId && o.nozzleNumber === resolved.nozzleNumber
      );

      const endpoint = hasOrphanAtSlot
        ? `/api/v1/dispensers/${resolved.dispenserId}/nozzles/reconcile`
        : `/api/v1/dispensers/${resolved.dispenserId}/nozzles`;

      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          nozzleNumber: resolved.nozzleNumber,
          productId: resolved.productId,
          tankId: resolved.tankId,
          status: 'ACTIVE',
          ...(hasOrphanAtSlot ? { repairOrphan: true } : {}),
        }),
      });

      if (res.success) {
        setModalType(null);
        setSuccessMsg(
          hasOrphanAtSlot
            ? `Nozzle #${resolved.nozzleNumber} topology repaired and synchronized`
            : `Nozzle #${resolved.nozzleNumber} configured successfully`
        );
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const openEditNozzle = (n: Nozzle) => {
    setEditingNozzle(n);
    setEditNozzleProductId(n.productId);
    setEditNozzleTankId(n.tankId);
    setEditNozzleStatus((n.status as any) || 'ACTIVE');
    setModalError(null);
    setModalType('editNozzle');
  };

  const handleEditNozzleProductChange = (newProdId: string) => {
    setModalError(null);
    setEditNozzleProductId(newProdId);
    const matchingTanks = filterTanksForEditNozzle(tanks, newProdId);
    const isCurrentValid = matchingTanks.some(t => t.id === editNozzleTankId);
    if (!isCurrentValid) {
      setEditNozzleTankId(matchingTanks[0]?.id || '');
    }
  };

  const handleEditNozzleTankChange = (newTankId: string) => {
    setModalError(null);
    setEditNozzleTankId(newTankId);
    const derivedProdId = findTankProduct(tanks, newTankId);
    if (derivedProdId && derivedProdId !== editNozzleProductId) {
      setEditNozzleProductId(derivedProdId);
    }
  };

  const handleEditNozzle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting || !editingNozzle) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch<Nozzle>(`/api/v1/nozzles/${editingNozzle.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          productId: editNozzleProductId,
          tankId: editNozzleTankId,
          status: editNozzleStatus,
        }),
      });

      if (res.success && res.data) {
        const updated = res.data;
        const matchingTank = tanks.find(t => t.id === editNozzleTankId);
        const matchingProd = catalogProducts.find(p => p.id === editNozzleProductId);

        setNozzles(prev =>
          prev.map(item =>
            item.id === editingNozzle.id
              ? {
                  ...item,
                  ...updated,
                  productId: editNozzleProductId,
                  tankId: editNozzleTankId,
                  status: editNozzleStatus,
                  productCode: matchingProd?.code || item.productCode,
                  productName: matchingProd?.name || item.productName,
                  tankNumber: matchingTank?.tankNumber ?? item.tankNumber,
                  tankName: matchingTank?.name ?? item.tankName,
                }
              : item
          )
        );

        setModalType(null);
        setEditingNozzle(null);
        setSuccessMsg(`Nozzle #${editingNozzle.nozzleNumber} mapping updated successfully`);
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  // Removal is audited decommissioning; live history is preserved.
  const changeTankStatus=async(tank:Tank,status:'INACTIVE'|'DECOMMISSIONED')=>{
    if(changingTankStatusId)return;
    if(status==='DECOMMISSIONED'&&!window.confirm('Remove '+tank.name+' from the normal list? Stock history will be preserved.'))return;
    setChangingTankStatusId(tank.id);setError(null);
    try{
      const res=await apiFetch<Tank>('/api/v1/tanks/'+encodeURIComponent(tank.id)+'/status',{
        method:'PATCH',body:JSON.stringify({status})});
      if(!res.success)throw new Error(getPumpInfrastructureErrorMessage(res.error));
      await loadOutletData();
      setSuccessMsg(status==='DECOMMISSIONED'?'Tank removed from the normal list. Use Show removed to restore.':tank.name+' is INACTIVE.');
    }catch(e:any){setError(e.message||'Status update failed.');}
    finally{setChangingTankStatusId(null);}
  };

  const openEditTank = (t: Tank) => {
    setEditingTank(t);
    setEditTankName(t.name);
    setEditTankProductId(t.productId);
    setEditTankCapacity(t.capacityLitres);
    setEditTankSafeFill(t.safeFillCapacityLitres);
    setEditTankMinOperating(t.minimumOperatingLevelLitres);
    setEditTankStatus((t.status as any) || 'ACTIVE');
    setConfirmTankPhysicalCompatibility(false);
    setConfirmTankOperatingLimits(false);
    setModalError(null);
    setModalType('editTank');
  };

  const handleEditTank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting || !editingTank) return;
    const needsReview = editingTank.id.startsWith('tank-pgt-') &&
      editingTank.status !== 'ACTIVE' && editTankStatus === 'ACTIVE';
    setModalSubmitting(true);
    setModalError(null);

    let activatedCalibration = false;
    try {
      if (needsReview) {
        const chartResponse = (await apiFetch<TankCalibrationPoint[]>(
          `/api/v1/tanks/${editingTank.id}/calibration`, { cache: 'no-store' }
        )) as any;
        if (!chartResponse.success) throw new Error(chartResponse.error?.message || 'Could not read the tank calibration.');
        if (!chartResponse.activeChart) {
          const sourceChart = (chartResponse.selectedChart ?? chartResponse.charts?.[0]) as TankCalibrationChart | undefined;
          if (!sourceChart?.sourceTemplateId) {
            setModalError('No global chart is linked. Choose a global calibration under Calibration Charts first.');
            return;
          }
          const globalResponse = await apiFetch<GlobalTankCalibrationTemplate>(
            '/api/v1/calibration-templates/' + encodeURIComponent(sourceChart.sourceTemplateId),
            { cache: 'no-store' }
          );
          const review = reviewReusableGlobalChart(
            sourceChart,
            Array.isArray(chartResponse.data) ? chartResponse.data : [],
            globalResponse.success ? (globalResponse.data ?? null) : null,
            Number(editTankCapacity)
          );
          if (!review.ready) {
            setModalError(review.message);
            return;
          }
          // Source was approved ONCE. Activate its exactly matching copied
          // tank revision through the existing authorised and audited endpoint.
          // No upload, recreated rows, or automatic approval of a draft source.
          const activate = await apiFetch<TankCalibrationChart>(
            `/api/v1/tanks/${editingTank.id}/calibration/charts/${sourceChart.id}/status`, {
              method: 'POST',
              body: JSON.stringify({
                status: 'ACTIVE', confirmActivation: true,
                notes: 'Linked to an already approved, identical global calibration during tank activation.',
              }),
            }
          );
          if (!activate.success) {
            throw new Error(activate.error?.message || 'Could not activate the linked chart.');
          }
          activatedCalibration = true;
          await refreshTankCalibration(editingTank.id, sourceChart.id);
        }
      }
      const res = await apiFetch<Tank>(`/api/v1/tanks/${editingTank.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editTankName,
          productId: editTankProductId,
          capacityLitres: Number(editTankCapacity),
          safeFillCapacityLitres: Number(editTankSafeFill),
          minimumOperatingLevelLitres: Number(editTankMinOperating),
          status: editTankStatus,
          ...(needsReview ? { confirmPhysicalCompatibility: true, confirmOperationalLimits: true } : {}),
        }),
      });

      if (res.success && res.data) {
        const updated = res.data;
        const matchingProd = catalogProducts.find(p => p.id === editTankProductId);
        setTanks(prev =>
          prev.map(item =>
            item.id === editingTank.id
              ? {
                  ...item,
                  ...updated,
                  name: editTankName,
                  productId: editTankProductId,
                  capacityLitres: Number(editTankCapacity),
                  safeFillCapacityLitres: Number(editTankSafeFill),
                  minimumOperatingLevelLitres: Number(editTankMinOperating),
                  status: editTankStatus,
                  productCode: matchingProd?.code || item.productCode,
                  productName: matchingProd?.name || item.productName,
                }
              : item
          )
        );

        setModalType(null);
        setEditingTank(null);
        setSuccessMsg(`Tank #${editingTank.tankNumber} updated successfully`);
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError((activatedCalibration
          ? 'The global chart is now active, but this tank remains INACTIVE. Correct the following and retry: '
          : '') + getPumpInfrastructureErrorMessage(res.error));
      }
    } catch (e: any) {
      setModalError((activatedCalibration
        ? 'The linked calibration activated, but the tank is still INACTIVE. Retry after checking: '
        : '') + (e?.message || 'Tank update failed. No tank status change was confirmed.'));
    } finally {
      setModalSubmitting(false);
    }
  };

  const notifyCalibrationChanged = (tankId: string) => {
    clearApiCache();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('iocl:tank-calibration-updated', {
          detail: { outletId: selectedOutletId, tankId },
        })
      );
    }
  };

  const refreshTankCalibration = async (
    tankId: string,
    chartId?: string | null
  ): Promise<TankCalibrationPoint[]> => {
    const requestSequence = ++chartRequestSequence.current;
    setLoadingCalibrationTankId(tankId);
    setLoadedCalibrationTankId(null);
    try {
      const query = chartId ? `?chartId=${encodeURIComponent(chartId)}` : '';
      const res = (await apiFetch<TankCalibrationPoint[]>(
        `/api/v1/tanks/${tankId}/calibration${query}`,
        { cache: 'no-store' }
      )) as any;

      if (requestSequence !== chartRequestSequence.current) return [];
      if (!res.success || !Array.isArray(res.data)) {
        setModalError('Calibration status could not be loaded. Close and reopen the linked chart to retry.');
        return [];
      }
      const pts: TankCalibrationPoint[] = res.data;
      const activeChart: TankCalibrationChart | null = res.activeChart ?? null;
      const selectedChart: TankCalibrationChart | null = res.selectedChart ?? activeChart ?? null;
      const charts: TankCalibrationChart[] = Array.isArray(res.charts) ? res.charts : [];

      setCalCharts(charts);
      setCalActiveChart(activeChart);
      setCalSelectedChart(selectedChart);
      setCalModalPoints(pts);
      if (selectedChart?.sourceTemplateId) {
        const globalResult = await apiFetch<GlobalTankCalibrationTemplate>(
          '/api/v1/calibration-templates/' + encodeURIComponent(selectedChart.sourceTemplateId),
          { cache: 'no-store' }
        );
        if (requestSequence !== chartRequestSequence.current) return [];
        setCalGlobalSource(globalResult.success ? globalResult.data ?? null : null);
      } else {
        setCalGlobalSource(null);
      }
      const badgeChart = activeChart ?? selectedChart;
      setTankChartStatusByTankId(prev => ({
        ...prev, [tankId]: {
          status: badgeChart?.status ?? null,
          pointsCount: badgeChart?.pointsCount ?? (badgeChart?.id === selectedChart?.id ? pts.length : 0),
        },
      }));

      // Keep tankCalibrationByTankId synced with the active chart's points so tank card badges reflect active status
      if (!chartId || (activeChart && selectedChart && activeChart.id === selectedChart.id)) {
        setTankCalibrationByTankId(prev => ({
          ...prev,
          [tankId]: pts,
        }));
      } else if (activeChart) {
        const activeRes = await apiFetch<TankCalibrationPoint[]>(
          `/api/v1/tanks/${tankId}/calibration`,
          { cache: 'no-store' }
        );
        if (requestSequence !== chartRequestSequence.current) return [];
        if (activeRes.success && Array.isArray(activeRes.data)) {
          setTankCalibrationByTankId(prev => ({
            ...prev,
            [tankId]: activeRes.data!,
          }));
        }
      }

      if (selectedChart) {
        setCalDiameterMmInput(selectedChart.tankDiameterMmStr ? formatCalibrationDisplay(selectedChart.tankDiameterMmStr) : '');
        setCalLengthMmInput(selectedChart.tankLengthMmStr ? formatCalibrationDisplay(selectedChart.tankLengthMmStr) : '');
        setCalMaxDipMmInput(selectedChart.maxDipMmStr ? formatCalibrationDisplay(selectedChart.maxDipMmStr) : '');
        setCalReferenceDocument(selectedChart.referenceDocument || '');
        setCalEffectiveFrom(selectedChart.effectiveFrom || '');
        setCalNotes(selectedChart.notes || '');
      }

      setLoadedCalibrationTankId(tankId);
      return pts;
    } finally {
      if (requestSequence === chartRequestSequence.current) setLoadingCalibrationTankId(null);
    }
  };

  const loadPdfRemapPreview=async(tankId:string)=>{
    setPdfRemapLoading(true);
    try{
      const result=await apiFetch<PdfRemapPreview>(
        '/api/v1/tanks/'+encodeURIComponent(tankId)+'/calibration/operator-pdf-remap',
        {cache:'no-store'}
      );
      if(!result.success||!result.data)throw new Error(result.error?.message||'Cannot check PDF calibration readiness.');
      setPdfRemapPreview(result.data);
    }catch(error:any){
      setPdfRemapPreview(null);
      setPdfRemapNotice(error.message||'Cannot check PDF calibration readiness.');
    }finally{
      setPdfRemapLoading(false);
    }
  };
  const usePdfCalibrationForTank=async()=>{
    if(!calibratingTank||!pdfRemapPreview?.ready||pdfRemapPreview.alreadyApplied||modalSubmitting)return;
    setModalSubmitting(true);setModalError(null);setPdfRemapNotice('');
    try{
      const response=await apiFetch<{
        chart:TankCalibrationChart;previousActiveChartId:string|null;
        alreadyApplied:boolean;pointsCount:number;tankStatus:string;message:string;
      }>('/api/v1/tanks/'+encodeURIComponent(calibratingTank.id)+'/calibration/operator-pdf-remap',{
        method:'POST',
        body:JSON.stringify({expectedActiveChartId:pdfRemapPreview.previousActiveChartId})
      });
      if(!response.success||!response.data)throw new Error(response.error?.message||'Could not use the PDF chart.');
      clearApiCache();
      await refreshTankCalibration(calibratingTank.id,response.data.chart.id);
      await loadPdfRemapPreview(calibratingTank.id);
      notifyCalibrationChanged(calibratingTank.id);
      setPdfRemapNotice('PDF calibration applied as Revision #'+response.data.chart.revisionNumber+
        '. Previous readings preserved. Tank status remains '+response.data.tankStatus+'.');
    }catch(error:any){
      setModalError(error.message||'The calibration was not changed.');
      await loadPdfRemapPreview(calibratingTank.id);
    }finally{
      setModalSubmitting(false);
    }
  };
  const openCalibrationModal = async (t: Tank) => {
    setCalibratingTank(t);
    setLoadedCalibrationTankId(null);
    setCalCharts([]);
    setCalActiveChart(null);
    setCalSelectedChart(null);
    setCalGlobalSource(null);
    setPdfRemapPreview(null);
    setPdfRemapNotice('');
    setCalShowAdvanced(false);
    setCalModalPoints([]);
    setCalEditingPoint(null);
    setCalDipInput('');
    setCalVolumeInput('');
    setCalShowBulkImport(false);
    setCalBulkText('');
    setCalAllowOverCapacity(false);
    setCalDiameterMmInput('');
    setCalLengthMmInput('');
    setCalMaxDipMmInput('');
    setCalSourceFileName('');
    setCalReferenceDocument('');
    setCalEffectiveFrom('');
    setCalNotes('');
    setCalSaveMode('DRAFT');
    setConfirmChartActivation(false);
    setCalShowPreview(false);
    setCalShowDryRun(false);
    setCalDryRunText('');
    setCalDryRunTolerance('0.500');
    setCalDryRunSource('SAVED_CHART');
    setCalDryRunReport(null);
    setModalError(null);
    setModalType('tankCalibration');
    await refreshTankCalibration(t.id);
    if(t.capacityLitres===10000||t.capacityLitres===20000){
      await loadPdfRemapPreview(t.id);
    }
  };

  const handleSelectCalibrationChartRevision = async (chartId: string) => {
    if (!calibratingTank) return;
    setConfirmChartActivation(false);
    setModalError(null);
    setCalEditingPoint(null);
    setCalDryRunReport(null);
    await refreshTankCalibration(calibratingTank.id, chartId || null);
  };

  const handleUpdateCalibrationChartStatus = async (
    chartId: string,
    nextStatus: 'DRAFT' | 'APPROVED' | 'ACTIVE' | 'ARCHIVED'
  ) => {
    if (!calibratingTank || modalSubmitting) return;
    if (nextStatus === 'ACTIVE' && !confirmChartActivation) {
      setModalError('Check the explicit chart activation confirmation first.');
      return;
    }
    setModalError(null);
    setModalSubmitting(true);
    try {
      const res = await apiFetch<TankCalibrationChart>(
        `/api/v1/tanks/${calibratingTank.id}/calibration/charts/${chartId}/status`,
        {
          method: 'POST',
          body: JSON.stringify({
            status: nextStatus,
            effectiveFrom: calEffectiveFrom.trim() || null,
            notes: calNotes.trim() || null,
            ...(nextStatus === 'ACTIVE' ? { confirmActivation: true } : {}),
          }),
        }
      );

      if (res.success && res.data) {
        await refreshTankCalibration(calibratingTank.id, res.data.id);
        setConfirmChartActivation(false);
        notifyCalibrationChanged(calibratingTank.id);
        setSuccessMsg(
          `Revision #${res.data.revisionNumber} marked as ${res.data.status} for Tank #${calibratingTank.tankNumber}`
        );
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleForkCalibrationRevision = async () => {
    if (!calibratingTank || modalSubmitting) return;
    setModalError(null);
    setModalSubmitting(true);
    try {
      const res = (await apiFetch<TankCalibrationChart>(
        `/api/v1/tanks/${calibratingTank.id}/calibration/charts/fork`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceChartId: calSelectedChart?.id,
            status: 'DRAFT',
            notes: calNotes.trim() || `Forked from Rev #${calSelectedChart?.revisionNumber || 1}`,
          }),
        }
      )) as any;

      if (res.success && res.data) {
        await refreshTankCalibration(calibratingTank.id, res.data.id);
        notifyCalibrationChanged(calibratingTank.id);
        setSuccessMsg(
          `Created editable Draft Revision #${res.data.revisionNumber} for Tank #${calibratingTank.tankNumber}`
        );
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const startEditCalibrationPoint = (pt: TankCalibrationPoint) => {
    setCalEditingPoint(pt);
    setCalDipInput(formatCalibrationDisplay(pt.dipMmStr ?? pt.dipMillimetresMilliunits / 1000));
    setCalVolumeInput(formatCalibrationDisplay(pt.volumeLitreStr ?? pt.volumeMilliunits / 1000));
    setModalError(null);
  };

  const cancelEditCalibrationPoint = () => {
    setCalEditingPoint(null);
    setCalDipInput('');
    setCalVolumeInput('');
    setModalError(null);
  };

  const handleSaveCalibrationPoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calibratingTank || modalSubmitting) return;
    setModalError(null);

    const existingPoints =
      calModalPoints.length > 0
        ? calModalPoints
        : tankCalibrationByTankId[calibratingTank.id] || [];
    const maxDipNum = calMaxDipMmInput.trim() ? Number(calMaxDipMmInput) : undefined;
    const diaNum = calDiameterMmInput.trim() ? Number(calDiameterMmInput) : undefined;

    const validation = validateSingleCalibrationPoint(
      { dipMillimetres: calDipInput, volumeLitres: calVolumeInput },
      existingPoints,
      {
        editingPointId: calEditingPoint?.id || null,
        tankCapacityLitres: calibratingTank.capacityLitres,
        allowOverCapacity: calAllowOverCapacity,
        maxDipMm: Number.isFinite(maxDipNum) ? maxDipNum : undefined,
        tankDiameterMm: Number.isFinite(diaNum) ? diaNum : undefined,
      }
    );

    if (!validation.valid || !validation.normalizedPoint) {
      setModalError(validation.error || 'Invalid calibration point values.');
      return;
    }

    setModalSubmitting(true);
    try {
      const isEditing = Boolean(calEditingPoint);
      const endpoint = isEditing
        ? `/api/v1/tanks/${calibratingTank.id}/calibration/${calEditingPoint!.id}`
        : `/api/v1/tanks/${calibratingTank.id}/calibration`;

      const res = await apiFetch<TankCalibrationPoint>(endpoint, {
        method: isEditing ? 'PUT' : 'POST',
        body: JSON.stringify(validation.normalizedPoint),
      });

      if (res.success && res.data) {
        await refreshTankCalibration(calibratingTank.id, res.data.chartId || calSelectedChart?.id || null);
        notifyCalibrationChanged(calibratingTank.id);
        setCalEditingPoint(null);
        setCalDipInput('');
        setCalVolumeInput('');
        setSuccessMsg(
          isEditing
            ? `Calibration point updated for Tank #${calibratingTank.tankNumber}`
            : `Calibration point added for Tank #${calibratingTank.tankNumber}`
        );
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleDeleteCalibrationPoint = async (point: TankCalibrationPoint) => {
    if (!calibratingTank || modalSubmitting) return;
    setModalError(null);
    setModalSubmitting(true);

    try {
      const res = await apiFetch(
        `/api/v1/tanks/${calibratingTank.id}/calibration/${point.id}`,
        { method: 'DELETE' }
      );
      if (res.success) {
        await refreshTankCalibration(calibratingTank.id, calSelectedChart?.id || null);
        notifyCalibrationChanged(calibratingTank.id);
        if (calEditingPoint?.id === point.id) {
          cancelEditCalibrationPoint();
        }
        setSuccessMsg(
          `Calibration point (${formatCalibrationDisplay(point.dipMmStr)} mm) deleted from Tank #${calibratingTank.tankNumber}`
        );
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleCalibrationCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setModalError(null);
    try {
      const text = await file.text();
      setCalShowBulkImport(true);
      setCalShowPreview(true);
      setCalBulkText(text);
      setCalSourceFileName(file.name);
    } catch {
      setModalError('Failed to read the selected CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleBulkImportCalibration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calibratingTank || modalSubmitting) return;
    setModalError(null);

    const maxDipNum = calMaxDipMmInput.trim() ? Number(calMaxDipMmInput) : undefined;
    const diaNum = calDiameterMmInput.trim() ? Number(calDiameterMmInput) : undefined;
    const lenNum = calLengthMmInput.trim() ? Number(calLengthMmInput) : undefined;

    const parsed = parseBulkCalibrationText(calBulkText, {
      tankCapacityLitres: calibratingTank.capacityLitres,
      allowOverCapacity: calAllowOverCapacity,
      maxDipMm: Number.isFinite(maxDipNum) ? maxDipNum : undefined,
      tankDiameterMm: Number.isFinite(diaNum) ? diaNum : undefined,
    });

    if (!parsed.valid) {
      setModalError(parsed.error || 'Invalid bulk calibration data.');
      return;
    }

    setModalSubmitting(true);
    try {
      const metadataPayload: Record<string, any> = {
        chartUnitDip: 'MM',
        chartUnitVolume: 'LITRE',
      };
      if (Number.isFinite(diaNum) && diaNum! > 0) {
        metadataPayload.tankDiameterMm = diaNum!.toFixed(3);
      }
      if (Number.isFinite(lenNum) && lenNum! > 0) {
        metadataPayload.tankLengthMm = lenNum!.toFixed(3);
      }
      if (Number.isFinite(maxDipNum) && maxDipNum! > 0) {
        metadataPayload.maxDipMm = maxDipNum!.toFixed(3);
      }
      if (calSourceFileName.trim()) {
        metadataPayload.sourceFileName = calSourceFileName.trim();
      }
      if (calReferenceDocument.trim()) {
        metadataPayload.referenceDocument = calReferenceDocument.trim();
      }
      if (calEffectiveFrom.trim()) {
        metadataPayload.effectiveFrom = calEffectiveFrom.trim();
      }
      if (calNotes.trim()) {
        metadataPayload.notes = calNotes.trim();
      }

      const effectiveSaveMode = canApproveCalibrationChart ? calSaveMode : 'DRAFT';
      const res = (await apiFetch<TankCalibrationPoint[]>(
        `/api/v1/tanks/${calibratingTank.id}/calibration/bulk`,
        {
          method: 'POST',
          body: JSON.stringify({
            points: parsed.normalizedPoints,
            metadata: metadataPayload,
            activateImmediately: effectiveSaveMode === 'ACTIVE',
            saveMode: effectiveSaveMode,
            allowOverCapacity: calAllowOverCapacity,
            chartId: calSelectedChart && !calSelectedChart.isReferenced ? calSelectedChart.id : undefined,
          }),
        }
      )) as any;

      if (res.success && res.data) {
        const importedChart: TankCalibrationChart | null = res.chart ?? null;
        await refreshTankCalibration(calibratingTank.id, importedChart?.id || null);
        notifyCalibrationChanged(calibratingTank.id);
        setCalShowBulkImport(false);
        setCalShowPreview(false);
        setCalBulkText('');
        setSuccessMsg(
          importedChart
            ? `Saved ${res.data.length} points in Revision #${importedChart.revisionNumber} (${importedChart.status}) for Tank #${calibratingTank.tankNumber}`
            : `Imported ${res.data.length} calibration points for Tank #${calibratingTank.tankNumber}`
        );
        setTimeout(() => setSuccessMsg(null), 3500);
      } else {
        setModalError(getPumpInfrastructureErrorMessage(res.error));
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleLoadSampleDryRunCheckpoints = () => {
    if (!calibratingTank) return;
    setModalError(null);
    const sourcePts =
      calDryRunSource === 'CSV_PREVIEW' && calBulkText.trim()
        ? parseBulkCalibrationText(calBulkText, {
            tankCapacityLitres: calibratingTank.capacityLitres,
            allowOverCapacity: true,
          }).normalizedPoints
        : calModalPoints.length > 0
          ? calModalPoints
          : tankCalibrationByTankId[calibratingTank.id] || [];
    setCalDryRunText(buildSampleDryRunCheckpointsText(sourcePts));
  };

  const handleDryRunCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setModalError(null);
    try {
      const text = await file.text();
      setCalDryRunText(text);
    } catch {
      setModalError('Failed to read the selected reference checkpoints CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRunDryRunComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calibratingTank || modalSubmitting) return;
    setModalError(null);

    const parsedCp = parseDryRunCheckpointsText(calDryRunText);
    if (!parsedCp.valid) {
      setModalError(parsedCp.error || 'Invalid dry-run checkpoints.');
      return;
    }

    const tolNum = Number(calDryRunTolerance);
    const toleranceLitres = Number.isFinite(tolNum) && tolNum >= 0 ? tolNum : 0.5;

    // If comparing against unsaved CSV preview, evaluate using candidate points
    let candidatePoints: Array<{ dipMillimetres: string; volumeLitres: string }> | undefined;
    if (calDryRunSource === 'CSV_PREVIEW') {
      const parsedPreview = parseBulkCalibrationText(calBulkText, {
        tankCapacityLitres: calibratingTank.capacityLitres,
        allowOverCapacity: true,
      });
      if (!parsedPreview.valid) {
        setModalError(parsedPreview.error || 'Please provide valid CSV preview points first.');
        return;
      }
      candidatePoints = parsedPreview.normalizedPoints;
    }

    setModalSubmitting(true);
    try {
      const res = await apiFetch<TankCalibrationDryRunReport>(
        `/api/v1/tanks/${calibratingTank.id}/calibration/dry-run`,
        {
          method: 'POST',
          body: JSON.stringify({
            chartId: calDryRunSource === 'SAVED_CHART' ? calSelectedChart?.id : undefined,
            candidatePoints,
            checkpoints: parsedCp.checkpoints,
            toleranceLitres: toleranceLitres.toFixed(3),
          }),
        }
      );

      if (res.success && res.data) {
        setCalDryRunReport(res.data);
      } else {
        // Fallback to client-side dry-run evaluator if offline or preview-only
        const ptsToUse = candidatePoints || calModalPoints;
        setCalDryRunReport(
          evaluateCalibrationDryRunClient(ptsToUse, parsedCp.checkpoints, toleranceLitres)
        );
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleAddShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch('/api/v1/shift-templates', {
        method: 'POST',
        body: JSON.stringify({
          code: shiftCode.trim().toUpperCase(),
          name: shiftName.trim(),
          startTime: shiftStart,
          endTime: shiftEnd,
          sequence: Number(shiftSeq),
          status: 'ACTIVE',
        }),
      });

      if (res.success) {
        setModalType(null);
        setSuccessMsg('Global shift template registered');
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(res.error?.message || 'Failed to create shift template');
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const openEditShift = (s: ShiftTemplate) => {
    setEditingShift(s);
    setEditShiftName(s.name);
    setEditShiftStart(s.startTime);
    setEditShiftEnd(s.endTime);
    setEditShiftSeq(s.sequence);
    setEditShiftStatus((s.status as any) || 'ACTIVE');
    setModalError(null);
    setModalType('editShift');
  };

  const handleEditShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting || !editingShift) return;
    setModalSubmitting(true);
    setModalError(null);

    try {
      const res = await apiFetch(`/api/v1/shift-templates/${editingShift.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editShiftName.trim(),
          startTime: editShiftStart,
          endTime: editShiftEnd,
          sequence: Number(editShiftSeq),
          status: editShiftStatus,
        }),
      });

      if (res.success) {
        setModalType(null);
        setEditingShift(null);
        setSuccessMsg(`Shift template ${editingShift.code} updated successfully`);
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setModalError(res.error?.message || 'Failed to update shift template');
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleToggleShiftStatus = async (s: ShiftTemplate) => {
    const nextStatus = s.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      const res = await apiFetch(`/api/v1/shift-templates/${s.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.success) {
        setSuccessMsg(`Shift template ${s.code} is now ${nextStatus}`);
        setTimeout(() => setSuccessMsg(null), 3000);
        loadOutletData();
      } else {
        setError(res.error?.message || 'Failed to update shift template status');
      }
    } catch (err: any) {
      setError(err?.message || 'Error updating shift template status');
    }
  };

  if (loadingOutlets) {
    return (
      <div className="py-16 text-center text-[#64748B] text-sm font-mono flex items-center justify-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-orange-500" />
        Loading accessible retail outlets...
      </div>
    );
  }

  if (outlets.length === 0) {
    return (
      <div className="p-8 text-center bg-white border border-[#E2E8F0] rounded-2xl">
        <Building2 className="w-12 h-12 text-slate-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-[#17365D]">No Retail Outlets In Your Scope</h2>
        <p className="text-xs text-[#64748B] mt-1">You do not have scope access to manage retail outlets.</p>
      </div>
    );
  }

  const activeTanksCount = tanks.filter(t => t.status === 'ACTIVE').length;
  const visibleTanks = tanks.filter(t => showRemovedTanks || t.status !== 'DECOMMISSIONED');
  const removedTanksCount = tanks.filter(t => t.status === 'DECOMMISSIONED').length;
  const missingCalCount = canReadTankCalibration
    ? tanks.filter(t => t.status !== 'DECOMMISSIONED' && tankChartStatusByTankId[t.id] && !getTankCardCalibrationStatus(tankChartStatusByTankId[t.id], false, true).isConfigured).length
    : 0;
  const filteredNozzles = nozzles.filter(n => {
    const q = nozzleSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      `mpd ${n.dispenserNumber}`.includes(q) ||
      `du ${n.dispenserNumber}`.includes(q) ||
      `nozzle ${n.nozzleNumber}`.includes(q) ||
      (n.dispenserName || '').toLowerCase().includes(q) ||
      (n.productCode || '').toLowerCase().includes(q) ||
      (n.productName || '').toLowerCase().includes(q) ||
      `tank ${n.tankNumber}`.includes(q) ||
      (n.tankName || '').toLowerCase().includes(q) ||
      (n.status || '').toLowerCase().includes(q)
    );
  });

  const getEntityStatusClass = (status?: string) => {
    if (status === 'ACTIVE') return 'text-emerald-800 bg-emerald-50 border-emerald-200';
    if (status === 'MAINTENANCE' || status === 'INACTIVE') return 'text-amber-800 bg-amber-50 border-amber-200';
    if (status === 'DECOMMISSIONED') return 'text-rose-800 bg-rose-50 border-rose-200';
    return 'text-slate-700 bg-slate-100 border-slate-200';
  };

  return (
    <div className="admin-modern daily-command workspace-command pb-10 space-y-5">
      {/* Top Header & Outlet Selector */}
      <div className="workspace-command-heading bg-white border border-[#E2E8F0] rounded-xl p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-[#17365D] tracking-tight">
              Pump Infrastructure
            </h1>
            <p className="text-sm text-[#64748B] mt-1">
              Set up mapped products, underground tanks, dispensers, nozzles, and shift templates for your outlet.
            </p>
          </div>

          <div className="iocl-mobile-stack flex flex-col sm:flex-row sm:items-center gap-2 shrink-0 min-w-0">
            <label htmlFor="pump-infra-outlet-select" className="text-xs font-medium text-[#475569] whitespace-nowrap">
              Retail outlet
            </label>
            <select
              id="pump-infra-outlet-select"
              aria-label="Pump infrastructure retail outlet"
              value={selectedOutletId}
              onChange={(e) => setSelectedOutletId(e.target.value)}
              className="h-10 bg-white border border-[#CBD5E1] text-[#17365D] rounded-lg px-3 text-sm font-semibold focus:outline-none focus:border-[#17365D] max-w-full"
            >
              {outlets.map(o => (
                <option key={o.id} value={o.id}>
                  {o.roCode} — {o.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadOutletData}
              disabled={loadingData}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-3 bg-white hover:bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1] rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              title="Reload outlet infrastructure"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Reload</span>
            </button>
          </div>
        </div>

        {/* Selected Outlet Metadata Strip */}
        {selectedOutlet && (
          <div className="mt-4 pt-3.5 border-t border-[#E9EEF5] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
            <span className="font-semibold text-[#17365D]">{outletTypeDisplay(selectedOutlet.outletType)}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-[#475569]">
              <MapPin className="w-3.5 h-3.5 text-[#64748B]" />
              {selectedOutlet.city}, {selectedOutlet.district}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">PIN {selectedOutlet.pincode}</span>
          </div>
        )}
      </div>

      {/* Quick Infrastructure Summary Bar (Clickable jumps) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab('products')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            activeTab === 'products' ? 'border-[#17365D] bg-[#F8FAFC]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Mapped products</span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loadingData ? '—' : outletProducts.length}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">Assigned fuel grades</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tanks')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            activeTab === 'tanks' ? 'border-[#17365D] bg-[#F8FAFC]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Underground tanks</span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loadingData ? '—' : activeTanksCount}
          </span>
          <span className={`text-xs mt-0.5 block ${missingCalCount > 0 ? 'text-amber-800 font-medium' : 'text-[#64748B]'}`}>
            {missingCalCount > 0
              ? `${missingCalCount} need calibration`
              : `${visibleTanks.length} total visible`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('dispensers')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            activeTab === 'dispensers' ? 'border-[#17365D] bg-[#F8FAFC]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Dispensers (MPDs)</span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loadingData ? '—' : dispensers.length}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">Dispensing units</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('nozzles')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            activeTab === 'nozzles' ? 'border-[#17365D] bg-[#F8FAFC]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Configured nozzles</span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loadingData ? '—' : nozzles.length}
          </span>
          <span className={`text-xs mt-0.5 block ${nozzleDiagnostics && nozzleDiagnostics.orphanNozzlesCount > 0 ? 'text-amber-800 font-medium' : 'text-[#64748B]'}`}>
            {nozzleDiagnostics && nozzleDiagnostics.orphanNozzlesCount > 0
              ? `${nozzleDiagnostics.orphanNozzlesCount} need attention`
              : `${shiftTemplates.length} shift templates`}
          </span>
        </button>
      </div>

      <WorkspaceCommandContext module="pump" />

      {/* Notifications */}
      {successMsg && (
        <div role="status" className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="text-emerald-700 hover:text-emerald-900 p-1 rounded" aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-700 hover:text-rose-900 p-1 rounded" aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-tab Navigation */}
      <GroupedWorkspaceNav<typeof activeTab> label="Pump infrastructure navigation" active={activeTab} onChange={setActiveTab}
        disabled={modalSubmitting || !!modalType}
        groups={[
          {id:'storage',label:'1. Fuel & Storage',items:[
            {id:'products',label:'Mapped Products',icon:Fuel},
            {id:'tanks',label:'Underground Tanks',icon:Gauge},
            ...(canReadTankCalibration?[{id:'globalCalibration' as const,label:'Tank Calibration',icon:Layers,testId:'tab-global-calibration-masters'}]:[])]},
          {id:'dispensing',label:'2. Dispensing & Mapping',items:[
            {id:'dispensers',label:'Dispensers / MPDs',icon:Sliders},
            {id:'nozzles',label:'Nozzles',icon:Flame},
            {id:'fuelMapping',label:'Fuel Mapping',icon:Network}]},
          {id:'shifts',label:'3. Shift Setup',items:[{id:'shifts',label:'Shift Templates',icon:Clock}]},
          {id:'forecourt',label:'4. Digital Forecourt',items:[...(canViewForecourt?[{id:'visualLayout' as const,label:'Visual Layout',icon:MapPin},{id:'visualSetup' as const,label:'Visual Setup Builder',icon:Network}]:[]),...(canPublishFuel?[{id:'publicFuel' as const,label:'Customer Fuel QR',icon:QrCode}]:[])]},
        ]}/>
      <p className="text-xs text-[#64748B]">Configure applicable items in this order: mapped products, tanks and calibration, dispensers and nozzles, fuel mapping, then shift templates. Existing configuration validations still apply.</p>

      {/* CNG configuration is outlet-specific, and uses physical meters, not liquid tanks. */}
      {activeTab==='nozzles'&&selectedOutletId&&hasPermission(PERMISSIONS.CNG_OPERATIONS_READ)&&<CngConfigurationPanel key={selectedOutletId} outletId={selectedOutletId} canWrite={canWriteNozzles}/>}
      {/* TAB CONTENT */}
      {canPublishFuel && selectedOutletId && activeTab==='publicFuel' && <PublicFuelAdmin key={selectedOutletId} outletId={selectedOutletId}/>}
      {canViewForecourt && selectedOutletId && (activeTab==='visualLayout'||activeTab==='visualSetup') && (
        loadingData ? <p role="status" className="p-4">Loading infrastructure…</p> :
        forecourtLoadedOutlet !== selectedOutletId ?
          <p role="alert" className="p-4">Essential infrastructure data could not be loaded. Reload before using the visual view.</p> :
        activeTab==='visualLayout' ?
          <ForecourtView key={selectedOutletId} outletId={selectedOutletId} tanks={tanks.filter(t=>t.outletId===selectedOutletId)} dispensers={dispensers.filter(d=>d.outletId===selectedOutletId)} nozzles={nozzles.filter(n=>n.outletId===selectedOutletId)} shiftTemplates={shiftTemplates} outletProducts={outletProducts.filter(p=>p.outletId===selectedOutletId)} onReload={loadOutletData}/> :
          <ForecourtBuilder key={selectedOutletId} outletId={selectedOutletId} tanks={tanks.filter(t=>t.outletId===selectedOutletId)} dispensers={dispensers.filter(d=>d.outletId===selectedOutletId)} nozzles={nozzles.filter(n=>n.outletId===selectedOutletId)} shiftTemplates={shiftTemplates} outletProducts={outletProducts.filter(p=>p.outletId===selectedOutletId)} onReload={async()=>{setSuccessMsg('Forecourt configuration saved. Existing infrastructure preserved.');await loadOutletData();}} onNavigate={setActiveTab}/>
      )}

      {/* 1. MAPPED PRODUCTS */}
      {activeTab === 'products' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">
                Mapped Fuel Products
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Fuel and gas grades enabled for this retail outlet.
              </p>
            </div>
            {canWriteProducts && (
              <button
                type="button"
                onClick={() => {
                  setSelectedProductId(catalogProducts[0]?.id || '');
                  setModalError(null);
                  setModalType('mapProduct');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Map New Product</span>
              </button>
            )}
          </div>

          {outletProducts.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
              <Fuel className="w-9 h-9 text-[#94A3B8] mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-[#17365D]">No products mapped yet</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Map fuel grades from the Product Catalog before adding tanks or nozzles.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {outletProducts.map(op => (
                <div key={op.id} className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-4 flex items-start justify-between gap-3 transition-colors">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-mono font-semibold text-[#17365D]">
                        {op.product?.code || 'FUEL'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{op.product?.unit === 'KG' ? 'Kilogram (kg)' : 'Litre (L)'}</span>
                    </div>
                    <div className="text-sm font-bold text-[#17365D] mt-1.5">
                      {op.product?.name || 'Product'}
                    </div>
                    <div className="text-xs text-[#64748B] mt-0.5">
                      Category: {op.product?.category || '—'}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    Active
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2A. GLOBAL CALIBRATION MASTERS */}
      {activeTab === 'globalCalibration' && canReadTankCalibration && (
        <SimpleGlobalCalibrationManager
          selectedOutletId={selectedOutletId}
          selectedOutletName={
            selectedOutlet ? `${selectedOutlet.roCode} — ${selectedOutlet.name}` : undefined
          }
          canWriteTankCalibration={canWriteTankCalibration}
          canApproveCalibrationChart={canApproveCalibrationChart}
          initialSelectedCode={initialGlobalChartCode}
          onCalibrationAssigned={() => {
            loadOutletData();
          }}
        />
      )}

      {/* 2. UNDERGROUND TANKS */}
      {activeTab === 'tanks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">
                Underground Storage Tanks
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Track capacities, safe fill limits, and linked dip-calibration charts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canReadTankCalibration && (
                <button
                  type="button"
                  onClick={() => setActiveTab('globalCalibration')}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F1F5F9] text-[#17365D] border border-[#CBD5E1] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Layers className="w-3.5 h-3.5 text-[#17365D]" />
                  <span>Tank Calibration</span>
                </button>
              )}
              {canWriteTanks && (
                <button
                  type="button"
                  onClick={() => {
                    setTankName(`Tank ${tanks.length + pendingQuickTanks.length + 1}`);
                    setTankCapacity(20000);
                    setModalError(null);
                    setModalType('addTank');
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Tank</span>
                </button>
              )}
            </div>
          </div>

          {visibleTanks.length === 0 && pendingQuickTanks.length === 0 && (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
              <Gauge className="w-9 h-9 text-[#94A3B8] mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-[#17365D]">No underground tanks added yet</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Add storage tanks and link their calibration charts to enable dip stock tracking.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {removedTanksCount > 0 && (
              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={() => setShowRemovedTanks(v => !v)}
                  className="rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#17365D]"
                >
                  {showRemovedTanks ? 'Hide removed tanks' : `Show removed tanks (${removedTanksCount})`}
                </button>
              </div>
            )}
            {pendingQuickTanks.map(pending => (
              <div key={pending.id} className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5 space-y-3">
                <div className="flex justify-between items-start gap-3">
                  <div>
                    <h3 className="font-bold text-[#17365D]">{pending.name}</h3>
                    <p className="text-xs text-slate-600">{pending.capacityLitres/1000} KL · Global chart linked automatically</p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">Pending fuel mapping</span>
                </div>
                <p className="text-xs text-slate-600">Saved calibration is registered as a reference. This is not an ACTIVE tank and cannot affect stock calculations.</p>
                {canWriteTanks && canWriteTankCalibration && (
                  <div className="flex flex-wrap gap-2">
                    <select aria-label={`Fuel grade for ${pending.name}`} value={pendingFuelSelection[pending.id] || ''}
                      onChange={e=>setPendingFuelSelection(v=>({...v,[pending.id]:e.target.value}))}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white p-2 text-xs text-[#17365D]">
                      <option value="">Select fuel grade for later mapping</option>
                      {outletProducts.filter(op=>op.status==='ACTIVE' && op.product?.unit==='LITRE').map(op=>
                        <option key={op.productId} value={op.productId}>{op.product?.code || op.productId}</option>)}
                    </select>
                    <button type="button" disabled={finalizingPendingId===pending.id || !pendingFuelSelection[pending.id]}
                      onClick={()=>{void finalizeQuickTank(pending);}}
                      className="rounded-lg bg-[#17365D] px-3 py-2 text-xs font-bold text-white disabled:opacity-40">
                      {finalizingPendingId===pending.id?'Mapping...':'Map Fuel & Create Tank'}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {tanks.filter(t=>showRemovedTanks||t.status!=='DECOMMISSIONED').map(t => {
              const safeFillPercent = Math.min(100, Math.round((t.safeFillCapacityLitres / t.capacityLitres) * 100));
              const summary = tankChartStatusByTankId[t.id];
              const calStatus = getTankCardCalibrationStatus(summary, loadingData || calibrationSummaryLoading, canReadTankCalibration);

              return (
                <div key={t.id} className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 space-y-3.5 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-[#64748B]">
                        <span className="font-mono font-semibold text-[#17365D]">
                          Tank #{t.tankNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-800">
                          {t.productCode || t.productName}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[#17365D] mt-1">{t.name}</h3>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${getEntityStatusClass(t.status)}`}>
                      {t.status === 'ACTIVE' ? 'Active' : t.status === 'INACTIVE' ? 'Inactive' : t.status === 'DECOMMISSIONED' ? 'Removed' : t.status}
                    </span>
                  </div>

                  {/* Visual Safe Fill Capacity Meter */}
                  <div>
                    <div className="flex justify-between text-xs text-[#475569] tabular-nums mb-1.5">
                      <span>Safe fill: {t.safeFillCapacityLitres.toLocaleString()} L{t.id.startsWith('tank-pgt-') && t.status === 'INACTIVE' ? ' (provisional)' : ''}</span>
                      <span className="text-[#64748B]">Total: {t.capacityLitres.toLocaleString()} L</span>
                    </div>
                    <div className="w-full bg-[#F1F5F9] rounded-full h-2.5 overflow-hidden border border-[#E2E8F0]">
                      <div
                        className="bg-[#17365D] h-full rounded-full"
                        style={{ width: `${safeFillPercent}%` }}
                      />
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#E9EEF5] grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[#64748B] block">Min operating level</span>
                      <span className="text-[#172B4D] font-medium tabular-nums mt-0.5 block">{t.minimumOperatingLevelLitres.toLocaleString()} L</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Commissioned</span>
                      <span className="text-[#172B4D] font-medium tabular-nums mt-0.5 block">{t.commissionedAt ? new Date(t.commissionedAt).toLocaleDateString('en-IN') : 'Not set'}</span>
                    </div>
                  </div>

                  {/* Tank Calibration Status Badge */}
                  <div className="pt-2 border-t border-[#E2E8F0]/80 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-[#64748B]">Calibration:</span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 ${calStatus.badgeClass}`}
                      >
                        {!summary && canReadTankCalibration && (loadingData || calibrationSummaryLoading) ? (
                          <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                        ) : calStatus.isConfigured ? (
                          <CheckCircle className="w-3 h-3 shrink-0" />
                        ) : !summary ? (
                          <Clock className="w-3 h-3 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                        )}
                        <span>{calStatus.badgeLabel}</span>
                      </span>
                    </div>
                    {calStatus.warningText && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-800 font-mono flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>{calStatus.warningText}</span>
                      </div>
                    )}
                  </div>

                  {(canReadTankCalibration || canWriteTanks) && (
                    <div className="pt-2 border-t border-[#E2E8F0]/80 flex items-center gap-2">
                      {canReadTankCalibration && (
                        <button
                          type="button"
                          onClick={() => openCalibrationModal(t)}
                          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-[#F1F5F9]/80 hover:bg-[#E8EEF5]/80 text-[#B8530D] hover:text-orange-800 border border-[#D7E0EA]/80 rounded-xl text-xs font-semibold transition-colors"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Linked Chart</span>
                        </button>
                      )}
                      {canWriteTanks && (
                        <button
                          type="button"
                          onClick={() => openEditTank(t)}
                          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-[#F1F5F9]/80 hover:bg-[#E8EEF5]/80 text-[#475569] hover:text-[#17365D] rounded-xl text-xs font-semibold transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-[#B8530D]" />
                          <span>Edit Tank</span>
                        </button>
                      )}
                    </div>
                  )}
                  {canWriteTanks&&<div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
                    {t.status==='ACTIVE'&&<button type="button" disabled={!!changingTankStatusId}
                      onClick={()=>{void changeTankStatus(t,'INACTIVE');}}
                      className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">Deactivate</button>}
                    {t.status==='INACTIVE'&&<button type="button" disabled={!!changingTankStatusId}
                      onClick={()=>{openEditTank(t);setEditTankStatus('ACTIVE');}}
                      className="rounded-lg bg-[#17365D] px-3 py-1.5 text-xs font-semibold text-white">Activate</button>}
                    {t.status==='DECOMMISSIONED'&&<button type="button" disabled={!!changingTankStatusId}
                      onClick={()=>{void changeTankStatus(t,'INACTIVE');}}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-[#17365D]">Restore</button>}
                    {t.status==='INACTIVE'&&<button type="button" disabled={!!changingTankStatusId}
                      onClick={()=>{void changeTankStatus(t,'DECOMMISSIONED');}}
                      title="Remove from normal list, preserving history"
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50">Remove</button>}
                  </div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. DISPENSERS */}
      {activeTab === 'dispensers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">
                Multi-Product Dispensers (MPD)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Configure dispensing units, serial numbers, and nozzle capacity.
              </p>
            </div>
            {canWriteDispensers && (
              <button
                type="button"
                onClick={() => {
                  setDispNumber(dispensers.length + 1);
                  setDispName(`MPD Unit ${dispensers.length + 1}`);
                  setDispManufacturer('Wayne Dresser');
                  setDispModel('Helix 5000');
                  setDispSerial('');
                  setModalError(null);
                  setModalType('addDispenser');
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Dispenser</span>
              </button>
            )}
          </div>

          {dispensers.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
              <Sliders className="w-9 h-9 text-[#94A3B8] mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-[#17365D]">No dispensers registered yet</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Register your dispensing units before assigning fuel nozzles.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {dispensers.map(d => (
                <div key={d.id} className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 space-y-3 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-mono font-semibold text-[#17365D]">
                        MPD #{d.dispenserNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#17365D]">
                        {d.nozzleCapacity || 6}-nozzle DU
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${getEntityStatusClass(d.status)}`}>
                      {d.status === 'ACTIVE' ? 'Active' : d.status === 'MAINTENANCE' ? 'Maintenance' : d.status === 'INACTIVE' ? 'Inactive' : d.status}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-[#17365D]">{d.name}</h3>
                    <div className="text-xs text-[#64748B] mt-0.5">
                      {d.manufacturer || 'Standard'}{d.model ? ` · ${d.model}` : ''}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#E9EEF5] grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[#64748B] block">Serial number</span>
                      <span className="text-[#172B4D] font-mono font-medium truncate block mt-0.5">{d.serialNumber || 'Not set'}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Connected nozzles</span>
                      <span className="text-[#17365D] font-semibold tabular-nums mt-0.5 block">
                        {d.nozzlesCount || 0} / {d.nozzleCapacity || 6}
                      </span>
                    </div>
                  </div>

                  {canWriteDispensers && (
                    <div className="pt-2.5 border-t border-[#E9EEF5]">
                      <button
                        type="button"
                        onClick={() => openEditDispenser(d)}
                        className="w-full inline-flex items-center justify-center gap-1.5 h-9 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#17365D] rounded-lg text-xs font-semibold transition-colors"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Configure DU</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. NOZZLES */}
      {activeTab === 'nozzles' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">
                Fuel Delivery Nozzles
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Link each dispenser nozzle position to its fuel product and storage tank.
              </p>
            </div>
            {canWriteNozzles && (
              <button
                type="button"
                onClick={() => openAddNozzleModal()}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Configure Nozzle</span>
              </button>
            )}
          </div>

          {nozzleDiagnostics && nozzleDiagnostics.orphanNozzlesCount > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5">
              <div className="flex items-center gap-2 text-amber-900 text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  {nozzleDiagnostics.orphanNozzlesCount} nozzle{nozzleDiagnostics.orphanNozzlesCount === 1 ? '' : 's'} need attention
                </span>
              </div>
              <div className="space-y-2">
                {nozzleDiagnostics.orphanNozzles.map((orp: NozzleDiagnosticItem) => (
                  <div
                    key={orp.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-3 py-2 text-xs"
                  >
                    <div className="text-[#475569]">
                      <span className="font-semibold text-[#17365D]">
                        MPD #{orp.dispenserNumber || '?'} · Nozzle {orp.nozzleNumber}
                      </span>{' '}
                      · Status: <span className="text-rose-700 font-medium">{orp.integrityStatus}</span>{' '}
                      {orp.brokenRelations?.length > 0 && `(${orp.brokenRelations.join(', ')})`}
                    </div>
                    {canWriteNozzles && (
                      <button
                        type="button"
                        onClick={() => openAddNozzleModal(orp.dispenserId, orp.nozzleNumber)}
                        className="px-3 py-1 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-md text-xs font-semibold"
                      >
                        Repair Nozzle #{orp.nozzleNumber}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {canWriteNozzles && dispensers.some(d => {
            const duNozzles = nozzles.filter(n => n.dispenserId === d.id);
            return getAvailableNozzleNumbers(d.nozzleCapacity, duNozzles).length > 0;
          }) && (
            <div className="p-3.5 bg-white border border-[#E2E8F0] rounded-xl flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#475569] font-medium mr-1">Open DU positions:</span>
              {dispensers.map(d => {
                const duNozzles = nozzles.filter(n => n.dispenserId === d.id);
                const missingNums = getAvailableNozzleNumbers(d.nozzleCapacity, duNozzles);
                return missingNums.map(num => (
                  <button
                    key={`${d.id}-${num}`}
                    type="button"
                    onClick={() => openAddNozzleModal(d.id, num)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#17365D] border border-[#CBD5E1] text-xs font-medium transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>MPD #{d.dispenserNumber} / N{num}</span>
                  </button>
                ));
              })}
            </div>
          )}

          {nozzles.length > 0 && (
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={nozzleSearch}
                onChange={(e) => setNozzleSearch(e.target.value)}
                placeholder="Filter by DU, nozzle #, product, tank, or status..."
                aria-label="Filter nozzles"
                className="w-full h-10 bg-white border border-[#CBD5E1] rounded-lg pl-9 pr-9 text-sm text-[#172B4D] placeholder:text-[#64748B] focus:outline-none focus:border-[#17365D]"
              />
              {nozzleSearch && (
                <button
                  type="button"
                  onClick={() => setNozzleSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#172B4D] p-1 rounded"
                  aria-label="Clear nozzle filter"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {nozzles.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
              <Flame className="w-9 h-9 text-[#94A3B8] mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-[#17365D]">No fuel nozzles configured yet</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Configure nozzles to connect your dispensers and tanks for shift meter readings.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="Fuel delivery nozzles table">
                <table className="admin-data-table w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-[#475569]">
                      <th className="py-3 px-4">Dispenser (MPD)</th>
                      <th className="py-3 px-4">Nozzle</th>
                      <th className="py-3 px-4">Fuel product</th>
                      <th className="py-3 px-4">Connected tank</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredNozzles.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 px-4 text-center text-sm text-[#64748B]">
                          No nozzles match &ldquo;{nozzleSearch}&rdquo;.
                        </td>
                      </tr>
                    ) : filteredNozzles.map(n => (
                      <tr key={n.id}>
                        <td className="py-3 px-4 font-medium text-[#17365D] whitespace-nowrap">
                          MPD #{n.dispenserNumber}{' '}
                          <span className="text-xs font-normal text-[#64748B]">
                            ({n.dispenserName || `DU #${n.dispenserNumber}`})
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-[#17365D] tabular-nums whitespace-nowrap">
                          Nozzle {n.nozzleNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-amber-800 whitespace-nowrap">
                          {n.productCode || n.productName}
                        </td>
                        <td className="py-3 px-4 text-[#475569] whitespace-nowrap">
                          Tank #{n.tankNumber}{' '}
                          <span className="text-xs text-[#64748B]">
                            ({n.tankName || `Tank #${n.tankNumber}`})
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getEntityStatusClass(n.status)}`}>
                            {n.status === 'ACTIVE' ? 'Active' : n.status === 'MAINTENANCE' ? 'Maintenance' : n.status === 'INACTIVE' ? 'Inactive' : n.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {canWriteNozzles ? (
                            <button
                              type="button"
                              onClick={() => openEditNozzle(n)}
                              className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-white hover:bg-[#F1F5F9] text-[#17365D] border border-[#CBD5E1] rounded-md text-xs font-medium transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit Mapping</span>
                            </button>
                          ) : (
                            <span className="text-xs text-[#64748B]">Read-only</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. GLOBAL SHIFT MASTER */}
      {activeTab === 'shifts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17365D]">
                Shift Templates
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
                Shared shift timings used across retail outlets ({shiftTemplates.length} templates).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(hasPermission(PERMISSIONS.OUTLETS_SHIFT_MODE_MANAGE)) && (
                <button
                  type="button"
                  onClick={() => setShiftModeModalOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#17365D] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#17365D]" />
                  <span>Pump Shift Modes (Easy / Advance)</span>
                </button>
              )}
              {canWriteShifts && (
                <button
                  type="button"
                  onClick={() => {
                    setShiftCode(`SHIFT_${shiftTemplates.length + 1}`);
                    setShiftName(`Shift ${shiftTemplates.length + 1}`);
                    setShiftStart('06:00');
                    setShiftEnd('14:00');
                    setShiftSeq(shiftTemplates.length + 1);
                    setModalError(null);
                    setModalType('addShift');
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Shift Template</span>
                </button>
              )}
            </div>
          </div>

          {shiftTemplates.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
              <Clock className="w-9 h-9 text-[#94A3B8] mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-[#17365D]">No shift templates found</h3>
              <p className="text-xs text-[#64748B] mt-1">
                Create shift templates so outlets can open and close daily shifts.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {shiftTemplates.map(s => {
                const isOvernight = s.startTime > s.endTime;
                const isActive = s.status === 'ACTIVE';
                return (
                  <div key={s.id} className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 space-y-3 transition-colors">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#17365D]">
                          {s.code}
                        </span>
                        {isOvernight && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-indigo-800">Overnight</span>
                          </>
                        )}
                      </div>
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${getEntityStatusClass(s.status || 'ACTIVE')}`}>
                        {isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-[#17365D]">{s.name}</h3>
                    <div className="pt-2.5 border-t border-[#E9EEF5] flex items-center justify-between text-xs text-[#475569] tabular-nums">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Clock className="w-3.5 h-3.5 text-[#64748B]" />
                        {s.startTime} → {s.endTime}
                      </span>
                      <span className="text-[#64748B]">Order #{s.sequence}</span>
                    </div>

                    {canWriteShifts && (
                      <div className="pt-2.5 border-t border-[#E9EEF5] flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditShift(s)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#17365D] rounded-lg text-xs font-semibold transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit Shift</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleShiftStatus(s)}
                          className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${
                            isActive
                              ? 'text-rose-800 border-rose-200 hover:bg-rose-50'
                              : 'text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          {isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 6. FUEL MAPPING TOPOLOGY TAB */}
      {activeTab === 'fuelMapping' && (() => {
        const mappingTree = buildFuelMappingTree(catalogProducts, outletProducts, tanks, dispensers, nozzles);

        return (
          <div className="space-y-5">
            <div>
              <h2 className="text-base font-bold text-[#17365D] flex items-center gap-2">
                <Network className="w-4 h-4 text-[#17365D]" />
                <span>Fuel Mapping Topology</span>
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                How products connect to underground tanks, dispensers, and nozzles.
              </p>
            </div>

            {/* Warnings Summary Panel */}
            {mappingTree.warningsSummary.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-amber-900 text-xs font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>{mappingTree.warningsSummary.length} mapping warning{mappingTree.warningsSummary.length === 1 ? '' : 's'}</span>
                </div>
                <ul className="list-disc list-inside space-y-1 text-xs text-amber-900/90">
                  {mappingTree.warningsSummary.map((warn, idx) => (
                    <li key={idx}>{warn}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Product Mapping Nodes */}
            <div className="space-y-4">
              {mappingTree.products.map(pNode => (
                <div key={pNode.product.id} className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
                  {/* Product Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E9EEF5]">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#64748B]">
                        <span className="font-mono font-semibold text-[#17365D]">{pNode.product.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{pNode.product.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{pNode.product.unit === 'KG' ? 'kg' : 'Litre'}</span>
                      </div>
                      <h3 className="text-base font-bold text-[#17365D] mt-0.5">{pNode.product.name}</h3>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-[#64748B] tabular-nums">
                      <span>Tanks: <strong className="text-[#17365D]">{pNode.totalTanksCount}</strong></span>
                      <span>Nozzles: <strong className="text-[#17365D]">{pNode.totalNozzlesCount}</strong></span>
                    </div>
                  </div>

                  {/* Product Node Warnings */}
                  {pNode.warnings.map((w, idx) => (
                    <div key={idx} className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                      <span>{w}</span>
                    </div>
                  ))}

                  {/* Tanks under Product */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {pNode.tanks.map(tNode => (
                      <div key={tNode.tank.id} className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-xs font-mono font-semibold text-[#17365D]">
                              Tank #{tNode.tank.tankNumber}
                            </span>
                            <h4 className="text-sm font-bold text-[#17365D] mt-0.5">{tNode.tank.name}</h4>
                          </div>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${getEntityStatusClass(tNode.tank.status)}`}>
                            {tNode.tank.status === 'ACTIVE' ? 'Active' : tNode.tank.status}
                          </span>
                        </div>

                        <div className="text-xs text-[#64748B] tabular-nums flex justify-between">
                          <span>Safe fill: {tNode.tank.safeFillCapacityLitres.toLocaleString()} L</span>
                          <span>Total: {tNode.tank.capacityLitres.toLocaleString()} L</span>
                        </div>

                        {/* Tank Warnings */}
                        {tNode.warnings.map((w, idx) => (
                          <div key={idx} className="p-2 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700 mt-0.5" />
                            <span>{w}</span>
                          </div>
                        ))}

                        {/* DUs connected to Tank */}
                        {tNode.connectedDus.length > 0 && (
                          <div className="space-y-2 pt-2.5 border-t border-[#E2E8F0]">
                            <span className="text-xs font-medium text-[#475569] block">Connected dispensing units</span>
                            {tNode.connectedDus.map(duNode => (
                              <div key={duNode.dispenser.id} className="bg-white border border-[#E2E8F0] rounded-lg p-3 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-semibold text-[#17365D]">DU #{duNode.dispenser.dispenserNumber}</span>
                                    <span className="text-[#475569]">· {duNode.duTypeLabel}</span>
                                  </div>
                                  <span className="text-[#64748B] tabular-nums">
                                    {duNode.utilization.ratioText}
                                  </span>
                                </div>

                                {/* DU Warnings */}
                                {duNode.warnings.map((w, idx) => (
                                  <div key={idx} className="text-xs text-amber-800 flex items-start gap-1.5">
                                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                    <span>{w}</span>
                                  </div>
                                ))}

                                {/* Nozzles List */}
                                <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs text-[#475569]">
                                  {duNode.nozzles.map(nNode => (
                                    <span key={nNode.id} className="font-mono">
                                      N{nNode.nozzleNumber} <span className="text-[#64748B]">({nNode.status})</span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Unassigned DUs */}
            {mappingTree.unassignedDispensers.length > 0 && (
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#17365D] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  <span>Unassigned Dispensing Units (0 configured nozzles)</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {mappingTree.unassignedDispensers.map(duNode => (
                    <div key={duNode.dispenser.id} className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 text-xs space-y-1">
                      <div className="flex justify-between font-semibold text-[#17365D]">
                        <span className="font-mono">DU #{duNode.dispenser.dispenserNumber}</span>
                        <span className="text-[#475569]">{duNode.duTypeLabel}</span>
                      </div>
                      <div className="text-[#64748B]">{duNode.dispenser.name}</div>
                      <div className="text-amber-800 font-medium tabular-nums">0 / {duNode.utilization.capacity} nozzles configured</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* MODALS */}

      {/* Map Product Modal */}
      {modalType === 'mapProduct' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-[#17365D] mb-2">Map Fuel Product to Outlet</h2>
            {modalError && <div className="p-3 mb-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}
            <form onSubmit={handleMapProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Select Catalog Product</label>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs sm:text-sm text-[#334155]"
                >
                  {catalogProducts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} - {p.name} ({p.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                <button type="submit" disabled={modalSubmitting} className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold">
                  {modalSubmitting ? 'Mapping...' : 'Confirm Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Tank Modal */}
      {modalType === 'addTank' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-[#17365D] mb-2">Add Underground Tank</h2>
            {modalError && <div className="p-3 mb-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}
            <p className="mb-4 text-xs text-slate-600">Upload and choose the default calibration once in Calibration Charts. Here, enter only the tank name and capacity.</p>
            <form onSubmit={handleAddTank} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Tank Name</label>
                <input type="text" value={tankName} onChange={e=>setTankName(e.target.value)}
                  required maxLength={100} placeholder="e.g. Tank 5"
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-3 text-sm text-[#17365D]"/>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Tank Capacity</label>
                <select value={tankCapacity} onChange={e=>setTankCapacity(Number(e.target.value))}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-3 text-sm text-[#17365D]">
                  {GLOBAL_TANK_CAPACITIES_LITRES.map(cap=>
                    <option key={cap} value={cap}>{cap/1000} KL</option>)}
                </select>
              </div>
              <p className="rounded-lg bg-[#F1F5F9] p-3 text-xs text-slate-600">
                The saved default chart will be linked automatically. Fuel grade and operating limits are handled later; no active tank or stock reading will be changed now.
              </p>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                <button type="submit" disabled={modalSubmitting} className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold">
                  {modalSubmitting ? 'Saving...' : 'Add Tank'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Dispenser Modal */}
      {modalType === 'addDispenser' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-[#17365D] mb-2">Register Dispensing Unit (DU)</h2>
            {modalError && <div className="p-3 mb-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}
            <form onSubmit={handleAddDispenser} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">DU # / Number</label>
                  <input
                    type="number"
                    value={dispNumber}
                    onChange={(e) => setDispNumber(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">DU Name</label>
                  <input
                    type="text"
                    value={dispName}
                    onChange={(e) => setDispName(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Manufacturer / Make</label>
                  <input
                    type="text"
                    value={dispManufacturer}
                    onChange={(e) => setDispManufacturer(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Model</label>
                  <input
                    type="text"
                    value={dispModel}
                    onChange={(e) => setDispModel(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Serial Number</label>
                  <input
                    type="text"
                    value={dispSerial}
                    onChange={(e) => setDispSerial(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Commissioned Date</label>
                  <input
                    type="date"
                    value={dispCommissionedAt}
                    onChange={(e) => setDispCommissionedAt(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">DU Operational Status</label>
                <select
                  value={dispStatus}
                  onChange={(e) => setDispStatus(e.target.value as any)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="DECOMMISSIONED">DECOMMISSIONED</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">
                  DU Type / Nozzle Capacity
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {([2, 4, 6] as const).map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => setDispNozzleCapacity(cap)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all ${
                        dispNozzleCapacity === cap
                          ? 'bg-orange-500/20 border-orange-500 text-[#B8530D] shadow-sm shadow-orange-500/20'
                          : 'bg-[#F1F5F9]/80 border-[#D7E0EA] text-[#64748B] hover:text-[#17365D]'
                      }`}
                    >
                      {getDuTypeLabel(cap)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                <button type="submit" disabled={modalSubmitting} className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold">
                  {modalSubmitting ? 'Registering...' : 'Register Dispenser'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Dispenser Modal */}
      {modalType === 'editDispenser' && editingDispenser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-[#17365D] mb-2">Configure Dispensing Unit (DU #{editingDispenser.dispenserNumber})</h2>
            {modalError && <div className="p-3 mb-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}
            <form onSubmit={handleEditDispenser} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">DU Number (Read Only)</label>
                  <div className="w-full bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs font-bold font-mono text-[#B8530D]">
                    DU #{editingDispenser.dispenserNumber}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">DU Name</label>
                  <input
                    type="text"
                    value={dispName}
                    onChange={(e) => setDispName(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Manufacturer</label>
                  <input
                    type="text"
                    value={dispManufacturer}
                    onChange={(e) => setDispManufacturer(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Model</label>
                  <input
                    type="text"
                    value={dispModel}
                    onChange={(e) => setDispModel(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Serial Number</label>
                  <input
                    type="text"
                    value={dispSerial}
                    onChange={(e) => setDispSerial(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Commissioned Date</label>
                  <input
                    type="date"
                    value={dispCommissionedAt}
                    onChange={(e) => setDispCommissionedAt(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">DU Operational Status</label>
                <select
                  value={dispStatus}
                  onChange={(e) => setDispStatus(e.target.value as any)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="DECOMMISSIONED">DECOMMISSIONED</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">
                  DU Type / Nozzle Capacity
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {([2, 4, 6] as const).map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => setDispNozzleCapacity(cap)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all ${
                        dispNozzleCapacity === cap
                          ? 'bg-orange-500/20 border-orange-500 text-[#B8530D] shadow-sm shadow-orange-500/20'
                          : 'bg-[#F1F5F9]/80 border-[#D7E0EA] text-[#64748B] hover:text-[#17365D]'
                      }`}
                    >
                      {getDuTypeLabel(cap)}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-[#64748B] mt-1">
                  Cannot be reduced below existing configured nozzle positions on this unit.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                <button type="submit" disabled={modalSubmitting} className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold">
                  {modalSubmitting ? 'Saving...' : 'Update Dispenser'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Nozzle Modal (Product-First Flow with Position Selection) */}
      {modalType === 'addNozzle' && (() => {
        const resolved = resolveNozzleFormState(dispensers, nozzles, outletProducts, tanks, {
          dispenserId: nozzleDispenserId,
          nozzleNumber: Number(nozzleNumber),
          productId: nozzleProductId,
          tankId: nozzleTankId,
        });
        const selectedDu = resolved.selectedDispenser;
        const availablePositions = resolved.availablePositions;
        const activeLiquidOps = resolved.activeLiquidProducts;
        const matchingTanks = resolved.matchingTanks;
        const isNoPositionsAvailable = availablePositions.length === 0;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
            <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
              <h2 className="text-lg font-bold text-[#17365D]">Configure Fuel Nozzle</h2>
              {modalError && <div className="p-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}

              <form onSubmit={handleAddNozzle} className="space-y-3">
                {/* 1. Select DU */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    1. Select Dispensing Unit (DU)
                  </label>
                  <select
                    value={resolved.dispenserId}
                    onChange={(e) => handleNozzleDispenserChange(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium"
                  >
                    {dispensers.map(d => (
                      <option key={d.id} value={d.id}>
                        DU #{d.dispenserNumber} — {d.name} ({getDuTypeLabel(d.nozzleCapacity)})
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2. Select Nozzle Position */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    2. Select Available Nozzle Position
                  </label>
                  {isNoPositionsAvailable ? (
                    <div className="p-3 bg-amber-500/10 border border-amber-500/20 text-amber-700 text-xs rounded-xl font-medium">
                      All nozzle positions on this DU ({selectedDu?.nozzleCapacity || 6}) are already configured.
                    </div>
                  ) : (
                    <select
                      value={resolved.nozzleNumber}
                      onChange={(e) => {
                        setNozzleNumber(Number(e.target.value));
                        setModalError(null);
                      }}
                      className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-bold font-mono"
                    >
                      {availablePositions.map(pos => (
                        <option key={pos} value={pos}>
                          Position #{pos}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* 3. Select Fuel Product */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    3. Select Fuel Product (Active Liquid Grades)
                  </label>
                  <select
                    value={resolved.productId}
                    onChange={(e) => handleNozzleProductChange(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium"
                  >
                    {activeLiquidOps.map(op => {
                      const prod = op.product || catalogProducts.find(p => p.id === op.productId);
                      return (
                        <option key={op.productId} value={op.productId}>
                          {prod ? `${prod.code} — ${prod.name}` : op.productId}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* 4. Select Underground Tank */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    4. Select Connected Underground Tank
                  </label>
                  {matchingTanks.length === 0 ? (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-700 text-xs rounded-xl font-medium">
                      No active underground tanks configured for this product grade. Please create an underground tank first.
                    </div>
                  ) : (
                    <select
                      value={resolved.tankId}
                      onChange={(e) => {
                        setNozzleTankId(e.target.value);
                        setModalError(null);
                      }}
                      className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium"
                    >
                      {matchingTanks.map(t => (
                        <option key={t.id} value={t.id}>
                          Tank #{t.tankNumber} — {t.name} ({t.capacityLitres.toLocaleString()} L)
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-3">
                  <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                  <button
                    type="submit"
                    disabled={modalSubmitting || isNoPositionsAvailable || matchingTanks.length === 0}
                    className="px-4 py-2 bg-orange-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-md shadow-orange-500/20"
                  >
                    {modalSubmitting ? 'Saving...' : 'Configure Nozzle'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Add Shift Template Modal */}
      {modalType === 'addShift' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-[#17365D] mb-2">Create Shift Template</h2>
            {modalError && <div className="p-3 mb-3 bg-rose-500/10 text-rose-700 text-xs rounded-xl">{modalError}</div>}
            <form onSubmit={handleAddShift} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Shift Code</label>
                  <input
                    type="text"
                    value={shiftCode}
                    onChange={(e) => setShiftCode(e.target.value.toUpperCase())}
                    placeholder="e.g. SHIFT_1"
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Sequence</label>
                  <input
                    type="number"
                    value={shiftSeq}
                    onChange={(e) => setShiftSeq(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#475569] mb-1">Name</label>
                <input
                  type="text"
                  value={shiftName}
                  onChange={(e) => setShiftName(e.target.value)}
                  placeholder="e.g. Morning Shift"
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Start Time (24h)</label>
                  <input
                    type="text"
                    value={shiftStart}
                    onChange={(e) => setShiftStart(e.target.value)}
                    placeholder="06:00"
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">End Time (24h)</label>
                  <input
                    type="text"
                    value={shiftEnd}
                    onChange={(e) => setShiftEnd(e.target.value)}
                    placeholder="14:00"
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setModalType(null)} className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]">Cancel</button>
                <button type="submit" disabled={modalSubmitting} className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold">
                  {modalSubmitting ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Global Shift Template Modal */}
      {modalType === 'editShift' && editingShift && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#17365D]">Edit Shift Template ({editingShift.code})</h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Update central shift timing, sequence, and operational status
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="p-1 rounded-lg text-[#64748B] hover:text-[#17365D] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-700 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleEditShift} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Shift Code (Immutable)</label>
                  <div className="w-full bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs font-bold font-mono text-[#B8530D]">
                    {editingShift.code}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Sequence</label>
                  <input
                    type="number"
                    value={editShiftSeq}
                    onChange={(e) => setEditShiftSeq(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">Shift Name</label>
                <input
                  type="text"
                  value={editShiftName}
                  onChange={(e) => setEditShiftName(e.target.value)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Start Time (24h)</label>
                  <input
                    type="text"
                    value={editShiftStart}
                    onChange={(e) => setEditShiftStart(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">End Time (24h)</label>
                  <input
                    type="text"
                    value={editShiftEnd}
                    onChange={(e) => setEditShiftEnd(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">Operational Status</label>
                <select
                  value={editShiftStatus}
                  onChange={(e) => setEditShiftStatus(e.target.value as any)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>

              <div className="p-2.5 bg-[#F8FAFC]/60 border border-[#E2E8F0] rounded-xl text-[11px] text-[#64748B]">
                ℹ️ Notice: Inactivating a shift template prevents it from being used for new operational shifts or roster schedules, while all historical shifts remain completely intact.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalType(null)}
                  className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSubmitting}
                  className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold"
                >
                  {modalSubmitting ? 'Saving...' : 'Update Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Tank Modal */}
      {modalType === 'editTank' && editingTank && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
          <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#17365D]">Edit Tank #{editingTank.tankNumber}</h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Update tank specifications and operational lifecycle status
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="p-1 rounded-lg text-[#64748B] hover:text-[#17365D] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-700 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleEditTank} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#64748B] mb-1">Tank Number (Read Only)</label>
                  <div className="w-full bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs font-bold font-mono text-[#B8530D]">
                    Tank #{editingTank.tankNumber}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#475569] mb-1">Fuel Grade</label>
                  <select
                    value={editTankProductId}
                    onChange={(e) => setEditTankProductId(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                  >
                    {outletProducts.map(op => (
                      <option key={op.productId} value={op.productId}>
                        {op.product?.code || op.productId}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">Tank Name</label>
                <input
                  type="text"
                  value={editTankName}
                  onChange={(e) => setEditTankName(e.target.value)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-[#64748B] mb-1">Total Cap (L)</label>
                  <input
                    type="number"
                    value={editTankCapacity}
                    onChange={(e) => setEditTankCapacity(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-2 py-1.5 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#64748B] mb-1">Safe Fill (L)</label>
                  <input
                    type="number"
                    value={editTankSafeFill}
                    onChange={(e) => setEditTankSafeFill(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-2 py-1.5 text-xs text-[#17365D]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#64748B] mb-1">Min Level (L)</label>
                  <input
                    type="number"
                    value={editTankMinOperating}
                    onChange={(e) => setEditTankMinOperating(Number(e.target.value))}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-2 py-1.5 text-xs text-[#17365D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#475569] mb-1">Set Tank Status</label>
                <p className="text-[11px] text-slate-600 mb-2">Current: <strong>{editingTank.status}</strong>. ACTIVE in the selector is a requested change, not the current tank status.</p>
                <select
                  value={editTankStatus}
                  onChange={(e) => setEditTankStatus(e.target.value as any)}
                  className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D]"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="DECOMMISSIONED">DECOMMISSIONED</option>
                </select>
              </div>

              {editTankProductId !== editingTank.productId && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
                  Changing fuel grade can be rejected when nozzles or historical fuel records are linked.
                </div>
              )}

              {editingTank.id.startsWith('tank-pgt-') && editingTank.status !== 'ACTIVE' && editTankStatus === 'ACTIVE' && (
                <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-[#17365D]" data-testid="simple-activate-tank">
                  <div className="font-bold">Ready to use Tank #{editingTank.tankNumber}?</div>
                  <p>The complete supplied 10/20 KL chart is reused without another approval or upload.</p>
                  <p className="text-amber-900">Check the fuel grade, Safe Fill and Min Level above. Clicking Use Tank applies these values.</p>
                  
                  <button type="button" onClick={() => { void openCalibrationModal(editingTank); }} className="text-blue-800 underline font-semibold">
                    View this tank's linked calibration chart
                  </button>
                </section>
              )}
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalType(null)}
                  className="px-4 py-2 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSubmitting}
                  className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold"
                >
                  {modalSubmitting ? 'Saving...' : editingTank.id.startsWith('tank-pgt-') && editingTank.status !== 'ACTIVE' && editTankStatus === 'ACTIVE' ? 'Use Tank' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Nozzle Mapping Modal */}
      {modalType === 'editNozzle' && editingNozzle && (() => {
        const activeLiquidOps = getActiveLiquidOutletProducts(outletProducts);
        const matchingTanks = filterTanksForEditNozzle(tanks, editNozzleProductId);
        const isMismatched = !matchingTanks.some(t => t.id === editNozzleTankId);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setModalType(null)} />
            <div className="iocl-scroll-panel relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-[#17365D]">Edit Nozzle Mapping</h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Correct retail outlet infrastructure configuration for future operational shifts
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalType(null)}
                  className="p-1 rounded-lg text-[#64748B] hover:text-[#17365D] hover:bg-[#F1F5F9]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {modalError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-700 text-xs rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <form onSubmit={handleEditNozzle} className="space-y-4">
                {/* 1. Dispensing Unit (Immutable) */}
                <div>
                  <label className="block text-xs font-semibold text-[#64748B] mb-1">
                    Dispensing Unit (DU / MPD)
                  </label>
                  <div className="w-full bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs font-mono font-bold text-[#334155]">
                    MPD #{editingNozzle.dispenserNumber} ({editingNozzle.dispenserName || `DU #${editingNozzle.dispenserNumber}`})
                  </div>
                  <span className="text-[10px] text-[#64748B] mt-1 block">Dispenser unit assignment is immutable in this phase</span>
                </div>

                {/* 2. Nozzle Position (Immutable) */}
                <div>
                  <label className="block text-xs font-semibold text-[#64748B] mb-1">
                    Nozzle Number / Position
                  </label>
                  <div className="w-full bg-[#F1F5F9]/60 border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs font-mono font-bold text-[#B8530D]">
                    Position #{editingNozzle.nozzleNumber}
                  </div>
                </div>

                {/* 3. Fuel Product Dropdown */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    Fuel Product (Active Liquid Grades)
                  </label>
                  <select
                    value={editNozzleProductId}
                    onChange={(e) => handleEditNozzleProductChange(e.target.value)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium focus:outline-none focus:border-orange-500"
                  >
                    {activeLiquidOps.map(op => {
                      const prod = op.product || catalogProducts.find(p => p.id === op.productId);
                      return (
                        <option key={op.productId} value={op.productId}>
                          {prod ? `${prod.code} — ${prod.name}` : op.productId}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* 4. Connected Tank Dropdown */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    Connected Underground Tank (Active)
                  </label>
                  {matchingTanks.length === 0 ? (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-700 text-xs rounded-xl font-medium">
                      No active tanks found for this fuel product grade.
                    </div>
                  ) : (
                    <select
                      value={editNozzleTankId}
                      onChange={(e) => handleEditNozzleTankChange(e.target.value)}
                      className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium focus:outline-none focus:border-orange-500"
                    >
                      {matchingTanks.map(t => (
                        <option key={t.id} value={t.id}>
                          Tank #{t.tankNumber} — {t.name} ({t.capacityLitres.toLocaleString()} L)
                        </option>
                      ))}
                    </select>
                  )}
                  {isMismatched && (
                    <span className="text-[10px] text-amber-700 mt-1 block">
                      ⚠️ Please select a valid tank matching the selected fuel product.
                    </span>
                  )}
                </div>

                {/* 5. Operational Status */}
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">
                    Lifecycle Status
                  </label>
                  <select
                    value={editNozzleStatus}
                    onChange={(e) => setEditNozzleStatus(e.target.value as any)}
                    className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-medium focus:outline-none focus:border-orange-500"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                    <option value="MAINTENANCE">MAINTENANCE</option>
                    <option value="DECOMMISSIONED">DECOMMISSIONED</option>
                  </select>
                </div>

                {/* Notice regarding historical safety */}
                <div className="p-2.5 bg-[#F8FAFC]/60 border border-[#E2E8F0] rounded-xl text-[11px] text-[#64748B]">
                  ℹ️ Changes to this nozzle mapping take effect immediately for future shifts. Historical shift snapshots and closed meter readings remain safely unchanged.
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalType(null)}
                    className="px-4 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] rounded-xl text-xs text-[#475569] font-semibold transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalSubmitting || matchingTanks.length === 0 || isMismatched}
                    className="px-4 py-2 bg-[#17365D] hover:bg-[#0f2744] disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-xs font-semibold transition-colors"
                  >
                    {modalSubmitting ? 'Saving...' : 'Save Mapping'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Tank Calibration Chart Modal */}
      {modalType === 'tankCalibration' && calibratingTank && (() => {
        const modalPhase = getCalibrationModalPhase(calibratingTank.id, loadingCalibrationTankId, loadedCalibrationTankId);
        const modalReady = modalPhase === 'ready';
        const calPoints = modalReady ? calModalPoints : [];
        const calStatus = modalReady
          ? getTankCalibrationStatus(calPoints.length, calSelectedChart?.status)
          : getTankCardCalibrationStatus(undefined, modalPhase === 'loading', canReadTankCalibration);
        const linkedSuppliedReady = Boolean(
          modalReady && calSelectedChart?.status === 'DRAFT' &&
          calSelectedChart.sourceTemplateId &&
          calGlobalSource &&
          isOperatorSuppliedReference(calGlobalSource, calGlobalSource.points || []) &&
          reviewReusableGlobalChart(calSelectedChart, calPoints, calGlobalSource, calibratingTank.capacityLitres).ready
        );
        const lastRecordedPoint = calPoints.reduce<TankCalibrationPoint | null>((last, point) =>
          !last || point.dipMillimetresMilliunits > last.dipMillimetresMilliunits ? point : last, null);
        const isLoadingPoints = loadingCalibrationTankId === calibratingTank.id;
        const isChartLocked = Boolean(calSelectedChart?.isReferenced);
        const maxDipNum = calMaxDipMmInput.trim() ? Number(calMaxDipMmInput) : undefined;
        const diaNum = calDiameterMmInput.trim() ? Number(calDiameterMmInput) : undefined;

        const currentChartDiagnostics = analyzeCalibrationChartDiagnostics(calPoints, {
          tankCapacityLitres: calibratingTank.capacityLitres,
          safeFillCapacityLitres: calibratingTank.safeFillCapacityLitres,
        });

        const csvPreview = calBulkText.trim()
          ? buildCalibrationImportPreview(calBulkText, {
              tankCapacityLitres: calibratingTank.capacityLitres,
              safeFillCapacityLitres: calibratingTank.safeFillCapacityLitres,
              allowOverCapacity: calAllowOverCapacity,
              maxDipMm: Number.isFinite(maxDipNum) ? maxDipNum : undefined,
              tankDiameterMm: Number.isFinite(diaNum) ? diaNum : undefined,
            })
          : null;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => setModalType(null)}
            />
            <div className="iocl-scroll-panel relative z-10 w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-2xl space-y-5">
              {/* Header */}
              <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-[#17365D]">
                      {modalReady && calSelectedChart?.sourceTemplateId ? 'Linked Global Calibration' : 'Tank Calibration Chart'}
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 font-mono ${linkedSuppliedReady?'bg-emerald-50 text-emerald-800 border-emerald-300':calStatus.badgeClass}`}
                    >
                      {modalPhase === 'loading' ? (
                        <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                      ) : (calStatus.isConfigured || linkedSuppliedReady) ? (
                        <CheckCircle className="w-3 h-3 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                      )}
                      <span>Calibration: {linkedSuppliedReady?'READY TO USE':calStatus.badgeLabel}</span>
                    </span>
                    {modalReady && calSelectedChart && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 font-mono ${
                          linkedSuppliedReady || calSelectedChart.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-800 border-emerald-500/30'
                            : calSelectedChart.status === 'APPROVED'
                              ? 'bg-cyan-500/10 text-cyan-800 border-cyan-500/30'
                              : calSelectedChart.status === 'DRAFT'
                                ? 'bg-amber-500/10 text-amber-800 border-amber-500/30'
                                : 'bg-[#F1F5F9] text-[#64748B] border-[#D7E0EA]'
                        }`}
                      >
                        Rev #{calSelectedChart.revisionNumber} • {linkedSuppliedReady?'READY TO USE':calSelectedChart.status}
                      </span>
                    )}
                    {modalReady && calSelectedChart && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 font-mono ${
                          isChartLocked
                            ? 'bg-rose-500/10 text-rose-800 border-rose-500/30'
                            : 'bg-[#F1F5F9] text-[#475569] border-[#D7E0EA]'
                        }`}
                      >
                        {isChartLocked ? (
                          <>
                            <Lock className="w-3 h-3 shrink-0 text-rose-700" />
                            <span>Locked (Historical Readings)</span>
                          </>
                        ) : (
                          <span>Editable Revision</span>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono">
                    <div>
                      <span className="text-[#64748B] block text-[10px]">TANK</span>
                      <span className="text-[#B8530D] font-bold">
                        Tank #{calibratingTank.tankNumber} — {calibratingTank.productCode || calibratingTank.productName}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block text-[10px]">NOMINAL CAPACITY</span>
                      <span className="text-[#17365D] font-bold">
                        {calibratingTank.capacityLitres.toLocaleString()} L
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block text-[10px]">SAFE FILL LIMIT</span>
                      <span className="text-[#475569]">
                        {calibratingTank.safeFillCapacityLitres.toLocaleString()} L
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block text-[10px]">UNITS</span>
                      <span className="text-[#475569]">
                        Dip: mm • Vol: Litres (L)
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalType(null)}
                  className="p-1.5 rounded-lg text-[#64748B] hover:text-[#17365D] hover:bg-[#F1F5F9]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!modalReady ? (
                <section className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-700" role="status" data-testid="linked-calibration-loading-state">
                  {modalPhase === 'loading' ? (
                    <div className="flex items-center gap-3"><RefreshCw className="h-5 w-5 animate-spin text-[#17365D]" /> Checking saved calibration and chart status…</div>
                  ) : (
                    <div className="space-y-3">
                      <p>{modalError || 'Unable to verify calibration. Please retry.'}</p>
                      <button type="button" className="rounded-lg bg-[#17365D] px-3 py-2 text-xs font-semibold text-white" onClick={()=>{setModalError(null);void refreshTankCalibration(calibratingTank.id);}}>Retry calibration check</button>
                    </div>
                  )}
                </section>
              ) : (<>
              {(calibratingTank.capacityLitres===10000||calibratingTank.capacityLitres===20000) && canReadTankCalibration && (
                <section data-testid="existing-tank-pdf-remap"
                  className="rounded-xl border border-[#B8D5C7] bg-[#F4FAF7] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#17365D]">Use supplied {calibratingTank.capacityLitres/1000} KL PDF calibration</p>
                      <p className="text-xs text-slate-600">Creates a new active chart revision for this tank. Older readings and reports remain unchanged.</p>
                    </div>
                    <button type="button" onClick={()=>{void loadPdfRemapPreview(calibratingTank.id);}}
                      disabled={pdfRemapLoading||modalSubmitting}
                      className="rounded-lg border border-[#B8D5C7] bg-white px-3 py-2 text-xs font-semibold text-[#17365D] disabled:opacity-50">
                      {pdfRemapLoading?'Checking…':'Refresh'}
                    </button>
                  </div>
                  {pdfRemapLoading&&!pdfRemapPreview&&<p className="text-xs text-[#475569]">Checking saved chart and open shift…</p>}
                  {pdfRemapPreview&&<>
                    <div className="flex flex-wrap gap-3 text-xs text-[#334155]">
                      <span>{pdfRemapPreview.sourceReadings} saved source readings</span>
                      {pdfRemapPreview.sourceMaxVolumeLitres !== null && <span>Chart maximum: {formatCalibrationDisplay(pdfRemapPreview.sourceMaxVolumeLitres)} L</span>}
                      <span>Current: Rev #{pdfRemapPreview.previousActiveRevisionNumber??'—'}</span>
                      <span>Safe-fill: {pdfRemapPreview.safeFillCapacityLitres.toLocaleString('en-IN')} L (unchanged)</span>
                    </div>
                    {pdfRemapPreview.alreadyApplied&&
                      <p className="text-sm font-semibold text-emerald-800" role="status">
                        This PDF calibration is already active for Tank #{calibratingTank.tankNumber}. No duplicate revision needed.
                      </p>}
                    {!pdfRemapPreview.ready&&
                      <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                        {pdfRemapPreview.message||'PDF source not ready.'}
                      </p>}
                    {pdfRemapPreview.code==='PDF_SOURCE_NOT_INSTALLED'&&canApproveCalibrationChart&&
                      <button type="button" onClick={()=>{
                        setInitialGlobalChartCode('');
                        setModalType(null);setActiveTab('globalCalibration');
                      }} className="rounded-lg border border-blue-300 bg-white px-3 py-2 text-xs font-semibold text-[#17365D]">
                        Open Tank Calibration to install the PDF charts
                      </button>}
                    {pdfRemapPreview.ready&&!pdfRemapPreview.alreadyApplied&&canApproveCalibrationChart&&
                      <button type="button" data-testid="apply-pdf-calibration-existing-tank"
                        onClick={()=>{void usePdfCalibrationForTank();}} disabled={modalSubmitting||pdfRemapLoading}
                        className="rounded-lg bg-[#17365D] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                        {modalSubmitting?'Applying PDF chart…':'Use PDF chart for Tank #'+calibratingTank.tankNumber}
                      </button>}
                  </>}
                  {pdfRemapNotice&&<p className="text-sm font-semibold text-emerald-800" role="status">{pdfRemapNotice}</p>}
                </section>
              )}
              {isConfirmedFiftyKlTarget(selectedOutlet?.roCode || '',calibratingTank) && !calActiveChart && !calSelectedChart && (
                <ConfirmedFiftyKlCalibration key={calibratingTank.id} tank={calibratingTank} canAssign={canApproveCalibrationChart}
                  onChanged={async chartId=>{
                    clearApiCache();
                    await refreshTankCalibration(calibratingTank.id,chartId);
                    notifyCalibrationChanged(calibratingTank.id);
                  }}/>
              )}
              {calibratingTank.capacityLitres === 50000 && !calActiveChart && (!isConfirmedFiftyKlTarget(selectedOutlet?.roCode || '',calibratingTank) || !!calSelectedChart) && (!calSelectedChart?.sourceTemplateId || calSelectedChart.sourceTemplateId === 'gtct-std-50kl') && (
                <ExistingFiftyKlCalibration key={calibratingTank.id} tank={calibratingTank}
                  chart={calSelectedChart} points={calPoints} canAssign={canApproveCalibrationChart}
                  onChanged={async (chartId) => {
                    clearApiCache();
                    await refreshTankCalibration(calibratingTank.id, chartId);
                    notifyCalibrationChanged(calibratingTank.id);
                  }}/>
              )}
              {calSelectedChart?.sourceTemplateId && (
                <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 space-y-4" data-testid="global-calibration-linked-summary">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 text-[#17365D] font-semibold">
                      <CheckCircle className="h-5 w-5 text-green-700"/>
                      Global chart already attached — no repeat upload needed
                    </div>
                    <span className="rounded-full bg-white border border-blue-200 px-3 py-1 text-xs text-slate-700">
                      {calPoints.length} stored readings
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">
                    Tank #{calibratingTank.tankNumber} automatically uses your selected
                    {calibratingTank.capacityLitres / 1000} KL global reference.
                    Its dip-to-litre values are already saved. You do not need to re-upload its readings. The saved supplied chart can be reused without a second approval when copied readings match.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div><p className="text-slate-500">Source global chart</p>
                      <p className="font-semibold text-[#17365D]">{calGlobalSource?.name ?? calSelectedChart.sourceFileName ?? 'Saved global chart'}</p></div>
                    <div><p className="text-slate-500">Linked chart source</p>
                      <p className={'font-semibold ' + (calGlobalSource?.status === 'APPROVED' || calGlobalSource?.status === 'ACTIVE' ? 'text-green-800':'text-amber-800')}>
                        {calGlobalSource?(isOperatorSuppliedReference(calGlobalSource,calGlobalSource.points||[])?'Operator-provided · Ready':isOperatorSuppliedSourceMetadata(calGlobalSource)?'Supplied source · Reconcile readings':calGlobalSource.status):'Checking source…'}</p></div>
                    <div><p className="text-slate-500">Highest stored dip / volume</p>
                      <p className="font-semibold text-[#17365D]">{lastRecordedPoint
                        ? `${formatCalibrationDisplay(lastRecordedPoint.dipMillimetresMilliunits / 1000)} mm / ${formatCalibrationDisplay(lastRecordedPoint.volumeMilliunits / 1000)} L`
                        : 'Not available'}</p></div>
                  </div>
                  {calGlobalSource?.status === 'DRAFT'&&!isOperatorSuppliedReference(calGlobalSource,calGlobalSource.points||[]) && (
                    <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                      {isOperatorSuppliedSourceMetadata(calGlobalSource)
                        ? 'The digital chart does not match the supplied PDF checkpoints. Correct its numerical readings in Tank Calibration; no additional approval is needed.'
                        : 'The linked chart is not ready for operational use. Review its numerical source in Tank Calibration.'}
                    </p>
                  )}
                  <p className="text-xs text-slate-600">
                    Tank status: <strong>{calibratingTank.status}</strong>. Physical safe-fill/operating limits are separate from the calibration reference.
                  </p>
                  {calPoints.length > 0 && (
                    <details className="rounded-lg border border-blue-200 bg-white p-3" data-testid="linked-global-readings">
                      <summary className="cursor-pointer text-sm font-semibold text-[#17365D]">View saved calibration readings ({calPoints.length})</summary>
                      <div className="mt-3 max-h-60 overflow-auto">
                        <table className="w-full text-left text-xs font-mono">
                          <thead><tr><th className="p-2">Dip (mm)</th><th className="p-2">Volume (L)</th></tr></thead>
                          <tbody>{calPoints.map(point=>(
                            <tr key={point.id} className="border-t border-slate-100">
                              <td className="p-2">{formatCalibrationDisplay(point.dipMillimetresMilliunits / 1000)}</td>
                              <td className="p-2">{formatCalibrationDisplay(point.volumeMilliunits / 1000)}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    </details>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => {
                      setInitialGlobalChartCode(calGlobalSource?.code || '');
                      setModalType(null);
                      setActiveTab('globalCalibration');
                    }} className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-bold text-white">
                      Manage global calibration once
                    </button>
                    <p className="text-xs text-slate-600">Manage chart readings in Tank Calibration.</p>
                  </div>
                </section>
              )}
              {!linkedSuppliedReady && !calStatus.isConfigured && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 text-amber-800 text-xs rounded-xl font-mono flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {calStatus.warningText ||
                      'At least 2 calibration points are required before Daily Operations allows tank dip entry.'}
                  </span>
                </div>
              )}

              {modalError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-700 text-xs rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              {!calSelectedChart?.sourceTemplateId && (
                <section className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-4 space-y-3" data-testid="custom-calibration-summary">
                  {calPoints.length > 0 && (
                    <p className="text-sm text-slate-700">
                      {calPoints.length} stored readings{lastRecordedPoint ? ` · Highest dip / volume: ${formatCalibrationDisplay(lastRecordedPoint.dipMillimetresMilliunits / 1000)} mm / ${formatCalibrationDisplay(lastRecordedPoint.volumeMilliunits / 1000)} L` : ''}
                    </p>
                  )}
                  {(calibratingTank.capacityLitres!==10000 && calibratingTank.capacityLitres!==20000 && calibratingTank.capacityLitres!==50000) && (
                    <p className="text-xs text-slate-600">Use a tank-specific, verified calibration chart.</p>
                  )}
                  <button type="button" data-testid="toggle-advanced-calibration"
                    aria-expanded={calShowAdvanced} aria-controls="advanced-calibration-tools"
                    disabled={modalSubmitting}
                    onClick={()=>setCalShowAdvanced(v=>!v)}
                    className="flex w-full items-center justify-between gap-2 text-left text-sm font-semibold text-[#17365D] disabled:opacity-50">
                    Advanced Calibration Settings <span aria-hidden="true">{calShowAdvanced ? '−' : '+'}</span>
                  </button>
                  <p className="text-xs text-slate-600">Custom chart import, revision controls, readings and verification. Use only the correct physical tank reference.</p>
                </section>
              )}
              {!calSelectedChart?.sourceTemplateId && calShowAdvanced && (
              <div id="advanced-calibration-tools" data-testid="advanced-calibration-tools" className="space-y-4">
              {/* Revision Selector & Lifecycle Controls */}
              {calCharts.length > 0 && (
                <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-[11px] font-mono text-[#64748B] uppercase font-bold">
                        Chart Revision:
                      </label>
                      <select
                        value={calSelectedChart?.id || ''}
                        onChange={e => handleSelectCalibrationChartRevision(e.target.value)}
                        className="bg-white border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono focus:outline-none focus:border-orange-500"
                      >
                        {calCharts.map(ch => (
                          <option key={ch.id} value={ch.id}>
                            Rev #{ch.revisionNumber} — {ch.status} ({ch.pointsCount ?? 0} pts)
                            {ch.isReferenced ? ' [Referenced]' : ''}
                            {ch.sourceFileName ? ` • ${ch.sourceFileName}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {canWriteTankCalibration && calSelectedChart && (
                      <div className="flex flex-wrap items-center gap-2">
                        {canApproveCalibrationChart && calSelectedChart.status === 'DRAFT' && (
                          <button
                            type="button"
                            disabled={modalSubmitting || calPoints.length < 2}
                            onClick={() => handleUpdateCalibrationChartStatus(calSelectedChart.id, 'APPROVED')}
                            className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 text-cyan-800 border border-cyan-500/30 text-[11px] font-mono font-semibold"
                          >
                            Approve Revision
                          </button>
                        )}
                        {canApproveCalibrationChart && calSelectedChart.status === 'APPROVED' && (
                          <button
                            type="button"
                            disabled={modalSubmitting || calPoints.length < 2 || !confirmChartActivation}
                            onClick={() => handleUpdateCalibrationChartStatus(calSelectedChart.id, 'ACTIVE')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-50 text-emerald-800 border border-emerald-500/30 text-[11px] font-mono font-bold"
                          >
                            Activate Revision #{calSelectedChart.revisionNumber}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={modalSubmitting}
                          onClick={handleForkCalibrationRevision}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] disabled:opacity-50 text-[#334155] border border-[#D7E0EA] text-[11px] font-mono font-semibold"
                        >
                          <GitBranch className="w-3 h-3 text-[#B8530D]" />
                          <span>Fork New Draft Revision</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {calSelectedChart?.status === 'DRAFT' && (
                    <p className="text-xs text-amber-100">Step 1: Review the source and physical tank, then approve this DRAFT revision. It is not active for Daily Operations.</p>
                  )}
                  {canApproveCalibrationChart && calSelectedChart?.status === 'APPROVED' && (
                    <label className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-50 p-3 text-xs text-amber-900">
                      <input type="checkbox" checked={confirmChartActivation} onChange={e => setConfirmChartActivation(e.target.checked)}
                        data-testid="confirm-tank-chart-activation" className="mt-0.5"/>
                      I confirm the approved chart matches the physical tank and understand activation changes stock dip-to-volume conversion. Tank operational status is separate.
                    </label>
                  )}
                  {calSelectedChart?.status === 'ACTIVE' && (
                    <p className="text-xs text-emerald-100">Calibration ACTIVE. Tank operational status is managed separately under Edit Tank.</p>
                  )}
                  {/* Selected Revision Metadata */}
                  {modalReady && calSelectedChart && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-[#E2E8F0]/80 text-[11px] font-mono">
                      <div>
                        <span className="text-[#64748B] block text-[10px]">DIMENSIONS (D × L)</span>
                        <span className="text-[#334155]">
                          {calSelectedChart.tankDiameterMmStr
                            ? `${formatCalibrationDisplay(calSelectedChart.tankDiameterMmStr)} mm`
                            : '—'}{' '}
                          ×{' '}
                          {calSelectedChart.tankLengthMmStr
                            ? `${formatCalibrationDisplay(calSelectedChart.tankLengthMmStr)} mm`
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block text-[10px]">LAST RECORDED DIP / VOLUME</span>
                        <span className="text-[#334155]">{lastRecordedPoint
                          ? `${formatCalibrationDisplay(lastRecordedPoint.dipMillimetresMilliunits / 1000)} mm / ${formatCalibrationDisplay(lastRecordedPoint.volumeMilliunits / 1000)} L`
                          : 'No recorded readings'}</span>
</div>
                      <div>
                        <span className="text-[#64748B] block text-[10px]">CHART NOMINAL CAPACITY</span>
                        <span className="text-[#334155]">{calSelectedChart.chartCapacityLitreStr
                          ? `${formatCalibrationDisplay(calSelectedChart.chartCapacityLitreStr)} L`
                          : `${calibratingTank.capacityLitres.toLocaleString()} L`}</span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block text-[10px]">CURVE / STEP</span>
                        <span className="text-[#334155]">
                          {currentChartDiagnostics.isNonLinear ? 'Non-Linear' : 'Linear'}
                          {currentChartDiagnostics.dominantStepMm
                            ? ` (${formatCalibrationDisplay(currentChartDiagnostics.dominantStepMm)} mm)`
                            : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block text-[10px]">SOURCE / CERT</span>
                        <span className="text-[#334155] truncate block" title={calSelectedChart.sourceFileName || calSelectedChart.referenceDocument || ''}>
                          {calSelectedChart.sourceFileName || calSelectedChart.referenceDocument || 'Manual / Seed'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748B] block text-[10px]">EFFECTIVE FROM</span>
                        <span className="text-[#334155]">
                          {calSelectedChart.effectiveFrom
                            ? calSelectedChart.effectiveFrom.slice(0, 10)
                            : 'Immediate'}
                        </span>
                      </div>
                    </div>
                  )}

                  {isChartLocked && (
                    <div className="p-2.5 bg-amber-500/10 border border-amber-500/25 rounded-lg text-[11px] text-amber-200 font-mono flex items-center justify-between gap-2">
                      <span>
                        🔒 Revision #{calSelectedChart?.revisionNumber} is referenced by historical tank stock readings and is immutable. To modify calibration points, fork a new draft revision or use Bulk Import (which automatically creates a new revision).
                      </span>
                    </div>
                  )}
                </div>
              )}

              {currentChartDiagnostics.missingStepWarnings.length > 0 && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 text-amber-800 text-xs rounded-xl font-mono space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      Step Interval Diagnostics ({currentChartDiagnostics.missingStepWarnings.length} gap notice{currentChartDiagnostics.missingStepWarnings.length > 1 ? 's' : ''})
                    </span>
                  </div>
                  <ul className="list-disc list-inside text-[11px] text-amber-200/90 space-y-0.5">
                    {currentChartDiagnostics.missingStepWarnings.slice(0, 3).map((w, idx) => (
                      <li key={idx}>{w.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Calibration Points Table & Action Toolbar */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569] font-mono">
                    Calibration Points ({calPoints.length})
                    {calSelectedChart ? ` — Rev #${calSelectedChart.revisionNumber}` : ''}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCalShowDryRun(prev => !prev);
                        setModalError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-cyan-400 border border-[#D7E0EA] text-[11px] font-mono font-semibold transition-colors"
                    >
                      <FlaskConical className="w-3 h-3" />
                      <span>{calShowDryRun ? 'Hide Dry-Run Verifier' : 'Dry-Run vs Printed Chart'}</span>
                    </button>
                    {canWriteTankCalibration && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setCalShowBulkImport(prev => !prev);
                            setModalError(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#B8530D] border border-[#D7E0EA] text-[11px] font-mono font-semibold transition-colors"
                        >
                          <Upload className="w-3 h-3" />
                          <span>{calShowBulkImport ? 'Hide CSV / Bulk Import' : 'CSV / Bulk Import Chart'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl max-h-60">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-[#F1F5F9]/80 text-[#64748B] uppercase text-[10px] border-b border-[#E2E8F0] sticky top-0">
                      <tr>
                        <th className="py-2.5 px-4">Dip (mm)</th>
                        <th className="py-2.5 px-4">Volume (L)</th>
                        {canWriteTankCalibration && !isChartLocked && (
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9EEF5]">
                      {isLoadingPoints ? (
                        <tr>
                          <td
                            colSpan={canWriteTankCalibration && !isChartLocked ? 3 : 2}
                            className="py-6 text-center text-[#64748B]"
                          >
                            Loading calibration chart...
                          </td>
                        </tr>
                      ) : calPoints.length === 0 ? (
                        <tr>
                          <td
                            colSpan={canWriteTankCalibration && !isChartLocked ? 3 : 2}
                            className="py-6 text-center text-[#64748B]"
                          >
                            No calibration points configured for this tank yet.
                          </td>
                        </tr>
                      ) : (
                        calPoints.map(pt => (
                          <tr key={pt.id} className="hover:bg-[#F1F5F9]/40">
                            <td className="py-2 px-4 font-bold text-[#B8530D]">
                              {formatCalibrationDisplay(pt.dipMmStr ?? pt.dipMillimetresMilliunits / 1000)}
                            </td>
                            <td className="py-2 px-4 text-[#17365D]">
                              {formatCalibrationDisplay(pt.volumeLitreStr ?? pt.volumeMilliunits / 1000)}
                            </td>
                            {canWriteTankCalibration && !isChartLocked && (
                              <td className="py-2 px-4 text-right space-x-2">
                                <button
                                  type="button"
                                  disabled={modalSubmitting}
                                  onClick={() => startEditCalibrationPoint(pt)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] text-[11px]"
                                >
                                  <Edit2 className="w-3 h-3 text-[#B8530D]" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={modalSubmitting}
                                  onClick={() => handleDeleteCalibrationPoint(pt)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 border border-rose-500/20 text-[11px]"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Dry-Run Comparison Against Original Printed IOCL Chart */}
              {calShowDryRun && (
                <div className="bg-[#F8FAFC] border border-cyan-500/30 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-cyan-800 font-mono uppercase flex items-center gap-1.5">
                        <FlaskConical className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Dry-Run Comparison vs Printed IOCL Chart</span>
                      </h4>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        Paste or upload reference checkpoints (<code className="text-cyan-800">dip_mm, printed_volume_litres</code>) from the scanned IOCL chart to verify exact and interpolated volume conversions before or after activation.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleLoadSampleDryRunCheckpoints}
                        className="px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-cyan-800 border border-[#D7E0EA] text-[11px] font-mono font-semibold"
                      >
                        Load Sample Checkpoints
                      </button>
                      <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] text-[11px] font-mono font-semibold">
                        <Upload className="w-3 h-3 text-cyan-400" />
                        <span>Upload Checkpoints CSV</span>
                        <input
                          type="file"
                          accept=".csv,.txt,.tsv"
                          onChange={handleDryRunCsvUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <form onSubmit={handleRunDryRunComparison} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                          Compare Against
                        </label>
                        <select
                          value={calDryRunSource}
                          onChange={e => setCalDryRunSource(e.target.value as 'SAVED_CHART' | 'CSV_PREVIEW')}
                          className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                        >
                          <option value="SAVED_CHART">
                            Selected Saved Revision ({calSelectedChart ? `Rev #${calSelectedChart.revisionNumber}` : 'Active Chart'})
                          </option>
                          <option value="CSV_PREVIEW">
                            Unsaved CSV Import Preview ({csvPreview?.normalizedPoints.length || 0} pts)
                          </option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                          Acceptable Tolerance (L)
                        </label>
                        <input
                          type="number"
                          step="0.001"
                          min="0"
                          value={calDryRunTolerance}
                          onChange={e => setCalDryRunTolerance(e.target.value)}
                          className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={modalSubmitting}
                          className="w-full py-1.5 px-3 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-[#17365D] rounded-lg text-xs font-bold font-mono"
                        >
                          {modalSubmitting ? 'Evaluating...' : 'Run Dry-Run Verification'}
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={4}
                      value={calDryRunText}
                      onChange={e => setCalDryRunText(e.target.value)}
                      placeholder={`dip_mm,printed_volume_litres\n0,0\n250,2500\n500,5000\n1250,12500\n2000,20000`}
                      className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl p-2.5 text-xs text-[#17365D] font-mono focus:outline-none focus:border-cyan-500"
                    />
                  </form>

                  {calDryRunReport && (
                    <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
                        <div className="p-2 bg-white rounded-lg border border-[#E2E8F0]">
                          <span className="text-[#64748B] block text-[10px]">CHECKPOINTS</span>
                          <span className="text-[#17365D] font-bold">{calDryRunReport.checkpointsCount}</span>
                        </div>
                        <div className="p-2 bg-emerald-500/10 rounded-lg border border-emerald-500/20">
                          <span className="text-emerald-700/80 block text-[10px]">PASSED (≤ {formatCalibrationDisplay(calDryRunReport.toleranceLitres)} L)</span>
                          <span className="text-emerald-800 font-bold">{calDryRunReport.passedCount}</span>
                        </div>
                        <div className="p-2 bg-rose-500/10 rounded-lg border border-rose-500/20">
                          <span className="text-rose-700/80 block text-[10px]">EXCEEDED / OUT OF RANGE</span>
                          <span className="text-rose-800 font-bold">{calDryRunReport.failedCount}</span>
                        </div>
                        <div className="p-2 bg-white rounded-lg border border-[#E2E8F0]">
                          <span className="text-[#64748B] block text-[10px]">MAX |DELTA|</span>
                          <span className="text-[#17365D] font-bold">{formatCalibrationDisplay(calDryRunReport.maxAbsDeltaLitres)} L</span>
                        </div>
                        <div className="p-2 bg-white rounded-lg border border-[#E2E8F0]">
                          <span className="text-[#64748B] block text-[10px]">MEAN |DELTA|</span>
                          <span className="text-[#17365D] font-bold">{formatCalibrationDisplay(calDryRunReport.meanAbsDeltaLitres)} L</span>
                        </div>
                      </div>

                      <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-xl max-h-48">
                        <table className="w-full text-left text-[11px] font-mono">
                          <thead className="bg-[#F1F5F9]/80 text-[#64748B] uppercase text-[10px] border-b border-[#E2E8F0] sticky top-0">
                            <tr>
                              <th className="py-2 px-3">Dip (mm)</th>
                              <th className="py-2 px-3">Printed (L)</th>
                              <th className="py-2 px-3">Calculated (L)</th>
                              <th className="py-2 px-3">Mode</th>
                              <th className="py-2 px-3">Delta (L)</th>
                              <th className="py-2 px-3 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E9EEF5]">
                            {calDryRunReport.rows.map((r, idx) => (
                              <tr key={idx} className="hover:bg-[#F1F5F9]/40">
                                <td className="py-1.5 px-3 font-bold text-[#B8530D]">
                                  {formatCalibrationDisplay(r.dipMm)}
                                </td>
                                <td className="py-1.5 px-3 text-[#334155]">
                                  {formatCalibrationDisplay(r.printedVolumeLitres)}
                                </td>
                                <td className="py-1.5 px-3 text-[#17365D] font-semibold">
                                  {r.calculatedVolumeLitres !== null
                                    ? formatCalibrationDisplay(r.calculatedVolumeLitres)
                                    : '—'}
                                </td>
                                <td className="py-1.5 px-3">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                                      r.matchType === 'EXACT_POINT'
                                        ? 'bg-emerald-500/15 text-emerald-800'
                                        : r.matchType === 'INTERPOLATED'
                                          ? 'bg-cyan-500/15 text-cyan-800'
                                          : 'bg-rose-500/15 text-rose-800'
                                    }`}
                                  >
                                    {r.matchType}
                                  </span>
                                </td>
                                <td className="py-1.5 px-3 text-[#334155]">
                                  {r.deltaLitres !== null ? `${Number(r.deltaLitres) > 0 ? '+' : ''}${formatCalibrationDisplay(r.deltaLitres)} L` : r.error}
                                </td>
                                <td className="py-1.5 px-3 text-right">
                                  {r.withinTolerance ? (
                                    <span className="text-emerald-700 font-bold">PASS</span>
                                  ) : (
                                    <span className="text-rose-700 font-bold">FAIL</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Write Controls: Single Point Add/Edit & Bulk Import */}
              {canWriteTankCalibration ? (
                <div className="space-y-4 pt-2 border-t border-[#E2E8F0]">
                  {/* Single Point Add / Edit Form (Disabled if chart is referenced by historical readings) */}
                  {!isChartLocked && (
                    <form onSubmit={handleSaveCalibrationPoint} className="bg-[#F8FAFC]/60 border border-[#E2E8F0] rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-[#17365D] font-mono uppercase">
                          {calEditingPoint
                            ? `Edit Point (${formatCalibrationDisplay(calEditingPoint.dipMmStr)} mm)`
                            : 'Add Calibration Point'}
                        </h4>
                        {calEditingPoint && (
                          <button
                            type="button"
                            onClick={cancelEditCalibrationPoint}
                            className="text-[11px] text-[#64748B] hover:text-[#17365D] font-mono"
                          >
                            Cancel Edit
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        <div>
                          <label className="block text-[11px] text-[#64748B] font-mono mb-1">
                            Dip (mm)
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="0"
                            placeholder="e.g. 500"
                            value={calDipInput}
                            onChange={e => {
                              setCalDipInput(e.target.value);
                              setModalError(null);
                            }}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono focus:outline-none focus:border-orange-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#64748B] font-mono mb-1">
                            Volume (L)
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="0"
                            placeholder="e.g. 5000"
                            value={calVolumeInput}
                            onChange={e => {
                              setCalVolumeInput(e.target.value);
                              setModalError(null);
                            }}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl px-3 py-2 text-xs text-[#17365D] font-mono focus:outline-none focus:border-orange-500"
                          />
                        </div>
                        <div>
                          <button
                            type="submit"
                            disabled={modalSubmitting}
                            className="w-full py-2 px-4 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md shadow-orange-500/20"
                          >
                            {modalSubmitting
                              ? 'Saving...'
                              : calEditingPoint
                                ? 'Update Point'
                                : 'Add Point'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* CSV / Bulk Import Section with Metadata & Pre-Save Preview */}
                  {calShowBulkImport && (
                    <form
                      onSubmit={handleBulkImportCalibration}
                      className="bg-[#F8FAFC]/60 border border-[#E2E8F0] rounded-xl p-4 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold text-[#17365D] font-mono uppercase flex items-center gap-1.5">
                            <FileSpreadsheet className="w-3.5 h-3.5 text-[#B8530D]" />
                            <span>CSV / Bulk Import Calibration Chart</span>
                          </h4>
                          <p className="text-[11px] text-[#64748B] mt-0.5">
                            Paste rows as <code className="text-[#B8530D]">dip_mm,volume_litres</code> (non-linear or linear tables supported) or upload an IOCL calibration CSV file.
                            {isChartLocked && (
                              <span className="text-amber-800 block mt-0.5">
                                ℹ️ Because Rev #{calSelectedChart?.revisionNumber} is referenced by historical readings, importing will automatically create a new revision without overwriting historical data.
                              </span>
                            )}
                          </p>
                        </div>
                        <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F1F5F9] hover:bg-[#E8EEF5] text-[#334155] border border-[#D7E0EA] text-xs font-semibold">
                          <Upload className="w-3.5 h-3.5 text-[#B8530D]" />
                          <span>Upload CSV</span>
                          <input
                            type="file"
                            accept=".csv,.txt,.tsv"
                            onChange={handleCalibrationCsvUpload}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {/* Chart Dimensions & Metadata Inputs */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Tank Diameter (mm)
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="1"
                            placeholder="e.g. 2000"
                            value={calDiameterMmInput}
                            onChange={e => setCalDiameterMmInput(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Tank Length (mm)
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="1"
                            placeholder="e.g. 6600"
                            value={calLengthMmInput}
                            onChange={e => setCalLengthMmInput(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Max Dip Limit (mm)
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="1"
                            placeholder="e.g. 2000"
                            value={calMaxDipMmInput}
                            onChange={e => setCalMaxDipMmInput(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Save Mode
                          </label>
                          <select
                            value={canApproveCalibrationChart ? calSaveMode : 'DRAFT'}
                            onChange={e => setCalSaveMode(e.target.value as 'ACTIVE' | 'DRAFT')}
                            disabled={!canApproveCalibrationChart}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono disabled:opacity-60"
                          >
                            <option value="DRAFT">Save as Draft Revision (DRAFT)</option>
                            {canApproveCalibrationChart && (
                              <option value="ACTIVE">Activate Immediately (ACTIVE)</option>
                            )}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Source File Name
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. iocl_tank1_20kl.csv"
                            value={calSourceFileName}
                            onChange={e => setCalSourceFileName(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Calibration Cert / Ref Doc
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. W&M/IOCL/2026/01"
                            value={calReferenceDocument}
                            onChange={e => setCalReferenceDocument(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Effective From Date
                          </label>
                          <input
                            type="date"
                            value={calEffectiveFrom}
                            onChange={e => setCalEffectiveFrom(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#64748B] font-mono uppercase mb-1">
                            Revision Notes
                          </label>
                          <input
                            type="text"
                            placeholder="Optional notes"
                            value={calNotes}
                            onChange={e => setCalNotes(e.target.value)}
                            className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-lg px-2.5 py-1.5 text-xs text-[#17365D] font-mono"
                          />
                        </div>
                      </div>

                      <textarea
                        rows={6}
                        value={calBulkText}
                        onChange={e => {
                          setCalBulkText(e.target.value);
                          setCalShowPreview(true);
                          setModalError(null);
                        }}
                        placeholder={`dip_mm,volume_litres\n0,0\n500,5000\n1000,10000\n1500,15000\n2000,20000`}
                        className="w-full bg-[#F1F5F9] border border-[#D7E0EA] rounded-xl p-3 text-xs text-[#17365D] font-mono focus:outline-none focus:border-orange-500"
                      />

                      {/* Pre-Save CSV Validation & Preview Panel */}
                      {calShowPreview && csvPreview && (
                        <div className="p-3 bg-white border border-[#E2E8F0] rounded-xl space-y-2.5 font-mono text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold uppercase text-[11px] text-[#475569]">
                              Pre-Save Import Preview & Validation
                            </span>
                            {csvPreview.valid ? (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-800 text-[10px] font-bold">
                                VALID ({csvPreview.diagnostics.pointsCount} POINTS)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-800 text-[10px] font-bold">
                                VALIDATION FAILED
                              </span>
                            )}
                          </div>

                          {!csvPreview.valid && csvPreview.error && (
                            <div className="text-rose-700 text-[11px]">
                              ❌ {csvPreview.error}
                            </div>
                          )}

                          {csvPreview.valid && (
                            <>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                                <div className="p-2 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
                                  <span className="text-[#64748B] block text-[10px]">DIP RANGE</span>
                                  <span className="text-[#B8530D] font-bold">
                                    {formatCalibrationDisplay(csvPreview.diagnostics.minDipMm)} – {formatCalibrationDisplay(csvPreview.diagnostics.maxDipMm)} mm
                                  </span>
                                </div>
                                <div className="p-2 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
                                  <span className="text-[#64748B] block text-[10px]">VOLUME RANGE</span>
                                  <span className="text-[#17365D] font-bold">
                                    {formatCalibrationDisplay(csvPreview.diagnostics.minVolumeLitres)} – {formatCalibrationDisplay(csvPreview.diagnostics.maxVolumeLitres)} L
                                  </span>
                                </div>
                                <div className="p-2 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
                                  <span className="text-[#64748B] block text-[10px]">DOMINANT STEP</span>
                                  <span className="text-[#334155]">
                                    {csvPreview.diagnostics.dominantStepMm
                                      ? `${formatCalibrationDisplay(csvPreview.diagnostics.dominantStepMm)} mm`
                                      : '—'}
                                    {csvPreview.diagnostics.isUniformStep ? ' (Uniform)' : ' (Variable)'}
                                  </span>
                                </div>
                                <div className="p-2 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
                                  <span className="text-[#64748B] block text-[10px]">CURVE GEOMETRY</span>
                                  <span className="text-cyan-800">
                                    {csvPreview.diagnostics.isNonLinear ? 'Non-Linear Table' : 'Linear Table'}
                                  </span>
                                </div>
                              </div>

                              {csvPreview.diagnostics.missingStepWarnings.length > 0 && (
                                <div className="p-2 bg-amber-500/10 border border-amber-500/25 rounded text-[11px] text-amber-200 space-y-0.5">
                                  <div className="font-bold">
                                    ⚠️ Missing Step / Interval Warnings ({csvPreview.diagnostics.missingStepWarnings.length}):
                                  </div>
                                  {csvPreview.diagnostics.missingStepWarnings.slice(0, 3).map((w, idx) => (
                                    <div key={idx}>• {w.message}</div>
                                  ))}
                                </div>
                              )}

                              <div className="max-h-36 overflow-y-auto border border-[#E2E8F0] rounded-lg">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="bg-[#F1F5F9]/80 text-[#64748B] text-[10px] sticky top-0">
                                    <tr>
                                      <th className="py-1.5 px-3">#</th>
                                      <th className="py-1.5 px-3">Dip (mm)</th>
                                      <th className="py-1.5 px-3">Volume (L)</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#E9EEF5]">
                                    {csvPreview.normalizedPoints.slice(0, 10).map((pt, idx) => (
                                      <tr key={idx}>
                                        <td className="py-1 px-3 text-[#64748B]">{idx + 1}</td>
                                        <td className="py-1 px-3 text-[#B8530D]">{formatCalibrationDisplay(pt.dipMillimetres)}</td>
                                        <td className="py-1 px-3 text-[#17365D]">{formatCalibrationDisplay(pt.volumeLitres)}</td>
                                      </tr>
                                    ))}
                                    {csvPreview.normalizedPoints.length > 10 && (
                                      <tr>
                                        <td colSpan={3} className="py-1.5 px-3 text-center text-[#64748B]">
                                          ... +{csvPreview.normalizedPoints.length - 10} more rows (final row: {formatCalibrationDisplay(csvPreview.normalizedPoints[csvPreview.normalizedPoints.length - 1].dipMillimetres)} mm → {formatCalibrationDisplay(csvPreview.normalizedPoints[csvPreview.normalizedPoints.length - 1].volumeLitres)} L)
                                        </td>
                                      </tr>
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 text-[11px] text-[#64748B] font-mono">
                          <input
                            type="checkbox"
                            checked={calAllowOverCapacity}
                            onChange={e => setCalAllowOverCapacity(e.target.checked)}
                            className="rounded border-[#D7E0EA] bg-[#F1F5F9] text-orange-500"
                          />
                          <span>Allow volume above nominal tank capacity ({calibratingTank.capacityLitres.toLocaleString()} L)</span>
                        </label>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCalShowPreview(prev => !prev)}
                            className="px-3 py-1.5 bg-[#F1F5F9] hover:bg-[#E8EEF5] rounded-xl text-xs text-cyan-800 font-mono font-semibold"
                          >
                            {calShowPreview ? 'Hide Preview' : 'Preview CSV'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCalShowBulkImport(false);
                              setModalError(null);
                            }}
                            className="px-3 py-1.5 bg-[#F1F5F9] rounded-xl text-xs text-[#475569]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={modalSubmitting}
                            className="px-4 py-1.5 bg-[#17365D] hover:bg-[#0f2744] disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors"
                          >
                            {modalSubmitting
                              ? 'Importing...'
                              : isChartLocked
                                ? `Save as New ${calSaveMode} Revision`
                                : calSaveMode === 'DRAFT'
                                  ? 'Save as Draft Revision'
                                  : 'Save & Activate Chart'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <div className="p-3 bg-[#F8FAFC]/60 border border-[#E2E8F0] rounded-xl text-xs text-[#64748B] font-mono">
                  Read-only view (TANK_CALIBRATION_READ). Contact an administrator or authorized officer with TANK_CALIBRATION_WRITE to modify calibration points.
                </div>
              )}

              </div>)}
              </>)}
              <div className="flex justify-end pt-2 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setModalType(null)}
                  className="px-4 py-2 bg-[#F1F5F9] hover:bg-[#E8EEF5] rounded-xl text-xs text-[#334155] font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      <ShiftModeAdminModal
        open={shiftModeModalOpen}
        onClose={() => setShiftModeModalOpen(false)}
        outlets={outlets}
        canCreateTemplate={canWriteShifts}
        onTemplateCreated={() => {
          clearApiCache();
          if (selectedOutletId) void loadOutletData();
        }}
      />
    </div>
  );
};

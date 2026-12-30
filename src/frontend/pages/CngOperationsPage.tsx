import { CngAdminCorrectionPanel } from '../components/cng/CngAdminCorrectionPanel';
import { CngConfigurationPanel } from '../components/cng/CngConfigurationPanel';
import { CngWorkstreamPanel } from '../components/cng/CngWorkstreamPanel';
import { canConfigureCngMeters, type CngShiftWorkstream } from '../../shared/cngWorkstream';
import './operationsModern.css';
import './dailyOperationsModern.css';
import './cngCommandCentre.css';
import React, { useState, useEffect } from 'react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { PERMISSIONS } from '../../shared/constants';
import {
  OperationalShift,
  CngShiftLog,
  CngPressureReading,
} from '../../shared/types';
import {
  Flame,
  Building2,
  Clock,
  ArrowLeft,
  AlertTriangle,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Lock,
  ShieldAlert,
  CalendarCheck,
  X,
} from 'lucide-react';
import { CngMfmPanel } from '../components/cng/CngMfmPanel';
import { CngPressurePanel } from '../components/cng/CngPressurePanel';
import { CngDailySummaryPanel } from '../components/cng/CngDailySummaryPanel';
import { CngPressureModal } from '../components/cng/CngPressureModal';
import { ReceiptConfirmDialog, type ReceiptConfirmConfig } from '../components/pump/ReceiptConfirmDialog';

import { useActiveOutlet } from '../context/ActiveOutletContext';
import { useShiftWorkbench } from '../context/ShiftWorkbenchContext';
import { resolveWorkbenchShift, toWorkbenchSelection, dedupeById } from '../utils/shiftWorkbench';
import { getLocalDateInputValue } from '../../shared/utils/dateUtils';

function formatShiftOptionLabel(s: OperationalShift): string {
  const statusLabel =
    s.cngOperations?.status === 'PENDING'
      ? 'CNG pending'
      : s.status === 'OPEN'
      ? 'Open'
      : s.status === 'CLOSED'
      ? 'Closed'
      : 'Locked';
  return `${s.businessDate} · ${s.shiftTemplateName || 'Shift'} (${statusLabel})`;
}

export const CngOperationsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const canRead = hasPermission(PERMISSIONS.CNG_OPERATIONS_READ);
  const canWrite = hasPermission(PERMISSIONS.CNG_OPERATIONS_WRITE);

  const { activeOutletId, accessibleOutlets: outlets, loading: loadingOutlets, setActiveOutletId } = useActiveOutlet();
  const selectedOutletId = activeOutletId || '';
  const setSelectedOutletId = setActiveOutletId;
  const { selection, remember, navigate } = useShiftWorkbench();
  const initialSelection = React.useRef(selection);
  const shiftChoice = React.useRef('');

  const [shiftsList, setShiftsList] = useState<OperationalShift[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const [selectedShift, setSelectedShift] = useState<OperationalShift | null>(null);
  const [loadingShifts, setLoadingShifts] = useState(false);
  const [shiftListError, setShiftListError] = useState<string | null>(null);
  const [shiftListRevision, setShiftListRevision] = useState(0);

  // CNG Shift specific data
  const [workstream, setWorkstream] = useState<CngShiftWorkstream | null>(null);
  const [workstreamApiAvailable, setWorkstreamApiAvailable] = useState(true);
  const [configRefresh, setConfigRefresh] = useState(0);
  const [attachBusy, setAttachBusy] = useState(false);
  const canConfigure = canConfigureCngMeters(userCtx);
  const canFinalize = hasPermission(PERMISSIONS.SHIFTS_CLOSE);
  const [cngLog, setCngLog] = useState<CngShiftLog | null>(null);
  const [pressureReadings, setPressureReadings] = useState<CngPressureReading[]>([]);
  const [loadingShiftData, setLoadingShiftData] = useState(false);
  const [dailySummaryRefreshCounter, setDailySummaryRefreshCounter] = useState(0);

  // Pressure Modal state
  const [pressureModalOpen, setPressureModalOpen] = useState(false);
  const [editingPressureReading, setEditingPressureReading] = useState<CngPressureReading | null>(null);
  const [deletingPressureId, setDeletingPressureId] = useState<string | null>(null);

  // Non-blocking dialog & toast feedback
  const [confirmConfig, setConfirmConfig] = useState<ReceiptConfirmConfig | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (actionSuccess) {
      const timer = setTimeout(() => setActionSuccess(null), 4500);
      return () => clearTimeout(timer);
    }
  }, [actionSuccess]);

  // Load Shifts when Outlet Changes
  useEffect(() => {
    if (!selectedOutletId) {
      setShiftsList([]);
      setSelectedShiftId('');
      setSelectedShift(null);
      return;
    }

    let current = true;
    const loadShifts = async () => {
      setLoadingShifts(true);
      setShiftListError(null);
      setActionError(null);
      try {
        const res = await apiFetch<OperationalShift[]>(`/api/v1/outlets/${selectedOutletId}/shifts`);
        if (!current) return;
        if (res.success && Array.isArray(res.data)) {
          const available = dedupeById(
            res.data.filter((s) => s.outletId === selectedOutletId),
            (s) => s.id,
          );
          setShiftsList(available);
          const requested = initialSelection.current;
          const chosen=resolveWorkbenchShift(available,selectedOutletId,requested || {outletId:selectedOutletId,businessDate:getLocalDateInputValue(),shiftId:null});
          if (chosen) {
            shiftChoice.current = chosen.id;
            setSelectedShiftId(chosen.id);
            remember(toWorkbenchSelection(chosen));
          } else {
            shiftChoice.current = '';
            setSelectedShiftId('');
            setSelectedShift(null);
            setCngLog(null);
            setPressureReadings([]);
          }
        } else {
          setShiftsList([]);
          shiftChoice.current = '';
          setSelectedShiftId('');
          setSelectedShift(null);
          setShiftListError(res.error?.message || 'Failed to load operational shifts.');
        }
      } catch (err: any) {
        if (current) {
          setShiftsList([]);
          shiftChoice.current = '';
          setSelectedShiftId('');
          setSelectedShift(null);
          setShiftListError(err.message || 'Failed to load operational shifts');
        }
      } finally {
        if (current) setLoadingShifts(false);
      }
    };

    loadShifts();
    return () => {
      current = false;
    };
  }, [selectedOutletId, shiftListRevision]);

  // Load Selected Shift Details, CNG Log, and Pressure Readings
  const loadShiftData = async () => {
    if (!selectedShiftId) {
      setSelectedShift(null);
      setWorkstream(null);
      setCngLog(null);
      setPressureReadings([]);
      return;
    }

    const requestShift = selectedShiftId;
    setLoadingShiftData(true);
    setWorkstream(null);
    setActionError(null);

    try {
      const [shiftRes, logRes, pressureRes, workRes] = await Promise.all([
        apiFetch<OperationalShift>(`/api/v1/shifts/${selectedShiftId}`),
        apiFetch<CngShiftLog | null>(`/api/v1/shifts/${selectedShiftId}/cng-log`),
        apiFetch<CngPressureReading[]>(`/api/v1/shifts/${selectedShiftId}/cng-pressure-readings`),
        apiFetch<CngShiftWorkstream | null>(`/api/v1/shifts/${selectedShiftId}/cng-workstream`),
      ]);

      if (shiftChoice.current !== requestShift) return;
      if (
        shiftRes.success &&
        shiftRes.data?.id === requestShift &&
        shiftRes.data.outletId===selectedOutletId &&
        logRes.success &&
        pressureRes.success &&
        (workRes.success || !shiftRes.data.cngOperations || shiftRes.data.cngOperations.supplyMode === 'LEGACY_MFM')
      ) {
        setSelectedShift(shiftRes.data);
        setWorkstreamApiAvailable(workRes.success);
        setWorkstream(
          workRes.success && workRes.data?.shiftId === requestShift && workRes.data.outletId === selectedOutletId
            ? workRes.data
            : null,
        );
      } else {
        setWorkstream(null);
        setSelectedShift(null);
        setActionError('Could not load all CNG records for this shift. Please click Refresh before entering readings.');
      }

      setCngLog(logRes.success ? logRes.data : null);
      setPressureReadings(pressureRes.success && pressureRes.data ? pressureRes.data : []);
    } catch (err: any) {
      if (shiftChoice.current === requestShift) {
        setSelectedShift(null);
        setCngLog(null);
        setPressureReadings([]);
        setActionError(err.message || 'Failed to load shift CNG records.');
      }
    } finally {
      if (shiftChoice.current === requestShift) setLoadingShiftData(false);
    }
  };

  useEffect(() => {
    loadShiftData();
  }, [selectedShiftId, selectedOutletId, configRefresh]);

  const reloadPressureReadings = async () => {
    if (!selectedShiftId) return;
    try {
      const res = await apiFetch<CngPressureReading[]>(`/api/v1/shifts/${selectedShiftId}/cng-pressure-readings`);
      if (res.success && res.data) setPressureReadings(res.data);
    } catch {
      // keep existing state on transient fetch error
    }
  };

  const handleRefresh = async () => {
    if (!selectedShiftId) {
      setShiftListRevision((v) => v + 1);
      return;
    }
    await loadShiftData();
    setDailySummaryRefreshCounter((c) => c + 1);
  };

  const handleAddPressure = () => {
    setEditingPressureReading(null);
    setPressureModalOpen(true);
  };

  const handleEditPressure = (reading: CngPressureReading) => {
    setEditingPressureReading(reading);
    setPressureModalOpen(true);
  };

  const handleDeletePressure = (readingId: string) => {
    setConfirmConfig({
      title: 'Delete pressure reading?',
      description: 'This removes the selected compressor / cascade pressure entry from this shift.',
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        setDeletingPressureId(readingId);
        setActionError(null);
        try {
          const res = await apiFetch(`/api/v1/cng-pressure-readings/${readingId}`, {
            method: 'DELETE',
          });
          if (res.success) {
            setConfirmConfig(null);
            setActionSuccess('Pressure reading deleted.');
            await reloadPressureReadings();
          } else {
            const code = res.error?.code;
            let msg = res.error?.message || 'Could not delete pressure reading.';
            if (code === 'SHIFT_CLOSED') {
              msg = 'This shift is closed or locked, so readings cannot be deleted.';
            } else if (code === 'CNG_NOT_AVAILABLE_AT_OUTLET') {
              msg = 'CNG is not enabled for this outlet.';
            } else if (code === 'NOT_FOUND') {
              msg = 'Pressure reading was already deleted.';
            }
            setConfirmConfig(null);
            setActionError(msg);
          }
        } catch (err: any) {
          setConfirmConfig(null);
          setActionError(err.message || 'Network error deleting pressure reading.');
        } finally {
          setDeletingPressureId(null);
        }
      },
    });
  };

  const selectedOutlet = outlets.find((o) => o.id === selectedOutletId);

  if (!canRead) {
    return (
      <div className="p-8 text-center bg-white border border-[#E2E8F0] rounded-xl max-w-xl mx-auto my-12 space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" aria-hidden="true" />
        <h2 className="text-lg font-bold text-[#17365D]">Access Restricted</h2>
        <p className="text-sm text-[#64748B]">
          You do not have permission to open CNG Operations. Ask your admin to enable CNG view access.
        </p>
      </div>
    );
  }

  const attachConfiguration = () => {
    if (!selectedShift || selectedShift.status !== 'OPEN') return;
    setConfirmConfig({
      title: 'Attach CNG meters to this shift?',
      description: `This links your saved meter list to ${selectedShift.businessDate}. Any existing meter entries will not be replaced.`,
      confirmLabel: 'Attach Meters',
      tone: 'primary',
      onConfirm: async () => {
        const id = selectedShift.id;
        setAttachBusy(true);
        setActionError(null);
        try {
          const r = await apiFetch<CngShiftWorkstream>('/api/v1/shifts/' + id + '/cng-workstream/attach', {
            method: 'POST',
            body: JSON.stringify({
              confirm: true,
              outletId: selectedShift.outletId,
              businessDate: selectedShift.businessDate,
            }),
          });
          setConfirmConfig(null);
          if (!r.success || !r.data) {
            setActionError(r.error?.message || 'Unable to attach CNG meters.');
            return;
          }
          if (shiftChoice.current === id) {
            setWorkstream(r.data);
            setConfigRefresh((x) => x + 1);
            setActionSuccess('CNG meters attached to this shift.');
          }
        } catch {
          setConfirmConfig(null);
          setActionError('Could not confirm attachment. Refresh before trying again.');
        } finally {
          setAttachBusy(false);
        }
      },
    });
  };

  const updateShiftConfiguration = () => {
    if (!selectedShift || !workstream?.replacementConfiguration || attachBusy || !workstream.writable || workstream.evidence !== null) return;
    const config = workstream.replacementConfiguration;
    setConfirmConfig({
      title: 'Update meter list for this shift?',
      description: `This updates ${selectedShift.businessDate} from ${workstream.meters.length} to ${config.meters.length} meters. Unsaved typing on this page will reset; saved readings stay safe.`,
      confirmLabel: 'Update Meter List',
      tone: 'orange',
      onConfirm: async () => {
        const id = selectedShift.id;
        setAttachBusy(true);
        setActionError(null);
        try {
          const r = await apiFetch<CngShiftWorkstream>(
            '/api/v1/shifts/' + encodeURIComponent(id) + '/cng-workstream/reconfigure',
            {
              method: 'POST',
              body: JSON.stringify({
                confirm: true,
                outletId: selectedShift.outletId,
                businessDate: selectedShift.businessDate,
                revision: workstream.revision,
                configurationUpdatedAt: config.updatedAt,
              }),
            },
          );
          setConfirmConfig(null);
          if (!r.success || !r.data) {
            setActionError(r.error?.message || 'Unable to update meter list.');
            return;
          }
          if (shiftChoice.current === id && r.data.shiftId === id) {
            setWorkstream(r.data);
            setActionSuccess('Meter list updated. You can now enter readings.');
          }
        } catch {
          setConfirmConfig(null);
          setActionError('Update could not be confirmed. Refresh before retrying.');
        } finally {
          setAttachBusy(false);
        }
      },
    });
  };

  // Single calm, plain-language status verdict
  const statusBanner = loadingShifts || loadingShiftData
    ? { tone: 'neutral', title: 'Loading CNG records…', detail: 'Please wait a moment.' }
    : !selectedShift
    ? { tone: 'neutral', title: 'Choose a shift above', detail: 'Select a date and shift to enter CNG readings.' }
    : workstream
    ? workstream.status === 'COMPLETED'
      ? { tone: 'ok', title: 'CNG done for this shift', detail: 'Meter readings are finalized and locked.' }
      : { tone: 'pending', title: 'CNG pending — enter meter readings', detail: workstream.writable ? 'Fill opening & closing meter values in Step 1, then finalize.' : 'This shift is currently read-only.' }
    : workstreamApiAvailable && !selectedShift.cngOperations && !cngLog
    ? { tone: 'neutral', title: 'CNG is not active for this shift', detail: 'No CNG meters are linked to this shift.' }
    : selectedShift.status !== 'OPEN'
    ? { tone: 'neutral', title: 'Shift closed (read-only)', detail: 'Saved CNG readings are shown below for reference.' }
    : !canWrite
    ? { tone: 'neutral', title: 'View only', detail: 'You do not have edit permission for CNG readings.' }
    : !cngLog
    ? { tone: 'pending', title: 'CNG pending — enter meter readings', detail: 'Enter opening and closing meter values in Step 1 and save.' }
    : cngLog.gridIntakeKg == null
    ? { tone: 'ok', title: 'Meter readings saved', detail: 'Gas received is optional — add it only if measured.' }
    : { tone: 'ok', title: 'CNG done for this shift', detail: 'Meter readings and gas received are saved.' };

  const bannerClasses =
    statusBanner.tone === 'ok'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : statusBanner.tone === 'pending'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : 'border-slate-200 bg-white text-slate-800';

  return (
    <div className="operations-modern daily-command cng-command pb-14 max-w-[1400px] mx-auto space-y-4">
      {/* Compact Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#17365D]">
            <Flame className="h-6 w-6 text-[#C45E15]" aria-hidden="true" />
            <span>CNG Operations</span>
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Simple 3-step view: meter readings, pressure log, and daily summary.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasPermission(PERMISSIONS.SHIFTS_READ) && (
            <>
              <button
                type="button"
                disabled={loadingShiftData || pressureModalOpen || !!deletingPressureId}
                onClick={() => navigate('daily-ops')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Shift &amp; Readings
              </button>
              <button
                type="button"
                disabled={loadingShiftData || pressureModalOpen || !!deletingPressureId}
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
            onClick={handleRefresh}
            disabled={loadingShifts || loadingShiftData || pressureModalOpen || !!deletingPressureId}
            aria-label="Refresh CNG records"
            title="Refresh"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingShiftData ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      {/* Clean Picker Bar */}
      <section aria-label="Selected outlet and operational shift" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="cng-outlet" className="mb-1.5 block text-xs font-semibold text-slate-700">
              Pump / Outlet
            </label>
            <select
              id="cng-outlet"
              aria-label="CNG retail outlet"
              value={selectedOutletId}
              onChange={(e) => setSelectedOutletId(e.target.value)}
              disabled={loadingOutlets}
              className="cng-select"
            >
              {outlets.length === 0 ? (
                <option value="">No outlets available</option>
              ) : (
                outlets.map((o) => (
                  <option key={o.id} value={o.id} className="bg-white text-[#17365D]">
                    {o.name} ({o.roCode})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="cng-shift" className="mb-1.5 block text-xs font-semibold text-slate-700">
              Date &amp; Shift
            </label>
            <select
              id="cng-shift"
              aria-label="CNG operational shift"
              value={selectedShiftId}
              onChange={(e) => {
                const next = shiftsList.find((s) => s.id === e.target.value);
                shiftChoice.current = next?.id || '';
                setSelectedShift(null);
                setCngLog(null);
                setPressureReadings([]);
                setEditingPressureReading(null);
                setPressureModalOpen(false);
                setSelectedShiftId(next?.id || '');
                if (next) remember(toWorkbenchSelection(next));
              }}
              disabled={loadingShifts || loadingShiftData || pressureModalOpen || !!deletingPressureId || shiftsList.length === 0}
              className="cng-select"
            >
              {shiftsList.length === 0 ? (
                <option value="">No shifts available</option>
              ) : (
                <>
                  <option value="">Select operational shift</option>
                  {shiftsList.map((s) => (
                    <option key={s.id} value={s.id} className="bg-white text-[#17365D]">
                      {formatShiftOptionLabel(s)}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>
        </div>
      </section>

      {/* Single Clear Status Verdict */}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${bannerClasses}`}>
        <div className="flex items-start gap-2.5">
          {statusBanner.tone === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          ) : statusBanner.tone === 'pending' ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          ) : selectedShift && selectedShift.status !== 'OPEN' ? (
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          ) : (
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          )}
          <div>
            <p className="text-sm font-bold">{statusBanner.title}</p>
            <p className="text-xs opacity-85">{statusBanner.detail}</p>
          </div>
        </div>

        {selectedShift && !loadingShiftData && !loadingShifts && (
          <div className="text-xs opacity-80 tabular-nums">
            {selectedOutlet?.name ? `${selectedOutlet.name} · ` : ''}
            {selectedShift.businessDate} · {pressureReadings.length} pressure log{pressureReadings.length === 1 ? '' : 's'}
          </div>
        )}
      </div>

      {/* Inline Error Alert */}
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

      {/* Main Content */}
      {loadingShifts || loadingShiftData ? (
        <div role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          Loading saved CNG records…
        </div>
      ) : shiftListError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-white p-5 text-sm text-red-800 space-y-3">
          <p>{shiftListError}</p>
          <button
            type="button"
            onClick={() => setShiftListRevision((v) => v + 1)}
            className="min-h-[40px] rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1e4677]"
          >
            Retry
          </button>
        </div>
      ) : outlets.length === 0 ? (
        <div className="py-14 px-6 text-center bg-white border border-[#E2E8F0] rounded-xl space-y-2">
          <Building2 className="w-9 h-9 text-slate-400 mx-auto" aria-hidden="true" />
          <h3 className="text-base font-bold text-[#17365D]">No Pump Assigned</h3>
          <p className="text-sm text-[#64748B] max-w-sm mx-auto">
            Ask your admin to assign a retail outlet to your account.
          </p>
        </div>
      ) : shiftsList.length === 0 ? (
        <div className="py-14 px-6 text-center bg-white border border-[#E2E8F0] rounded-xl space-y-3">
          <Clock className="w-9 h-9 text-slate-400 mx-auto" aria-hidden="true" />
          <h3 className="text-base font-bold text-[#17365D]">No Shifts Found Yet</h3>
          <p className="text-sm text-[#64748B] max-w-sm mx-auto">
            First open a shift in Shift &amp; Readings, then come back here to enter CNG readings.
          </p>
          {hasPermission(PERMISSIONS.SHIFTS_READ) && (
            <button
              type="button"
              onClick={() => navigate('daily-ops')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#C45E15] px-4 text-xs font-semibold text-white hover:bg-[#a94f10]"
            >
              Open Shift &amp; Readings
            </button>
          )}
        </div>
      ) : !selectedShift ? (
        <div className="py-14 px-6 text-center bg-white border border-[#E2E8F0] rounded-xl space-y-2">
          <Clock className="w-9 h-9 text-slate-400 mx-auto" aria-hidden="true" />
          <h3 className="text-base font-bold text-[#17365D]">Select a Date &amp; Shift</h3>
          <p className="text-sm text-[#64748B] max-w-sm mx-auto">
            Pick a shift from the dropdown above to enter or check CNG readings.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Step 1: Meter Readings */}
          {workstream ? (
            <>
              {workstream.replacementConfiguration && canConfigure && canFinalize && workstream.writable && workstream.evidence === null && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4" role="status">
                  <div className="space-y-0.5 text-xs text-amber-950">
                    <p className="font-bold">Updated meter list available</p>
                    <p>
                      This shift has {workstream.meters.length} meter(s), while your outlet setup has {workstream.replacementConfiguration.meters.length}.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={attachBusy}
                    onClick={updateShiftConfiguration}
                    className="min-h-[40px] rounded-lg bg-[#17365D] px-4 text-xs font-semibold text-white hover:bg-[#1e4677] disabled:opacity-50 whitespace-nowrap"
                  >
                    {attachBusy ? 'Updating…' : 'Update meter list'}
                  </button>
                </div>
              )}

              <CngWorkstreamPanel
                key={workstream.shiftId}
                workstream={workstream}
                canWrite={canWrite && !attachBusy}
                canFinalize={canFinalize && !attachBusy}
                onSaved={(w) => {
                  if (shiftChoice.current !== w.shiftId) return;
                  setWorkstream(w);
                  setDailySummaryRefreshCounter((x) => x + 1);
                  setActionSuccess(w.status === 'COMPLETED' ? 'CNG readings finalized.' : 'CNG draft saved.');
                }}
              />
            </>
          ) : selectedShift.cngOperations || cngLog || !workstreamApiAvailable ? (
            <>
              {workstreamApiAvailable && canConfigure && canFinalize && selectedShift.status === 'OPEN' && !cngLog && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <p className="text-xs text-slate-600">
                    Want to use your configured individual CNG meters for this open shift?
                  </p>
                  <button
                    type="button"
                    disabled={attachBusy}
                    onClick={attachConfiguration}
                    className="min-h-[38px] rounded-lg border border-[#17365D] bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    Attach configured meters
                  </button>
                </div>
              )}
              <CngMfmPanel
                shiftId={selectedShift.id}
                shiftStatus={selectedShift.status}
                log={cngLog}
                canWrite={canWrite}
                onLogSaved={(savedLog) => {
                  setCngLog(savedLog);
                  setDailySummaryRefreshCounter((c) => c + 1);
                }}
                onError={(msg) => setActionError(msg)}
                onSuccess={(msg) => setActionSuccess(msg)}
              />
            </>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
              CNG is not active for this shift.
            </p>
          )}

          {/* Step 2: Pressure Readings */}
          {((workstream?.supplyMode === 'CASCADE') ||
            (!workstream && (selectedShift.cngOperations || cngLog || !workstreamApiAvailable)) ||
            pressureReadings.length > 0) && (
            <CngPressurePanel
              shiftId={selectedShift.id}
              shiftStatus={selectedShift.status}
              readings={pressureReadings}
              canWrite={canWrite}
              onAddClick={handleAddPressure}
              onEditClick={handleEditPressure}
              onDeleteClick={handleDeletePressure}
              deletingId={deletingPressureId}
            />
          )}

          {/* Step 3: Daily CNG Summary */}
          {selectedOutletId && selectedShift && (workstream || selectedShift.cngOperations || cngLog || !workstreamApiAvailable) && (
            <CngDailySummaryPanel
              outletId={selectedOutletId}
              defaultDate={selectedShift.businessDate}
              refreshTrigger={dailySummaryRefreshCounter}
              independent={!!workstream}
            />
          )}

          {/* Admin Tools — quietly tucked below daily work */}
          {workstream && userCtx?.roles.includes('ADMIN') && userCtx.isGlobalScope && selectedShift && (
            <CngAdminCorrectionPanel
              key={workstream.shiftId}
              workstream={workstream}
              businessDate={selectedShift.businessDate}
              onSaved={(w) => {
                if (shiftChoice.current !== w.shiftId) return;
                setWorkstream(w);
                setDailySummaryRefreshCounter((x) => x + 1);
                setActionSuccess('Admin correction saved.');
              }}
            />
          )}

          {/* Add / Edit Pressure Modal */}
          <CngPressureModal
            isOpen={pressureModalOpen}
            shiftId={selectedShift.id}
            initialData={editingPressureReading}
            onClose={() => {
              setPressureModalOpen(false);
              setEditingPressureReading(null);
            }}
            onSaved={async () => {
              await reloadPressureReadings();
            }}
            onError={(msg) => setActionError(msg)}
            onSuccess={(msg) => setActionSuccess(msg)}
          />
        </div>
      )}

      {/* Collapsible Admin Setup Drawer */}
      {selectedOutletId && canConfigure && (
        <CngConfigurationPanel
          key={selectedOutletId}
          outletId={selectedOutletId}
          canWrite={canConfigure}
          onSaved={() => setConfigRefresh((x) => x + 1)}
        />
      )}

      {/* Reusable In-App Confirmation Dialog */}
      <ReceiptConfirmDialog
        config={confirmConfig}
        busy={attachBusy || !!deletingPressureId}
        onClose={() => {
          if (!attachBusy && !deletingPressureId) setConfirmConfig(null);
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

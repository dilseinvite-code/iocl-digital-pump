import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Plus,
  RefreshCw,
  AlertCircle,
  Clock,
  Zap,
  Trash2,
  X,
  Fuel,
  IndianRupee,
  FileText,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { DgDailyLog, EquipmentAsset, DgRunIntervalInput } from '../../../shared/types';
import { getLocalDateInputValue } from '../../../shared/utils/dateUtils';
import { getEquipmentErrorMessage } from './equipmentUi';

interface DgDailyLogPanelProps {
  outletId: string;
}

export const DgDailyLogPanel: React.FC<DgDailyLogPanelProps> = ({ outletId }) => {
  const [logs, setLogs] = useState<DgDailyLog[]>([]);
  const [dgAssets, setDgAssets] = useState<EquipmentAsset[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Form State
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string>('');
  const [businessDate, setBusinessDate] = useState<string>(() => getLocalDateInputValue());
  const [meterFrom, setMeterFrom] = useState<string>('');
  const [meterTo, setMeterTo] = useState<string>('');
  const [hsdConsumedLitres, setHsdConsumedLitres] = useState<string>('0');
  const [hsdRateRupees, setHsdRateRupees] = useState<string>('95.00');
  const [status, setStatus] = useState<'DRAFT' | 'FINAL'>('DRAFT');
  const [remarks, setRemarks] = useState<string>('');
  const [intervals, setIntervals] = useState<DgRunIntervalInput[]>([
    { sequenceNo: 1, startTime: '08:00', endTime: '10:00', remarks: '' },
  ]);

  const selectedEquipmentRef = useRef(selectedEquipmentId);
  selectedEquipmentRef.current = selectedEquipmentId;

  const loadLogsAndAssets = useCallback(async () => {
    if (!outletId) return;
    setLoading(true);
    setError(null);
    try {
      const [assetsRes, logsRes] = await Promise.allSettled([
        apiFetch<EquipmentAsset[]>(`/api/v1/outlets/${outletId}/equipment/assets`),
        apiFetch<DgDailyLog[]>(`/api/v1/outlets/${outletId}/dg-logs`),
      ]);

      if (assetsRes.status === 'fulfilled' && assetsRes.value.success && assetsRes.value.data) {
        const dgs = assetsRes.value.data.filter((a) => a.equipmentType === 'DG_SET');
        setDgAssets(dgs);
        if (dgs.length > 0 && !selectedEquipmentRef.current) {
          setSelectedEquipmentId(dgs[0].id);
        }
      }

      if (logsRes.status === 'fulfilled' && logsRes.value.success && logsRes.value.data) {
        setLogs(logsRes.value.data);
      } else if (logsRes.status === 'fulfilled' && !logsRes.value.success) {
        setError(getEquipmentErrorMessage(logsRes.value.error || 'Failed to fetch DG daily logs'));
      }
    } catch (err: any) {
      setError(getEquipmentErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [outletId]);

  useEffect(() => {
    setSelectedEquipmentId('');
    loadLogsAndAssets();
  }, [outletId, loadLogsAndAssets]);

  // Auto-populate opening meter & last HSD rate when user selects a DG Set
  useEffect(() => {
    if (!selectedEquipmentId) return;
    let cancelled = false;
    const fetchLatest = async () => {
      try {
        const res = await apiFetch<DgDailyLog>(`/api/v1/dg-logs/latest/${selectedEquipmentId}`);
        if (!cancelled && res.success && res.data) {
          if (res.data.meterReadingToMilliunits != null) {
            setMeterFrom((res.data.meterReadingToMilliunits / 1000).toString());
          }
          if (res.data.hsdRatePaisePerLitre != null) {
            setHsdRateRupees((res.data.hsdRatePaisePerLitre / 100).toFixed(2));
          }
        }
      } catch {
        // Leave blank if no prior log exists
      }
    };
    fetchLatest();
    return () => {
      cancelled = true;
    };
  }, [selectedEquipmentId]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) setIsModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, submitting]);

  const summary = useMemo(() => {
    let totalHsdLitres = 0;
    let totalCostRupees = 0;
    let totalMinutes = 0;
    for (const log of logs) {
      totalHsdLitres += parseFloat(log.hsdConsumedStr || '0') || 0;
      totalCostRupees += parseFloat(log.amountStr || '0') || 0;
      totalMinutes += (log as any).totalRunningMinutes || 0;
    }
    const hrs = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return {
      count: logs.length,
      hsdLitres: totalHsdLitres,
      costRupees: totalCostRupees,
      totalHoursLabel: totalMinutes > 0 ? `${hrs}h ${mins}m` : '—',
    };
  }, [logs]);

  const addInterval = () => {
    if (intervals.length >= 8) {
      setModalError('Maximum 8 run intervals are allowed per log.');
      return;
    }
    setModalError(null);
    setIntervals([
      ...intervals,
      { sequenceNo: intervals.length + 1, startTime: '12:00', endTime: '13:00', remarks: '' },
    ]);
  };

  const removeInterval = (index: number) => {
    const updated = intervals
      .filter((_, i) => i !== index)
      .map((iv, idx) => ({
        ...iv,
        sequenceNo: idx + 1,
      }));
    setIntervals(updated);
  };

  const updateInterval = (index: number, field: keyof DgRunIntervalInput, value: string) => {
    const updated = [...intervals];
    updated[index] = { ...updated[index], [field]: value };
    setIntervals(updated);
  };

  const computedAmount = () => {
    const litres = parseFloat(hsdConsumedLitres) || 0;
    const rate = parseFloat(hsdRateRupees) || 0;
    return (litres * rate).toFixed(2);
  };

  const meterDelta = () => {
    if (meterFrom === '' || meterTo === '') return null;
    const diff = parseFloat(meterTo) - parseFloat(meterFrom);
    return Number.isFinite(diff) ? diff : null;
  };

  const openModal = () => {
    setModalError(null);
    setBusinessDate(getLocalDateInputValue());
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!selectedEquipmentId) {
      setModalError('Please select a DG generator asset.');
      return;
    }

    const fromVal = meterFrom ? parseFloat(meterFrom) : null;
    const toVal = meterTo ? parseFloat(meterTo) : null;
    if (fromVal != null && toVal != null && toVal < fromVal) {
      setModalError('Closing meter reading cannot be less than the opening meter reading.');
      return;
    }

    setSubmitting(true);

    try {
      const hsdMilliunits = Math.round((parseFloat(hsdConsumedLitres) || 0) * 1000);
      const ratePaise = hsdRateRupees ? Math.round(parseFloat(hsdRateRupees) * 100) : null;
      const fromMilliunits = fromVal != null ? Math.round(fromVal * 1000) : null;
      const toMilliunits = toVal != null ? Math.round(toVal * 1000) : null;

      const payload = {
        equipmentAssetId: selectedEquipmentId,
        businessDate,
        meterReadingFromMilliunits: fromMilliunits,
        meterReadingToMilliunits: toMilliunits,
        hsdConsumedMilliunits: hsdMilliunits,
        hsdRatePaisePerLitre: ratePaise,
        status,
        remarks: remarks.trim() || null,
        intervals: intervals.filter((iv) => iv.startTime && iv.endTime),
      };

      const res = await apiFetch<DgDailyLog>(`/api/v1/outlets/${outletId}/dg-logs`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res.success) {
        setIsModalOpen(false);
        setRemarks('');
        setMeterTo('');
        setHsdConsumedLitres('0');
        loadLogsAndAssets();
      } else {
        setModalError(getEquipmentErrorMessage(res.error || 'Failed to save DG daily log.'));
      }
    } catch (err: any) {
      setModalError(getEquipmentErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full bg-white border border-[#CBD5E1] rounded-lg px-3 py-2 text-xs text-[#17365D] placeholder-[#94A3B8] focus:outline-none focus:border-[#17365D] focus:ring-2 focus:ring-[#17365D]/10';
  const delta = meterDelta();

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-[#E2E8F0]">
        <div>
          <h3 className="text-sm font-bold text-[#17365D] flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#C45E15]" />
            <span>DG Set Daily Operations</span>
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5">
            Track daily generator run times, meter readings, and diesel (HSD) usage
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadLogsAndAssets}
            disabled={loading}
            title="Refresh DG logs"
            aria-label="Refresh DG logs"
            className="p-2 text-[#475569] hover:text-[#17365D] rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openModal}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#A64F11] text-white font-semibold text-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Daily Log</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      {logs.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Logged Entries</div>
              <div className="text-xl font-bold text-[#17365D] tabular-nums mt-0.5">{summary.count}</div>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 text-[#475569] border border-slate-200">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Total HSD Consumed</div>
              <div className="text-xl font-bold text-[#C45E15] tabular-nums mt-0.5">
                {summary.hsdLitres.toFixed(1)} L
              </div>
            </div>
            <div className="p-2 rounded-lg bg-orange-50 text-[#C45E15] border border-orange-200">
              <Fuel className="w-4 h-4" />
            </div>
          </div>
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Total Fuel Cost</div>
              <div className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">
                ₹{summary.costRupees.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-rose-800 text-xs">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Logs Content */}
      {loading && logs.length === 0 ? (
        <div className="p-12 text-center bg-white border border-[#E2E8F0] rounded-xl">
          <div className="w-7 h-7 border-2 border-[#17365D] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-[#64748B]">Loading DG daily logs...</p>
        </div>
      ) : logs.length === 0 ? (
        <div className="p-12 text-center bg-white border border-[#E2E8F0] rounded-xl">
          <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center mx-auto mb-3 text-[#64748B]">
            <Zap className="w-5 h-5" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D] mb-1">No DG Daily Logs Yet</h4>
          <p className="text-xs text-[#64748B] max-w-sm mx-auto mb-4">
            Record your generator run times, meter readings, and diesel consumption to track backup power costs.
          </p>
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#A64F11] text-white font-semibold text-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add First DG Log</span>
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] font-semibold border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">DG Set</th>
                    <th className="px-4 py-3">Running Time</th>
                    <th className="px-4 py-3">Intervals</th>
                    <th className="px-4 py-3">Meter (From → To)</th>
                    <th className="px-4 py-3">HSD (L)</th>
                    <th className="px-4 py-3">Rate (₹/L)</th>
                    <th className="px-4 py-3">Amount (₹)</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-[#334155]">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-4 py-3 font-semibold text-[#17365D] tabular-nums whitespace-nowrap">
                        {log.businessDate}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#17365D]">
                        {log.equipmentName || log.equipmentCode || log.equipmentAssetId}
                      </td>
                      <td className="px-4 py-3 text-emerald-700 font-semibold tabular-nums whitespace-nowrap">
                        {log.totalRunningHoursStr} hrs
                      </td>
                      <td className="px-4 py-3 text-[#475569]">
                        {log.intervals && log.intervals.length > 0 ? (
                          <span>
                            {log.intervals.length} run{log.intervals.length > 1 ? 's' : ''} (
                            {log.intervals.map((iv) => `${iv.startTime}–${iv.endTime}`).join(', ')})
                          </span>
                        ) : (
                          <span className="text-[#94A3B8]">None</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#475569] tabular-nums whitespace-nowrap">
                        {log.meterReadingFromMilliunits != null
                          ? (log.meterReadingFromMilliunits / 1000).toFixed(1)
                          : '—'}{' '}
                        →{' '}
                        {log.meterReadingToMilliunits != null
                          ? (log.meterReadingToMilliunits / 1000).toFixed(1)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-[#C45E15] font-semibold tabular-nums whitespace-nowrap">
                        {log.hsdConsumedStr} L
                      </td>
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                        {log.hsdRateStr ? `₹${log.hsdRateStr}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-emerald-700 font-bold tabular-nums whitespace-nowrap">
                        {log.amountStr ? `₹${log.amountStr}` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                            log.status === 'FINAL'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {log.status === 'FINAL' ? 'Final' : 'Draft'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card View */}
          <div className="md:hidden space-y-2.5">
            {logs.map((log) => (
              <div
                key={log.id}
                className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#17365D] tabular-nums">{log.businessDate}</div>
                    <div className="text-sm font-semibold text-[#17365D] mt-0.5">
                      {log.equipmentName || log.equipmentCode || log.equipmentAssetId}
                    </div>
                  </div>
                  <span
                    className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      log.status === 'FINAL'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {log.status === 'FINAL' ? 'Final' : 'Draft'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs bg-[#F8FAFC] p-2.5 rounded-lg border border-[#E2E8F0] tabular-nums">
                  <div>
                    <span className="text-[11px] text-[#64748B] block">Runtime</span>
                    <span className="font-semibold text-emerald-700">{log.totalRunningHoursStr} h</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#64748B] block">HSD</span>
                    <span className="font-semibold text-[#C45E15]">{log.hsdConsumedStr} L</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#64748B] block">Cost</span>
                    <span className="font-bold text-[#17365D]">{log.amountStr ? `₹${log.amountStr}` : '—'}</span>
                  </div>
                </div>

                {log.intervals && log.intervals.length > 0 && (
                  <div className="text-[11px] text-[#475569]">
                    Runs: {log.intervals.map((iv) => `${iv.startTime}–${iv.endTime}`).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* New Log Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto"
          onClick={() => {
            if (!submitting) setIsModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-[#E2E8F0] rounded-xl p-6 w-full max-w-xl shadow-xl text-[#1E293B] max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between pb-3 mb-4 border-b border-[#E2E8F0]">
              <div>
                <h4 className="text-base font-bold text-[#17365D] flex items-center gap-2">
                  <Zap className="w-4 h-4 text-[#C45E15]" />
                  <span>Record DG Daily Operation</span>
                </h4>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Log run intervals, hour meter, and diesel consumption
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                disabled={submitting}
                aria-label="Close modal"
                className="p-1.5 text-[#64748B] hover:text-[#17365D] rounded-lg hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2 text-rose-800 text-xs">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    DG Generator <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={selectedEquipmentId}
                    onChange={(e) => setSelectedEquipmentId(e.target.value)}
                    required
                    className={inputClass}
                  >
                    <option value="">Choose DG Set...</option>
                    {dgAssets.map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.name} ({asset.assetCode})
                      </option>
                    ))}
                  </select>
                  {dgAssets.length === 0 && (
                    <p className="text-[11px] text-amber-800 mt-1">
                      Add a DG Set under Auxiliary Assets first.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Business Date <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="date"
                    value={businessDate}
                    onChange={(e) => setBusinessDate(e.target.value)}
                    required
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Opening Meter Reading
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    placeholder="e.g. 100.000"
                    value={meterFrom}
                    onChange={(e) => setMeterFrom(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Closing Meter Reading
                    </label>
                    {delta !== null && (
                      <span
                        className={`text-[11px] font-semibold tabular-nums ${
                          delta < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)} units
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    placeholder="e.g. 108.000"
                    value={meterTo}
                    onChange={(e) => setMeterTo(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
              </div>

              <div className="space-y-2 p-3.5 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#17365D] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#C45E15]" />
                    <span>Run Intervals (max 8)</span>
                  </span>
                  <button
                    type="button"
                    onClick={addInterval}
                    className="text-xs text-[#2563EB] hover:underline font-semibold cursor-pointer"
                  >
                    + Add interval
                  </button>
                </div>
                {intervals.map((iv, idx) => (
                  <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-1">
                    <span className="text-[11px] text-[#64748B] w-5 tabular-nums">#{idx + 1}</span>
                    <input
                      type="time"
                      value={iv.startTime}
                      onChange={(e) => updateInterval(idx, 'startTime', e.target.value)}
                      required
                      className="bg-white border border-[#CBD5E1] rounded-md px-2 py-1.5 text-xs text-[#17365D] tabular-nums"
                    />
                    <span className="text-[#64748B] text-xs">to</span>
                    <input
                      type="time"
                      value={iv.endTime}
                      onChange={(e) => updateInterval(idx, 'endTime', e.target.value)}
                      required
                      className="bg-white border border-[#CBD5E1] rounded-md px-2 py-1.5 text-xs text-[#17365D] tabular-nums"
                    />
                    <input
                      type="text"
                      placeholder="Notes"
                      value={iv.remarks || ''}
                      onChange={(e) => updateInterval(idx, 'remarks', e.target.value)}
                      className="flex-1 min-w-[100px] bg-white border border-[#CBD5E1] rounded-md px-2 py-1.5 text-xs text-[#17365D]"
                    />
                    {intervals.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeInterval(idx)}
                        aria-label="Remove interval"
                        className="p-1 text-[#64748B] hover:text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    HSD Used (Litres)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={hsdConsumedLitres}
                    onChange={(e) => setHsdConsumedLitres(e.target.value)}
                    required
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    HSD Rate (₹/L)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={hsdRateRupees}
                    onChange={(e) => setHsdRateRupees(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Estimated Cost (₹)
                  </label>
                  <div className="w-full bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2 text-xs text-emerald-700 font-bold tabular-nums">
                    ₹{computedAmount()}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Entry Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'FINAL')}
                    className={inputClass}
                  >
                    <option value="DRAFT">Draft (editable)</option>
                    <option value="FINAL">Final (submitted)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">Remarks</label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    className={inputClass}
                    placeholder="Optional notes..."
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || dgAssets.length === 0}
                  className="px-4 py-2 rounded-lg bg-[#C45E15] hover:bg-[#A64F11] text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save Log Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

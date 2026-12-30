import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { RetailOutlet, ShiftTemplate } from '../../../shared/types';
import {
  findBestFullDayTemplate,
  getEffectiveOutletMode,
  isFullDay24hTemplate,
  RECOMMENDED_FULL_DAY_TEMPLATE,
  type OutletShiftModeSetting,
  type ShiftReadingMode,
} from '../../../shared/shiftReadingMode';
import { apiFetch } from '../../services/api';
import {
  createFullDay24hTemplate,
  fetchOutletShiftModes,
  saveOutletShiftMode,
  saveOutletShiftModesBulk,
} from '../../services/outletShiftModes';

interface ShiftModeAdminModalProps {
  open: boolean;
  onClose: () => void;
  outlets: RetailOutlet[];
  canCreateTemplate: boolean;
  initialSettings?: Record<string, OutletShiftModeSetting>;
  onModeSaved?: () => void;
  onSettingsChanged?: (settings: Record<string, OutletShiftModeSetting>) => void;
  onTemplateCreated?: (template: ShiftTemplate) => void;
}

export const ShiftModeAdminModal: React.FC<ShiftModeAdminModalProps> = ({
  open,
  onClose,
  outlets,
  canCreateTemplate,
  initialSettings,
  onModeSaved,
  onSettingsChanged,
  onTemplateCreated,
}) => {
  const [settings, setSettings] = useState<Record<string, OutletShiftModeSetting>>(
    initialSettings || {}
  );
  const [templates, setTemplates] = useState<ShiftTemplate[]>([]);
  const [selectedFullDayId, setSelectedFullDayId] = useState<string>('');
  const [newStartTime, setNewStartTime] = useState<string>(RECOMMENDED_FULL_DAY_TEMPLATE.startTime);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | ShiftReadingMode>('ALL');
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<ShiftReadingMode | null>(null);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeOutlets = useMemo(
    () => outlets.filter((o) => o.status === 'ACTIVE' && !o.archivedAt && !o.directoryHiddenAt),
    [outlets]
  );

  const fullDayTemplates = useMemo(
    () => templates.filter((t) => t.status !== 'INACTIVE' && isFullDay24hTemplate(t)),
    [templates]
  );

  const activeFullDayTemplate = useMemo(
    () => findBestFullDayTemplate(templates, selectedFullDayId || null),
    [templates, selectedFullDayId]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setSelectedIds([]);
    setError(null);
    setNotice(null);

    Promise.all([
      fetchOutletShiftModes(),
      apiFetch<ShiftTemplate[]>('/api/v1/shift-templates?status=ACTIVE', { cache: 'no-store' }),
    ])
      .then(([modeRes, tplRes]) => {
        if (cancelled) return;
        setSettings(modeRes.settings);
        onSettingsChanged?.(modeRes.settings);
        if (tplRes.success && Array.isArray(tplRes.data)) {
          setTemplates(tplRes.data);
          setSelectedFullDayId('');
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Failed to load shift mode settings.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const isBusy = savingId !== null || bulkBusy !== null || creatingTemplate;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isBusy, onClose]);

  const counts = useMemo(() => {
    let easy = 0;
    let advance = 0;
    for (const o of activeOutlets) {
      if (getEffectiveOutletMode(settings, o.id) === 'EASY_24H') easy++;
      else advance++;
    }
    return { easy, advance, total: activeOutlets.length };
  }, [activeOutlets, settings]);

  const filteredOutlets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeOutlets.filter((o) => {
      const mode = getEffectiveOutletMode(settings, o.id);
      if (filterMode !== 'ALL' && mode !== filterMode) return false;
      if (!q) return true;
      return `${o.name} ${o.roCode} ${o.city || ''} ${o.salesAreaName || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeOutlets, settings, search, filterMode]);

  const handleToggleOutlet = async (outlet: RetailOutlet, nextMode: ShiftReadingMode) => {
    setError(null);
    setNotice(null);
    setSavingId(outlet.id);
    try {
      const saved = await saveOutletShiftMode(
        outlet.id,
        nextMode,
        nextMode === 'EASY_24H' ? (selectedFullDayId || null) : null
      );
      const nextSettings = { ...settings, [outlet.id]: saved };
      setSettings(nextSettings);
      onSettingsChanged?.(nextSettings);
      onModeSaved?.();
      const refreshed = await apiFetch<ShiftTemplate[]>('/api/v1/shift-templates?status=ACTIVE', { cache: 'no-store' }).catch(() => null);
      if (refreshed?.success && Array.isArray(refreshed.data)) setTemplates(refreshed.data);
      setNotice(
        `${outlet.name} (${outlet.roCode}) set to ${
          nextMode === 'EASY_24H' ? 'Easy Mode (24-Hour Slot)' : 'Advance Mode (Shift-Wise Slots)'
        }.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update outlet shift mode.');
    } finally {
      setSavingId(null);
    }
  };

  const handleBulkSwitch = async (nextMode: ShiftReadingMode) => {
    if (!selectedIds.length) return;
    setError(null);
    setNotice(null);
    setBulkBusy(nextMode);
    try {
      const ids = activeOutlets.filter(o => selectedIds.includes(o.id)).map(o=>o.id);
      const updated = await saveOutletShiftModesBulk(
        ids,
        nextMode,
        nextMode === 'EASY_24H' ? (selectedFullDayId || null) : null
      );
      const nextSettings = { ...settings, ...updated };
      setSettings(nextSettings);
      onSettingsChanged?.(nextSettings);
      onModeSaved?.();
      const refreshed = await apiFetch<ShiftTemplate[]>('/api/v1/shift-templates?status=ACTIVE', { cache: 'no-store' }).catch(() => null);
      if (refreshed?.success && Array.isArray(refreshed.data)) setTemplates(refreshed.data);
      setNotice(
        `Updated ${ids.length} pump${ids.length === 1 ? '' : 's'} to ${
          nextMode === 'EASY_24H' ? 'Easy Mode (24-Hour Slot)' : 'Advance Mode (Shift-Wise Slots)'
        }.`
      );
    } catch (err: any) {
      setError(err?.message || 'Bulk update failed.');
    } finally {
      setBulkBusy(null);
    }
  };

  const handleCreate24hTemplate = async () => {
    setError(null);
    setNotice(null);
    setCreatingTemplate(true);
    try {
      const created = await createFullDay24hTemplate({
        startTime: newStartTime,
        endTime: newStartTime,
      });
      setTemplates((prev) => [...prev, created]);
      setSelectedFullDayId(created.id);
      onTemplateCreated?.(created);
      setNotice(`Created "${created.name}" (${created.startTime}–${created.endTime}) for Easy Mode.`);
    } catch (err: any) {
      setError(err?.message || 'Could not create 24-hour shift template.');
    } finally {
      setCreatingTemplate(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Pump Shift Reading Modes"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[#17365D]">
              <SlidersHorizontal className="h-5 w-5 text-[#C45E15]" />
              <h2 className="text-lg font-bold">Pump Shift Reading Modes</h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Choose per pump whether operators enter one full-day reading (Easy Mode) or multiple shift-wise slots (Advance Mode). Existing shift records stay untouched.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shift reading modes"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
          {/* Mode Legend */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-bold text-[#17365D]">
                  <Clock className="h-4 w-4 text-emerald-700" />
                  Easy Mode · 24-Hour Slot
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-emerald-800">
                  {counts.easy} pump{counts.easy === 1 ? '' : 's'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Single daily reading slot. Best when dips and nozzle totalizers are entered once for the full day.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-bold text-[#17365D]">
                  <Layers className="h-4 w-4 text-[#17365D]" />
                  Advance Mode · Shift-Wise Slots
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-slate-700">
                  {counts.advance} pump{counts.advance === 1 ? '' : 's'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Enables Morning / Evening / Night slots on new business dates. Existing 24-hour records remain unchanged.
              </p>
            </div>
          </div>

          {/* 24-Hour Template Status */}
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-[#C45E15]" />
                Checking shift templates and saved modes…
              </div>
            ) : activeFullDayTemplate ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <div className="text-xs">
                    <p className="font-bold text-[#17365D]">
                      24-Hour Full-Day Template Ready: {activeFullDayTemplate.name}
                    </p>
                    <p className="font-mono text-slate-600">
                      {activeFullDayTemplate.code} · {activeFullDayTemplate.startTime}–{activeFullDayTemplate.endTime}
                    </p>
                  </div>
                </div>
                {fullDayTemplates.length > 1 && (
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    Use template:
                    <select
                      value={selectedFullDayId}
                      onChange={(e) => setSelectedFullDayId(e.target.value)}
                      className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="">Keep pump template / automatic default</option>
                      {fullDayTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.startTime}–{t.endTime})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div className="text-xs">
                    <p className="font-bold text-amber-900">
                      No 24-Hour Full-Day template exists yet
                    </p>
                    <p className="text-amber-800">
                      Turning Easy Mode on automatically provisions a midnight-to-midnight template if none exists. You may also create a different full-day template.
                    </p>
                  </div>
                </div>
                {canCreateTemplate && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-slate-700">
                      Day starts:
                      <select
                        value={newStartTime}
                        onChange={(e) => setNewStartTime(e.target.value)}
                        className="h-8 rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900"
                      >
                        <option value="00:00">00:00 (Midnight)</option>
                        <option value="06:00">06:00 (6 AM)</option>
                        <option value="07:00">07:00 (7 AM)</option>
                        <option value="08:00">08:00 (8 AM)</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={creatingTemplate}
                      onClick={handleCreate24hTemplate}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#C45E15] px-3 text-xs font-bold text-white hover:bg-[#A64E11] disabled:opacity-60"
                    >
                      {creatingTemplate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      Create 24-Hour Template
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
              {notice}
            </div>
          )}

          {/* Filter & Bulk Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <label className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search pump name, RO code or city…"
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#17365D] focus:outline-none"
                />
              </label>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                {(['ALL', 'EASY_24H', 'ADVANCE_SHIFTS'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilterMode(tab)}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      filterMode === tab
                        ? 'bg-[#17365D] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab === 'ALL' ? 'All' : tab === 'EASY_24H' ? 'Easy · 24h' : 'Advance'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy !== null || savingId !== null || selectedIds.length === 0}
                onClick={() => handleBulkSwitch('EASY_24H')}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                {bulkBusy === 'EASY_24H' ? 'Updating…' : `Selected → Easy (${selectedIds.length})`}
              </button>
              <button
                type="button"
                disabled={bulkBusy !== null || savingId !== null || selectedIds.length === 0}
                onClick={() => handleBulkSwitch('ADVANCE_SHIFTS')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-[#17365D] hover:bg-slate-50 disabled:opacity-50"
              >
                {bulkBusy === 'ADVANCE_SHIFTS' ? 'Updating…' : `Selected → Advance (${selectedIds.length})`}
              </button>
            </div>
          </div>

          {/* Pump List */}
          <div className="overflow-hidden rounded-lg border border-[#E2E8F0]">
            {filteredOutlets.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                No active pumps match this filter.
              </p>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {filteredOutlets.map((outlet) => {
                  const mode = getEffectiveOutletMode(settings, outlet.id);
                  const busy = savingId !== null || bulkBusy !== null;
                  return (
                    <div
                      key={outlet.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-3 hover:bg-slate-50"
                    >
                      <input type="checkbox" aria-label={`Select ${outlet.name}`} checked={selectedIds.includes(outlet.id)} disabled={busy || loading} onChange={e=>setSelectedIds(prev=>e.target.checked?[...prev,outlet.id]:prev.filter(id=>id!==outlet.id))}/>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[#17365D]">
                          {outlet.name}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          RO {outlet.roCode}
                          {outlet.city ? ` · ${outlet.city}` : ''}
                          {outlet.salesAreaName ? ` · ${outlet.salesAreaName}` : ''}
                          {settings[outlet.id]?.historicalFullDayCount ? ` · ${settings[outlet.id].historicalFullDayCount} General Shift dates classified as 24h` : ''}
                        </p>
                      </div>
                      <div
                        className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                        role="group"
                        aria-label={`Shift mode for ${outlet.name}`}
                      >
                        <button
                          type="button"
                          disabled={busy || loading}
                          aria-pressed={mode === 'EASY_24H'}
                          onClick={() => handleToggleOutlet(outlet, 'EASY_24H')}
                          className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-60 ${
                            mode === 'EASY_24H'
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Easy · 24h
                        </button>
                        <button
                          type="button"
                          disabled={busy || loading}
                          aria-pressed={mode === 'ADVANCE_SHIFTS'}
                          onClick={() => handleToggleOutlet(outlet, 'ADVANCE_SHIFTS')}
                          className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-60 ${
                            mode === 'ADVANCE_SHIFTS'
                              ? 'bg-[#17365D] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Advance · Slots
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3">
          <span className="text-[11px] text-slate-500">
            Changes apply immediately to Shift &amp; Readings for each pump.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#17365D] px-4 py-2 text-xs font-bold text-white hover:bg-[#102744]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

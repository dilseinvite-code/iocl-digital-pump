import React, { useEffect, useState } from 'react';
import type { CngConfiguration, CngMeterConfig, CngSupplyMode } from '../../../shared/cngWorkstream';
import { apiFetch } from '../../services/api';
import { Plus, Trash2, Save, Settings2 } from 'lucide-react';

type ConfigResponse = { available: boolean; applicable: boolean; configuration: CngConfiguration | null };
const blank = (): CngMeterConfig => ({ id: '', label: '' });

const fieldClass =
  'block w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D] placeholder:text-slate-400 focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15 disabled:bg-slate-100';

export function CngConfigurationPanel({
  outletId,
  canWrite,
  onSaved,
}: {
  outletId: string;
  canWrite: boolean;
  onSaved?: () => void;
}) {
  const [data, setData] = useState<ConfigResponse | null>(null);
  const [mode, setMode] = useState<CngSupplyMode>('PIPELINE');
  const [meters, setMeters] = useState<CngMeterConfig[]>([blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const endpoint = '/api/v1/outlets/' + encodeURIComponent(outletId) + '/cng/configuration';

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    setSaved('');
    apiFetch<ConfigResponse>(endpoint)
      .then((r) => {
        if (!alive) return;
        if (!r.success || !r.data) {
          setError(r.error?.message || 'Could not load CNG meter setup.');
          return;
        }
        setData(r.data);
        setMode(r.data.configuration?.supplyMode || 'PIPELINE');
        setMeters(r.data.configuration?.meters || [blank()]);
      })
      .catch(() => {
        if (alive) setError('Could not load CNG meter setup.');
      });
    return () => {
      alive = false;
    };
  }, [endpoint]);

  if (data && !data.applicable) return null;
  if (!data) {
    return error ? (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
        {error}
      </div>
    ) : null;
  }
  if (!data.available) {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        Meter setup is not enabled for this outlet yet. You can continue using the standard CNG meter form below.
      </p>
    );
  }

  const change = (i: number, k: 'id' | 'label', v: string) =>
    setMeters((old) => old.map((m, j) => (j === i ? { ...m, [k]: v } : m)));

  const save = async () => {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const r = await apiFetch<CngConfiguration>(endpoint, {
        method: 'PUT',
        body: JSON.stringify({
          supplyMode: mode,
          meters,
          expectedUpdatedAt: data.configuration?.updatedAt ?? null,
        }),
      });
      if (!r.success || !r.data) {
        setError(r.error?.message || 'Setup was not saved.');
        return;
      }
      setData({ ...data, configuration: r.data });
      setMeters(r.data.meters);
      setMode(r.data.supplyMode);
      setSaved('Saved for future shifts. To update today’s open shift, use the button shown below.');
      onSaved?.();
    } catch {
      setError('Save could not be confirmed. Refresh before retrying.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <details
      className="group rounded-xl border border-slate-200 bg-white overflow-hidden"
      data-testid="cng-configuration"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-sm font-semibold text-[#17365D] hover:bg-slate-50 transition-colors">
        <span className="inline-flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span>CNG Meter Setup (Admin)</span>
          <span className="text-xs font-normal text-slate-500">
            · {data.configuration ? `${data.configuration.meters.length} meter(s) · ${mode === 'PIPELINE' ? 'Pipeline' : 'Cascade'}` : 'Not set up yet'}
          </span>
        </span>
        <span className="text-xs font-medium text-[#17365D] group-open:hidden">Open setup</span>
        <span className="hidden text-xs font-medium text-slate-500 group-open:inline">Hide</span>
      </summary>

      <div className="border-t border-slate-200 p-5 space-y-4">
        <p className="text-xs text-slate-600">
          Set your CNG supply type and list each physical sales meter (one row per meter).
        </p>

        <label className="block max-w-sm space-y-1.5 text-xs font-semibold text-slate-700">
          <span>Supply type</span>
          <select
            className={fieldClass}
            disabled={!canWrite || busy}
            value={mode}
            onChange={(e) => setMode(e.target.value as CngSupplyMode)}
          >
            <option value="PIPELINE">Pipeline CNG (direct line)</option>
            <option value="CASCADE">Cascade CNG (mobile tanker stock)</option>
          </select>
        </label>

        <div className="space-y-2.5">
          {meters.map((m, i) => (
            <div key={i} className="grid gap-2.5 sm:grid-cols-[1fr_1.5fr_auto] items-end">
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Meter ID / Serial</span>
                <input
                  className={fieldClass}
                  value={m.id}
                  disabled={!canWrite || busy}
                  onChange={(e) => change(i, 'id', e.target.value)}
                  placeholder="e.g. Meter-01"
                />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                <span>Dispenser / Nozzle name</span>
                <input
                  className={fieldClass}
                  value={m.label}
                  disabled={!canWrite || busy}
                  onChange={(e) => change(i, 'label', e.target.value)}
                  placeholder="e.g. CNG Pump 1 / N1 & N2"
                />
              </label>
              {canWrite && (
                <button
                  type="button"
                  disabled={busy || meters.length === 1}
                  onClick={() => setMeters((x) => x.filter((_, j) => j !== i))}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy || meters.length >= 64}
              onClick={() => setMeters((x) => [...x, blank()])}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#17365D] hover:bg-slate-50 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add meter
            </button>
            <button
              type="button"
              disabled={busy || meters.some((m) => !m.id.trim() || !m.label.trim())}
              onClick={save}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#17365D] px-4 text-xs font-semibold text-white hover:bg-[#1e4677] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {busy ? 'Saving…' : 'Save Setup'}
            </button>
          </div>
        )}

        {saved && (
          <p role="status" className="text-xs font-medium text-emerald-700">
            {saved}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs font-medium text-red-700">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

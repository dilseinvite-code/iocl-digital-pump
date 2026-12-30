import React, { useState, useEffect } from 'react';
import { CngShiftWorkstream, type CngEvidence } from '../../../shared/cngWorkstream';
import { apiFetch } from '../../services/api';
import { parseMilliunits, formatMilliunits } from '../../../shared/precision';
import { calculateRevenuePaise, formatPaiseToMoney } from '../../../shared/financialUtils';
import { CheckCircle2, AlertTriangle, Save, Lock, Plus, Trash2 } from 'lucide-react';

const initial = (w: CngShiftWorkstream): CngEvidence =>
  w.evidence ?? {
    readings: w.meters.map((m) => ({
      meterId: m.id,
      openingKg: w.suggestedOpenings[m.id] ?? '',
      closingKg: '',
    })),
    gridIntakeKg: '',
    openingStockKg: '',
    closingStockKg: '',
    receipts: [],
    notes: '',
  };

const inputClass =
  'block w-full min-w-0 min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D] tabular-nums transition-colors placeholder:text-slate-400 focus:border-[#C45E15] focus:outline-none focus:ring-2 focus:ring-[#C45E15]/15 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600';

function amount(s: string) {
  try {
    const n = parseMilliunits(s);
    return Number.isSafeInteger(n) ? n : null;
  } catch {
    return null;
  }
}

function formatStockDiff(variance: number | null): { text: string; tone: 'neutral' | 'ok' | 'warn' } {
  if (variance === null) return { text: 'Enter stock & sales to check', tone: 'neutral' };
  if (variance === 0) return { text: 'Balanced (0.000 kg)', tone: 'ok' };
  const abs = formatMilliunits(Math.abs(variance));
  return variance > 0
    ? { text: `Excess +${abs} kg`, tone: 'warn' }
    : { text: `Shortage −${abs} kg`, tone: 'warn' };
}

export function CngWorkstreamPanel({
  workstream,
  canWrite,
  canFinalize,
  onSaved,
}: {
  workstream: CngShiftWorkstream;
  canWrite: boolean;
  canFinalize: boolean;
  onSaved: (w: CngShiftWorkstream) => void;
}) {
  const [entry, setEntry] = useState(() => initial(workstream));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    setEntry(initial(workstream));
    setError('');
    setConfirmed(false);
  }, [workstream.shiftId, workstream.revision]);

  const editable = canWrite && workstream.writable && !busy;
  const patch = (v: Partial<CngEvidence>) => {
    setEntry((e) => ({ ...e, ...v }));
    setConfirmed(false);
  };

  const rowSales = entry.readings.map((r) => {
    const a = amount(r.openingKg);
    const b = amount(r.closingKg);
    return a === null || b === null || b < a ? null : b - a;
  });

  const hasInvalidClosing = entry.readings.some((r) => {
    const a = amount(r.openingKg);
    const b = amount(r.closingKg);
    return r.openingKg.trim() !== '' && r.closingKg.trim() !== '' && a !== null && b !== null && b < a;
  });

  const total = rowSales.every((x) => x !== null)
    ? rowSales.reduce((a, b) => a! + b!, 0)
    : null;

  let revenue: string | null = null;
  try {
    if (total !== null) revenue = formatPaiseToMoney(calculateRevenuePaise(total, workstream.pricePaisePerUnit));
  } catch {
    // ignore formatting error on invalid intermediate input
  }

  const received = entry.receipts.reduce((sum, r) => sum + (amount(r.receivedKg) ?? 0), 0);
  const open = amount(entry.openingStockKg);
  const close = amount(entry.closingStockKg);
  const variance =
    total !== null &&
    open !== null &&
    close !== null &&
    entry.receipts.every((r) => !!r.reference.trim() && (amount(r.receivedKg) ?? 0) > 0)
      ? close - (open + received - total)
      : null;

  const diffDisplay = formatStockDiff(variance);

  const save = async (finalize: boolean) => {
    if (finalize && !confirmed) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<CngShiftWorkstream>(
        '/api/v1/shifts/' + encodeURIComponent(workstream.shiftId) + '/cng-workstream',
        {
          method: 'PUT',
          body: JSON.stringify({ revision: workstream.revision, finalize, evidence: entry }),
        },
      );
      if (!r.success || !r.data) {
        setError(r.error?.message || 'CNG entry was not saved.');
        return;
      }
      onSaved(r.data);
    } catch {
      setError('Save could not be confirmed. Refresh the page before retrying.');
    } finally {
      setBusy(false);
    }
  };

  const isCompleted = workstream.status === 'COMPLETED';
  const filledCount = entry.readings.filter((_, i) => rowSales[i] !== null).length;

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      data-testid="cng-workstream"
    >
      {/* Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-[#17365D]">
            1. CNG Meter Readings (kg)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {workstream.supplyMode === 'PIPELINE'
              ? 'Pipeline CNG · Enter opening and closing meter values below'
              : 'Cascade CNG · Enter meter values and cascade gas stock in kg'}
            {' · '}
            Rate: <strong className="text-[#17365D] tabular-nums">₹{formatPaiseToMoney(workstream.pricePaisePerUnit)} / kg</strong>
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
          {isCompleted ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Finalized &amp; locked
            </span>
          ) : !workstream.writable ? (
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <Lock className="h-4 w-4" aria-hidden="true" />
              Read-only
            </span>
          ) : (
            <span className="text-amber-700 tabular-nums">
              Pending · {filledCount}/{entry.readings.length} meters ready
            </span>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* Live Totals Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">Total gas sold</div>
            <div className="mt-1 text-2xl font-bold text-[#C45E15] tabular-nums">
              {total === null ? '—' : `${formatMilliunits(total)} kg`}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">Sales value</div>
            <div className="mt-1 text-2xl font-bold text-[#17365D] tabular-nums">
              {revenue === null ? '—' : `₹${revenue}`}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="text-xs font-medium text-slate-600">
              {workstream.supplyMode === 'PIPELINE' ? 'Meters completed' : 'Gas stock check'}
            </div>
            <div
              className={`mt-1 text-base font-bold tabular-nums leading-8 ${
                workstream.supplyMode === 'PIPELINE'
                  ? 'text-[#17365D]'
                  : diffDisplay.tone === 'ok'
                  ? 'text-emerald-700'
                  : diffDisplay.tone === 'warn'
                  ? 'text-amber-700'
                  : 'text-slate-500'
              }`}
            >
              {workstream.supplyMode === 'PIPELINE'
                ? `${filledCount} of ${entry.readings.length}`
                : diffDisplay.text}
            </div>
          </div>
        </div>

        {/* Helpful 1-line instruction */}
        {editable && (
          <p className="text-xs text-slate-600">
            Check the opening number from the previous shift on your physical meter, then enter the closing number.
          </p>
        )}

        {/* Meter Inputs Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Meter / Nozzle</th>
                <th className="px-4 py-3">Opening meter (kg)</th>
                <th className="px-4 py-3">Closing meter (kg)</th>
                <th className="px-4 py-3 text-right">Sold (kg)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {entry.readings.map((r, i) => {
                const a = amount(r.openingKg);
                const b = amount(r.closingKg);
                const rowBad = r.openingKg.trim() !== '' && r.closingKg.trim() !== '' && a !== null && b !== null && b < a;
                const meterLabel = workstream.meters.find((m) => m.id === r.meterId)?.label || r.meterId;
                return (
                  <tr key={r.meterId} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 align-middle">
                      <div className="font-semibold text-[#17365D]">{meterLabel}</div>
                      <div className="text-xs text-slate-500">{r.meterId}</div>
                    </td>
                    {(['openingKg', 'closingKg'] as const).map((k) => (
                      <td className="px-4 py-3 min-w-[140px] align-middle" key={k}>
                        <input
                          aria-label={r.meterId + ' ' + k}
                          inputMode="decimal"
                          disabled={!editable}
                          placeholder={k === 'openingKg' ? 'e.g. 10500.000' : 'e.g. 10750.500'}
                          className={`${inputClass} ${rowBad && k === 'closingKg' ? 'border-red-500 focus:border-red-600' : ''}`}
                          value={r[k]}
                          onChange={(e) =>
                            patch({
                              readings: entry.readings.map((m, j) => (j === i ? { ...m, [k]: e.target.value } : m)),
                            })
                          }
                        />
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right font-semibold tabular-nums align-middle whitespace-nowrap">
                      {rowBad ? (
                        <span className="text-xs font-semibold text-red-700">Closing &lt; Opening</span>
                      ) : rowSales[i] === null ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <span className="text-[#17365D]">{formatMilliunits(rowSales[i])}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {hasInvalidClosing && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Closing meter reading must be greater than or equal to opening reading.</span>
          </div>
        )}

        {/* Step 2: Optional Pipeline Intake OR Cascade Stock */}
        <div className="border-t border-slate-200 pt-5 space-y-4">
          {workstream.supplyMode === 'PIPELINE' ? (
            <div className="max-w-sm">
              <label className="block space-y-1.5 text-sm font-semibold text-[#17365D]">
                <span>
                  2. Gas received from pipeline (kg){' '}
                  <span className="font-normal text-slate-500">· Optional</span>
                </span>
                <input
                  className={inputClass}
                  inputMode="decimal"
                  disabled={!editable}
                  placeholder="Leave blank if not measured"
                  value={entry.gridIntakeKg}
                  onChange={(e) => patch({ gridIntakeKg: e.target.value })}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[#17365D]">2. Cascade gas stock &amp; deliveries (kg)</h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Enter gas weight in kg (not pressure or liquid dips).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
                {(['openingStockKg', 'closingStockKg'] as const).map((k, i) => (
                  <label key={k} className="block space-y-1.5 text-xs font-semibold text-slate-700">
                    <span>{i === 0 ? 'Opening gas stock (kg)' : 'Closing gas stock (kg)'}</span>
                    <input
                      className={inputClass}
                      disabled={!editable}
                      inputMode="decimal"
                      placeholder="e.g. 500.000"
                      value={entry[k]}
                      onChange={(e) => patch({ [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Gas deliveries received today ({entry.receipts.length})
                  </span>
                  {editable && (
                    <button
                      type="button"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50"
                      disabled={entry.receipts.length >= 64}
                      onClick={() => patch({ receipts: [...entry.receipts, { reference: '', receivedKg: '' }] })}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add delivery
                    </button>
                  )}
                </div>
                {entry.receipts.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No gas delivery added. Leave empty if no cascade tanker arrived.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {entry.receipts.map((r, i) => (
                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2" key={i}>
                        <input
                          aria-label="Receipt reference"
                          className={inputClass}
                          disabled={!editable}
                          value={r.reference}
                          placeholder="Invoice / delivery number"
                          onChange={(e) =>
                            patch({
                              receipts: entry.receipts.map((x, j) =>
                                i === j ? { ...x, reference: e.target.value } : x,
                              ),
                            })
                          }
                        />
                        <input
                          aria-label="Received KG"
                          inputMode="decimal"
                          className={inputClass}
                          disabled={!editable}
                          value={r.receivedKg}
                          placeholder="Received gas (kg)"
                          onChange={(e) =>
                            patch({
                              receipts: entry.receipts.map((x, j) =>
                                i === j ? { ...x, receivedKg: e.target.value } : x,
                              ),
                            })
                          }
                        />
                        {editable && (
                          <button
                            type="button"
                            onClick={() => patch({ receipts: entry.receipts.filter((_, j) => j !== i) })}
                            className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-xs text-slate-600">
                  Stock difference:{' '}
                  <strong
                    className={
                      diffDisplay.tone === 'ok'
                        ? 'text-emerald-700 tabular-nums'
                        : diffDisplay.tone === 'warn'
                        ? 'text-amber-700 tabular-nums'
                        : 'text-slate-500'
                    }
                  >
                    {diffDisplay.text}
                  </strong>
                </p>
              </div>
            </div>
          )}

          {/* Notes */}
          <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
            <span>
              Notes / remarks <span className="font-normal text-slate-500">· Optional</span>
            </span>
            <textarea
              rows={2}
              className={inputClass}
              disabled={!editable}
              maxLength={500}
              placeholder="Write any meter issue, power cut, or stock difference reason here"
              value={entry.notes}
              onChange={(e) => patch({ notes: e.target.value })}
            />
          </label>
        </div>

        {/* Step 3: Save & Finalize */}
        {canWrite && workstream.writable && (
          <div className="border-t border-slate-200 pt-4 space-y-3">
            {canFinalize && (
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#17365D] focus:ring-[#17365D]"
                />
                <span>
                  I have checked all physical meter readings above. Finalizing will lock this shift&apos;s CNG sales.
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => save(false)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                {busy ? 'Saving…' : 'Save Draft'}
              </button>

              {canFinalize && (
                <button
                  type="button"
                  disabled={busy || !confirmed || total === null || revenue === null || hasInvalidClosing}
                  onClick={() => save(true)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#C45E15] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#a94f10] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  {busy ? 'Finalizing…' : 'Finalize CNG Readings'}
                </button>
              )}
            </div>
          </div>
        )}

        {isCompleted && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>CNG readings are finalized and locked. Accounts will use these saved kg sales.</span>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </section>
  );
}

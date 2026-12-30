import React, { useState, useEffect } from 'react';
import { CngDailySummary } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { Calendar, BarChart3, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';

interface CngDailySummaryPanelProps {
  outletId: string;
  defaultDate: string;
  refreshTrigger?: number;
  independent?: boolean;
}

function formatSummaryVariance(raw: string | null | undefined, complete: boolean): { text: string; tone: 'neutral' | 'ok' | 'warn' } {
  if (!complete || raw == null) return { text: '—', tone: 'neutral' };
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return { text: `${raw} kg`, tone: 'neutral' };
  if (n === 0) return { text: 'Balanced (0 kg)', tone: 'ok' };
  const abs = Math.abs(n).toFixed(3);
  return n > 0 ? { text: `Excess +${abs} kg`, tone: 'warn' } : { text: `Shortage −${abs} kg`, tone: 'warn' };
}

export const CngDailySummaryPanel: React.FC<CngDailySummaryPanelProps> = ({
  outletId,
  defaultDate,
  refreshTrigger = 0,
  independent = false,
}) => {
  const [selectedDate, setSelectedDate] = useState(defaultDate);
  const [summary, setSummary] = useState<CngDailySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultDate) setSelectedDate(defaultDate);
  }, [defaultDate]);

  const loadSummary = async (date: string) => {
    if (!outletId || !date) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CngDailySummary>(
        `/api/v1/outlets/${outletId}/cng/daily-summary?businessDate=${date}`,
      );
      if (res.success && res.data) {
        setSummary(res.data);
      } else {
        setError(res.error?.message || 'Could not load daily CNG summary.');
        setSummary(null);
      }
    } catch (err: any) {
      setError(err.message || 'Network error loading daily summary.');
      setSummary(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedDate && outletId) loadSummary(selectedDate);
  }, [outletId, selectedDate, refreshTrigger]);

  const variance = summary
    ? formatSummaryVariance(summary.gridSalesVarianceKg, !!summary.gridDataComplete)
    : { text: '—', tone: 'neutral' as const };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#17365D]">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#17365D]">3. Daily CNG Summary</h2>
            <p className="text-xs text-slate-600">
              {independent
                ? 'Total finalized CNG sales saved for this day'
                : 'Total CNG sales and gas received for this day'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs text-[#17365D]">
            <Calendar className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <input
              type="date"
              aria-label="CNG summary business date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-xs font-medium text-[#17365D] focus:outline-none tabular-nums"
            />
          </label>
          <button
            type="button"
            onClick={() => loadSummary(selectedDate)}
            disabled={loading}
            aria-label="Refresh daily CNG summary"
            title="Refresh"
            className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-lg border border-slate-300 bg-white text-[#17365D] transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="p-5">
        {loading ? (
          <div role="status" className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
            Loading daily CNG summary…
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : !summary || summary.shiftCount === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
            No saved CNG sales for {selectedDate} yet.
          </div>
        ) : (
          <div className="space-y-4">
            {!independent && (
              summary.gridDataComplete ? (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <strong>Complete:</strong> Gas received is entered for all {summary.shiftCount} shift(s) on {summary.businessDate}.
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <strong>Gas received missing</strong> on one or more shifts, so full day balance is not checked yet.
                  </span>
                </div>
              )
            )}

            <div className={`grid grid-cols-1 gap-3 ${independent ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-xs font-medium text-slate-600">Total CNG sold</div>
                <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
                  {summary.totalMfmSalesKg} kg
                </div>
                <div className="text-xs text-slate-500">From {summary.shiftCount} shift(s)</div>
              </div>

              {!independent && (
                <>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="text-xs font-medium text-slate-600">Total gas received</div>
                    <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
                      {summary.gridDataComplete && summary.gridIntakeKg != null ? (
                        `${summary.gridIntakeKg} kg`
                      ) : (
                        <span className="text-sm font-semibold text-amber-700">Not entered</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">Pipeline intake</div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="text-xs font-medium text-slate-600">Received vs sold</div>
                    <div
                      className={`mt-1 text-lg font-bold tabular-nums ${
                        variance.tone === 'ok'
                          ? 'text-emerald-700'
                          : variance.tone === 'warn'
                          ? 'text-amber-700'
                          : 'text-slate-400 font-normal text-base'
                      }`}
                    >
                      {variance.text}
                    </div>
                    <div className="text-xs text-slate-500">
                      {summary.gridDataComplete ? 'Day balance check' : 'Needs gas received'}
                    </div>
                  </div>
                </>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-xs font-medium text-slate-600">Shifts counted</div>
                <div className="mt-1 text-xl font-bold text-[#17365D] tabular-nums">
                  {summary.shiftCount}
                </div>
                <div className="text-xs text-slate-500 tabular-nums">{summary.businessDate}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

import React from 'react';
import { CngPressureReading, OperationalShift } from '../../../shared/types';
import { Gauge, Plus, Edit2, Trash2, Clock } from 'lucide-react';

interface CngPressurePanelProps {
  shiftId: string;
  shiftStatus: OperationalShift['status'];
  readings: CngPressureReading[];
  canWrite: boolean;
  onAddClick: () => void;
  onEditClick: (reading: CngPressureReading) => void;
  onDeleteClick: (readingId: string) => void;
  deletingId: string | null;
}

function formatIsoToReadable(isoStr: string): string {
  if (!isoStr) return '—';
  try {
    const d = new Date(isoStr);
    return isNaN(d.getTime())
      ? isoStr
      : d.toLocaleString(undefined, {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        });
  } catch {
    return isoStr;
  }
}

export const CngPressurePanel: React.FC<CngPressurePanelProps> = ({
  shiftStatus,
  readings,
  canWrite,
  onAddClick,
  onEditClick,
  onDeleteClick,
  deletingId,
}) => {
  const isEditable = canWrite && shiftStatus === 'OPEN';

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
            <Gauge className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#17365D]">
              2. Pressure Log ({readings.length})
            </h2>
            <p className="text-xs text-slate-600">
              Compressor suction, discharge, and cascade pressure checks
            </p>
          </div>
        </div>

        {isEditable && (
          <button
            type="button"
            onClick={onAddClick}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#17365D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e4677] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Pressure</span>
          </button>
        )}
      </div>

      <div className="p-5">
        {readings.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
            <Gauge className="h-7 w-7 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-700">No pressure readings added yet</p>
            {isEditable && (
              <p className="text-xs text-slate-500">
                Use &quot;Add Pressure&quot; if you want to log a compressor or cascade reading for this shift.
              </p>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div
              className="hidden md:block overflow-x-auto rounded-lg border border-slate-200"
              role="region"
              aria-label="Compressor pressure readings"
              tabIndex={0}
            >
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Unit</th>
                    <th className="py-3 px-4 text-right">Suction</th>
                    <th className="py-3 px-4 text-right">Discharge</th>
                    <th className="py-3 px-4 text-right">Cascade</th>
                    <th className="py-3 px-4">Notes</th>
                    {isEditable && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {readings.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap tabular-nums">
                        {formatIsoToReadable(r.recordedAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-sky-800 whitespace-nowrap">
                        {r.pressureUnit}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-[#17365D] tabular-nums">
                        {r.suctionPressure ?? <span className="font-normal text-slate-400">—</span>}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-[#17365D] tabular-nums">
                        {r.dischargePressure ?? <span className="font-normal text-slate-400">—</span>}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-[#17365D] tabular-nums">
                        {r.cascadePressure ?? <span className="font-normal text-slate-400">—</span>}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px] truncate" title={r.notes || undefined}>
                        {r.notes || <span className="text-slate-400">—</span>}
                      </td>
                      {isEditable && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onEditClick(r)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-[#17365D] transition-colors"
                              aria-label="Edit pressure reading"
                              title="Edit"
                            >
                              <Edit2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteClick(r.id)}
                              disabled={deletingId === r.id}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-red-50 hover:text-red-700 transition-colors disabled:opacity-50"
                              aria-label="Delete pressure reading"
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-3">
              {readings.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-200">
                    <span className="inline-flex items-center gap-1.5 text-slate-700 tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      {formatIsoToReadable(r.recordedAt)}
                    </span>
                    <span className="font-semibold text-sky-800">{r.pressureUnit}</span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-md bg-white border border-slate-200 p-2">
                      <div className="text-[11px] text-slate-500">Suction</div>
                      <div className="mt-0.5 text-sm font-bold text-[#17365D] tabular-nums">
                        {r.suctionPressure ?? '—'}
                      </div>
                    </div>
                    <div className="rounded-md bg-white border border-slate-200 p-2">
                      <div className="text-[11px] text-slate-500">Discharge</div>
                      <div className="mt-0.5 text-sm font-bold text-[#17365D] tabular-nums">
                        {r.dischargePressure ?? '—'}
                      </div>
                    </div>
                    <div className="rounded-md bg-white border border-slate-200 p-2">
                      <div className="text-[11px] text-slate-500">Cascade</div>
                      <div className="mt-0.5 text-sm font-bold text-[#17365D] tabular-nums">
                        {r.cascadePressure ?? '—'}
                      </div>
                    </div>
                  </div>

                  {r.notes && <p className="text-xs text-slate-600">{r.notes}</p>}

                  {isEditable && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => onEditClick(r)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#17365D] hover:bg-slate-50"
                      >
                        <Edit2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteClick(r.id)}
                        disabled={deletingId === r.id}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
};

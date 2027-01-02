import type { OperationalShift } from '../../shared/types';

export type WorkbenchSelection = { outletId: string; businessDate: string; shiftId: string | null; receiptId?: string };
export type WorkbenchPage = 'date-progress' | 'daily-ops' | 'stock-ops' | 'fuel-receipts' | 'independent-fuel-receipts' | 'financials' | 'dsr-reports' | 'cng-ops' | 'equipment-ops' | 'hr-workforce' | 'payroll' | 'municipal-taxes' | 'utilities-ops' | 'nfr-ops' | 'whatsapp-alerts';

export function resolveWorkbenchShift(shifts: OperationalShift[], outletId: string, selection: WorkbenchSelection | null, fallback: 'open' | 'latest' = 'open'): OperationalShift | null {
  const allowed = shifts.filter(s => s.outletId === outletId);
  if (selection?.outletId === outletId) {
    if (selection.shiftId) return allowed.find(s => s.id === selection.shiftId && s.businessDate === selection.businessDate) || null;
    return allowed.find(s => s.businessDate === selection.businessDate && s.status === 'OPEN')
      || allowed.find(s => s.businessDate === selection.businessDate) || null;
  }
  return (fallback === 'open' ? allowed.find(s => s.status === 'OPEN') : undefined) || allowed[0] || null;
}

export function toWorkbenchSelection(shift: Pick<OperationalShift,'id'|'outletId'|'businessDate'>): WorkbenchSelection {
  return {outletId:shift.outletId,businessDate:shift.businessDate,shiftId:shift.id};
}

/** Preserves first occurrence order while guaranteeing unique IDs for React keys and selectors. */
export function dedupeById<T>(items: T[], getId: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const id = getId(item);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

import type { FuelReceipt, OperationalShiftTankSnapshot } from '../../shared/types';
import { formatMilliunits, parseMilliunits } from '../../shared/precision';

export interface ReceivingTankDraft {
  tankId: string;
  invoiceQuantity: string;
  density: string;
  invoiceDensity: string;
  temperature: string;
}
export const emptyReceivingTank = (): ReceivingTankDraft => ({
  tankId: '', invoiceQuantity: '', density: '', invoiceDensity: '', temperature: '',
});

export function fuelLabel(code?: string, name?: string) {
  const labels: Record<string, string> = { MS: 'Petrol', HSD: 'Diesel', XP95: 'XP95', XP100: 'XP100' };
  return labels[code?.toUpperCase() || ''] || name || code || 'Fuel';
}

export function eligibleReceivingTanks(tanks: OperationalShiftTankSnapshot[], rows: ReceivingTankDraft[], index: number) {
  return tanks.filter(t => t.productUnit === 'LITRE' && !rows.some((r, i) => i !== index && r.tankId === t.tankId));
}

function decimal(value: string, positive = false): number | null {
  try {
    const n = parseMilliunits(value);
    return Number.isSafeInteger(n) && (!positive || n > 0) ? n : null;
  } catch { return null; }
}

export function prepareReceivingTankLines(rows: ReceivingTankDraft[], tanks: OperationalShiftTankSnapshot[]) {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!rows.length) return fail('Add at least one receiving tank.');
  const seen = new Set<string>();
  const lines = [];
  let total = 0;
  for (const [i, row] of rows.entries()) {
    const tank = tanks.find(t => t.tankId === row.tankId && t.productUnit === 'LITRE');
    if (!tank) return fail('Choose a receiving tank for allocation ' + (i + 1) + '.');
    if (seen.has(tank.tankId)) return fail('Tank #' + tank.tankNumber + ' is already on this invoice. Enter its combined quantity once.');
    seen.add(tank.tankId);
    const quantity = decimal(row.invoiceQuantity, true);
    if (quantity === null) return fail('Enter a positive quantity in litres for Tank #' + tank.tankNumber + ' (up to 3 decimals).');
    for (const [label, value] of [['observed density', row.density], ['invoice density', row.invoiceDensity], ['temperature', row.temperature]]) {
      if (value.trim() && decimal(value) === null) return fail('Check ' + label + ' for Tank #' + tank.tankNumber + ' (up to 3 decimals).');
    }
    total += quantity;
    if (!Number.isSafeInteger(total)) return fail('Check the allocated invoice quantity.');
    lines.push({ tankId: tank.tankId, productId: tank.productId, invoiceQuantity: row.invoiceQuantity.trim(),
      density: row.density.trim() || null, invoiceDensity: row.invoiceDensity.trim() || null, temperature: row.temperature.trim() || null });
  }
  return { ok: true as const, lines, total };
}

export function allocationSummary(rows: ReceivingTankDraft[], tanks: OperationalShiftTankSnapshot[]) {
  const totals = new Map<string, { label: string; quantity: number }>();
  let total = 0;
  for (const row of rows) {
    const t = tanks.find(t => t.tankId === row.tankId && t.productUnit === 'LITRE');
    const q = decimal(row.invoiceQuantity, true);
    if (!t || q === null) continue;
    total += q;
    const previous = totals.get(t.productId)?.quantity || 0;
    totals.set(t.productId, { label: fuelLabel(t.productCode, t.productName), quantity: previous + q });
  }
  return { total: formatMilliunits(total), products: [...totals.values()].map(p => ({ label: p.label, quantity: formatMilliunits(p.quantity) })) };
}

export function receiptStatusLabel(status: FuelReceipt['status']) {
  return ({ ARRIVED: 'Awaiting verification', VERIFIED: 'Decantation pending', DECANTED: 'Awaiting completion', COMPLETED: 'Completed', CANCELLED: 'Cancelled' })[status];
}
export function receiptNextAction(status: FuelReceipt['status'], ready: boolean) {
  if (status === 'ARRIVED') return 'Verify tanker & invoice';
  if (status === 'VERIFIED') return ready ? 'Confirm unloading' : 'Record tank readings';
  if (status === 'DECANTED') return ready ? 'Review & complete receipt' : 'Finish tank readings';
  return 'View saved details';
}

export function canEditReceiptDetails(r:FuelReceipt){return ['ARRIVED','VERIFIED'].includes(r.status)&&!r.decantationStartedAt&&!r.decantationCompletedAt&&!(r.lines||[]).some(l=>l.postDecantReadingId||l.measuredReceivedQuantityMilliunits!=null);}

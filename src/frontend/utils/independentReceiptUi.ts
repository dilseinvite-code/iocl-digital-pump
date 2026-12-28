import { formatMilliunits, parseMilliunits } from '../../shared/precision';
import {
  INDEPENDENT_RECEIPT_CUTOVER,
  type IndependentLine,
  type IndependentReceiptInput,
  type IndependentReceiptRecord,
  type LegacyFuelReceiptSummary,
} from '../../shared/independentFuelReceipt';

export function todayIst(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function nowIstDateTime(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}`;
}

export function dateOffsetFromToday(days: number): string {
  const base = Date.parse(`${todayIst()}T00:00:00Z`);
  return new Date(base + days * 86400000).toISOString().slice(0, 10);
}

export function defaultFromDate(): string {
  const oldest = dateOffsetFromToday(-92);
  return oldest > INDEPENDENT_RECEIPT_CUTOVER ? oldest : INDEPENDENT_RECEIPT_CUTOVER;
}

export function monthStartIst(): string {
  return `${todayIst().slice(0, 7)}-01`;
}

export function formatReadableDate(dateStr?: string | null): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return 'Not recorded';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatReadableIstDateTime(value?: string | null): string {
  if (!value) return 'Not recorded';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    const parsed = new Date(`${value}:00+05:30`);
    if (!Number.isNaN(parsed.getTime())) {
      return `${new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      }).format(parsed)} IST`;
    }
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(parsed)} IST`;
}

export function safeMilliunits(raw?: string | null): number | null {
  if (!raw || !raw.trim()) return null;
  try {
    const value = parseMilliunits(raw.trim());
    return Number.isSafeInteger(value) ? value : null;
  } catch {
    return null;
  }
}

export function computeUnloadingDuration(startAt: string, endAt: string): { label: string; isError: boolean } | null {
  if (!startAt || !endAt) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(endAt)) {
    return null;
  }
  const start = Date.parse(`${startAt}:00+05:30`);
  const end = Date.parse(`${endAt}:00+05:30`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const diffMin = Math.round((end - start) / 60000);
  if (diffMin < 0) return { label: 'End time is before start time', isError: true };
  if (diffMin === 0) return { label: '0 min', isError: false };
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours === 0) return { label: `${mins} min`, isError: false };
  if (mins === 0) return { label: `${hours} hr`, isError: false };
  return { label: `${hours} hr ${mins} min`, isError: false };
}

export function computeDipDelta(before?: string, after?: string): { formatted: string; numeric: number } | null {
  const b = safeMilliunits(before);
  const a = safeMilliunits(after);
  if (b === null || a === null) return null;
  const diff = a - b;
  const prefix = diff > 0 ? '+' : '';
  return { formatted: `${prefix}${formatMilliunits(diff)}`, numeric: diff };
}

export function computeShortageGain(invoiceQty?: string, receivedQty?: string): {
  diffMilliunits: number;
  diffText: string;
  pctText: string;
  tone: 'neutral' | 'gain' | 'short';
  label: string;
} | null {
  const inv = safeMilliunits(invoiceQty);
  const rec = safeMilliunits(receivedQty);
  if (inv === null || rec === null || inv <= 0) return null;
  const diff = rec - inv;
  const pct = (diff / inv) * 100;
  const sign = diff > 0 ? '+' : '';
  const pctText = `${sign}${pct.toFixed(2)}%`;
  if (diff === 0) {
    return { diffMilliunits: 0, diffText: '0.000 L', pctText: '0.00%', tone: 'neutral', label: 'Exact match' };
  }
  if (diff > 0) {
    return { diffMilliunits: diff, diffText: `${sign}${formatMilliunits(diff)} L`, pctText, tone: 'gain', label: 'Gain' };
  }
  return { diffMilliunits: diff, diffText: `${formatMilliunits(diff)} L`, pctText, tone: 'short', label: 'Shortage' };
}

export function computeLineAllocationStatus(line: IndependentLine): {
  isInvoiceBasis: boolean;
  targetMilliunits: number | null;
  allocatedMilliunits: number;
  remainingMilliunits: number | null;
  balanced: boolean;
} {
  const isInvoiceBasis = line.quantityBasis === 'INVOICE';
  const targetMilliunits = safeMilliunits(isInvoiceBasis ? line.invoiceQty : line.receivedQty);
  let allocatedMilliunits = 0;
  for (const a of line.allocations) {
    const q = safeMilliunits(a.qty);
    if (q !== null) allocatedMilliunits += q;
  }
  const remainingMilliunits = targetMilliunits === null ? null : targetMilliunits - allocatedMilliunits;
  return {
    isInvoiceBasis,
    targetMilliunits,
    allocatedMilliunits,
    remainingMilliunits,
    balanced: targetMilliunits !== null && targetMilliunits > 0 && remainingMilliunits === 0 && line.allocations.length > 0,
  };
}

export function formatLitres(milliunits: number): string {
  return `${formatMilliunits(milliunits)} L`;
}

export function sealLabel(seal: IndependentReceiptInput['seal']): string {
  if (seal === 'INTACT') return 'Intact';
  if (seal === 'EXCEPTION') return 'Seal issue';
  return 'Not checked yet';
}

export function independentStatusMeta(record: IndependentReceiptRecord): {
  label: string;
  detail: string;
  tone: 'amber' | 'emerald' | 'blue';
} {
  if (record.status === 'DRAFT') {
    return { label: 'Pending draft', detail: 'Needs review & lock', tone: 'amber' };
  }
  if (record.payload.lines.some((l) => l.quantityBasis === 'INVOICE')) {
    return { label: 'Reviewed · Invoice basis', detail: 'Not dip-posted', tone: 'blue' };
  }
  return { label: 'Reviewed & locked', detail: 'See daily DSR', tone: 'emerald' };
}

export function legacyStatusLabel(status: LegacyFuelReceiptSummary['status']): string {
  const map: Record<LegacyFuelReceiptSummary['status'], string> = {
    ARRIVED: 'Arrived',
    VERIFIED: 'Verified',
    DECANTED: 'Decanted',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
  };
  return map[status] || status;
}

export function legacyStatusTone(status: LegacyFuelReceiptSummary['status']): 'amber' | 'emerald' | 'slate' | 'red' {
  if (status === 'COMPLETED') return 'emerald';
  if (status === 'CANCELLED') return 'red';
  return 'amber';
}

export function stepForIssuePath(path: string): 1 | 2 | 3 {
  if (path.includes('.allocations') || path === 'remarks' || path === 'reason') return 3;
  if (path.startsWith('lines.')) return 2;
  return 1;
}

export function lineMissingCountForStep2(line: IndependentLine): number {
  let missing = 0;
  if (!line.tankId) missing++;
  if (!safeMilliunits(line.invoiceQty) || (safeMilliunits(line.invoiceQty) ?? 0) <= 0) missing++;
  if (line.quantityBasis === 'INVOICE') {
    if (!line.missingDipReason || line.missingDipReason.trim().length < 10) missing++;
    if (!line.source.trim()) missing++;
  } else {
    for (const k of ['preDip', 'preWater', 'preAt', 'postDip', 'postWater', 'postAt', 'density', 'invoiceDensity', 'temperature', 'receivedQty', 'source'] as const) {
      if (!line[k] || !line[k].trim()) missing++;
    }
  }
  return missing;
}

export function recordTotalInvoiceMilliunits(record: IndependentReceiptRecord): number {
  return record.payload.lines.reduce((sum, l) => sum + (safeMilliunits(l.invoiceQty) ?? 0), 0);
}

export function recordTotalReceivedMilliunits(record: IndependentReceiptRecord): number | null {
  let hasAny = false;
  let total = 0;
  for (const l of record.payload.lines) {
    const q = safeMilliunits(l.receivedQty);
    if (q !== null) {
      hasAny = true;
      total += q;
    }
  }
  return hasAny ? total : null;
}

export function sealHint(seal: IndependentReceiptInput['seal']): string {
  if (seal === 'INTACT') return 'All tanker seals OK';
  if (seal === 'EXCEPTION') return 'Broken or mismatch';
  return 'Not verified yet';
}

export function isLineBlank(line: IndependentLine): boolean {
  return (
    !line.invoiceQty.trim() &&
    !line.preDip.trim() &&
    !line.preWater.trim() &&
    !line.preAt.trim() &&
    !line.postDip.trim() &&
    !line.postWater.trim() &&
    !line.postAt.trim() &&
    !line.density.trim() &&
    !line.invoiceDensity.trim() &&
    !line.temperature.trim() &&
    !line.receivedQty.trim() &&
    !line.source.trim() &&
    line.allocations.length === 0
  );
}

export function firstIncompleteStep(draft: IndependentReceiptInput): 1 | 2 | 3 {
  if (!draft.ttNumber.trim() || !draft.invoiceNumber.trim() || !draft.invoiceDate || !draft.arrivalAt) {
    return 1;
  }
  if (draft.lines.some((l) => lineMissingCountForStep2(l) > 0)) {
    return 2;
  }
  return 3;
}


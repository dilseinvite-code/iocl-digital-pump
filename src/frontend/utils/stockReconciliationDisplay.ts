import type { DailyFuelSummary, DailyProductSummary, ShiftStockSummary } from '../../shared/types';
import { formatMilliunits } from '../../shared/precision';
import type { StockStage } from './stockWorkflow';

export type DailyStockTankRow = Extract<
  NonNullable<DailyFuelSummary['dailyStockReconciliation']>,
  { status: 'CALCULATED' }
>['tanks'][number];

export interface DailyProductStockTotal {
  productId: string;
  productCode: string;
  productName: string;
  openingMilliunits: number;
  receiptsMilliunits: number;
  netSalesMilliunits: number;
  bookClosingMilliunits: number;
  physicalClosingMilliunits: number;
  varianceMilliunits: number;
}

export const INDEPENDENT_RECEIPT_CUTOVER_DATE = '2026-12-01';

export type VarianceTone = 'success' | 'error' | 'warning' | 'neutral';

export interface VarianceDisplay {
  label: string;
  shortLabel: string;
  amountLabel: string;
  tone: VarianceTone;
  statusMismatch?: boolean;
}

export interface StockSummaryTotals {
  openingMilliunits: number | null;
  receivedMilliunits: number;
  salesMilliunits: number;
  varianceMilliunits: number | null;
  missingCount: number;
  tankCount: number;
}

/**
 * Returns true when the operational shift's business date falls on or after
 * the independent Fuel Receipt & Decantation cutover (1 December 2026).
 */
export function isIndependentCutoverDate(businessDate?: string | null): boolean {
  if (!businessDate || typeof businessDate !== 'string') return false;
  return businessDate.trim().slice(0, 10) >= INDEPENDENT_RECEIPT_CUTOVER_DATE;
}

/**
 * Returns the ordered workflow steps shown to the operator:
 * - Dec 2026+ dates: guided 1-2-3 daily view (Opening Dip -> Closing Dip -> Stock Check)
 * - Pre-Dec 2026 historical shifts: full 4 steps including legacy Fuel Receipts
 */
export function getVisibleStockStages(isIndependentDate: boolean): StockStage[] {
  return isIndependentDate
    ? ['OPENING', 'CLOSING', 'RECONCILIATION']
    : ['OPENING', 'RECEIPTS', 'CLOSING', 'RECONCILIATION'];
}

/**
 * Safely parses a signed decimal string (up to 3 decimals) into integer milliunits
 * without floating-point rounding drift.
 */
export function parseDecimalToMilliunitsSafe(raw?: string | null): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replaceAll(',', '').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = Number(match[2]);
  const frac = (match[3] || '').padEnd(3, '0').slice(0, 3);
  const milli = whole * 1000 + Number(frac);
  if (!Number.isSafeInteger(milli)) return null;
  return sign * milli;
}

/**
 * Formats integer milliunits into a readable Indian-locale litre value.
 * Trims trailing zeros beyond 1–2 decimals only when whole; keeps up to 3 decimals.
 */
export function formatLitresClean(milliunits: number | null | undefined, suffix = 'L'): string {
  if (milliunits === null || milliunits === undefined || !Number.isFinite(milliunits)) return '—';
  const abs = Math.abs(milliunits);
  const formatted = (abs / 1000).toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1000 === 0 ? 0 : 1,
    maximumFractionDigits: 3,
  });
  const sign = milliunits < 0 ? '−' : '';
  return suffix ? `${sign}${formatted} ${suffix}` : `${sign}${formatted}`;
}

/**
 * Formats a signed litre difference cleanly with explicit + / − sign.
 */
export function formatSignedLitresClean(milliunits: number | null | undefined): string {
  if (milliunits === null || milliunits === undefined || !Number.isFinite(milliunits)) return 'Dip missing';
  if (milliunits === 0) return '0 L';
  const abs = Math.abs(milliunits);
  const formatted = (abs / 1000).toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1000 === 0 ? 0 : 1,
    maximumFractionDigits: 3,
  });
  return milliunits > 0 ? `+${formatted} L` : `−${formatted} L`;
}

/**
 * Formats a shift-level or daily tank variance into plain operator language:
 * "Balanced", "Excess +12.5 L", "Shortage −8 L", or "Dip missing".
 */
export function formatVarianceDisplay(
  varianceMilliunits: number | null | undefined,
  status?: string | null
): VarianceDisplay {
  if (varianceMilliunits === null || varianceMilliunits === undefined || !Number.isFinite(varianceMilliunits)) {
    return {
      label: 'Dip missing',
      shortLabel: 'Dip missing',
      amountLabel: '—',
      tone: 'warning',
    };
  }
  const normalizedStatus = (status || '').toUpperCase();
  const expectedStatus = varianceMilliunits === 0 ? 'BALANCED' : varianceMilliunits > 0 ? 'GAIN' : 'LOSS';
  const statusMismatch = Boolean(normalizedStatus && normalizedStatus !== expectedStatus);
  const warning = statusMismatch ? { statusMismatch: true as const, tone: 'warning' as const } : {};
  if (varianceMilliunits === 0) {
    return {
      label: 'Balanced',
      shortLabel: 'Balanced',
      amountLabel: '0 L',
      tone: 'success',
      ...warning,
    };
  }
  if (varianceMilliunits > 0) {
    const amt = formatSignedLitresClean(Math.abs(varianceMilliunits));
    return {
      label: `Excess ${amt}`,
      shortLabel: 'Excess',
      amountLabel: amt,
      tone: 'success',
      ...warning,
    };
  }
  const amt = formatSignedLitresClean(-Math.abs(varianceMilliunits));
  return {
    label: `Shortage ${amt}`,
    shortLabel: 'Shortage',
    amountLabel: amt,
    tone: 'error',
    ...warning,
  };
}

/**
 * Convenience wrapper for ShiftStockSummary string variance rows.
 */
export function formatVarianceFromString(
  varianceStr?: string | null,
  status?: string | null
): VarianceDisplay {
  return formatVarianceDisplay(parseDecimalToMilliunitsSafe(varianceStr), status);
}

/**
 * Translates internal backend daily reconciliation basis codes into plain English.
 */
export function formatDailyStockBasisLabel(basis?: string | null): string {
  if (!basis) return 'Daily stock verified';
  const map: Record<string, string> = {
    REVIEWED_MEASURED: 'Verified from measured tanker dips',
    MIXED_MEASURED: 'Verified from measured tanker dips and historical receipts',
    LEGACY_MEASURED: 'Verified from measured shift receipts',
    REVIEWED_INVOICE: 'Verified from invoice register',
    CONFIRMED_INDEPENDENT: 'Verified from independent receipt register',
    CONFIRMED_INDEPENDENT_INVOICE: 'Verified from invoice register',
    CONFIRMED_NO_DELIVERY: 'Confirmed — no tanker delivery on this date',
    NO_DELIVERY_CONFIRMED: 'Confirmed — no tanker delivery on this date',
    MIXED_REVIEWED_AND_LEGACY: 'Verified from tanker dips and historical receipts',
    LEGACY_AND_INDEPENDENT: 'Verified from tanker dips and historical receipts',
  };
  const key = basis.trim().toUpperCase();
  if (map[key]) return map[key];
  const readable = key.toLowerCase().replaceAll('_', ' ');
  return `Verified (${readable.charAt(0).toUpperCase()}${readable.slice(1)})`;
}

/**
 * Translates internal fuel quality enum codes into plain words.
 */
export function formatQualityStatusLabel(status?: string | null): string {
  switch ((status || '').toUpperCase()) {
    case 'PASS':
      return 'Passed';
    case 'OUT_OF_TOLERANCE':
      return 'Out of range';
    case 'PENDING':
      return 'Not checked';
    case 'NOT_APPLICABLE':
      return 'Not required';
    default:
      return status ? status.toLowerCase().replaceAll('_', ' ') : 'Not checked';
  }
}

/**
 * Computes the 4-figure summary strip totals for a Daily Stock Check.
 */
export function summarizeDailyTanks(tanks: DailyStockTankRow[]): StockSummaryTotals {
  let opening = 0;
  let received = 0;
  let sales = 0;
  let variance = 0;
  let missingCount = 0;
  let hasOpening = true;
  for (const t of tanks) {
    if (typeof t.openingMilliunits === 'number') opening += t.openingMilliunits;
    else hasOpening = false;
    received += t.receiptsMilliunits || 0;
    sales += t.netSalesMilliunits || 0;
    if (typeof t.varianceMilliunits === 'number') variance += t.varianceMilliunits;
    else missingCount += 1;
  }
  return {
    openingMilliunits: tanks.length > 0 && hasOpening ? opening : null,
    receivedMilliunits: received,
    salesMilliunits: sales,
    varianceMilliunits: tanks.length > 0 && missingCount === 0 ? variance : null,
    missingCount,
    tankCount: tanks.length,
  };
}

/**
 * Groups calculated daily tank rows into plain fuel-wise totals (MS, HSD, XP95, etc.).
 */
export function groupDailyTanksByProduct(
  tanks: DailyStockTankRow[],
  byProduct: DailyProductSummary[] = []
): DailyProductStockTotal[] {
  const map = new Map<string, DailyProductStockTotal>();
  for (const t of tanks) {
    const existing = map.get(t.productId);
    if (existing) {
      existing.openingMilliunits += t.openingMilliunits;
      existing.receiptsMilliunits += t.receiptsMilliunits;
      existing.netSalesMilliunits += t.netSalesMilliunits;
      existing.bookClosingMilliunits += t.bookClosingMilliunits;
      existing.physicalClosingMilliunits += t.physicalClosingMilliunits;
      existing.varianceMilliunits += t.varianceMilliunits;
    } else {
      const meta = byProduct.find(p => p.productId === t.productId);
      map.set(t.productId, {
        productId: t.productId,
        productCode: meta?.productCode || t.productId,
        productName: meta?.productName || '',
        openingMilliunits: t.openingMilliunits,
        receiptsMilliunits: t.receiptsMilliunits,
        netSalesMilliunits: t.netSalesMilliunits,
        bookClosingMilliunits: t.bookClosingMilliunits,
        physicalClosingMilliunits: t.physicalClosingMilliunits,
        varianceMilliunits: t.varianceMilliunits,
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Computes the 4-figure summary strip totals for a Shift Stock Reconciliation report.
 */
export function summarizeShiftReconciliation(report: ShiftStockSummary | null): StockSummaryTotals | null {
  if (!report || !Array.isArray(report.byTank) || report.byTank.length === 0) return null;
  let opening = 0;
  let received = 0;
  let sales = 0;
  let variance = 0;
  let missingCount = 0;
  let allHaveOpening = true;
  for (const t of report.byTank) {
    const o = parseDecimalToMilliunitsSafe(t.openingStockStr);
    if (o !== null) opening += o;
    else allHaveOpening = false;
    received += parseDecimalToMilliunitsSafe(t.receiptQuantityStr) ?? 0;
    sales += parseDecimalToMilliunitsSafe(t.salesQuantityStr) ?? 0;
    const v = parseDecimalToMilliunitsSafe(t.varianceStr);
    if (v !== null) variance += v;
    else missingCount += 1;
  }
  return {
    openingMilliunits: allHaveOpening ? opening : null,
    receivedMilliunits: received,
    salesMilliunits: sales,
    varianceMilliunits: missingCount === 0 ? variance : null,
    missingCount,
    tankCount: report.byTank.length,
  };
}

/**
 * Short plain-language summary for the Reconciliation step tile.
 */
export function formatPlainStockCheckProgress(
  tanks: DailyStockTankRow[] | null,
  report: ShiftStockSummary | null,
  reportAvailable: boolean,
  independentDay = false
): string {
  if (tanks && tanks.length > 0) {
    const totals = summarizeDailyTanks(tanks);
    if (totals.missingCount > 0) return `${totals.missingCount} tank dip missing`;
    return formatVarianceDisplay(totals.varianceMilliunits).label;
  }
  if (independentDay) return 'Daily stock pending / not verified';
  if (!reportAvailable) return 'Not checked yet';
  const shiftTotals = summarizeShiftReconciliation(report);
  if (!shiftTotals) return 'Not checked yet';
  if (shiftTotals.missingCount > 0) return `${shiftTotals.missingCount} tank dip missing`;
  return formatVarianceDisplay(shiftTotals.varianceMilliunits).label;
}

/**
 * Formats an existing milliunit string value or falls back to an em dash.
 */
export function formatStringLitres(raw?: string | null): string {
  const parsed = parseDecimalToMilliunitsSafe(raw);
  if (parsed === null) return '—';
  return `${formatMilliunits(parsed)} L`;
}

/** Daily verification and historical shift reconciliation must never be interchangeable. */
export function selectPrimaryStockTotals(independentDay: boolean, daily: StockSummaryTotals | null, historical: StockSummaryTotals | null): StockSummaryTotals | null {
  return independentDay ? daily : historical;
}

// Report-only monetary totals from completed, saved shift reconciliations (integer paise).
export const financeMetrics = [
  ['salesPaise', 'Sales revenue'], ['cashPaise', 'Cash'], ['posPaise', 'POS / card'],
  ['upiPaise', 'UPI'], ['fleetPaise', 'Fleet card'], ['creditPaise', 'Credit sales'],
  ['bankDropPaise', 'Direct bank drop'], ['collectionPaise', 'Total collections'],
  ['variancePaise', 'Sales less collections'],
] as const;
export type FinanceAmounts = Record<typeof financeMetrics[number][0], number>;
export interface FinanceReportDay {
  businessDate: string;
  expectedShifts: number;
  completedShifts: number;
  amounts: FinanceAmounts | null;
}
export interface ReportFinance {
  outletId: string;
  from: string;
  to: string;
  days: FinanceReportDay[];
  expectedShifts: number;
  completedShifts: number;
  completeDays: number;
  amounts: FinanceAmounts | null;
}
export const financeReportNote = 'Completed saved reconciliations only. Missing or pending shifts are excluded, not zero. Direct bank drop is a collection method, not total bank deposits. Positive sales less collections = shortage; negative = excess.';
export const permissibleLossRates = { HSD: '0.15%', MS: '0.59%', XP95: '0.59%', XP100: '0.59%' } as const;
export const permissibleLossBasisNote = 'Reference rates only; loss calculation basis has not been specified.';
export const permissibleLossNote = 'Permissible loss rates (configured): '+Object.entries(permissibleLossRates).map(([product,rate])=>product+' '+rate).join('; ')+'. '+permissibleLossBasisNote;

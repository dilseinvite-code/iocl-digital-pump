import { getCocoReportStatus, isRecurringPaymentCategory, STANDARD_COCO_CATEGORIES, type CocoComplianceMergedItem } from './cocoComplianceUtils';
import type { DailyFuelSummary } from './types';
import { getDsrWorkflowStatus } from './dsrWorkflowStatus';

export type AlertKind = 'expired' | 'expiring' | 'paymentOverdue' | 'paymentPending' | 'approvalPending' | 'actionRequired' | 'review';
export type AlertCounts = Record<AlertKind, number>;
export interface AlertPreview {
  categoryCode: string;
  categoryName: string;
  kind: AlertKind;
  dueDate: string | null;
}
export const ALERT_LABELS: Record<AlertKind, string> = {
  expired: 'Expired document / validity',
  expiring: 'Validity due within 30 days',
  paymentOverdue: 'Overdue payment',
  paymentPending: 'Pending payment',
  approvalPending: 'Pending approval',
  actionRequired: 'Service / compliance action required',
  review: 'Needs data review',
};
export const emptyAlertCounts = (): AlertCounts => ({
  expired: 0, expiring: 0, paymentOverdue: 0, paymentPending: 0, approvalPending: 0, actionRequired: 0, review: 0,
});

export function todayInIST(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function validDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

export function buildWhatsAppPreview(outletId: string, items: CocoComplianceMergedItem[], reportDate: string) {
  if (!validDate(reportDate)) throw new Error('Invalid report date');
  const rows: AlertPreview[] = [];
  const counts = emptyAlertCounts();
  const seen = new Set<string>();
  for (const item of items) {
    if (item.outletId !== outletId) throw new Error('Unexpected outlet in compliance register');
    function add(kind: AlertKind, dueDate: string | null = null) {
      const key = JSON.stringify([item.categoryCode, kind]);
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ categoryCode: item.categoryCode, categoryName: item.categoryName, kind, dueDate });
      counts[kind]++;
    }
    if (item.complianceStatus === 'NOT_APPLICABLE' || item.statusYesNo === 'NA') continue;
    if (item.hasDiscrepancy || item.complianceStatus === 'NOT_RECORDED') {
      add('review');
      continue;
    }
    const recurring = isRecurringPaymentCategory(item.categoryCode);
    const pendingApproval = getCocoReportStatus(item).trim().toLowerCase() === 'pending approval';
    if (pendingApproval) {
      add('approvalPending');
    } else if (item.paymentStatus === 'OVERDUE' || item.paymentStatus === 'PENDING') {
      const due = validDate(item.linkedModuleData?.paymentDueDate ?? (recurring ? item.validityDueDate : null));
      add(item.paymentStatus === 'OVERDUE' ? 'paymentOverdue' : 'paymentPending', due);
    }
    // Other recorded action requirements are independent of financial approval.
    if (item.complianceStatus === 'ACTION_REQUIRED' && !pendingApproval && item.paymentStatus !== 'OVERDUE' && item.paymentStatus !== 'PENDING') {
      if (getCocoReportStatus(item).toLowerCase() === 'service dates missing') add('review');
      else add('actionRequired');
    }
    // A recurring bill's period end is not a licence/document expiry.
    if (!recurring && (item.documentValidityStatus === 'EXPIRED' || item.documentValidityStatus === 'EXPIRING_SOON')) {
      const due = validDate(item.validityDueDate);
      if (!due) {
        add('review');
      } else {
        const days = (Date.parse(due) - Date.parse(reportDate)) / 86_400_000;
        if (days < 0) add('expired', due);
        else if (days <= 30) add('expiring', due);
        else add('review');
      }
    } else if (!recurring && item.documentValidityStatus === 'NOT_RECORDED') {
      add('review');
    }
  }
  return { rows, counts };
}

/** Draft copy deliberately excludes names, amounts, phone numbers, and document IDs. */
export function formatWhatsAppDraft(counts: AlertCounts, reportDate: string): string {
  return [
    'IOCL Digital Outlet Manager — compliance reminder (draft)',
    'As of ' + reportDate + ' (IST)',
    ...(['expired', 'expiring', 'paymentOverdue', 'paymentPending', 'approvalPending', 'actionRequired'] as const)
      .filter(kind => counts[kind] > 0)
      .map(kind => ALERT_LABELS[kind] + ': ' + counts[kind]),
    'Please sign in to the website to review your authorised outlet records.',
  ].join('\n');
}

/** Dates are calendar days, independent of device timezone. */
export function previousBusinessDate(reportDate: string): string {
  if (!validDate(reportDate)) throw new Error('Invalid report date');
  return new Date(Date.parse(reportDate) - 86_400_000).toISOString().slice(0, 10);
}

/** A preview is a read of saved actuals, never a future-date forecast. */
export function isWhatsAppBusinessDate(value: string, today: string): boolean {
  return Boolean(validDate(value) && validDate(today) && value <= today);
}

export function daysFromReportDate(dueDate: string | null, reportDate: string): number | null {
  return validDate(dueDate) && validDate(reportDate) ? (Date.parse(dueDate!) - Date.parse(reportDate)) / 86_400_000 : null;
}

export type AlertPriority = 'Urgent' | 'Attention' | 'Planned' | 'Data review';
export function compliancePriority(row: AlertPreview, reportDate: string): AlertPriority {
  if (row.kind === 'review') return 'Data review';
  const days = daysFromReportDate(row.dueDate, reportDate);
  if (row.kind === 'expired' || row.kind === 'paymentOverdue' || (days !== null && days <= 0 && (row.kind === 'expiring' || row.kind === 'paymentPending'))) return 'Urgent';
  if (row.kind === 'approvalPending' || row.kind === 'actionRequired' || row.kind === 'paymentPending' || (days !== null && days <= 7)) return 'Attention';
  return 'Planned';
}
export const COMPLIANCE_ACTIONS: Record<AlertKind, string> = {
  expired: 'Check renewal and upload current evidence.',
  expiring: 'Plan renewal before the recorded due date.',
  paymentOverdue: 'Review payment and recorded proof.',
  paymentPending: 'Check payment schedule and evidence.',
  approvalPending: 'Review the approval workflow in the portal.',
  actionRequired: 'Review service or compliance action in the register.',
  review: 'Verify incomplete or conflicting records before acting.',
};

export const OPERATIONS_LABELS = {
  noEntry: 'Outlets with no recorded shift',
  dsrIncomplete: 'Outlets with incomplete DSR',
  dsrBlocked: 'Outlets with blocked DSR',
  openShifts: 'Recorded shifts still open',
  tankReadings: 'Missing tank readings',
  nozzleReadings: 'Missing nozzle readings',
  pendingReceipts: 'Pending fuel receipt records',
  stockReconciliation: 'Outlets with stock reconciliation incomplete',
  uncalibratedTanks: 'Tanks without calibration',
  financePending: 'Outlets with financial reconciliation pending',
  financeReview: 'Outlets with financial reconciliation requiring review',
  financeUnknown: 'Outlets with finance status unavailable',
} as const;
export type OperationsKind = keyof typeof OPERATIONS_LABELS;
export type OperationsCounts = Record<OperationsKind, number>;
export const OPERATIONS_KINDS = Object.keys(OPERATIONS_LABELS) as OperationsKind[];
export const emptyOperationsCounts = (): OperationsCounts => ({
  noEntry: 0, dsrIncomplete: 0, dsrBlocked: 0, openShifts: 0, tankReadings: 0,
  nozzleReadings: 0, pendingReceipts: 0, stockReconciliation: 0, uncalibratedTanks: 0,
  financePending: 0, financeReview: 0, financeUnknown: 0,
});
export const OPERATIONS_ACTIONS: Record<OperationsKind, string> = {
  noEntry: 'Check whether the outlet was scheduled to operate on this date.',
  dsrIncomplete: 'Review the saved DSR completeness and missing records.',
  dsrBlocked: 'Investigate the DSR blockers in Daily Operations.',
  openShifts: 'Review outstanding shift evidence and existing closure controls.',
  tankReadings: 'Verify missing opening or closing tank readings.',
  nozzleReadings: 'Verify saved nozzle readings and authorised unavailability.',
  pendingReceipts: 'Review fuel receipt and decantation records.',
  stockReconciliation: 'Review saved stock evidence and reconciliation status.',
  uncalibratedTanks: 'Review tank calibration configuration before operations.',
  financePending: 'Review actual collections and reconciliation; no dummy entries.',
  financeReview: 'Verify persisted financial evidence through the existing workflow.',
  financeUnknown: 'Do not infer completion or payment status from unavailable evidence.',
};
export function operationsPriority(kind: OperationsKind): AlertPriority {
  if (kind === 'financeUnknown') return 'Data review';
  if (kind === 'dsrBlocked' || kind === 'uncalibratedTanks' || kind === 'financeReview') return 'Urgent';
  return 'Attention';
}
function count(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Incomplete operational count');
  return value;
}

/** Use saved authoritative DSR status only. A no-entry day is not proof of a late report or outlet failure. */
export function buildOperationalAlertPreview(summary: DailyFuelSummary, outletId: string, businessDate: string, allowFinance: boolean): OperationsCounts {
  if (!validDate(businessDate) || summary.outletId !== outletId || summary.businessDate !== businessDate) {
    throw new Error('Unexpected DSR outlet/date');
  }
  const c = emptyOperationsCounts();
  const n = count(summary.shiftsCount);
  if (!Array.isArray(summary.shifts) || summary.shifts.length !== n || !summary.shifts.every(s => ['OPEN','CLOSED','LOCKED'].includes(s.status) && s.businessDate === businessDate)) throw new Error('Incomplete shift evidence');
  const w = getDsrWorkflowStatus(summary);
  if (!['NOT_STARTED','IN_PROGRESS','COMPLETED','BLOCKED'].includes(w.operational)) throw new Error('Unavailable DSR status');
  if (n === 0) {
    if (w.operational !== 'NOT_STARTED') throw new Error('Inconsistent DSR evidence');
    c.noEntry = 1;
    return c;
  }
  if (w.operational === 'BLOCKED') c.dsrBlocked = 1;
  else if (w.operational !== 'COMPLETED') c.dsrIncomplete = 1;
  c.openShifts = summary.shifts.filter(s => s.status === 'OPEN').length;
  const completion = summary.completion;
  if (!completion || typeof completion.reconciliationComplete !== 'boolean') throw new Error('Incomplete operational evidence');
  const expectedTanks = count(completion.expectedTanks);
  const expectedNozzles = count(completion.expectedNozzles);
  c.tankReadings = Math.max(0, expectedTanks - count(completion.openingTankReadings)) + Math.max(0, expectedTanks - count(completion.closingTankReadings));
  c.nozzleReadings = Math.max(0, expectedNozzles - count(completion.nozzleMeterReadings) - count(completion.unavailableNozzles));
  c.pendingReceipts = count(completion.pendingReceipts);
  c.stockReconciliation = completion.reconciliationComplete ? 0 : 1;
  c.uncalibratedTanks = count(completion.uncalibratedTanksCount);
  if (allowFinance) {
    if (w.financial === 'PENDING') c.financePending = 1;
    else if (w.financial === 'REVIEW_REQUIRED' || w.financial === 'NOT_STARTED') c.financeReview = 1;
    else if (w.financial !== 'COMPLETED') c.financeUnknown = 1;
  }
  return c;
}

export type AlertAudience = 'Outlet' | 'Field Officer' | 'Business Manager' | 'Divisional Manager' | 'Divisional Head' | 'Divisional Office' | 'State Office' | 'Global Admin' | 'Assigned scope';
export function alertAudience(roles: readonly string[], summary: boolean, globalAdmin: boolean): AlertAudience {
  if (!summary) return 'Outlet';
  if (globalAdmin || roles.includes('ADMIN')) return 'Global Admin';
  const mapping: [string, AlertAudience][] = [
    ['STATE_OFFICE','State Office'], ['DIVISIONAL_OFFICE','Divisional Office'],
    ['DIVISIONAL_HEAD','Divisional Head'], ['DIVISIONAL_MANAGER','Divisional Manager'],
    ['BUSINESS_MANAGER','Business Manager'], ['FIELD_OFFICER','Field Officer'],
  ];
  return mapping.find(([role]) => roles.includes(role))?.[1] ?? 'Assigned scope';
}
export function formatDueTiming(dueDate: string | null, reportDate: string): string {
  const days = daysFromReportDate(dueDate, reportDate);
  if (days === null) return 'Due date not recorded';
  return days < 0 ? Math.abs(days) + ' days overdue' : days === 0 ? 'Due today' : 'Due in ' + days + ' days';
}
export function complianceDeadlineStats(rows: readonly AlertPreview[], reportDate: string) {
  const actionable = rows.filter(r => r.kind !== 'review');
  const dueToday = actionable.filter(r => daysFromReportDate(r.dueDate, reportDate) === 0).length;
  const dueWithin7 = actionable.filter(r => {
    const days = daysFromReportDate(r.dueDate, reportDate);
    return days !== null && days > 0 && days <= 7;
  }).length;
  const urgent = actionable.filter(r => compliancePriority(r, reportDate) === 'Urgent').length;
  return { urgent, dueToday, dueWithin7 };
}

/** Draft text uses only controlled labels, dates and counts, never free-text notes, personal data, account numbers, or financial quantities. */
export function formatExpandedWhatsAppDraft(input: {
  reportDate: string; businessDate: string; audience: AlertAudience; outlets: number;
  affectedOutlets: number; counts: AlertCounts; rows: readonly AlertPreview[];
  operations: OperationsCounts | null;
}): string {
  const { reportDate, businessDate, audience, outlets, affectedOutlets, counts, rows, operations } = input;
  const stats = complianceDeadlineStats(rows, reportDate);
  const lines = [
    'IOCL Digital Outlet Manager — ' + (audience === 'Outlet' ? 'outlet action brief' : audience + ' exception brief') + ' (draft)',
    'As of ' + reportDate + ' (IST) · ' + outlets + ' outlet(s) reviewed',
    'Outlets with recorded actionable items: ' + affectedOutlets,
    '',
    'COMPLIANCE & PAYMENTS',
    ...(['expired','expiring','paymentOverdue','paymentPending','approvalPending','actionRequired'] as const).filter(k => counts[k] > 0).map(k => ALERT_LABELS[k] + ': ' + counts[k]),
  ];
  if (stats.dueToday || stats.dueWithin7) lines.push('Due today: ' + stats.dueToday + ' · Next 7 days: ' + stats.dueWithin7);
  if (audience === 'Outlet') {
    // Standard category labels are controlled constants. Never include custom category names or input-supplied descriptions in draft messages.
    const details = [...rows].filter(r => r.kind !== 'review' && r.dueDate && validDate(r.dueDate))
      .sort((a,b) => a.dueDate!.localeCompare(b.dueDate!))
      .flatMap(r => {
        const category = STANDARD_COCO_CATEGORIES.find(c => c.code === r.categoryCode);
        return category ? [category.particular + ' — ' + ALERT_LABELS[r.kind] + ' · ' + r.dueDate + ' (' + formatDueTiming(r.dueDate, reportDate) + ')'] : [];
      }).slice(0, 4);
    if (details.length) lines.push('', 'Priority deadlines (up to 4):', ...details);
  }
  if (!(['expired','expiring','paymentOverdue','paymentPending','approvalPending','actionRequired'] as const).some(k => counts[k] > 0)) lines.push('No matching actionable compliance reminders.');
  if (operations) {
    lines.push('', 'DAILY OPERATIONS — ' + businessDate);
    if (businessDate === reportDate) lines.push('Current business day: recorded progress is provisional; pending items are not necessarily late.');
    const opLines = OPERATIONS_KINDS.filter(k => k !== 'financeUnknown' && operations[k] > 0).map(k => OPERATIONS_LABELS[k] + ': ' + operations[k]);
    lines.push(...(opLines.length ? opLines : ['No matching recorded operational alerts.']));
    if (operations.noEntry) lines.push('No recorded shift does not establish a missed deadline; check operational schedule.');
    if (operations.financeUnknown) lines.push('Finance evidence is unavailable for part of this scope; check the portal.');
  }
  lines.push('', audience === 'Outlet'
    ? 'Please review and resolve the outstanding items through your authorised website workflow.'
    : 'Please review assigned outlet exceptions, follow up with the appropriate owner, and escalate through the existing workflow.');
  return lines.join('\n');
}

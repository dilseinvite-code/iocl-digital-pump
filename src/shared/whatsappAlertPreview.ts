import { getCocoReportStatus, isRecurringPaymentCategory, type CocoComplianceMergedItem } from './cocoComplianceUtils';

export type AlertKind = 'expired' | 'expiring' | 'paymentOverdue' | 'paymentPending' | 'approvalPending' | 'review';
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
  review: 'Needs data review',
};
export const emptyAlertCounts = (): AlertCounts => ({
  expired: 0, expiring: 0, paymentOverdue: 0, paymentPending: 0, approvalPending: 0, review: 0,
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
    ...(['expired', 'expiring', 'paymentOverdue', 'paymentPending', 'approvalPending'] as const)
      .filter(kind => counts[kind] > 0)
      .map(kind => ALERT_LABELS[kind] + ': ' + counts[kind]),
    'Please sign in to the website to review your authorised outlet records.',
  ].join('\n');
}

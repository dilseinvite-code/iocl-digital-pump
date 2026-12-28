import type { DailyFuelSummary, EquipmentHealthSummary, RetailOutlet } from '../../shared/types';
import { getDsrWorkflowStatus } from '../../shared/dsrWorkflowStatus';

export type IssueSeverity = 'critical' | 'warning' | 'info';

export type IssueCategory =
  | 'SHIFT_READINGS'
  | 'RECEIPTS_STOCK'
  | 'FINANCE_CNG'
  | 'EQUIPMENT'
  | 'ERROR';

export type IssueActionTab =
  | 'daily-ops'
  | 'independent-fuel-receipts'
  | 'stock-ops'
  | 'financials'
  | 'cng-ops'
  | 'equipment-ops'
  | 'date-progress'
  | 'pump-infra';

export interface OutletIssueItem {
  id: string;
  severity: IssueSeverity;
  category: IssueCategory;
  title: string;
  detail: string;
  actionTab: IssueActionTab;
  actionLabel: string;
  shiftId?: string | null;
}

export interface OutletHealthSnapshot {
  outlet: RetailOutlet;
  businessDate: string;
  status: 'CRITICAL' | 'WARNING' | 'CLEAR' | 'NO_ENTRY' | 'ERROR';
  issues: OutletIssueItem[];
  shiftsCount: number;
  openShiftsCount: number;
  expectedTanks: number;
  openingTankDone: number;
  closingTankDone: number;
  expectedNozzles: number;
  nozzlesDone: number;
  pendingReceipts: number;
  equipmentDownCount: number;
  equipmentActiveTickets: number;
  equipmentCriticalTickets: number;
  netSalesL: number | null;
  varianceL: number | null;
  summary: DailyFuelSummary | null;
  equipment: EquipmentHealthSummary | null;
  errorMessage: string | null;
}

export interface FleetHealthTotals {
  totalOutlets: number;
  withIssuesCount: number;
  criticalOutletsCount: number;
  warningOutletsCount: number;
  noEntryOutletsCount: number;
  clearOutletsCount: number;
  errorOutletsCount: number;
  totalIssues: number;
  shiftReadingIssues: number;
  receiptStockIssues: number;
  financeCngIssues: number;
  equipmentIssues: number;
}

export interface BuildOutletPermissions {
  canReadShifts: boolean;
  canReadReceipts: boolean;
  canReadStock: boolean;
  canReadFinance: boolean;
  canReadCng: boolean;
  canReadEquipment: boolean;
}

export function getOffsetIstDateIso(dayOffset = 0): string {
  const d = new Date(Date.now() + 19800000 + dayOffset * 86400000);
  return d.toISOString().slice(0, 10);
}

export function formatFriendlyDateLabel(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', weekday: 'short' });
}

export function formatLitresCompact(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '—';
  return `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} L`;
}

export function buildOutletSnapshot(
  outlet: RetailOutlet,
  businessDate: string,
  summary: DailyFuelSummary | null,
  equipment: EquipmentHealthSummary | null,
  errorMessage: string | null,
  perms: BuildOutletPermissions
): OutletHealthSnapshot {
  const issues: OutletIssueItem[] = [];
  let firstOpenShiftId: string | null = null;
  let firstShiftId: string | null = null;

  if (errorMessage && !summary && !equipment) {
    issues.push({
      id: `${outlet.id}:load-error`,
      severity: 'critical',
      category: 'ERROR',
      title: 'Could not load live status',
      detail: errorMessage,
      actionTab: 'daily-ops',
      actionLabel: 'Open pump',
    });
  }

  if (summary && perms.canReadShifts) {
    const openShifts = summary.shifts.filter((s) => s.status === 'OPEN');
    firstOpenShiftId = openShifts[0]?.id ?? null;
    firstShiftId = summary.shifts[0]?.id ?? null;
    const c = summary.completion;
    const workflow = getDsrWorkflowStatus(summary);

    // 1. No shift started for this date
    if (summary.shiftsCount === 0) {
      issues.push({
        id: `${outlet.id}:no-shift`,
        severity: 'warning',
        category: 'SHIFT_READINGS',
        title: 'No shift opened yet',
        detail: `No shift recorded for ${businessDate}. Open a shift to start tank dips and nozzle readings.`,
        actionTab: 'daily-ops',
        actionLabel: 'Open Shift & Readings',
      });
    } else {
      // 2. Tank calibration chart blocker (Critical)
      if (c.uncalibratedTanksCount > 0) {
        issues.push({
          id: `${outlet.id}:calibration-missing`,
          severity: 'critical',
          category: 'SHIFT_READINGS',
          title: `${c.uncalibratedTanksCount} tank${c.uncalibratedTanksCount > 1 ? 's' : ''} missing calibration chart`,
          detail: 'Dip volumes cannot be calculated until tank calibration chart is verified.',
          actionTab: 'pump-infra',
          actionLabel: 'Check Tanks & Charts',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 3. Missing tank opening dips
      const openTankMissing = Math.max(0, c.expectedTanks - c.openingTankReadings);
      if (openTankMissing > 0) {
        issues.push({
          id: `${outlet.id}:tank-open-missing`,
          severity: summary.status === 'BLOCKED' ? 'critical' : 'warning',
          category: 'SHIFT_READINGS',
          title: `${openTankMissing} tank opening dip${openTankMissing > 1 ? 's' : ''} missing`,
          detail: `Recorded ${c.openingTankReadings} of ${c.expectedTanks} tank opening readings.`,
          actionTab: 'daily-ops',
          actionLabel: 'Enter Tank Dips',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 4. Missing tank closing dips
      const closeTankMissing = Math.max(0, c.expectedTanks - c.closingTankReadings);
      if (closeTankMissing > 0) {
        issues.push({
          id: `${outlet.id}:tank-close-missing`,
          severity: 'warning',
          category: 'SHIFT_READINGS',
          title: `${closeTankMissing} tank closing dip${closeTankMissing > 1 ? 's' : ''} missing`,
          detail: `Recorded ${c.closingTankReadings} of ${c.expectedTanks} tank closing readings.`,
          actionTab: 'daily-ops',
          actionLabel: 'Enter Tank Dips',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 5. Missing nozzle meter readings
      const nozzleDone = c.nozzleMeterReadings + c.unavailableNozzles;
      const nozzleMissing = Math.max(0, c.expectedNozzles - nozzleDone);
      if (nozzleMissing > 0) {
        issues.push({
          id: `${outlet.id}:nozzle-missing`,
          severity: 'warning',
          category: 'SHIFT_READINGS',
          title: `${nozzleMissing} nozzle meter reading${nozzleMissing > 1 ? 's' : ''} missing`,
          detail: `Entered ${nozzleDone} of ${c.expectedNozzles} nozzles${c.unavailableNozzles > 0 ? ` (${c.unavailableNozzles} marked unavailable)` : ''}.`,
          actionTab: 'daily-ops',
          actionLabel: 'Enter Meter Readings',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 6. Open shift(s) still need closure
      if (openShifts.length > 0 && openTankMissing === 0 && closeTankMissing === 0 && nozzleMissing === 0) {
        issues.push({
          id: `${outlet.id}:shift-ready-to-close`,
          severity: 'info',
          category: 'SHIFT_READINGS',
          title: `${openShifts.length} open shift ready to close`,
          detail: 'All tank and nozzle readings are entered. Close daily readings to lock them.',
          actionTab: 'daily-ops',
          actionLabel: 'Close Readings',
          shiftId: firstOpenShiftId,
        });
      } else if (openShifts.length > 0) {
        issues.push({
          id: `${outlet.id}:shift-open`,
          severity: 'info',
          category: 'SHIFT_READINGS',
          title: `${openShifts.length} shift${openShifts.length > 1 ? 's' : ''} still open`,
          detail: 'Finish pending readings and close daily readings when shift ends.',
          actionTab: 'daily-ops',
          actionLabel: 'Open Shift',
          shiftId: firstOpenShiftId,
        });
      }

      // 7. Shifts marked REVIEW_REQUIRED
      const reviewReqShifts = summary.shifts.filter((s) => s.overallClosureStatus === 'REVIEW_REQUIRED');
      if (reviewReqShifts.length > 0) {
        issues.push({
          id: `${outlet.id}:review-required`,
          severity: 'critical',
          category: 'SHIFT_READINGS',
          title: `${reviewReqShifts.length} shift${reviewReqShifts.length > 1 ? 's' : ''} need review`,
          detail: 'Shift closure flagged for review. Open Date Progress to check exact pending item.',
          actionTab: 'date-progress',
          actionLabel: 'Check Progress',
          shiftId: reviewReqShifts[0].id,
        });
      }

      // 8. Pending fuel receipts (legacy shift-linked)
      if (c.pendingReceipts > 0) {
        issues.push({
          id: `${outlet.id}:pending-receipts`,
          severity: 'warning',
          category: 'RECEIPTS_STOCK',
          title: `${c.pendingReceipts} fuel receipt${c.pendingReceipts > 1 ? 's' : ''} pending`,
          detail: `${c.completedReceipts} of ${c.totalReceipts} tanker deliveries finalized.`,
          actionTab: perms.canReadReceipts ? 'independent-fuel-receipts' : 'stock-ops',
          actionLabel: 'Open Fuel Receipts',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 9. Stock reconciliation pending
      if (summary.dailyStockReconciliation?.status === 'PENDING') {
        issues.push({
          id: `${outlet.id}:daily-stock-pending`,
          severity: 'warning',
          category: 'RECEIPTS_STOCK',
          title: 'Daily stock reconciliation pending',
          detail: summary.dailyStockReconciliation.reason || 'Receipt or dip evidence is still waiting for review.',
          actionTab: perms.canReadReceipts ? 'independent-fuel-receipts' : 'stock-ops',
          actionLabel: 'Review Stock & Receipts',
          shiftId: firstShiftId,
        });
      } else if (!summary.independentReceiptWorkflow && !c.reconciliationComplete) {
        issues.push({
          id: `${outlet.id}:shift-recon-pending`,
          severity: 'warning',
          category: 'RECEIPTS_STOCK',
          title: 'Stock reconciliation not completed',
          detail: 'Compute stock reconciliation once tank dips and deliveries are entered.',
          actionTab: 'stock-ops',
          actionLabel: 'Open Tank Stock',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 10. CNG pending
      if (summary.cng && summary.cng.status === 'PENDING') {
        const pendingCng = Math.max(0, summary.cng.expectedShifts - summary.cng.completedShifts);
        issues.push({
          id: `${outlet.id}:cng-pending`,
          severity: 'warning',
          category: 'FINANCE_CNG',
          title: `CNG readings pending (${summary.cng.completedShifts}/${summary.cng.expectedShifts} done)`,
          detail: `${pendingCng > 0 ? `${pendingCng} shift(s)` : 'CNG log'} waiting to be finalized.`,
          actionTab: perms.canReadCng ? 'cng-ops' : 'daily-ops',
          actionLabel: 'Open CNG',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }

      // 11. Financial reconciliation pending or review required
      if (workflow.financial === 'PENDING' || workflow.financial === 'REVIEW_REQUIRED') {
        const isReview = workflow.financial === 'REVIEW_REQUIRED';
        issues.push({
          id: `${outlet.id}:finance-pending`,
          severity: isReview ? 'critical' : 'warning',
          category: 'FINANCE_CNG',
          title: isReview ? 'Finance review required' : 'Collections & finance pending',
          detail: isReview
            ? 'Cash, card, UPI or bank deposit reconciliation is flagged for review.'
            : 'Cash, card, UPI or bank deposit reconciliation is not finalized yet.',
          actionTab: perms.canReadFinance ? 'financials' : 'date-progress',
          actionLabel: 'Open Finance',
          shiftId: firstShiftId,
        });
      }

      // 12. Separate stock review warnings if not already captured
      if (summary.separateStockReviewWarnings?.length && summary.dailyStockReconciliation?.status !== 'PENDING') {
        issues.push({
          id: `${outlet.id}:stock-warnings`,
          severity: 'info',
          category: 'RECEIPTS_STOCK',
          title: `${summary.separateStockReviewWarnings.length} receipt / stock review note${summary.separateStockReviewWarnings.length > 1 ? 's' : ''}`,
          detail: summary.separateStockReviewWarnings[0],
          actionTab: perms.canReadReceipts ? 'independent-fuel-receipts' : 'stock-ops',
          actionLabel: 'View Receipts',
          shiftId: firstShiftId,
        });
      }

      // 13. Catch BLOCKED status if no critical issue was added yet
      if (summary.status === 'BLOCKED' && !issues.some((i) => i.severity === 'critical')) {
        const firstMsg = summary.missingFields?.[0] || 'Daily operations are blocked by missing required data.';
        issues.push({
          id: `${outlet.id}:blocked`,
          severity: 'critical',
          category: 'SHIFT_READINGS',
          title: 'Daily operations blocked',
          detail: firstMsg,
          actionTab: 'daily-ops',
          actionLabel: 'Fix Blocker',
          shiftId: firstOpenShiftId ?? firstShiftId,
        });
      }
    }
  }

  // 14. Equipment breakdowns / machines down
  if (equipment && perms.canReadEquipment) {
    if (equipment.criticalActiveCount > 0 || equipment.currentlyDownTargetCount > 0) {
      issues.push({
        id: `${outlet.id}:equipment-critical`,
        severity: 'critical',
        category: 'EQUIPMENT',
        title: `${equipment.currentlyDownTargetCount} equipment item${equipment.currentlyDownTargetCount !== 1 ? 's' : ''} down${equipment.criticalActiveCount > 0 ? ` (${equipment.criticalActiveCount} critical)` : ''}`,
        detail: `${equipment.activeTicketCount} open breakdown ticket${equipment.activeTicketCount !== 1 ? 's' : ''} at this pump.`,
        actionTab: 'equipment-ops',
        actionLabel: 'Open Equipment',
      });
    } else if (equipment.activeTicketCount > 0) {
      issues.push({
        id: `${outlet.id}:equipment-active`,
        severity: 'warning',
        category: 'EQUIPMENT',
        title: `${equipment.activeTicketCount} open breakdown ticket${equipment.activeTicketCount > 1 ? 's' : ''}`,
        detail: 'Equipment repair or maintenance ticket is still open.',
        actionTab: 'equipment-ops',
        actionLabel: 'Open Equipment',
      });
    } else if (equipment.resolvedAwaitingSignoffCount > 0) {
      issues.push({
        id: `${outlet.id}:equipment-signoff`,
        severity: 'info',
        category: 'EQUIPMENT',
        title: `${equipment.resolvedAwaitingSignoffCount} repair${equipment.resolvedAwaitingSignoffCount > 1 ? 's' : ''} awaiting sign-off`,
        detail: 'Technician marked ticket resolved — waiting for manager confirmation.',
        actionTab: 'equipment-ops',
        actionLabel: 'Review Sign-off',
      });
    }
  }

  // Sort issues inside outlet: critical -> warning -> info
  const sevRank: Record<IssueSeverity, number> = { critical: 0, warning: 1, info: 2 };
  issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  let status: OutletHealthSnapshot['status'] = 'CLEAR';
  if (errorMessage && !summary && !equipment) {
    status = 'ERROR';
  } else if (issues.some((i) => i.severity === 'critical')) {
    status = 'CRITICAL';
  } else if (summary && perms.canReadShifts && summary.shiftsCount === 0 && issues.every((i) => i.id.endsWith(':no-shift'))) {
    status = 'NO_ENTRY';
  } else if (issues.some((i) => i.severity === 'warning' || i.severity === 'info')) {
    status = 'WARNING';
  }

  return {
    outlet,
    businessDate,
    status,
    issues,
    shiftsCount: summary?.shiftsCount ?? 0,
    openShiftsCount: summary ? summary.shifts.filter((s) => s.status === 'OPEN').length : 0,
    expectedTanks: summary?.completion.expectedTanks ?? 0,
    openingTankDone: summary?.completion.openingTankReadings ?? 0,
    closingTankDone: summary?.completion.closingTankReadings ?? 0,
    expectedNozzles: summary?.completion.expectedNozzles ?? 0,
    nozzlesDone: summary ? summary.completion.nozzleMeterReadings + summary.completion.unavailableNozzles : 0,
    pendingReceipts: summary?.completion.pendingReceipts ?? 0,
    equipmentDownCount: equipment?.currentlyDownTargetCount ?? 0,
    equipmentActiveTickets: equipment?.activeTicketCount ?? 0,
    equipmentCriticalTickets: equipment?.criticalActiveCount ?? 0,
    netSalesL: summary && summary.shiftsCount > 0 ? summary.totals.netSalesL : null,
    varianceL: summary && summary.shiftsCount > 0 ? summary.totals.varianceMilliunits / 1000 : null,
    summary,
    equipment,
    errorMessage,
  };
}

export function computeFleetTotals(snapshots: OutletHealthSnapshot[]): FleetHealthTotals {
  let withIssuesCount = 0;
  let criticalOutletsCount = 0;
  let warningOutletsCount = 0;
  let noEntryOutletsCount = 0;
  let clearOutletsCount = 0;
  let errorOutletsCount = 0;
  let totalIssues = 0;
  let shiftReadingIssues = 0;
  let receiptStockIssues = 0;
  let financeCngIssues = 0;
  let equipmentIssues = 0;

  for (const s of snapshots) {
    if (s.issues.length > 0) withIssuesCount++;
    totalIssues += s.issues.length;
    if (s.status === 'CRITICAL') criticalOutletsCount++;
    else if (s.status === 'ERROR') errorOutletsCount++;
    else if (s.status === 'WARNING') warningOutletsCount++;
    else if (s.status === 'NO_ENTRY') noEntryOutletsCount++;
    else clearOutletsCount++;

    for (const i of s.issues) {
      if (i.category === 'SHIFT_READINGS') shiftReadingIssues++;
      else if (i.category === 'RECEIPTS_STOCK') receiptStockIssues++;
      else if (i.category === 'FINANCE_CNG') financeCngIssues++;
      else if (i.category === 'EQUIPMENT') equipmentIssues++;
    }
  }

  return {
    totalOutlets: snapshots.length,
    withIssuesCount,
    criticalOutletsCount,
    warningOutletsCount,
    noEntryOutletsCount,
    clearOutletsCount,
    errorOutletsCount,
    totalIssues,
    shiftReadingIssues,
    receiptStockIssues,
    financeCngIssues,
    equipmentIssues,
  };
}

export function outletStatusRank(status: OutletHealthSnapshot['status']): number {
  switch (status) {
    case 'CRITICAL':
      return 0;
    case 'ERROR':
      return 1;
    case 'WARNING':
      return 2;
    case 'NO_ENTRY':
      return 3;
    case 'CLEAR':
      return 4;
  }
}

export function buildPlainTextSummary(
  businessDate: string,
  snapshots: OutletHealthSnapshot[]
): string {
  const problems = snapshots
    .filter((s) => s.issues.length > 0)
    .sort((a, b) => outletStatusRank(a.status) - outletStatusRank(b.status));
  const lines: string[] = [
    `IOCL Pump Status Report (${businessDate})`,
    `Total Locations: ${snapshots.length} | With Issues: ${problems.length} | Clear: ${snapshots.length - problems.length}`,
    '',
  ];
  if (problems.length === 0) {
    lines.push('All locations are clear for this date.');
    return lines.join('\n');
  }
  for (const s of problems) {
    lines.push(`[${s.status}] ${s.outlet.name} (RO ${s.outlet.roCode})`);
    for (const issue of s.issues) {
      lines.push(`  - ${issue.title}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

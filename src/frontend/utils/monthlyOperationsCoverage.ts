import type { DailyProductRow, ProductMonthlyReport } from '../../shared/types';
import { isDsrMetricRecorded, type DsrMetric } from './dailyReadingPresentation';

/** Report presentation only: preserve a real measured zero and withhold
 * incomplete aggregate metrics rather than printing their numeric fallback. */
const fields = {
  opening: 'tankOpeningStockL', receipts: 'receiptsL', available: 'availableStockL',
  gross: 'meterSalesL', testing: 'testingL', net: 'netSalesL',
  theoretical: 'theoreticalClosingL', physical: 'physicalClosingL', variance: 'varianceL',
} as const satisfies Record<DsrMetric, keyof DailyProductRow>;

export function monthlyMetric(row: DailyProductRow, metric: DsrMetric): number | null {
  const value = row[fields[metric]];
  return isDsrMetricRecorded(row, metric) && Number.isFinite(value) ? value : null;
}

export function recordedMonthlyCoverage(product: Pick<ProductMonthlyReport, 'rows'>) {
  const running = new Map<DailyProductRow, number | null>();
  const totals = { gross: null as number | null, testing: null as number | null,
    net: null as number | null, receipts: null as number | null, variance: null as number | null };
  const add = (a: number | null, b: number) => (Math.round((a ?? 0) * 1000) + Math.round(b * 1000)) / 1000;
  for (const row of product.rows) {
    for (const metric of ['gross', 'testing', 'net', 'receipts'] as const) {
      const value = monthlyMetric(row, metric);
      if (value !== null) totals[metric] = add(totals[metric], value);
    }
    // No cumulative value for an unrecorded net-sales date.
    running.set(row, monthlyMetric(row, 'net') === null ? null : totals.net);
    if (row.status !== 'NO_ENTRY') totals.variance = monthlyMetric(row, 'variance');
  }
  return { totals, running };
}

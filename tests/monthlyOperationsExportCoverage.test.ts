import { describe, it, expect } from 'bun:test';
import type { DailyProductRow } from '../src/shared/types';
import { monthlyMetric, recordedMonthlyCoverage } from '../src/frontend/utils/monthlyOperationsCoverage';

const row = (status: DailyProductRow['status'], missingFields: string[] = [], netSalesL = 125): DailyProductRow => ({
  status, missingFields, tankOpeningStockL: 500, receiptsL: 0, availableStockL: 500,
  meterSalesL: netSalesL + 5, testingL: 5, netSalesL,
  theoreticalClosingL: 500 - netSalesL, physicalClosingL: 500 - netSalesL, varianceL: 0,
} as DailyProductRow);

describe('Monthly operations export coverage', () => {
  it('does not display numeric fallback values when readings are missing', () => {
    const partial = row('PARTIAL', ['No opening tank reading', 'No closing tank reading', '1 nozzle missing meter reading']);
    expect(monthlyMetric(partial, 'opening')).toBeNull();
    expect(monthlyMetric(partial, 'testing')).toBeNull();
    expect(monthlyMetric(partial, 'net')).toBeNull();
    expect(monthlyMetric(partial, 'variance')).toBeNull();
    expect(monthlyMetric(partial, 'receipts')).toBe(0);
    const coverage = recordedMonthlyCoverage({ rows: [partial] });
    expect(coverage.totals.net).toBeNull();
    expect(coverage.running.get(partial)).toBeNull();
  });
  it('sums only recorded aggregate sales, retaining genuine zero and no-entry gaps', () => {
    const complete = row('COMPLETE');
    const partial = row('PARTIAL', ['1 nozzle missing meter reading'], 900);
    const absent = row('NO_ENTRY');
    const zero = row('COMPLETE', [], 0);
    const coverage = recordedMonthlyCoverage({ rows: [complete, partial, absent, zero] });
    expect(coverage.totals.net).toBe(125);
    expect(coverage.running.get(complete)).toBe(125);
    expect(coverage.running.get(partial)).toBeNull();
    expect(coverage.running.get(absent)).toBeNull();
    expect(coverage.running.get(zero)).toBe(125);
    expect(monthlyMetric(zero, 'net')).toBe(0);
    expect(recordedMonthlyCoverage({ rows: [complete, partial] }).totals.variance).toBeNull();
  });
});

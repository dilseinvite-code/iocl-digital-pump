import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  isIndependentCutoverDate,
  getVisibleStockStages,
  parseDecimalToMilliunitsSafe,
  formatLitresClean,
  formatSignedLitresClean,
  formatVarianceDisplay,
  formatVarianceFromString,
  formatDailyStockBasisLabel,
  formatQualityStatusLabel,
  summarizeDailyTanks,
  selectPrimaryStockTotals,
  groupDailyTanksByProduct,
  summarizeShiftReconciliation,
  formatPlainStockCheckProgress,
  type DailyStockTankRow,
} from '../src/frontend/utils/stockReconciliationDisplay';
import type { ShiftStockSummary } from '../src/shared/types';

describe('Tank Stock & Reconciliation plain-language helpers', () => {
  it('switches to guided 1-2-3 daily steps on Dec 2026+ dates and keeps 4 steps pre-Dec', () => {
    expect(isIndependentCutoverDate('2026-11-30')).toBe(false);
    expect(isIndependentCutoverDate('2026-12-01')).toBe(true);
    expect(isIndependentCutoverDate('2027-01-15')).toBe(true);
    expect(isIndependentCutoverDate(null)).toBe(false);

    expect(getVisibleStockStages(true)).toEqual(['OPENING', 'CLOSING', 'RECONCILIATION']);
    expect(getVisibleStockStages(false)).toEqual(['OPENING', 'RECEIPTS', 'CLOSING', 'RECONCILIATION']);
  });

  it('parses signed decimal strings safely into integer milliunits', () => {
    expect(parseDecimalToMilliunitsSafe('12,500.250')).toBe(12500250);
    expect(parseDecimalToMilliunitsSafe('-8.5')).toBe(-8500);
    expect(parseDecimalToMilliunitsSafe('0')).toBe(0);
    expect(parseDecimalToMilliunitsSafe(null)).toBeNull();
    expect(parseDecimalToMilliunitsSafe('abc')).toBeNull();
  });

  it('formats Balanced, Excess, Shortage, and Dip missing in plain operator language', () => {
    expect(formatVarianceDisplay(0, 'BALANCED')).toMatchObject({ label: 'Balanced', shortLabel: 'Balanced', tone: 'success' });
    expect(formatVarianceDisplay(12500, 'GAIN')).toMatchObject({ label: 'Excess +12.5 L', shortLabel: 'Excess', tone: 'success' });
    expect(formatVarianceDisplay(-8000, 'LOSS')).toMatchObject({ label: 'Shortage −8 L', shortLabel: 'Shortage', tone: 'error' });
    expect(formatVarianceDisplay(null)).toMatchObject({ label: 'Dip missing', shortLabel: 'Dip missing', tone: 'warning' });

    expect(formatVarianceFromString('14.250', 'GAIN').label).toBe('Excess +14.25 L');
    expect(formatVarianceFromString('-3.000', 'LOSS').label).toBe('Shortage −3 L');
    expect(formatSignedLitresClean(0)).toBe('0 L');
    expect(formatLitresClean(8500000)).toBe('8,500 L');
  });

  it('uses numeric variance even if the saved status contradicts it', () => {
    expect(formatVarianceDisplay(-8000, 'GAIN')).toMatchObject({label:'Shortage −8 L', statusMismatch:true, tone:'warning'});
    expect(formatVarianceDisplay(12500, 'BALANCED')).toMatchObject({label:'Excess +12.5 L', statusMismatch:true});
    expect(formatVarianceDisplay(0, 'LOSS')).toMatchObject({label:'Balanced', statusMismatch:true});
  });

  it('never substitutes a historical shift total for pending independent day stock', () => {
    const historical = {openingMilliunits:1000, receivedMilliunits:2000, salesMilliunits:1000, varianceMilliunits:0, missingCount:0, tankCount:1};
    const report = {byTank:[{openingStockStr:'1', receiptQuantityStr:'2', salesQuantityStr:'1',varianceStr:'0'}]} as unknown as ShiftStockSummary;
    expect(selectPrimaryStockTotals(true, null, historical)).toBeNull();
    expect(selectPrimaryStockTotals(false, null, historical)).toEqual(historical);
    expect(selectPrimaryStockTotals(true, historical, null)).toEqual(historical);
    expect(formatPlainStockCheckProgress(null,report,true,true)).toBe('Daily stock pending / not verified');
  });

  it('maps technical basis and quality enums into plain wording', () => {
    expect(formatDailyStockBasisLabel('REVIEWED_MEASURED')).toBe('Verified from measured tanker dips');
    expect(formatDailyStockBasisLabel('CONFIRMED_INDEPENDENT_INVOICE')).toBe('Verified from invoice register');
    expect(formatDailyStockBasisLabel('CONFIRMED_NO_DELIVERY')).toContain('no tanker delivery');
    expect(formatQualityStatusLabel('PASS')).toBe('Passed');
    expect(formatQualityStatusLabel('OUT_OF_TOLERANCE')).toBe('Out of range');
    expect(formatQualityStatusLabel('PENDING')).toBe('Not checked');
  });

  it('computes 4-figure summary totals for daily and shift stock checks without hiding missing dips', () => {
    const dailyTanks = [
      { tankId: 't1', tankNumber: 1, productId: 'ms', openingMilliunits: 5000000, receiptsMilliunits: 4000000, netSalesMilliunits: 3000000, bookClosingMilliunits: 6000000, physicalClosingMilliunits: 6012000, varianceMilliunits: 12000 },
      { tankId: 't2', tankNumber: 2, productId: 'hsd', openingMilliunits: 8000000, receiptsMilliunits: 0, netSalesMilliunits: 2000000, bookClosingMilliunits: 6000000, physicalClosingMilliunits: 5995000, varianceMilliunits: -5000 },
    ] as DailyStockTankRow[];

    const totals = summarizeDailyTanks(dailyTanks);
    expect(totals).toEqual({
      openingMilliunits: 13000000,
      receivedMilliunits: 4000000,
      salesMilliunits: 5000000,
      varianceMilliunits: 7000,
      missingCount: 0,
      tankCount: 2,
    });
    expect(formatPlainStockCheckProgress(dailyTanks, null, false)).toBe('Excess +7 L');

    const grouped = groupDailyTanksByProduct(dailyTanks, [
      { productId: 'ms', productCode: 'MS', productName: 'Petrol' },
      { productId: 'hsd', productCode: 'HSD', productName: 'Diesel' },
    ] as any);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({ productCode: 'MS', openingMilliunits: 5000000, varianceMilliunits: 12000 });
    expect(grouped[1]).toMatchObject({ productCode: 'HSD', openingMilliunits: 8000000, varianceMilliunits: -5000 });

    const incompleteReport = {
      byTank: [
        { openingStockStr: '5000.000', receiptQuantityStr: '0.000', salesQuantityStr: '1000.000', varianceStr: null },
      ],
    } as unknown as ShiftStockSummary;
    expect(summarizeShiftReconciliation(incompleteReport)?.varianceMilliunits).toBeNull();
    expect(formatPlainStockCheckProgress(null, incompleteReport, true)).toBe('1 tank dip missing');
  });

  it('removes all native browser dialogs from StockOperationsPage', () => {
    const source = fs.readFileSync('src/frontend/pages/StockOperationsPage.tsx', 'utf8');
    expect(source).not.toMatch(/window\.(alert|confirm|prompt)\s*\(/);
    expect(source).toContain('ReceiptConfirmDialog');
  });
});

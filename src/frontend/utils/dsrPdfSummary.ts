import type { FinanceAmounts } from '../../shared/reportFinance';
import { permissibleLossRates } from '../../shared/reportFinance';
import { formatPaiseToMoney } from '../../shared/financialUtils';
import type { PeriodRow } from './dsrConsolidated';

// Exact integer paise formatting with Indian digit grouping, even for large saved values.
export function formatDsrMoney(paise: number | null | undefined): string {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) return 'Not recorded';
  const [whole, fraction] = formatPaiseToMoney(paise).split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = sign ? whole.slice(1) : whole;
  const prefix = digits.slice(0,-3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return sign + (prefix ? prefix + ',' : '') + digits.slice(-3) + '.' + fraction;
}

// Report warning, not a rule for rejecting or correcting a saved reconciliation.
export const financeReviewNote = 'Review flag: daily sales/collection difference of at least INR 10,000 and 5% of sales, or non-zero collections with zero sales. Review source records; saved values are not changed.';
export function needsFinanceReview(amounts: FinanceAmounts | null | undefined): boolean {
  if (!amounts) return false;
  const {salesPaise:sales, collectionPaise:collections, variancePaise:variance} = amounts;
  if (![sales,collections,variance].every(Number.isSafeInteger)) return false;
  if (sales === 0) return collections !== 0;
  const absolute = BigInt(Math.abs(variance));
  return absolute >= 1000000n && absolute * 100n >= BigInt(Math.abs(sales)) * 5n;
}

export function periodStockDifference(row: PeriodRow, fullPeriod: boolean): {book:number|null;difference:number|null;rate:string} {
  const code=row.code.trim().toUpperCase();
  const rate = row.unit.toUpperCase() === 'LITRE' && Object.hasOwn(permissibleLossRates,code)
    ? permissibleLossRates[code as keyof typeof permissibleLossRates] : 'Not configured';
  const {opening,physical,measures:{receipts,net}}=row;
  const complete=(m:typeof receipts)=>m.value!==null&&m.totalDays>0&&m.fullDays===m.totalDays;
  if (!fullPeriod||!complete(receipts)||!complete(net)||opening===null||physical===null)
    return {book:null,difference:null,rate};
  const book=BigInt(opening)+BigInt(receipts.value!)-BigInt(net.value!);
  const difference=BigInt(physical)-book;
  const safe=(n:bigint)=>n<=BigInt(Number.MAX_SAFE_INTEGER)&&n>=BigInt(Number.MIN_SAFE_INTEGER);
  return {book:safe(book)?Number(book):null,difference:safe(book)&&safe(difference)?Number(difference):null,rate};
}

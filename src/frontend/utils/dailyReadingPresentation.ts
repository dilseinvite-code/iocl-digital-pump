import type { DailyProductSummary, DailyFuelSummary } from '../../shared/types';
import { formatMilliunits } from '../../shared/precision';

/**
 * Presentation only. Do not reinterpret stock, receipt or sales calculations.
 * A saved, measured zero is 0.000; an unknown aggregate is "Not recorded".
 */
export type DsrMetric =
  | 'opening' | 'receipts' | 'available' | 'gross' | 'testing'
  | 'net' | 'theoretical' | 'physical' | 'variance';

export function isDsrMetricRecorded(
  product: Pick<DailyProductSummary, 'status' | 'missingFields'>,
  metric: DsrMetric
): boolean {
  if (product.status === 'NO_ENTRY') return false;
  const missing = product.missingFields || [];
  const openingMissing = missing.includes('No opening tank reading');
  const closingMissing = missing.includes('No closing tank reading');
  const meterMissing = missing.some(m => m.includes('missing meter reading'));

  switch (metric) {
    case 'opening': return !openingMissing;
    case 'available': return !openingMissing;
    case 'gross':
    case 'testing':
    case 'net': return !meterMissing;
    case 'theoretical': return !openingMissing && !meterMissing;
    case 'physical': return !closingMissing;
    case 'variance': return !openingMissing && !closingMissing && !meterMissing;
    case 'receipts': return true; // saved completed receipt aggregate; may be invoiced fallback
  }
}

export function displayDsrProductMetric(
  product: Pick<DailyProductSummary, 'status' | 'missingFields'>,
  metric: DsrMetric,
  milliunits: number
): string {
  return isDsrMetricRecorded(product, metric) ? formatMilliunits(milliunits) : 'Not recorded';
}

export function displayDsrTotalMetric(
  summary: Pick<DailyFuelSummary, 'byProduct'>,
  metric: DsrMetric,
  milliunits: number
): string {
  return summary.byProduct.length > 0 && summary.byProduct.every(product => isDsrMetricRecorded(product, metric))
    ? formatMilliunits(milliunits)
    : 'Not recorded';
}

export function displayNozzleMeterMetric(
  openingTotalizer: number | null,
  closingTotalizer: number | null,
  milliunits: number
): string {
  return openingTotalizer !== null && closingTotalizer !== null
    ? formatMilliunits(milliunits)
    : 'Not recorded';
}

export function getTankSaveErrorGuidance(error?: { code?: string; message?: string } | null): string {
  const original = error?.message?.trim();
  if (error?.code === 'CALIBRATION_NOT_AVAILABLE') {
    return 'Existing tank calibration is unavailable. Ask an authorized supervisor to verify the current chart before entering this dip.';
  }
  if (error?.code === 'DIP_OUT_OF_RANGE') {
    return `Dip is outside the existing approved calibration range. Check the measurement in mm. ${original || ''}`.trim();
  }
  if (error?.code === 'BATCH_SAVE_UNVERIFIED') {
    return 'Save status could not be confirmed. Refresh the shift and check existing readings before retrying.';
  }
  return original || 'Could not save tank readings. Refresh and try again.';
}

/** Read-only provisional DSR supplement. The API excludes independent records
 * matched to completed legacy invoices. Never post these quantities to stock. */
export function provisionalIndependentDsrRows(days:DailyFuelSummary[]):string[][] {
  const rows:string[][]=[];
  const totals=new Map<string,{name:string;receipts:number;variance:number;covered:number;expected:number;invoice:number}>();
  const selected=days.filter(d=>d.businessDate>='2026-12-01'&&d.dailyStockReconciliation?.status!=='CALCULATED'&&!d.independentIncoming?.includedInDailyTotals);
  if(!selected.some(d=>d.independentIncoming?.status==='AVAILABLE'&&d.independentIncoming.byProduct.some(p=>p.quantityMilliunits>0)))return rows;
  const fmt=(n:number)=>formatMilliunits(n);
  for(const d of selected){
    const ledger=d.independentIncoming;
    const products=new Map(d.byProduct.filter(p=>p.unit==='LITRE').map(p=>[p.productId,p]));
    const ids=new Set([...products.keys(),...(ledger?.byProduct||[]).map(p=>p.productId)]);
    for(const id of ids){
      const p=products.get(id),incoming=ledger?.byProduct.find(x=>x.productId===id);
      const name=p?.productName||incoming?.productName||id;
      const known=ledger?.status==='AVAILABLE';
      const independent=known?(incoming?.quantityMilliunits||0):null;
      const invoice=incoming?.invoiceBasisMilliunits||0;
      const legacy=p&&isDsrMetricRecorded(p,'receipts')?p.receiptsMilliunits:null;
      const received=independent!==null&&legacy!==null?legacy+independent:null;
      // Require real boundary readings and all meter pairs, not merely zero-valued aggregates.
      const hasDips=!!p&&p.tankReadings.some(t=>t.readingType==='OPENING')&&p.tankReadings.some(t=>t.readingType==='CLOSING');
      const complete=!!p&&hasDips&&p.nozzleReadings.length>0&&p.nozzleReadings.every(n=>n.openingTotalizerMilliunits!==null&&n.closingTotalizerMilliunits!==null)&&isDsrMetricRecorded(p,'variance');
      const book=complete&&received!==null&&p?p.openingStockMilliunits+received-p.netSalesMilliunits:null;
      const variance=book!==null&&p?p.physicalClosingMilliunits-book:null;
      const a=totals.get(id)||{name,receipts:0,variance:0,covered:0,expected:0,invoice:0};
      a.expected++;a.invoice+=invoice;if(received!==null)a.receipts+=received;
      if(variance!==null){a.covered++;a.variance+=variance;}totals.set(id,a);
      rows.push([d.businessDate,name,independent===null?'Not recorded':fmt(independent),received===null?'Not recorded':fmt(received),book===null?'Not recorded':fmt(book),variance===null?'Not recorded':(variance>0?'+':'')+fmt(variance),invoice>0?'Includes invoice basis':'Reviewed quantities only']);
    }
  }
  if(selected.length>1)for(const a of totals.values())rows.push(['Period subtotal',a.name,'-', '-', '-',a.covered?(a.variance>0?'+':'')+fmt(a.variance):'Not recorded',a.covered+'/'+selected.length+' days; '+(a.invoice?'includes invoice basis':'reviewed quantities only')]);
  return rows;
}

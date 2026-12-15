import {z} from 'zod';
import {parseMilliunits} from './precision';
const text=(n:number)=>z.string().trim().max(n);
const dateValid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export const istMillis=(s:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)&&dateValid(s.slice(0,10))&&Number(s.slice(11,13))<24&&Number(s.slice(14,16))<60?Date.parse(s+':00+05:30'):NaN;
export const validReceiptDate=dateValid;
const qty=text(24).refine(v=>!v||(/^\d+(\.\d{1,3})?$/.test(v)&&Number.isSafeInteger(parseMilliunits(v))));
export const HISTORICAL_INVOICE_BASIS_THROUGH='2026-12-15';
export const historicalInvoiceBasisAllowed=(arrivalAt:string)=>arrivalAt.slice(0,10)>='2026-12-01'&&arrivalAt.slice(0,10)<=HISTORICAL_INVOICE_BASIS_THROUGH;
const line=z.object({quantityBasis:z.enum(['MEASURED','INVOICE']).optional(),missingDipReason:text(500).optional(),tankId:text(128).min(1),invoiceQty:qty,preDip:qty,preWater:qty,preAt:text(16),postDip:qty,postWater:qty,postAt:text(16),density:qty,invoiceDensity:qty,temperature:text(24),receivedQty:qty,source:text(300),allocations:z.array(z.object({date:text(10),qty})).max(31)});
export const independentReceiptSchema=z.object({ttNumber:text(64).min(1),invoiceNumber:text(128).min(1),invoiceDate:text(10).refine(dateValid),arrivalAt:text(16).refine(v=>Number.isFinite(istMillis(v))),startAt:text(16),endAt:text(16),seal:z.enum(['INTACT','EXCEPTION','UNKNOWN']),sealNote:text(500),remarks:text(1000),lines:z.array(line).min(1).max(16)});
export type IndependentReceiptInput=z.infer<typeof independentReceiptSchema>;
export type IndependentLine=IndependentReceiptInput['lines'][number];
export type ReceiptTankOption={id:string;tankNumber:number;name:string;productId:string;productCode:string;productName:string};
export type IndependentReceiptRecord={id:string;outletId:string;status:'DRAFT'|'REVIEWED';revision:number;payload:IndependentReceiptInput;tanks:ReceiptTankOption[];createdAt:string;updatedAt:string;reviewedAt:string|null;reviewedBy:string|null};
export function emptyIndependentLine():IndependentLine{return {tankId:'',invoiceQty:'',preDip:'',preWater:'',preAt:'',postDip:'',postWater:'',postAt:'',density:'',invoiceDensity:'',temperature:'',receivedQty:'',source:'',allocations:[]};}
export function independentReceiptError(v:IndependentReceiptInput,review:boolean,now=Date.now()):string|null{
  if(istMillis(v.arrivalAt)>now)return 'Arrival cannot be in the future.';
  if(new Set(v.lines.map(l=>l.tankId)).size!==v.lines.length)return 'Enter each receiving tank only once.';
  const time=(s:string)=>Number.isFinite(istMillis(s))&&istMillis(s)<=now;
  for(const s of [v.startAt,v.endAt,...v.lines.flatMap(l=>[l.preAt,l.postAt])])if(s&&!time(s))return 'Check actual event dates and times (IST); future dates are not allowed.';
  if(v.startAt&&istMillis(v.startAt)<istMillis(v.arrivalAt))return 'Unloading start cannot precede arrival.';
  if(v.startAt&&v.endAt&&istMillis(v.endAt)<istMillis(v.startAt))return 'Unloading end cannot precede start.';
  if(review&&(!v.startAt||!v.endAt||v.seal==='UNKNOWN'||(v.seal==='EXCEPTION'&&!v.sealNote)))return 'Complete unloading times and seal verification before review.';
  for(const l of v.lines){
    if(!l.invoiceQty||parseMilliunits(l.invoiceQty)<=0)return 'Enter positive invoice quantity for every tank.';
    if(l.preDip&&l.preWater&&parseMilliunits(l.preWater)>parseMilliunits(l.preDip)||l.postDip&&l.postWater&&parseMilliunits(l.postWater)>parseMilliunits(l.postDip))return 'Water dip cannot exceed product dip.';
    if(l.preAt&&l.postAt&&istMillis(l.postAt)<=istMillis(l.preAt))return 'POST dip must be after PRE dip.';
    if(!review)continue;
    const invoiceBasis=l.quantityBasis==='INVOICE';
    if(invoiceBasis){
      if(!historicalInvoiceBasisAllowed(v.arrivalAt)||v.endAt.slice(0,10)>HISTORICAL_INVOICE_BASIS_THROUGH)return 'Invoice basis is restricted to historical unloading through 15 December 2026.';
      if(!l.missingDipReason||l.missingDipReason.trim().length<10||!l.source)return 'Enter the missing dip reason and delivery evidence/reference for invoice basis.';
      if(l.receivedQty)return 'Leave verified received quantity blank for invoice basis; do not represent invoice litres as measured.';
      if([l.preDip,l.preWater,l.preAt,l.postDip,l.postWater,l.postAt].every(Boolean))return 'Complete dip evidence is available; use measured basis after verification.';
    }else if(![l.preDip,l.preWater,l.preAt,l.postDip,l.postWater,l.postAt,l.density,l.invoiceDensity,l.temperature,l.receivedQty,l.source].every(Boolean)||!/^[-]?\d+(\.\d{1,3})?$/.test(l.temperature)||parseMilliunits(l.density)<=0||parseMilliunits(l.invoiceDensity)<=0||parseMilliunits(l.receivedQty)<=0)return 'Complete actual dips, quality, verified received litres and quantity evidence for every tank.';
    if((l.preAt&&istMillis(l.preAt)>istMillis(v.endAt))||(l.postAt&&istMillis(l.postAt)<istMillis(v.startAt)))return 'Tank readings do not overlap the actual unloading interval.';
    if(!l.allocations.length||new Set(l.allocations.map(a=>a.date)).size!==l.allocations.length)return 'Enter unique actual receipt dates and quantities for every tank.';
    let total=0;
    for(const a of l.allocations){
      if(!dateValid(a.date)||a.date<v.startAt.slice(0,10)||a.date>v.endAt.slice(0,10)||!a.qty||parseMilliunits(a.qty)<=0)return 'Receipt allocation dates must be inside the actual unloading period, with positive litres.';
      total+=parseMilliunits(a.qty);
    }
    if(!Number.isSafeInteger(total)||total!==parseMilliunits(invoiceBasis?l.invoiceQty:l.receivedQty))return 'Date allocation total must match the selected quantity basis for each tank.';
  }
  return null;
}

/** Read-only projection of original shift-linked receipts. Never re-post these
 * quantities from the independent register. */
export type LegacyFuelReceiptSummary={
  id:string;outletId:string;shiftId:string;businessDate:string;ttNumber:string;invoiceNumber:string;
  invoiceDate:string;arrivalAt:string;status:'ARRIVED'|'VERIFIED'|'DECANTED'|'COMPLETED'|'CANCELLED';
  tankCount:number;invoiceQuantityMilliunits:number;measuredReceivedQuantityMilliunits:number|null;
};

export const INDEPENDENT_RECEIPT_CUTOVER='2026-12-01';
export const originalIndependentId=(id:string)=>'ifr-legacy-'+id;
export const originalReceiptId=(id:string)=>id.startsWith('ifr-legacy-')?id.slice('ifr-legacy-'.length):null;
export type OriginalReceiptEvidence={
  originalId:string;outletId:string;businessDate:string;status:LegacyFuelReceiptSummary['status'];
  payload:IndependentReceiptInput;tanks:ReceiptTankOption[];
  readings:Array<{tankId:string;preId:string|null;postId:string|null;preRecordedAt:string|null;postRecordedAt:string|null;measuredReceivedQuantityMilliunits:number|null;qualityStatus:string}>;
};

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
export type ReceiptValidationIssue={path:string;message:string;legacyMessage:string};
const measuredFields=[
 ['preDip','PRE fuel dip'],['preWater','PRE water dip'],['preAt','PRE actual date/time'],
 ['postDip','POST fuel dip'],['postWater','POST water dip'],['postAt','POST actual date/time'],
 ['density','Observed density'],['invoiceDensity','Invoice density'],['temperature','Temperature'],
 ['receivedQty','Verified received quantity'],['source','Actual quantity evidence / register reference']
] as const;
const qualityError='Complete actual dips, quality, verified received litres and quantity evidence for every tank.';
const allocationError='Date allocation total must match the selected quantity basis for each tank.';
function receiptLitres(v:number){return (v/1000).toFixed(3);}
export function independentReceiptIssues(v:IndependentReceiptInput,review:boolean,now=Date.now()):ReceiptValidationIssue[]{
 const issues:ReceiptValidationIssue[]=[];
 const add=(path:string,message:string,legacyMessage=message)=>issues.push({path,message,legacyMessage});
 if(istMillis(v.arrivalAt)>now)add('arrivalAt','Arrival cannot be in the future.');
 const seen=new Set<string>();
 v.lines.forEach((l,i)=>{if(seen.has(l.tankId))add('lines.'+i+'.tankId','This receiving tank is already selected.','Enter each receiving tank only once.');seen.add(l.tankId);});
 const time=(s:string)=>Number.isFinite(istMillis(s))&&istMillis(s)<=now;
 const eventError='Check actual event dates and times (IST); future dates are not allowed.';
 for(const k of ['startAt','endAt'] as const)if(v[k]&&!time(v[k]))add(k,eventError);
 v.lines.forEach((l,i)=>{for(const k of ['preAt','postAt'] as const)if(l[k]&&!time(l[k]))add('lines.'+i+'.'+k,eventError);});
 if(v.startAt&&istMillis(v.startAt)<istMillis(v.arrivalAt))add('startAt','Unloading start cannot precede arrival.');
 if(v.startAt&&v.endAt&&istMillis(v.endAt)<istMillis(v.startAt))add('endAt','Unloading end cannot precede start.');
 if(review){
  const msg='Complete unloading times and seal verification before review.';
  if(!v.startAt)add('startAt','Actual unloading start is required.',msg);
  if(!v.endAt)add('endAt','Actual unloading end is required.',msg);
  if(v.seal==='UNKNOWN')add('seal','Select the verified seal condition.',msg);
  if(v.seal==='EXCEPTION'&&!v.sealNote)add('sealNote','Enter seal exception remarks.',msg);
 }
 v.lines.forEach((l,i)=>{
  const path='lines.'+i+'.';
  if(!l.invoiceQty||parseMilliunits(l.invoiceQty)<=0)add(path+'invoiceQty','Enter positive invoice quantity.','Enter positive invoice quantity for every tank.');
  if(l.preDip&&l.preWater&&parseMilliunits(l.preWater)>parseMilliunits(l.preDip))add(path+'preWater','PRE water dip cannot exceed PRE fuel dip.','Water dip cannot exceed product dip.');
  if(l.postDip&&l.postWater&&parseMilliunits(l.postWater)>parseMilliunits(l.postDip))add(path+'postWater','POST water dip cannot exceed POST fuel dip.','Water dip cannot exceed product dip.');
  if(l.preAt&&l.postAt&&istMillis(l.postAt)<=istMillis(l.preAt))add(path+'postAt','POST dip must be after PRE dip.');
  if(!review)return;
  const invoiceBasis=l.quantityBasis==='INVOICE';
  if(invoiceBasis){
   if(!historicalInvoiceBasisAllowed(v.arrivalAt)||v.endAt.slice(0,10)>HISTORICAL_INVOICE_BASIS_THROUGH)add(path+'quantityBasis','Invoice basis is restricted to historical unloading through 15 December 2026.');
   const reasonError='Enter the missing dip reason and delivery evidence/reference for invoice basis.';
   if(!l.missingDipReason||l.missingDipReason.trim().length<10)add(path+'missingDipReason','Enter the missing dip reason (at least 10 characters).',reasonError);
   if(!l.source)add(path+'source','Enter delivery evidence or register reference.',reasonError);
   if(l.receivedQty)add(path+'receivedQty','Leave verified received quantity blank for invoice basis; do not represent invoice litres as measured.');
   if([l.preDip,l.preWater,l.preAt,l.postDip,l.postWater,l.postAt].every(Boolean))add(path+'quantityBasis','Complete dip evidence is available; use measured basis after verification.');
  }else{
   for(const [k,label] of measuredFields){
    if(!l[k])add(path+k,label+' is required.',qualityError);
    else if(k==='temperature'&&!/^[-]?\d+(\.\d{1,3})?$/.test(l[k]))add(path+k,'Enter a valid temperature (up to 3 decimal places).',qualityError);
    else if((k==='density'||k==='invoiceDensity'||k==='receivedQty')&&parseMilliunits(l[k])<=0)add(path+k,label+' must be positive.',qualityError);
   }
  }
  if(l.preAt&&istMillis(l.preAt)>istMillis(v.endAt))add(path+'preAt','PRE dip is after the unloading end.','Tank readings do not overlap the actual unloading interval.');
  if(l.postAt&&istMillis(l.postAt)<istMillis(v.startAt))add(path+'postAt','POST dip is before unloading start.','Tank readings do not overlap the actual unloading interval.');
  const uniqueError='Enter unique actual receipt dates and quantities for every tank.';
  if(!l.allocations.length){add(path+'allocations','Add at least one actual receipt date and quantity.',uniqueError);return;}
  const dates=new Set<string>();
  l.allocations.forEach((a,j)=>{if(dates.has(a.date))add(path+'allocations.'+j+'.date','Receipt date is duplicated for this tank.',uniqueError);dates.add(a.date);});
  let total=0,valid=true;
  const rowError='Receipt allocation dates must be inside the actual unloading period, with positive litres.';
  l.allocations.forEach((a,j)=>{
   const p=path+'allocations.'+j+'.';
   if(!dateValid(a.date)||a.date<v.startAt.slice(0,10)||a.date>v.endAt.slice(0,10)){add(p+'date','Use a receipt date within the actual unloading period.',rowError);valid=false;}
   if(!a.qty||parseMilliunits(a.qty)<=0){add(p+'qty','Enter positive receipt litres.',rowError);valid=false;}
   if(a.qty)total+=parseMilliunits(a.qty);
  });
  const basisQuantity=invoiceBasis?l.invoiceQty:l.receivedQty;
  const expected=basisQuantity?parseMilliunits(basisQuantity):null;
  if(valid&&expected!==null&&(!Number.isSafeInteger(total)||total!==expected)){
   const message='Date-wise total '+receiptLitres(total)+' L must match '+(invoiceBasis?'invoice':'verified received')+' quantity '+receiptLitres(expected)+' L.';
   add(path+'allocations',message,allocationError);
  }
 });
 return issues;
}
// Keep the existing server validation contract and first-error wording.
export function independentReceiptError(v:IndependentReceiptInput,review:boolean,now=Date.now()):string|null{
 return independentReceiptIssues(v,review,now)[0]?.legacyMessage??null;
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

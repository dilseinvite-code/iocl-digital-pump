import type {DailyProductSummary} from '../../shared/types';

type Shift={id:string;status:string};
type Tank={operationalShiftId:string;tankId:string;productId:string;tankNumber:number};
type Dip={operationalShiftId:string;tankId:string;productId:string;readingType:string;netProductVolumeMilliunits:number};
type Nozzle={operationalShiftId:string;nozzleId:string;tankId:string;productId:string};
type Meter={operationalShiftId:string;nozzleId:string;netSalesQuantityMilliunits:number};
export type ReviewedDayAllocation={id:string;tankId:string;productId:string;quantityMilliunits:number;invoiceBasis:boolean;revision?:number};
export type DayStockTank={tankId:string;tankNumber:number;productId:string;openingMilliunits:number;receiptsMilliunits:number;netSalesMilliunits:number;bookClosingMilliunits:number;physicalClosingMilliunits:number;varianceMilliunits:number};
export type ReviewedDayResult={status:'CALCULATED';tanks:DayStockTank[];products:DailyProductSummary[]}|{status:'PENDING';reason:string};
type Evidence={
 shifts:Shift[];tanks:Tank[];dips:Dip[];nozzles:Nozzle[];meters:Meter[];
 allocations:ReviewedDayAllocation[];products:DailyProductSummary[];
 unresolvedReceipts:boolean;legacyReceiptsPresent:boolean;calibrationMissing:boolean;noDeliveryConfirmed?:boolean;acceptReviewedInvoiceBasis?:boolean;
};
const safe=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const pending=(reason:string):ReviewedDayResult=>({status:'PENDING',reason});
/**
 * Daily, date-allocated stock calculation. This is NOT a shift reconciliation
 * write. Never infer which shift a date-only receipt belongs to. Gate the
 * calculation to reviewed measured allocations or explicit no-delivery evidence.
 */
export function calculateReviewedDayStock(e:Evidence):ReviewedDayResult{
 if(e.unresolvedReceipts)return pending('Independent receipt review or duplicate invoice verification is pending.');
 if(e.legacyReceiptsPresent)return pending('Original shift-linked receipt evidence conflicts or is incomplete; manager review is required.');
 if(!e.allocations.length&&!e.noDeliveryConfirmed)return pending('No reviewed receipt allocation or manager no-delivery confirmation for this date.');
 if(e.allocations.some(a=>a.invoiceBasis)&&!e.acceptReviewedInvoiceBasis)return pending('Historical invoice-only quantity is provisional and requires measured evidence for final reconciliation.');
 if(!e.shifts.length||e.shifts.some(s=>s.status!=='CLOSED'&&s.status!=='LOCKED'))return pending('All operational shifts must be closed or locked before daily stock reconciliation.');
 if(e.calibrationMissing)return pending('Tank calibration evidence is incomplete.');
 if(!e.tanks.length||!e.nozzles.length)return pending('Tank or nozzle snapshot evidence is missing.');
 // Price snapshots are a separate DSR completeness check, not a stock-volume input.
 if(e.products.some(p=>p.status==='NO_ENTRY'||p.missingFields?.some(m=>m!=='No RSP snapshot')))return pending('Complete saved product readings before daily stock reconciliation.');
 const first=e.shifts[0].id,last=e.shifts[e.shifts.length-1].id;
 const firstTanks=e.tanks.filter(t=>t.operationalShiftId===first);
 const signature=(ts:Tank[])=>JSON.stringify(ts.map(t=>[t.tankId,t.productId]).sort((a,b)=>a[0].localeCompare(b[0])));
 if(!firstTanks.length||new Set(firstTanks.map(t=>t.tankId)).size!==firstTanks.length||
    e.shifts.some(s=>signature(e.tanks.filter(t=>t.operationalShiftId===s.id))!==signature(firstTanks)))
   return pending('Tank mapping changed between shifts; manager review is required.');
 const tanksById=new Map(firstTanks.map(t=>[t.tankId,t]));
 if(e.allocations.some(a=>!safe(a.quantityMilliunits)||a.quantityMilliunits===0||tanksById.get(a.tankId)?.productId!==a.productId))
   return pending('Reviewed receipt tank/product does not match the saved daily tank snapshots.');
 const tankRows:DayStockTank[]=[];
 for(const t of firstTanks){
   let opening=0,closing=0,net=0;
   for(const shift of e.shifts){
     const get=(kind:string)=>e.dips.filter(d=>d.operationalShiftId===shift.id&&d.tankId===t.tankId&&d.productId===t.productId&&d.readingType===kind);
     const op=get('OPENING'),cl=get('CLOSING');
     if(op.length!==1||cl.length!==1||!safe(op[0].netProductVolumeMilliunits)||!safe(cl[0].netProductVolumeMilliunits))return pending('Tank '+t.tankNumber+' has incomplete saved opening or closing readings.');
     if(shift.id===first)opening=op[0].netProductVolumeMilliunits;
     if(shift.id===last)closing=cl[0].netProductVolumeMilliunits;
     for(const n of e.nozzles.filter(n=>n.operationalShiftId===shift.id&&n.tankId===t.tankId)){
       const meters=e.meters.filter(m=>m.operationalShiftId===shift.id&&m.nozzleId===n.nozzleId);
       if(n.productId!==t.productId||meters.length!==1||!safe(meters[0].netSalesQuantityMilliunits))return pending('Tank '+t.tankNumber+' has incomplete nozzle meter evidence.');
       net+=meters[0].netSalesQuantityMilliunits;
     }
   }
   const receipts=e.allocations.filter(a=>a.tankId===t.tankId).reduce((sum,a)=>sum+a.quantityMilliunits,0);
   const book=opening+receipts-net,variance=closing-book;
   if(![opening,closing,net,receipts,opening+receipts,book,variance].every(Number.isSafeInteger)||book<0)return pending('Tank '+t.tankNumber+' has an invalid calculated stock balance.');
   tankRows.push({tankId:t.tankId,tankNumber:t.tankNumber,productId:t.productId,openingMilliunits:opening,receiptsMilliunits:receipts,netSalesMilliunits:net,bookClosingMilliunits:book,physicalClosingMilliunits:closing,varianceMilliunits:variance});
 }
 if(e.nozzles.some(n=>tanksById.get(n.tankId)?.productId!==n.productId))return pending('Nozzle product mapping does not match tank snapshots.');
 const products=e.products.map(p=>{
   if(p.unit!=='LITRE')return p;
   const rows=tankRows.filter(t=>t.productId===p.productId);
   const sum=(k:keyof DayStockTank)=>rows.reduce((a,t)=>a+Number(t[k]),0);
   const opening=sum('openingMilliunits'),closing=sum('physicalClosingMilliunits'),receipts=sum('receiptsMilliunits'),net=sum('netSalesMilliunits'),book=sum('bookClosingMilliunits'),variance=sum('varianceMilliunits');
   if(!rows.length||net!==p.netSalesMilliunits||![opening,closing,receipts,net,book,variance,opening+receipts].every(Number.isSafeInteger))return null;
   return {...p,openingStockMilliunits:opening,closingStockMilliunits:closing,receiptsMilliunits:receipts,availableStockMilliunits:opening+receipts,theoreticalClosingMilliunits:book,physicalClosingMilliunits:closing,varianceMilliunits:variance,openingStockL:opening/1000,closingStockL:closing/1000,receiptsL:receipts/1000,availableStockL:(opening+receipts)/1000,theoreticalClosingL:book/1000,physicalClosingL:closing/1000,varianceL:variance/1000};
 });
 if(products.some(p=>p===null)||tankRows.some(t=>!e.products.some(p=>p.unit==='LITRE'&&p.productId===t.productId)))return pending('Daily product totals do not agree with tank and nozzle evidence.');
 return {status:'CALCULATED',tanks:tankRows,products:products as DailyProductSummary[]};
}

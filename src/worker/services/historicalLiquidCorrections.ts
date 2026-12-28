import { z } from 'zod';
import type { AppDatabase } from '../../db';
import type { OperationalShift, NozzleMeterReading, TankStockReading } from '../../shared/types';
import { parseMilliunits, formatMilliunits } from '../../shared/precision';
import { checkedMoneyAdd } from '../../shared/financialUtils';
import { PumpRepository } from '../repositories/pumpRepository';
import { FinancialRepository } from '../repositories/financialRepository';
import { CngRepository } from '../repositories/cngRepository';
import { LubeRepository } from '../repositories/lubeRepository';
import { FinancialService } from './financialService';
import { TankCalibrationService } from './tankCalibrationService';

const value=z.string().regex(/^\d{1,12}(\.\d{1,3})?$/);
const id=z.string().min(1).max(100);
export const liquidCorrectionInput=z.object({
  outletId:id,businessDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),reason:z.string().trim().min(10).max(500),
  meters:z.array(z.object({id,opening:value,closing:value,testing:value}).strict()).max(40),
  dips:z.array(z.object({id,productDip:value,waterDip:value}).strict()).max(40),
  reviewToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().refine(v=>v.meters.length+v.dips.length>0&&v.meters.length+v.dips.length<=40&&
  new Set(v.meters.map(x=>x.id)).size===v.meters.length&&new Set(v.dips.map(x=>x.id)).size===v.dips.length,'Select up to 40 distinct changed readings.');
type Input=z.infer<typeof liquidCorrectionInput>;
type Actor={id:string;ip?:string;agent?:string};
export class LiquidCorrectionError extends Error {}
function ensure(ok:unknown,message:string):asserts ok {if(!ok)throw new LiquidCorrectionError(message);}
const qty=(s:string)=>{const n=parseMilliunits(s);ensure(Number.isSafeInteger(n)&&n>=0,'Invalid reading precision.');return n;};
const hash=async(x:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x))))).map(n=>n.toString(16).padStart(2,'0')).join('');
type Fence={query:string;args:(string|number|null)[];json:string};
// All filter SQL and identifiers below are server-owned, not user input.
async function fence(d1:D1Database,table:string,where:string,args:(string|number|null)[]):Promise<Fence>{
  const info=await d1.prepare('PRAGMA table_info('+table+')').all<{name:string}>();
  ensure(info.results.length>0,'Required historical correction table is unavailable.');
  const cols=info.results.map(c=>c.name);
  ensure(cols.every(c=>/^[a-z_0-9]+$/.test(c)),'Unsupported database schema.');
  const obj='json_object('+cols.map(c=>"'"+c+"',\""+c+"\"").join(',')+')';
  const order=cols.includes('id')?'id':cols.includes('operational_shift_id')?'operational_shift_id':cols[0];
  const query='SELECT COALESCE(json_group_array(json(row_json)),\'[]\') AS snapshot FROM (SELECT '+obj+' AS row_json FROM '+table+' WHERE '+where+' ORDER BY '+order+')';
  const r=await d1.prepare(query).bind(...args).first<{snapshot:string}>();
  ensure(r&&typeof r.snapshot==='string'&&r.snapshot.length<750000,'Correction evidence too large; use authorized manual review.');
  return {query,args,json:r.snapshot};
}
const metric=(r:any)=>({fuel:r.fuelSalesRevenuePaise,cng:r.cngSalesRevenuePaise??0,lube:r.lubeSalesRevenuePaise??0,total:r.authoritativeSalesRevenuePaise,collections:r.totalCollectionsPaise,variance:r.salesCollectionVariancePaise,cash:r.cashCollectionPaise,pos:r.posCollectionPaise,upi:r.upiCollectionPaise,fleet:r.fleetCardCollectionPaise,credit:r.creditSalesPaise,bank:r.directBankDropPaise});
const stockMetric=(r:any)=>[r.tankId,r.openingStockMilliunits,r.receiptQuantityMilliunits,r.salesQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.physicalClosingStockMilliunits,r.varianceMilliunits,r.varianceStatus];
const ordered=<T extends {id:string}>(a:T[])=>[...a].sort((x,y)=>x.id.localeCompare(y.id));
function statement(d1:D1Database,table:string,columns:Record<string,string|number|null>,id:string,shiftId:string,outletId:string){
  const fields=Object.keys(columns);
  return d1.prepare('UPDATE '+table+' SET '+fields.map(k=>k+'=?').join(',')+' WHERE id=? AND operational_shift_id=? AND outlet_id=? RETURNING id').bind(...Object.values(columns),id,shiftId,outletId);
}
async function adjacent(d1:D1Database,shift:OperationalShift,nozzleId:string,next:boolean){
  const op=next?'>':'<',order=next?'ASC':'DESC';
  return d1.prepare('SELECT n.id,n.operational_shift_id AS shiftId,n.opening_totalizer_milliunits AS opening,n.closing_totalizer_milliunits AS closing,n.opening_variance_milliunits AS variance,n.variance_reason AS varianceReason,s.status AS shiftStatus,s.business_date AS date FROM nozzle_meter_readings n JOIN operational_shifts s ON s.id=n.operational_shift_id WHERE n.outlet_id=? AND s.outlet_id=? AND n.nozzle_id=? AND s.id<>? AND (s.business_date '+op+' ? OR (s.business_date=? AND s.started_at '+op+' ?)) ORDER BY s.business_date '+order+',s.started_at '+order+',s.id '+order+' LIMIT 1').bind(shift.outletId,shift.outletId,nozzleId,shift.id,shift.businessDate,shift.businessDate,shift.startedAt).first<{id:string;shiftId:string;opening:number;closing:number;variance:number;varianceReason:string|null;shiftStatus:string;date:string}>();
}
export async function deriveLiquidCorrection(db:AppDatabase,d1:D1Database,shift:OperationalShift,input:Input){
  ensure(shift.status==='CLOSED','Only closed shifts can be opened here for editing.');
  ensure(input.outletId===shift.outletId&&input.businessDate===shift.businessDate,'Outlet or business date does not match.');
  const pump=new PumpRepository(db),fr=new FinancialRepository(db);
  // Fence the authoritative source tables at preview and then again in the atomic commit.
  const shiftTables=['operational_shift_nozzles','operational_shift_tanks','nozzle_meter_readings','tank_stock_readings','operational_shift_product_prices','nozzle_unavailability_records','shift_financial_reconciliations','shift_stock_reconciliations','shift_collections','lube_shift_sales','cng_shift_logs','cng_shift_workstreams','deferred_shift_finance','deferred_shift_receipts','historical_receipt_corrections','fuel_receipts'];
  const fences: Fence[]=[];
  for(const table of shiftTables)fences.push(await fence(d1,table,'operational_shift_id=?',[shift.id]));
  fences.push(await fence(d1,'operational_shifts','id=?',[shift.id]));
  fences.push(await fence(d1,'fuel_receipt_tank_lines','fuel_receipt_id IN (SELECT id FROM fuel_receipts WHERE operational_shift_id=?)',[shift.id]));
  const finance=await fr.findShiftFinancialReconciliation(shift.id);
  ensure(!finance||finance.outletId===shift.outletId,'Finance outlet does not match.');
  const deferred=JSON.parse(fences[12].json) as any[];
  ensure(finance?(!deferred.length||(deferred.length===1&&deferred[0].finance_status==='COMPLETED'&&deferred[0].financial_reconciliation_id===finance.id)):(deferred.length===1&&deferred[0].finance_status==='PENDING'),'Finance completion evidence requires review.');
  ensure(!(JSON.parse(fences[14].json) as any[]).some(x=>x.status!=='COMPLETED'),'Historical receipt correction is active. Complete it first.');
  const oldMeters=ordered(await pump.listReadingsForShift(shift.id)),oldDips=ordered(await pump.listShiftTankReadings(shift.id));
  const snapshots=await pump.listShiftNozzleSnapshots(shift.id),tanks=await pump.listShiftTankSnapshots(shift.id);
  type ExactMeter=NozzleMeterReading & Required<Pick<NozzleMeterReading,'openingTotalizerMilliunits'|'closingTotalizerMilliunits'|'testingQuantityMilliunits'|'grossSalesQuantityMilliunits'|'netSalesQuantityMilliunits'|'openingVarianceMilliunits'>>;
  const meters:ExactMeter[]=[],dips:TankStockReading[]=[];
  const nextVariances:{id:string;shiftId:string;date:string;oldVariance:number;oldReason:string|null;newVariance:number;reason:string}[]=[];
  const seenShift=JSON.parse(fences[shiftTables.length].json)[0];
  ensure(seenShift?.status==='CLOSED'&&seenShift.outlet_id===shift.outletId&&seenShift.business_date===shift.businessDate&&seenShift.started_at===shift.startedAt,'Shift changed; refresh before correcting.');
  const meterImpact:{id:string;before:string[];after:string[]}[]=[];
  const continuity:{readingId:string;nozzleId:string;previousDate:string|null;previousClosing:number|null;nextDate:string|null;nextOpening:number|null;newOpening:number;newClosing:number}[]=[];
  for(const row of input.meters){
    const old=oldMeters.find(r=>r.id===row.id),snap=snapshots.find(s=>s.nozzleId===old?.nozzleId);
    ensure(old&&snap&&old.outletId===shift.outletId&&snap.productUnit==='LITRE'&&snap.productCategory!=='CNG','Only existing liquid nozzle readings can be edited.');
    const opening=qty(row.opening),closing=qty(row.closing),testing=qty(row.testing);
    ensure(closing>=opening&&testing<=closing-opening,'Closing must be at least opening; testing cannot exceed gross sales.');
    if(opening===old.openingTotalizerMilliunits&&closing===old.closingTotalizerMilliunits&&testing===old.testingQuantityMilliunits)continue;
    // Fence all adjacent records of this nozzle within the outlet. Do not rewrite other shifts.
    fences.push(await fence(d1,'nozzle_meter_readings','outlet_id=? AND nozzle_id=?',[shift.outletId,old.nozzleId]));
    fences.push(await fence(d1,'operational_shifts','id IN (SELECT operational_shift_id FROM nozzle_meter_readings WHERE outlet_id=? AND nozzle_id=?)',[shift.outletId,old.nozzleId]));
    const prev=await adjacent(d1,shift,old.nozzleId,false),next=await adjacent(d1,shift,old.nozzleId,true);
    // Keep the next actual meter reading and its revenue intact. Recompute the derived opening difference against the corrected prior close in the same batch.
    if(next&&closing!==old.closingTotalizerMilliunits){
      ensure(next.shiftStatus!=='CLOSING','The next shift is closing. Retry after its closure completes.');
      const newVariance=next.opening-closing;
      ensure(Number.isSafeInteger(newVariance),'Next opening variance overflow.');
      nextVariances.push({id:next.id,shiftId:next.shiftId,date:next.date,oldVariance:next.variance,oldReason:next.varianceReason,newVariance,reason:input.reason});
    }
    const variance=prev?opening-prev.closing:0;
    meterImpact.push({id:old.id,before:[old.openingTotalizerStr,old.closingTotalizerStr,old.testingQuantityStr],after:[formatMilliunits(opening),formatMilliunits(closing),formatMilliunits(testing)]});
    meters.push({...old,openingTotalizer:opening/1000,closingTotalizer:closing/1000,testingQuantity:testing/1000,grossSalesQuantity:(closing-opening)/1000,netSalesQuantity:(closing-opening-testing)/1000,openingVarianceQuantity:variance/1000,openingTotalizerStr:formatMilliunits(opening),closingTotalizerStr:formatMilliunits(closing),testingQuantityStr:formatMilliunits(testing),grossSalesQuantityStr:formatMilliunits(closing-opening),netSalesQuantityStr:formatMilliunits(closing-opening-testing),openingVarianceStr:formatMilliunits(variance),openingTotalizerMilliunits:opening,closingTotalizerMilliunits:closing,testingQuantityMilliunits:testing,grossSalesQuantityMilliunits:closing-opening,netSalesQuantityMilliunits:closing-opening-testing,openingVarianceMilliunits:variance,hasOpeningVariance:variance!==0,varianceReason:variance!==0?input.reason:null});
    continuity.push({readingId:old.id,nozzleId:old.nozzleId,previousDate:prev?.date??null,previousClosing:prev?.closing??null,nextDate:next?.date??null,nextOpening:next?.opening??null,newOpening:opening,newClosing:closing});
  }
  for(const row of input.dips){
    const old=oldDips.find(r=>r.id===row.id),snap=tanks.find(s=>s.tankId===old?.tankId);
    ensure(old&&snap&&old.outletId===shift.outletId&&snap.productUnit==='LITRE'&&['OPENING','CLOSING'].includes(old.readingType),'Only existing liquid opening/closing dips can be edited.');
    const product=qty(row.productDip),water=qty(row.waterDip);
    ensure(water<=product,'Water dip cannot exceed product dip.');
    if(product===old.productDipMmMilliunits&&water===old.waterDipMmMilliunits)continue;
    ensure(old.calibrationChartId&&old.calibrationChartId===snap.calibrationChartId&&old.calibrationRevision===snap.calibrationRevision,'Original historical calibration snapshot is unavailable.');
    fences.push(await fence(d1,'tank_calibration_charts','id=?',[old.calibrationChartId]));
    fences.push(await fence(d1,'tank_calibration_points','chart_id=?',[old.calibrationChartId]));
    const gross=await TankCalibrationService.convertDipToVolume(db,old.tankId,product,{chartId:old.calibrationChartId});
    const waterVolume=water?await TankCalibrationService.convertDipToVolume(db,old.tankId,water,{chartId:old.calibrationChartId}):null;
    ensure(gross.calibrationChartId===old.calibrationChartId&&gross.calibrationRevision===old.calibrationRevision&&(!waterVolume||waterVolume.calibrationRevision===old.calibrationRevision),'Historical chart revision does not match.');
    const net=gross.calculatedVolumeMilliunits-(waterVolume?.calculatedVolumeMilliunits??0);
    ensure(Number.isSafeInteger(net)&&net>=0,'Invalid calibrated volume.');
    dips.push({...old,productDipMmStr:formatMilliunits(product),waterDipMmStr:formatMilliunits(water),grossObservedVolumeStr:formatMilliunits(gross.calculatedVolumeMilliunits),waterVolumeStr:formatMilliunits(waterVolume?.calculatedVolumeMilliunits??0),netProductVolumeStr:formatMilliunits(net),productDipMmMilliunits:product,waterDipMmMilliunits:water,grossObservedVolumeMilliunits:gross.calculatedVolumeMilliunits,waterVolumeMilliunits:waterVolume?.calculatedVolumeMilliunits??0,netProductVolumeMilliunits:net});
  }
  ensure(meters.length+dips.length>0,'No reading changes found.');
  const baseService=new FinancialService(fr,pump,new CngRepository(db),new LubeRepository(db));
  const summaryMetric=(r:Awaited<ReturnType<FinancialService['getShiftFinancialSummary']>>)=>({fuel:r.salesRevenue.fuelTotalPaise,cng:r.salesRevenue.cngTotalPaise??0,lube:r.salesRevenue.lubeTotalPaise,total:r.salesRevenue.authoritativeTotalPaise,collections:r.collections.totalPaise,variance:r.variancePaise,cash:r.collections.cashPaise,pos:r.collections.posCardPaise,upi:r.collections.upiPaise,fleet:r.collections.fleetCardPaise,credit:r.collections.creditSalesPaise,bank:r.collections.directBankDropPaise});
  const baseline=finance?metric(await baseService.performFinancialReconciliation(shift.id,finance.varianceReason||'Historical baseline review',false)):summaryMetric(await baseService.getShiftFinancialSummary(shift.id));
  if(finance)ensure(JSON.stringify(baseline)===JSON.stringify(metric(finance)),'Existing finance differs from authoritative readings or collections. Independent review required.');
  // Read-only overlay reuses the production pricing/rounding/stock calculations.
  const overlay=Object.create(pump) as PumpRepository;
  overlay.listReadingsForShift=async i=>i===shift.id?oldMeters.map(r=>meters.find(m=>m.id===r.id)??r):pump.listReadingsForShift(i);
  overlay.listShiftTankReadings=async i=>i===shift.id?oldDips.map(r=>dips.find(m=>m.id===r.id)??r):pump.listShiftTankReadings(i);
  const changedService=new FinancialService(fr,overlay,new CngRepository(db),new LubeRepository(db));
  const revenue=await changedService.calculateShiftFuelRevenue(shift.id);
  ensure(revenue.readingCoverage.status==='COMPLETE','Liquid readings are incomplete.');
  const revised=finance?await changedService.performFinancialReconciliation(shift.id,input.reason,false):null;
  const oldMetric=baseline,newMetric=revised?metric(revised):summaryMetric(await changedService.getShiftFinancialSummary(shift.id));
  ensure(['cng','lube','collections','cash','pos','upi','fleet','credit','bank'].every(k=>oldMetric[k as keyof typeof oldMetric]===newMetric[k as keyof typeof newMetric]),'Protected CNG, lube or collection components changed.');
  const originalStock=await pump.listShiftStockReconciliations(shift.id);
  let revisedStock:typeof originalStock=[];
  // Date-level independent stock is recomputed by DSR; do not create a legacy shift stock ledger.
  if(originalStock.length){
    const oldCalc=await pump.calculateAndSaveShiftStockReconciliation(shift.id,{persist:false});
    ensure(originalStock.length===oldCalc.length&&originalStock.every(s=>oldCalc.some(c=>JSON.stringify(stockMetric(c))===JSON.stringify(stockMetric(s)))),'Saved stock ledger is stale; independent stock review required.');
    const nextCalc=await overlay.calculateAndSaveShiftStockReconciliation(shift.id,{persist:false});
    revisedStock=originalStock.map(s=>{const n=nextCalc.find(c=>c.tankId===s.tankId);ensure(n,'Stock snapshot missing.');return {...n,id:s.id,createdAt:s.createdAt};});
  }
  const tankImpact=tanks.map(t=>({tankId:t.tankId,tankNumber:t.tankNumber,changes:dips.filter(r=>r.tankId===t.tankId).map(r=>({type:r.readingType,before:oldDips.find(x=>x.id===r.id)!.netProductVolumeMilliunits,after:r.netProductVolumeMilliunits})),salesDelta:checkedMoneyAdd(...meters.filter(r=>snapshots.find(s=>s.nozzleId===r.nozzleId)?.tankId===t.tankId).map(r=>r.netSalesQuantityMilliunits-(oldMeters.find(x=>x.id===r.id)!.netSalesQuantityMilliunits??0)))})).filter(t=>t.changes.length||t.salesDelta!==0);
  // Ensure the calculation did not span a source change; guard these same fingerprints at commit.
  for(const f of fences){const r=await d1.prepare(f.query).bind(...f.args).first<{snapshot:string}>();ensure(r?.snapshot===f.json,'Data changed during review. Refresh and preview again.');}
  const dipImpact=dips.map(d=>{const old=oldDips.find(x=>x.id===d.id)!;return {id:d.id,before:[formatMilliunits(old.productDipMmMilliunits),formatMilliunits(old.waterDipMmMilliunits)],after:[formatMilliunits(d.productDipMmMilliunits),formatMilliunits(d.waterDipMmMilliunits)]};});
  const preview={meterImpact,dipImpact,outletId:shift.outletId,businessDate:shift.businessDate,shiftId:shift.id,before:oldMetric,after:newMetric,metersChanged:meters.length,dipsChanged:dips.length,tankImpact,continuity,nextVariances,stockLedgerUpdated:revisedStock.length>0};
  const reviewToken=await hash({input:{outletId:input.outletId,businessDate:input.businessDate,reason:input.reason,meters:input.meters,dips:input.dips},preview,fences:fences.map(f=>f.json)});
  return {preview:{...preview,reviewToken},fences,meters,dips,oldMeters,oldDips,finance,revised,originalStock,revisedStock,nextVariances};
}
export async function applyLiquidCorrection(db:AppDatabase,d1:D1Database,shift:OperationalShift,input:Input,actor:Actor){
  const plan=await deriveLiquidCorrection(db,d1,shift,input);
  ensure(input.reviewToken===plan.preview.reviewToken,'Preview expired or records changed. Review again.');
  const at=new Date().toISOString(),auditId='aud-'+crypto.randomUUID();
  const writes:D1PreparedStatement[]=[];
  // A malformed JSON expression aborts the whole transactional D1 batch if any source fence changed.
  for(const f of new Map(plan.fences.map(f=>[JSON.stringify([f.query,f.args]),f])).values())writes.push(d1.prepare("SELECT CASE WHEN ("+f.query+")=? THEN 1 ELSE json('STALE_CORRECTION_SOURCE') END AS guarded").bind(...f.args,f.json));
  for(const m of plan.meters)writes.push(statement(d1,'nozzle_meter_readings',{opening_totalizer_milliunits:m.openingTotalizerMilliunits,closing_totalizer_milliunits:m.closingTotalizerMilliunits,testing_quantity_milliunits:m.testingQuantityMilliunits,gross_sales_quantity_milliunits:m.grossSalesQuantityMilliunits,net_sales_quantity_milliunits:m.netSalesQuantityMilliunits,opening_variance_milliunits:m.openingVarianceMilliunits,has_opening_variance:m.hasOpeningVariance?1:0,variance_reason:m.varianceReason??null,updated_at:at},m.id,shift.id,shift.outletId));
  for(const n of plan.nextVariances)writes.push(statement(d1,'nozzle_meter_readings',{opening_variance_milliunits:n.newVariance,has_opening_variance:n.newVariance!==0?1:0,variance_reason:n.newVariance!==0?n.reason:null,updated_at:at},n.id,n.shiftId,shift.outletId));
  for(const d of plan.dips)writes.push(statement(d1,'tank_stock_readings',{product_dip_mm_milliunits:d.productDipMmMilliunits,water_dip_mm_milliunits:d.waterDipMmMilliunits,gross_observed_volume_milliunits:d.grossObservedVolumeMilliunits,water_volume_milliunits:d.waterVolumeMilliunits,net_product_volume_milliunits:d.netProductVolumeMilliunits,updated_at:at},d.id,shift.id,shift.outletId));
  for(const s of plan.revisedStock)writes.push(statement(d1,'shift_stock_reconciliations',{opening_stock_milliunits:s.openingStockMilliunits,receipt_quantity_milliunits:s.receiptQuantityMilliunits,sales_quantity_milliunits:s.salesQuantityMilliunits,theoretical_closing_stock_milliunits:s.theoreticalClosingStockMilliunits,physical_closing_stock_milliunits:s.physicalClosingStockMilliunits,variance_milliunits:s.varianceMilliunits,variance_status:s.varianceStatus,calculated_at:at,updated_at:at},s.id,shift.id,shift.outletId));
  const f=plan.revised;
  if(f&&plan.finance)writes.push(statement(d1,'shift_financial_reconciliations',{fuel_sales_revenue_paise:f.fuelSalesRevenuePaise,authoritative_sales_revenue_paise:f.authoritativeSalesRevenuePaise,sales_collection_variance_paise:f.salesCollectionVariancePaise,variance_status:f.varianceStatus,variance_reason:input.reason,calculated_at:at,updated_at:at},plan.finance.id,shift.id,shift.outletId));
  const old={meters:plan.oldMeters.filter(x=>plan.meters.some(m=>m.id===x.id)),dips:plan.oldDips.filter(x=>plan.dips.some(d=>d.id===x.id)),finance:plan.finance,stock:plan.originalStock,nextVariances:plan.nextVariances.map(n=>({id:n.id,shiftId:n.shiftId,date:n.date,variance:n.oldVariance,reason:n.oldReason}))};
  const amended={reason:input.reason,preview:plan.preview,meters:plan.meters.map(m=>({...m,updatedAt:at})),dips:plan.dips.map(d=>({...d,updatedAt:at})),finance:f&&plan.finance?{...f,id:plan.finance.id,createdAt:plan.finance.createdAt,calculatedAt:at,updatedAt:at}:null,stock:plan.revisedStock.map(s=>({...s,calculatedAt:at,updatedAt:at}))};
  writes.push(d1.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) VALUES(?,?,'HISTORICAL_LIQUID_CORRECTION','OPERATIONAL_SHIFT',?,?,?,?,?,?) RETURNING id").bind(auditId,actor.id,shift.id,JSON.stringify(old),JSON.stringify(amended),actor.ip??null,actor.agent??null,at));
  ensure(writes.length<=96,'Correction is too large for one atomic batch. Correct fewer rows at once.');
  try{
    const results=await d1.batch(writes);
    ensure(results.length===writes.length&&results.every(r=>r.success&&r.results.length===1),'Correction outcome unverified. Refresh before retrying.');
  }catch{throw new LiquidCorrectionError('Correction could not be confirmed. Refresh saved readings and audit history before retrying.');}
  return {...plan.preview,auditId};
}

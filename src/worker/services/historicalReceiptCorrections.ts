import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import type { HistoricalReceiptImpact, OperationalShift, ShiftStockReconciliation } from '../../shared/types';
import type { PumpRepository } from '../repositories/pumpRepository';
import { historicalReceiptAvailable } from './historicalReceiptAccess';
import { deferredReceiptStates, physicalTimeInReceivingShift } from './deferredReceiptAccess';

type Actor={id:string;ip?:string;agent?:string};
type Stored={id:string;status:string;authorized_at:string;baseline_json:string;approval_json:string|null};
type Baseline={reconciliations:ShiftStockReconciliation[];receiptIds:string[];receiptEvidence:string;dailyEvidence:string};
const sorted=<T extends {id:string}>(rows:T[])=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
export class HistoricalReceiptError extends Error {}
const fail=(message:string)=>{throw new HistoricalReceiptError(message);};
const digest=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))).map(x=>x.toString(16).padStart(2,'0')).join('');
const metrics=(r:ShiftStockReconciliation)=>[r.tankId,r.productId,r.openingStockMilliunits,r.receiptQuantityMilliunits,r.salesQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.physicalClosingStockMilliunits,r.varianceMilliunits,r.varianceStatus];
const canonical=(rows:ShiftStockReconciliation[])=>rows.map(metrics).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
async function lockedDailyEvidence(pump:PumpRepository,shiftId:string){
  return digest({dips:sorted((await pump.listShiftTankReadings(shiftId)).filter(r=>r.readingType==='OPENING'||r.readingType==='CLOSING')),meters:sorted(await pump.listReadingsForShift(shiftId))});
}
async function latest(db:AppDatabase,shift:OperationalShift):Promise<Stored|null>{
  if(!await historicalReceiptAvailable(db))return null;
  return (await db.all<Stored>(sql`SELECT id,status,authorized_at,baseline_json,approval_json FROM historical_receipt_corrections WHERE operational_shift_id=${shift.id} AND outlet_id=${shift.outletId} ORDER BY CASE WHEN status IN ('PENDING','FINALIZING') THEN 1 ELSE 0 END DESC,authorized_at DESC,id DESC LIMIT 1`))[0]??null;
}
function ensure(cond:unknown,message:string): asserts cond {if(!cond)fail(message);}
export async function authorizeHistoricalReceipt(db:AppDatabase,d1:D1Database,pump:PumpRepository,shift:OperationalShift,actor:Actor,reason:string){
  ensure(await historicalReceiptAvailable(db),'Historical correction is not available. Contact an administrator.');
  ensure(shift.status==='CLOSED','Only CLOSED shifts may be authorized; OPEN, CLOSING and LOCKED shifts cannot use this correction.');
  const receiptState=(await deferredReceiptStates(db,[shift.id])).get(shift.id);
  ensure(receiptState!=='PENDING'&&receiptState!=='REVIEW_REQUIRED','Receipt work is already pending or requires review.');
  const existing=await pump.listFuelReceiptsByShift(shift.id);
  ensure(existing.every(r=>r.status==='COMPLETED'||r.status==='CANCELLED'),'Existing receipts are not finalized; review them before authorizing a missing delivery correction.');
  const check=await pump.validateShiftCompleteness(shift.id);
  ensure(check.valid,check.message||'Saved daily readings are incomplete.');
  const saved=await pump.listShiftStockReconciliations(shift.id);
  const calculated=await pump.calculateAndSaveShiftStockReconciliation(shift.id,{persist:false});
  ensure(saved.length>0&&JSON.stringify(canonical(saved))===JSON.stringify(canonical(calculated)),'Original saved stock reconciliation is missing or stale. Independent review is required before correction.');
  const baseline:Baseline={reconciliations:saved,receiptIds:existing.map(r=>r.id).sort(),receiptEvidence:await digest(sorted(existing)),dailyEvidence:await lockedDailyEvidence(pump,shift.id)};
  const id='hrc-'+crypto.randomUUID(),at=new Date().toISOString();
  const writes=await d1.batch([
    d1.prepare(`INSERT INTO historical_receipt_corrections(id,operational_shift_id,outlet_id,business_date,reason,authorized_at,authorized_by_user_id,status,baseline_json)
      SELECT ?,os.id,os.outlet_id,os.business_date,?,?,?,'PENDING',? FROM operational_shifts os
      WHERE os.id=? AND os.outlet_id=? AND os.business_date=? AND os.status='CLOSED'
      AND NOT EXISTS(SELECT 1 FROM deferred_shift_receipts d WHERE d.operational_shift_id=os.id AND d.receipt_status IN ('PENDING','FINALIZING'))
      AND NOT EXISTS(SELECT 1 FROM historical_receipt_corrections h WHERE h.operational_shift_id=os.id AND h.status IN ('PENDING','FINALIZING'))
      RETURNING id`).bind(id,reason,at,actor.id,JSON.stringify(baseline),shift.id,shift.outletId,shift.businessDate),
    d1.prepare(`INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at)
      SELECT ?,?,'HISTORICAL_RECEIPT_AUTHORIZED','OPERATIONAL_SHIFT',operational_shift_id,NULL,?,?,?,? FROM historical_receipt_corrections WHERE id=? RETURNING id`)
      .bind('aud-'+crypto.randomUUID(),actor.id,JSON.stringify({correctionId:id,outletId:shift.outletId,businessDate:shift.businessDate,reason}),actor.ip??null,actor.agent??null,at,id)
  ]);
  ensure(writes.length===2&&writes.every(r=>r.success&&r.results.length===1),'Authorization not confirmed. Refresh before retrying.');
  return {id,status:'PENDING',reason,authorizedAt:at,approvedAt:null};
}

async function deriveImpact(db:AppDatabase,pump:PumpRepository,shift:OperationalShift,correction:Stored){
  const baseline=JSON.parse(correction.baseline_json) as Baseline;
  ensure(await lockedDailyEvidence(pump,shift.id)===baseline.dailyEvidence,'Locked daily readings differ from the authorization snapshot.');
  const saved=await pump.listShiftStockReconciliations(shift.id);
  ensure(JSON.stringify(canonical(saved))===JSON.stringify(canonical(baseline.reconciliations)),'Saved reconciliation changed since authorization.');
  const receipts=await pump.listFuelReceiptsByShift(shift.id);
  ensure(await digest(sorted(receipts.filter(r=>baseline.receiptIds.includes(r.id))))===baseline.receiptEvidence,'Original receipts differ from authorization snapshot.');
  const fresh=receipts.filter(r=>!baseline.receiptIds.includes(r.id)&&r.status==='COMPLETED');
  ensure(fresh.length>0,'Complete at least one actual missing delivery before approval.');
  const check=await pump.validateShiftCompleteness(shift.id);
  ensure(check.valid,check.message||'Complete all receipts before approval.');
  const template=await pump.findShiftTemplateById(shift.shiftTemplateId);
  ensure(template,'Original shift template is unavailable.');
  const readings=await pump.listShiftTankReadings(shift.id);
  const links=new Set<string>();
  for(const r of receipts.filter(r=>r.status==='COMPLETED')){
    ensure(r.lines?.length,'A completed receipt has no tank lines.');
    for(const line of r.lines!){
      const pre=readings.find(d=>d.id===line.preDecantReadingId),post=readings.find(d=>d.id===line.postDecantReadingId);
      ensure(pre&&post&&line.measuredReceivedQuantityMilliunits===post.netProductVolumeMilliunits-pre.netProductVolumeMilliunits,'Receipt volume does not match linked dips.');
      ensure(!links.has(pre.id)&&!links.has(post.id),'A physical dip is linked to more than one receipt.');
      links.add(pre.id);links.add(post.id);
      if(fresh.some(f=>f.id===r.id)){
        for(const time of [r.arrivalAt,r.decantationStartedAt,r.decantationCompletedAt,pre.recordedAt,post.recordedAt])
          ensure(time&&physicalTimeInReceivingShift(shift.businessDate,template.startTime,template.endTime,time),'Actual physical delivery times must fall within the receiving shift.');
        ensure(Date.parse(r.arrivalAt)<=Date.parse(pre.recordedAt)&&Date.parse(pre.recordedAt)<=Date.parse(r.decantationStartedAt!)&&Date.parse(r.decantationCompletedAt!)<=Date.parse(post.recordedAt),'Delivery timestamps are not in physical sequence (arrival, PRE dip, decantation, POST dip).');
      }
    }
  }
  ensure(!readings.some(r=>r.readingType==='POST_RECEIPT'&&!links.has(r.id)),'Unlinked post-decantation evidence exists. Review and link all deliveries.');
  const calculated=await pump.calculateAndSaveShiftStockReconciliation(shift.id,{persist:false});
  const snaps=await pump.listShiftTankSnapshots(shift.id);
  const tanks:HistoricalReceiptImpact['tanks']=[];
  const changed:ShiftStockReconciliation[]=[];
  const continuity:HistoricalReceiptImpact['continuity']=[];
  const laterIds=new Set<string>();
  for(const r of calculated){
    const old=baseline.reconciliations.find(x=>x.tankId===r.tankId);
    ensure(old&&old.productId===r.productId&&old.openingStockMilliunits===r.openingStockMilliunits&&old.salesQuantityMilliunits===r.salesQuantityMilliunits&&old.physicalClosingStockMilliunits===r.physicalClosingStockMilliunits,'Only receipt quantity and derived stock variance may change.');
    const added=fresh.flatMap(f=>f.lines||[]).filter(l=>l.tankId===r.tankId).reduce((n,l)=>n+(l.measuredReceivedQuantityMilliunits??0),0);
    ensure(r.receiptQuantityMilliunits-old.receiptQuantityMilliunits===added,'Revised stock does not match new completed deliveries.');
    if(!added)continue;
    changed.push(r);
    const tankNumber=snaps.find(t=>t.tankId===r.tankId)?.tankNumber??0;
    tanks.push({tankId:r.tankId,tankNumber,beforeReceipt:old.receiptQuantityMilliunits,afterReceipt:r.receiptQuantityMilliunits,beforeVariance:old.varianceMilliunits,afterVariance:r.varianceMilliunits,physicalClosing:r.physicalClosingStockMilliunits});
    // Read-only continuity across every subsequent saved shift for this tank; never propagate book stock into measured opening dips.
    const later=await db.all<{id:string;businessDate:string;opening:number|null;closing:number|null}>(sql`SELECT os.id,os.business_date AS businessDate,
      (SELECT net_product_volume_milliunits FROM tank_stock_readings x WHERE x.operational_shift_id=os.id AND x.tank_id=${r.tankId} AND x.reading_type='OPENING') AS opening,
      (SELECT net_product_volume_milliunits FROM tank_stock_readings x WHERE x.operational_shift_id=os.id AND x.tank_id=${r.tankId} AND x.reading_type='CLOSING') AS closing
      FROM operational_shifts os JOIN operational_shift_tanks st ON st.operational_shift_id=os.id AND st.tank_id=${r.tankId}
      WHERE os.outlet_id=${shift.outletId} AND (os.business_date>${shift.businessDate} OR (os.business_date=${shift.businessDate} AND os.started_at>${shift.startedAt}))
      ORDER BY os.business_date,os.started_at,os.id LIMIT 1001`);
    ensure(later.length<=1000,'More than 1,000 subsequent shifts require a separate continuity review.');
    let previous:number|null=r.physicalClosingStockMilliunits;
    for(const l of later){
      laterIds.add(l.id);
      const gap:number|null=previous===null||l.opening===null?null:l.opening-previous;
      continuity.push({tankId:r.tankId,tankNumber,businessDate:l.businessDate,shiftId:l.id,previousClosing:previous,opening:l.opening,gap,status:gap===null?'MISSING':gap===0?'MATCH':'GAP'});
      previous=l.closing;
    }
  }
  ensure(changed.length>0,'New deliveries have no positive measured stock volume.');
  ensure(calculated.length===baseline.reconciliations.length,'Tank snapshot coverage changed.');
  tanks.sort((a,b)=>a.tankId.localeCompare(b.tankId));
  continuity.sort((a,b)=>a.tankId.localeCompare(b.tankId)||a.businessDate.localeCompare(b.businessDate)||a.shiftId.localeCompare(b.shiftId));
  const data={correctionId:correction.id,tanks,continuity,subsequentShifts:laterIds.size,newReceipts:fresh.length};
  const reviewToken=await digest(data);
  return {impact:{...data,reviewToken},changed,baseline};
}

export async function previewHistoricalReceipt(db:AppDatabase,pump:PumpRepository,shift:OperationalShift):Promise<HistoricalReceiptImpact>{
  const correction=await latest(db,shift);
  ensure(shift.status==='CLOSED'&&correction,'No historical receipt correction is authorized.');
  if(correction.status==='COMPLETED'&&correction.approval_json)return JSON.parse(correction.approval_json);
  ensure(correction.status==='PENDING','Correction approval requires authorized review.');
  return (await deriveImpact(db,pump,shift,correction)).impact;
}

export async function approveHistoricalReceipt(db:AppDatabase,d1:D1Database,pump:PumpRepository,shift:OperationalShift,actor:Actor,token:string){
  const correction=await latest(db,shift);
  ensure(shift.status==='CLOSED'&&correction?.status==='PENDING','No pending historical correction.');
  const claim=new Date().toISOString();
  const got=await db.all(sql`UPDATE historical_receipt_corrections SET status='FINALIZING',claim_at=${claim}
    WHERE id=${correction.id} AND status='PENDING' AND EXISTS(SELECT 1 FROM operational_shifts WHERE id=${shift.id} AND status='CLOSED') RETURNING id`);
  ensure(got.length===1,'Correction changed. Refresh before retrying.');
  let derived:Awaited<ReturnType<typeof deriveImpact>>;
  try{
    derived=await deriveImpact(db,pump,shift,correction);
    ensure(derived.impact.reviewToken===token,'Stock or subsequent shift evidence changed. Refresh the impact preview and confirm again.');
  }catch(e){
    const reset=await db.all(sql`UPDATE historical_receipt_corrections SET status='PENDING',claim_at=NULL WHERE id=${correction.id} AND status='FINALIZING' AND claim_at=${claim} RETURNING id`);
    ensure(reset.length===1,'Approval outcome requires authorized review.');
    throw e;
  }
  const at=new Date().toISOString();
  // Only derived receipt/variance columns on the selected shift. Existing physical dip/sales/finance rows are not written.
  const writes=derived.changed.map(r=>{
    const old=derived.baseline.reconciliations.find(x=>x.tankId===r.tankId)!;
    return d1.prepare(`UPDATE shift_stock_reconciliations SET receipt_quantity_milliunits=?,theoretical_closing_stock_milliunits=?,variance_milliunits=?,variance_status=?,calculated_at=?,updated_at=?
      WHERE operational_shift_id=? AND outlet_id=? AND tank_id=? AND product_id=? AND opening_stock_milliunits=? AND physical_closing_stock_milliunits=? AND sales_quantity_milliunits=? AND receipt_quantity_milliunits=? AND variance_milliunits=?
      AND EXISTS(SELECT 1 FROM historical_receipt_corrections WHERE id=? AND status='FINALIZING' AND claim_at=?) RETURNING id`)
      .bind(r.receiptQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.varianceMilliunits,r.varianceStatus,at,at,shift.id,shift.outletId,r.tankId,r.productId,old.openingStockMilliunits,old.physicalClosingStockMilliunits,old.salesQuantityMilliunits,old.receiptQuantityMilliunits,old.varianceMilliunits,correction.id,claim);
  });
  const result=await d1.batch([...writes,
    // The table CHECK constraint aborts the entire batch if any gated stock update did not occur.
    d1.prepare(`UPDATE historical_receipt_corrections SET status='COMPLETED',claim_at=NULL,approved_at=?,approved_by_user_id=?,
      approval_json=CASE WHEN (SELECT COUNT(*) FROM shift_stock_reconciliations WHERE operational_shift_id=? AND outlet_id=? AND calculated_at=?)=? THEN ? ELSE NULL END
      WHERE id=? AND status='FINALIZING' AND claim_at=? RETURNING id`).bind(at,actor.id,shift.id,shift.outletId,at,writes.length,JSON.stringify(derived.impact),correction.id,claim),
    d1.prepare(`INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at)
      SELECT ?,?,'HISTORICAL_RECEIPT_APPROVED','OPERATIONAL_SHIFT',operational_shift_id,?,?,?, ?,? FROM historical_receipt_corrections WHERE id=? AND status='COMPLETED' AND approved_at=? RETURNING id`)
      .bind('aud-'+crypto.randomUUID(),actor.id,JSON.stringify({correctionId:correction.id,status:'PENDING'}),JSON.stringify(derived.impact),actor.ip??null,actor.agent??null,at,correction.id,at)
  ]);
  ensure(result.length===writes.length+2&&result.every(r=>r.success&&r.results.length===1),'Approval outcome requires authorized review. Do not retry automatically.');
  return derived.impact;
}

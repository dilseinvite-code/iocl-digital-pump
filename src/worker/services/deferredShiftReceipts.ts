import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import type { OperationalShift } from '../../shared/types';
import type { PumpRepository } from '../repositories/pumpRepository';
import { deferredReceiptsAvailable } from './deferredReceiptAccess';

/** Freeze receipt inputs before validating and deriving stock. A subsequent shift may
 * already be running: never reopen the operational shift or mutate its readings. */
export async function finalizeDeferredReceipts(db:AppDatabase,d1:D1Database,pump:PumpRepository,
  shift:OperationalShift, actor:string, ip?:string, agent?:string) {
  const error=(code:string,message:string)=>({code,message});
  if (shift.status!=='CLOSED' || !await deferredReceiptsAvailable(db))
    return error('RECEIPTS_NOT_PENDING','Only explicitly deferred, operationally closed receipt work can be approved.');
  const claim=new Date().toISOString();
  const uncertain=()=>error('RECEIPT_CLOSE_REVIEW_REQUIRED','Receipt approval outcome requires authorized review. Refresh before retrying.');
  try {
    if ((await db.all(sql`UPDATE deferred_shift_receipts SET receipt_status='FINALIZING',claim_at=${claim}
      WHERE operational_shift_id=${shift.id} AND outlet_id=${shift.outletId} AND receipt_status='PENDING'
      AND EXISTS (SELECT 1 FROM operational_shifts WHERE id=${shift.id} AND status='CLOSED')
      RETURNING operational_shift_id`)).length!==1)
      return error('RECEIPTS_NOT_PENDING','Receipt work is no longer pending. Refresh the shift.');
  } catch {return uncertain();}
  const reject=async(code:string,message:string)=>{
    try {
      if ((await db.all(sql`UPDATE deferred_shift_receipts SET receipt_status='PENDING',claim_at=NULL
        WHERE operational_shift_id=${shift.id} AND outlet_id=${shift.outletId} AND receipt_status='FINALIZING' AND claim_at=${claim}
        RETURNING operational_shift_id`)).length===1) return error(code,message);
    } catch {/* uncertain */}
    return uncertain();
  };
  let calculated:Awaited<ReturnType<PumpRepository['calculateAndSaveShiftStockReconciliation']>>;
  try {
    const check=await pump.validateShiftCompleteness(shift.id);
    if(!check.valid) return reject(check.error||'INCOMPLETE_RECEIPTS',check.message||'Complete all receipt evidence.');
    const [receipts,readings]=await Promise.all([pump.listFuelReceiptsByShift(shift.id),pump.listShiftTankReadings(shift.id)]);
    const linkedPost=new Set(receipts.filter(r=>r.status==='COMPLETED').flatMap(r=>(r.lines||[]).map(l=>l.postDecantReadingId)));
    if(readings.some(r=>r.readingType==='POST_RECEIPT'&&!linkedPost.has(r.id)))
      return reject('UNLINKED_DECANTATION_EVIDENCE','A saved post-decantation dip is not linked to a completed delivery. Review and link valid evidence before approval.');
    for(const receipt of receipts) {
      if(receipt.status!=='COMPLETED') continue;
      if(!receipt.lines?.length)return reject('INCOMPLETE_DECANTATION_DATA','A completed receipt has no receiving tank lines.');
      for(const line of receipt.lines) {
        const pre=readings.find(r=>r.id===line.preDecantReadingId),post=readings.find(r=>r.id===line.postDecantReadingId);
        if(!pre||!post||line.measuredReceivedQuantityMilliunits!==post.netProductVolumeMilliunits-pre.netProductVolumeMilliunits)
          return reject('INVALID_DECANTATION_VOLUME','Receipt measured quantity does not match its saved dip evidence.');
      }
    }
    calculated=await pump.calculateAndSaveShiftStockReconciliation(shift.id,{persist:false});
  } catch(e) {return reject('RECEIPT_VALIDATION_FAILED',e instanceof Error?e.message:'Receipt evidence could not be verified.');}
  const at=new Date().toISOString();
  try {
    const writes=calculated.map(r=>d1.prepare(`INSERT INTO shift_stock_reconciliations
      (id,operational_shift_id,outlet_id,tank_id,product_id,opening_stock_milliunits,receipt_quantity_milliunits,
      sales_quantity_milliunits,theoretical_closing_stock_milliunits,physical_closing_stock_milliunits,variance_milliunits,
      variance_status,calculated_at,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM deferred_shift_receipts d
      WHERE d.operational_shift_id=? AND d.outlet_id=? AND d.receipt_status='FINALIZING' AND d.claim_at=?
      ON CONFLICT(operational_shift_id,tank_id) DO UPDATE SET
      opening_stock_milliunits=excluded.opening_stock_milliunits,receipt_quantity_milliunits=excluded.receipt_quantity_milliunits,
      sales_quantity_milliunits=excluded.sales_quantity_milliunits,theoretical_closing_stock_milliunits=excluded.theoretical_closing_stock_milliunits,
      physical_closing_stock_milliunits=excluded.physical_closing_stock_milliunits,variance_milliunits=excluded.variance_milliunits,
      variance_status=excluded.variance_status,calculated_at=excluded.calculated_at,updated_at=excluded.updated_at
      RETURNING id`).bind(r.id,shift.id,shift.outletId,r.tankId,r.productId,r.openingStockMilliunits,r.receiptQuantityMilliunits,
        r.salesQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.physicalClosingStockMilliunits,r.varianceMilliunits,
        r.varianceStatus,at,at,at,shift.id,shift.outletId,claim));
    const batch=await d1.batch([...writes,
      d1.prepare(`UPDATE deferred_shift_receipts SET receipt_status='COMPLETED',claim_at=NULL,receipt_closed_at=?,receipt_closed_by_user_id=?
        WHERE operational_shift_id=? AND outlet_id=? AND receipt_status='FINALIZING' AND claim_at=? RETURNING operational_shift_id`)
        .bind(at,actor,shift.id,shift.outletId,claim),
      d1.prepare(`INSERT INTO audit_logs
        (id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at)
        SELECT ?,?,'SHIFT_RECEIPTS_APPROVED','OPERATIONAL_SHIFT',operational_shift_id,'{"receiptStatus":"PENDING"}',
        '{"receiptStatus":"COMPLETED"}',?,?,? FROM deferred_shift_receipts
        WHERE operational_shift_id=? AND receipt_status='COMPLETED' AND receipt_closed_at=? AND receipt_closed_by_user_id=? RETURNING id`)
        .bind('aud-'+crypto.randomUUID(),actor,ip??null,agent??null,at,shift.id,at,actor),
    ]);
    if(batch.length===writes.length+2&&batch.every(r=>r.success&&r.results.length===1)) return null;
  } catch {/* do not retry or unlock an uncertain transaction */}
  return uncertain();
}

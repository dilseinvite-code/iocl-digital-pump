import {getDb} from '../../db';
import {PumpRepository} from '../repositories/pumpRepository';
import type {AppContext} from '../middleware/auth';
import { INDEPENDENT_RECEIPT_CUTOVER } from '../../shared/independentFuelReceipt';

type Scalar=string|number|null;
export type DeleteRow=Record<string,Scalar>;
export class DirectDeletionError extends Error {}
const assert=(ok:unknown,message:string)=>{if(!ok)throw new DirectDeletionError(message);};
const name=(s:string)=>{assert(/^[a-z_][a-z_0-9]*$/.test(s),'Unknown table.');return '"'+s+'"';};
export async function snapshot(d:D1Database,table:string,where:string,args:Scalar[]){
 const cols=(await d.prepare('PRAGMA table_info('+name(table)+')').all<{name:string}>()).results.map(x=>x.name);
 assert(cols.length>0,'Required table unavailable: '+table);
 const order=cols.includes('id')?'id':cols[0];
 const query="SELECT COALESCE(json_group_array(json(r)),'[]') FROM (SELECT json_object("+cols.map(c=>"'"+c+"',"+name(c)).join(',')+") AS r FROM "+name(table)+" WHERE "+where+" ORDER BY "+name(order)+")";
 const json=(await d.prepare('SELECT ('+query+') AS data').bind(...args).first<{data:string}>())?.data;
 assert(typeof json==='string'&&json.length<750000,'Selected evidence exceeds safe transaction size.');
 return {table,where,args,query,json:json!,rows:JSON.parse(json!) as DeleteRow[]};
}
type Snapshot=Awaited<ReturnType<typeof snapshot>>;
export const guard=(d:D1Database,s:Snapshot)=>d.prepare("SELECT CASE WHEN ("+s.query+")=? THEN 1 ELSE json('STALE_ADMIN_DELETION') END").bind(...s.args,s.json);
export const remove=(d:D1Database,s:Snapshot)=>d.prepare('DELETE FROM '+name(s.table)+' WHERE '+s.where).bind(...s.args);
export const backup=(c:AppContext,action:string,entity:string,id:string,old:unknown,reason:string,at:string)=>c.env.DB.prepare('INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at) VALUES(?,?,?,?,?,?,?,?)').bind('aud-'+crypto.randomUUID(),c.var.user!.user.id,action,entity,id,JSON.stringify(old),JSON.stringify({reason}),at);
export const directDeletionAvailable=async(d:D1Database)=>!!await d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admin_direct_deletion_schema'").first();
const shiftTables=['deferred_shift_receipts','deferred_shift_finance','historical_receipt_corrections','shift_financial_reconciliations','bank_deposits','cash_handover_logs','shift_collections','cng_pressure_readings','cng_shift_logs','cng_shift_workstreams','lube_shift_sales','shift_stock_reconciliations','nozzle_meter_readings','nozzle_unavailability_records','fuel_receipts','tank_stock_readings','operational_shift_product_prices','operational_shift_tanks','operational_shift_nozzles'] as const;
const safeShift=(s:DeleteRow)=>assert(['OPEN','CLOSED','LOCKED'].includes(String(s.status)),'Shift is closing. Retry after closure.');
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const nextSql=`SELECT n.id,n.opening_totalizer_milliunits AS opening,s.status,n.nozzle_id,
 (SELECT p.closing_totalizer_milliunits FROM nozzle_meter_readings p JOIN operational_shifts q ON q.id=p.operational_shift_id
 WHERE p.outlet_id=n.outlet_id AND p.nozzle_id=n.nozzle_id AND (q.business_date<s.business_date OR (q.business_date=s.business_date AND q.started_at<s.started_at))
 ORDER BY q.business_date DESC,q.started_at DESC,q.id DESC LIMIT 1) AS previous_closing
 FROM nozzle_meter_readings n JOIN operational_shifts s ON s.id=n.operational_shift_id
 WHERE n.outlet_id=? AND n.nozzle_id IN (SELECT value FROM json_each(?))
 AND (s.business_date>? OR (s.business_date=? AND s.started_at>?))
 AND n.id=(SELECT x.id FROM nozzle_meter_readings x JOIN operational_shifts z ON z.id=x.operational_shift_id
 WHERE x.outlet_id=n.outlet_id AND x.nozzle_id=n.nozzle_id AND (z.business_date>? OR (z.business_date=? AND z.started_at>?))
 ORDER BY z.business_date,z.started_at,z.id LIMIT 1)`;
// Recalculate only the next saved physical reading's derived variance, not the observed reading.
export function continuityWrites(d:D1Database,s:DeleteRow,nozzleIds:string[],reason:string,at:string){
 if(!nozzleIds.length)return [];
 const args=[s.outlet_id,JSON.stringify(nozzleIds),s.business_date,s.business_date,s.started_at,s.business_date,s.business_date,s.started_at];
 return [
  d.prepare("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ("+nextSql+") WHERE status='CLOSING') THEN 1 ELSE json('NEXT_SHIFT_CLOSING') END").bind(...args),
  d.prepare("WITH next_rows AS MATERIALIZED ("+nextSql+"), variance AS (SELECT id,CASE WHEN previous_closing IS NULL THEN 0 ELSE opening-previous_closing END AS v FROM next_rows) UPDATE nozzle_meter_readings SET opening_variance_milliunits=(SELECT v FROM variance WHERE variance.id=nozzle_meter_readings.id),has_opening_variance=CASE WHEN (SELECT v FROM variance WHERE variance.id=nozzle_meter_readings.id)=0 THEN 0 ELSE 1 END,variance_reason=CASE WHEN (SELECT v FROM variance WHERE variance.id=nozzle_meter_readings.id)=0 THEN NULL ELSE ? END,updated_at=? WHERE id IN (SELECT id FROM variance)").bind(...args,reason,at)
 ];
}
async function shiftPlan(d:D1Database,s:DeleteRow){
 safeShift(s);
 const id=s.id;
 const root=await snapshot(d,'operational_shifts','id=? AND outlet_id=? AND business_date=?',[id,s.outlet_id,s.business_date]);
 assert(root.rows.length===1&&JSON.stringify(root.rows[0])===JSON.stringify(s),'Shift changed. Refresh.');
 const ss=await Promise.all(shiftTables.map(t=>snapshot(d,t,'operational_shift_id=?',[id])));
 assert(!ss.some(x=>x.rows.some(r=>r.outlet_id!==undefined&&r.outlet_id!==s.outlet_id)),'Inconsistent outlet links.');
 const receiptLines=await snapshot(d,'fuel_receipt_tank_lines','fuel_receipt_id IN (SELECT id FROM fuel_receipts WHERE operational_shift_id=?)',[id]);
 const imported=await snapshot(d,'independent_fuel_receipts',"id IN (SELECT 'ifr-legacy-'||id FROM fuel_receipts WHERE operational_shift_id=?)",[id]);
 assert(imported.rows.every(r=>r.outlet_id===s.outlet_id),'Inconsistent linked receipt outlet.');
 const all=[root,...ss,receiptLines,imported];
 const token=await hash(JSON.stringify(all.map(x=>x.json)));
 return {root,ss,receiptLines,imported,all,token};
}
export async function shiftDeletionPreview(d:D1Database,s:DeleteRow){
 if(!await directDeletionAvailable(d))throw new DirectDeletionError('Direct shift deletion migration not enabled.');
 const p=await shiftPlan(d,s);
 return {id:s.id,kind:'SHIFT',snapshot:p.token,label:'Shift · '+s.status+' · '+s.business_date};
}
export async function deleteShift(c:AppContext,s:DeleteRow,expected:string|undefined,reason:string){
 const d=c.env.DB;assert(await directDeletionAvailable(d),'Direct shift deletion migration not enabled.');
 const p=await shiftPlan(d,s);assert(p.token===expected,'Shift or linked records changed. Refresh before deleting.');
 const at=new Date().toISOString();
 const old={shift:s,tables:Object.fromEntries([...p.ss,p.receiptLines,p.imported].map(x=>[x.table,x.rows]))};
 assert(JSON.stringify(old).length<750000,'Shift backup exceeds safe transaction size.');
 assert(!p.ss.some(x=>x.table==='deferred_shift_receipts'&&x.rows.some(r=>r.receipt_status==='FINALIZING')||x.table==='historical_receipt_corrections'&&x.rows.some(r=>r.status==='FINALIZING')),'Receipt approval is running. Retry after it completes.');
 const nozzles=p.ss.find(x=>x.table==='nozzle_meter_readings')!.rows.map(n=>String(n.nozzle_id));
 const writes=[...p.all.map(x=>guard(d,x)),backup(c,'ADMIN_SHIFT_DELETE','OPERATIONAL_SHIFT',String(s.id),old,reason,at),...p.imported.rows.map(r=>backup(c,'ADMIN_ARCHIVE','RECEIPT',String(r.id),r,reason,at)),remove(d,p.imported),remove(d,p.receiptLines),...p.ss.map(x=>remove(d,x)),remove(d,p.root),...continuityWrites(d,s,nozzles,reason,at)];
 // Explicit child deletion ordered before root; FK violations/concurrent changes roll back all writes.
 await d.batch(writes);
}
export async function invalidateShiftCalculations(c:AppContext,s:DeleteRow,reason:string,at:string,finance=true){
 const d=c.env.DB,id=s.id;
 safeShift(s);
 const ss=await Promise.all(['operational_shifts','shift_stock_reconciliations','shift_financial_reconciliations','deferred_shift_finance','deferred_shift_receipts','historical_receipt_corrections'].map(t=>snapshot(d,t,t==='operational_shifts'?'id=?':'operational_shift_id=?',[id])));
 assert(ss[0].rows.length===1&&JSON.stringify(ss[0].rows[0])===JSON.stringify(s),'Shift changed. Refresh.');
 assert(!ss[4].rows.some(r=>r.receipt_status==='FINALIZING')&&!ss[5].rows.some(r=>r.status==='FINALIZING'),'Receipt review is active. Finish it first.');
 const writes=[...ss.map(x=>guard(d,x)),backup(c,'ADMIN_INVALIDATE_CALCULATIONS','OPERATIONAL_SHIFT',String(id),Object.fromEntries(ss.slice(1).map(x=>[x.table,x.rows])),reason,at)];
 if(s.status==='CLOSED'||s.status==='LOCKED'){
  assert(s.status==='CLOSED'&&s.closed_at&&s.closed_by_user_id,'Closed shift evidence is incomplete or administratively locked.');
  const original=ss[2].rows[0];
  // Closed shift itself remains closed; only dependent review status changes.
  if(finance||!original){
   writes.push(d.prepare("INSERT INTO deferred_shift_finance(operational_shift_id,outlet_id,operational_closed_at,operational_closed_by_user_id,finance_status) VALUES(?,?,?,?,'PENDING') ON CONFLICT(operational_shift_id) DO UPDATE SET finance_status='PENDING',financial_reconciliation_id=NULL,financial_closed_at=NULL,financial_closed_by_user_id=NULL").bind(id,s.outlet_id,s.closed_at,s.closed_by_user_id));
  }else if(!ss[3].rows.length){
   writes.push(d.prepare("INSERT INTO deferred_shift_finance(operational_shift_id,outlet_id,operational_closed_at,operational_closed_by_user_id,finance_status,financial_reconciliation_id,financial_closed_at,financial_closed_by_user_id) VALUES(?,?,?,?,'COMPLETED',?,?,?)").bind(id,s.outlet_id,s.closed_at,s.closed_by_user_id,original.id,original.calculated_at,s.closed_by_user_id));
  }
  if(String(s.business_date)<INDEPENDENT_RECEIPT_CUTOVER||ss[1].rows.some(r=>Number(r.receipt_quantity_milliunits)!==0)||ss[4].rows.length){
   writes.push(d.prepare("INSERT INTO deferred_shift_receipts(operational_shift_id,outlet_id,receipt_status) VALUES(?,?,'PENDING') ON CONFLICT(operational_shift_id) DO UPDATE SET receipt_status='PENDING',claim_at=NULL,receipt_closed_at=NULL,receipt_closed_by_user_id=NULL").bind(id,s.outlet_id));
  }
 }
 if(ss[5].rows.some(r=>r.status==='PENDING'))writes.push(d.prepare("DELETE FROM historical_receipt_corrections WHERE operational_shift_id=? AND status='PENDING'").bind(id));
 if(finance)writes.push(remove(d,ss[2]));
 writes.push(remove(d,ss[1]));
 return writes;
}

async function legacyPlan(d:D1Database,s:DeleteRow,id:string){
 safeShift(s);
 const receipt=await snapshot(d,'fuel_receipts','id=? AND operational_shift_id=? AND outlet_id=?',[id,s.id,s.outlet_id]);
 assert(receipt.rows.length===1,'Receipt not found in selected shift.');
 const lines=await snapshot(d,'fuel_receipt_tank_lines','fuel_receipt_id=?',[id]);
 const dipIds=lines.rows.flatMap(l=>[l.pre_decant_reading_id,l.post_decant_reading_id]).filter((v):v is string=>typeof v==='string');
 const dips=await snapshot(d,'tank_stock_readings','id IN (SELECT value FROM json_each(?))',[JSON.stringify(dipIds)]);
 assert(dips.rows.length===new Set(dipIds).size&&dips.rows.every(r=>r.operational_shift_id===s.id&&r.outlet_id===s.outlet_id&&['PRE_RECEIPT','POST_RECEIPT'].includes(String(r.reading_type))),'Receipt dip links are inconsistent.');
 const other=await snapshot(d,'fuel_receipt_tank_lines','fuel_receipt_id<>? AND (pre_decant_reading_id IN (SELECT value FROM json_each(?)) OR post_decant_reading_id IN (SELECT value FROM json_each(?)))',[id,JSON.stringify(dipIds),JSON.stringify(dipIds)]);
 assert(!other.rows.length,'Receipt dip evidence is shared with another delivery.');
 const imported=await snapshot(d,'independent_fuel_receipts','id=? AND outlet_id=?',['ifr-legacy-'+id,s.outlet_id]);
 const all=[receipt,lines,dips,other,imported];
 return {receipt,lines,dips,imported,all,token:await hash(JSON.stringify(all.map(x=>x.json)))};
}
export async function legacyReceiptPreview(d:D1Database,s:DeleteRow,id:string){
 const p=await legacyPlan(d,s,id),r=p.receipt.rows[0];
 return {id,kind:'LEGACY_RECEIPT',snapshot:p.token,label:String(r.invoice_number)+' · '+String(r.status),reopenBlockedReason:p.imported.rows.length?'Use the linked independent receipt editor.':undefined};
}
async function recalculateAfterLegacyDelete(c:AppContext,s:DeleteRow,receiptId:string,dipIds:string[],at:string){
 // Only recompute the old shift-level ledger where that ledger was previously authoritative.
 if(s.status!=='CLOSED'||String(s.business_date)>=INDEPENDENT_RECEIPT_CUTOVER)return [];
 const d=c.env.DB,id=String(s.id),pump=new PumpRepository(getDb(d));
 const source=await Promise.all(['shift_stock_reconciliations','operational_shift_tanks','operational_shift_nozzles','nozzle_meter_readings','tank_stock_readings','fuel_receipts'].map(t=>snapshot(d,t,'operational_shift_id=?',[id])));
 source.push(await snapshot(d,'fuel_receipt_tank_lines','fuel_receipt_id IN (SELECT id FROM fuel_receipts WHERE operational_shift_id=?)',[id]));
 if(!source[0].rows.length)return [];
 const metric=(r:any)=>[r.tankId,r.openingStockMilliunits,r.receiptQuantityMilliunits,r.salesQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.physicalClosingStockMilliunits,r.varianceMilliunits,r.varianceStatus];
 try{
  const baseline=await pump.calculateAndSaveShiftStockReconciliation(id,{persist:false}),saved=await pump.listShiftStockReconciliations(id);
  if(saved.length!==baseline.length||saved.some(r=>!baseline.some(n=>JSON.stringify(metric(n))===JSON.stringify(metric(r)))))return [];
  const overlay=Object.create(pump) as PumpRepository;
  const receipts=(await pump.listFuelReceiptsByShift(id)).filter(r=>r.id!==receiptId),dips=(await pump.listShiftTankReadings(id)).filter(r=>!dipIds.includes(r.id));
  overlay.listFuelReceiptsByShift=async()=>receipts;overlay.listShiftTankReadings=async()=>dips;
  if(!(await overlay.validateShiftCompleteness(id)).valid)return [];
  const links=new Set(receipts.filter(r=>r.status==='COMPLETED').flatMap(r=>(r.lines||[]).flatMap(l=>[l.preDecantReadingId,l.postDecantReadingId])));
  if(dips.some(r=>['PRE_RECEIPT','POST_RECEIPT'].includes(r.readingType)&&!links.has(r.id)))return [];
  const revised=await overlay.calculateAndSaveShiftStockReconciliation(id,{persist:false});
  return {fences:source.map(x=>guard(d,x)),writes:[...revised.map(r=>d.prepare('INSERT INTO shift_stock_reconciliations(id,operational_shift_id,outlet_id,tank_id,product_id,opening_stock_milliunits,receipt_quantity_milliunits,sales_quantity_milliunits,theoretical_closing_stock_milliunits,physical_closing_stock_milliunits,variance_milliunits,variance_status,calculated_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(r.id,id,s.outlet_id,r.tankId,r.productId,r.openingStockMilliunits,r.receiptQuantityMilliunits,r.salesQuantityMilliunits,r.theoreticalClosingStockMilliunits,r.physicalClosingStockMilliunits,r.varianceMilliunits,r.varianceStatus,at,at,at)),d.prepare("UPDATE deferred_shift_receipts SET receipt_status='COMPLETED',claim_at=NULL,receipt_closed_at=?,receipt_closed_by_user_id=? WHERE operational_shift_id=? AND receipt_status='PENDING'").bind(at,c.var.user!.user.id,id)]};
 }catch{return [];}
}
export async function changeLegacyReceipt(c:AppContext,s:DeleteRow,id:string,expected:string|undefined,reason:string,reopen:boolean,expectedIndependent?:string){
 const d=c.env.DB;const p=await legacyPlan(d,s,id);
 assert(p.token===expected||expectedIndependent!==undefined&&p.imported.rows.length===1&&JSON.stringify(p.imported.rows[0])===expectedIndependent,'Receipt or linked evidence changed. Refresh.');
 assert(!reopen||!p.imported.rows.length,'Open the linked independent receipt instead.');
 const at=new Date().toISOString();
 const old={receipt:p.receipt.rows[0],lines:p.lines.rows,dips:p.dips.rows,independent:p.imported.rows};
 const recalculated=!reopen?await recalculateAfterLegacyDelete(c,s,id,p.dips.rows.map(r=>String(r.id)),at):[];
 const writes=[...p.all.map(x=>guard(d,x)),...(!Array.isArray(recalculated)?recalculated.fences:[]),...await invalidateShiftCalculations(c,s,reason,at,false),backup(c,reopen?'ADMIN_LEGACY_RECEIPT_REOPEN':'ADMIN_LEGACY_RECEIPT_DELETE','FUEL_RECEIPT',id,old,reason,at)];
 if(reopen){
  // Original invoice and tank quantities remain editable; decantation must be re-verified.
  writes.push(d.prepare("UPDATE fuel_receipt_tank_lines SET pre_decant_reading_id=NULL,post_decant_reading_id=NULL,measured_received_quantity_milliunits=NULL,receipt_variance_milliunits=NULL,density_variance_milliunits=NULL,quality_status='NOT_EVALUATED',applied_tolerance_setting_id=NULL,applied_density_tolerance_milliunits=NULL,updated_at=? WHERE fuel_receipt_id=?").bind(at,id),
   d.prepare("UPDATE fuel_receipts SET status='ARRIVED',decantation_started_at=NULL,decantation_completed_at=NULL,updated_at=? WHERE id=? AND outlet_id=?").bind(at,id,s.outlet_id));
 }else writes.push(...p.imported.rows.map(r=>backup(c,'ADMIN_ARCHIVE','RECEIPT',String(r.id),r,reason,at)),remove(d,p.imported),remove(d,p.lines),remove(d,p.receipt));
 writes.push(remove(d,p.dips));
 // Force a legacy receipt review marker even if no saved stock existed before reopening.
 if(s.status==='CLOSED')writes.push(d.prepare("INSERT INTO deferred_shift_receipts(operational_shift_id,outlet_id,receipt_status) VALUES(?,?,'PENDING') ON CONFLICT(operational_shift_id) DO UPDATE SET receipt_status='PENDING',claim_at=NULL,receipt_closed_at=NULL,receipt_closed_by_user_id=NULL").bind(s.id,s.outlet_id));
 if(!Array.isArray(recalculated))writes.push(...recalculated.writes);
 await d.batch(writes);
}

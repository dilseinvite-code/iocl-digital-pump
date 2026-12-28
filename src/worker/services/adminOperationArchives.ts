import type {AppContext} from '../middleware/auth';
import {z} from 'zod';
import {DirectDeletionError,directDeletionAvailable,shiftDeletionPreview,deleteShift,continuityWrites,invalidateShiftCalculations,legacyReceiptPreview,changeLegacyReceipt} from './adminDirectDeletion';
import {INDEPENDENT_RECEIPT_CUTOVER} from '../../shared/independentFuelReceipt';
type Scalar=string|number|null;
type Row=Record<string,Scalar>;
const kinds={FINANCE:'shift_financial_reconciliations',COLLECTION:'shift_collections',NOZZLE:'nozzle_meter_readings',DIP:'tank_stock_readings',RECEIPT:'independent_fuel_receipts',LEGACY_CNG:'cng_shift_logs'} as const;
type Kind=keyof typeof kinds;
const input=z.object({outletId:z.string().min(1).max(120),businessDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),shiftId:z.string().max(120).nullable(),kind:z.enum(['FINANCE','COLLECTION','NOZZLE','DIP','RECEIPT','LEGACY_CNG','SHIFT','LEGACY_RECEIPT']),recordId:z.string().min(1).max(120),expectedSnapshot:z.string().max(750000).optional(),reason:z.string().trim().min(5).max(500),action:z.enum(['ARCHIVE','RESTORE','REOPEN']),confirm:z.literal(true)}).strict();
type FullInput=z.infer<typeof input>;
type Input=Omit<FullInput,'kind'>&{kind:Kind};
class Blocked extends Error{}
function check(ok:unknown,msg:string):asserts ok {if(!ok)throw new Blocked(msg);}
const ident=(s:string)=>{check(/^[a-z_][a-z_0-9]*$/.test(s),'Invalid database schema.');return '"'+s+'"';};
export const schemaAvailable=async(d:D1Database)=>!!await d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admin_operation_archives'").first();
async function rowSnapshot(d:D1Database,table:string,where:string,args:Scalar[]){
 const cols=(await d.prepare('PRAGMA table_info('+ident(table)+')').all<{name:string}>()).results.map(c=>c.name);
 check(cols.length,'Required evidence table unavailable.');
 const obj='json_object('+cols.map(c=>"'"+c+"',"+ident(c)).join(',')+')';
 const order=cols.includes('id')?'id':cols.includes('operational_shift_id')?'operational_shift_id':cols[0];
 const query="SELECT COALESCE(json_group_array(json(r)), '[]') FROM (SELECT "+obj+" AS r FROM "+ident(table)+" WHERE "+where+" ORDER BY "+ident(order)+")";
 const snapshot=(await d.prepare('SELECT ('+query+') AS snapshot').bind(...args).first<{snapshot:string}>())?.snapshot;
 check(typeof snapshot==='string'&&snapshot.length<750000,'Archive evidence too large.');
 return {query,args,snapshot,cols,rows:JSON.parse(snapshot) as Row[]};
}
type Snap=Awaited<ReturnType<typeof rowSnapshot>>;
const fence=(d:D1Database,s:Snap)=>d.prepare("SELECT CASE WHEN ("+s.query+")=? THEN 1 ELSE json('STALE_ADMIN_EVIDENCE') END AS ok").bind(...s.args,s.snapshot);
const requireSql=(d:D1Database,statement:string,args:Scalar[])=>d.prepare("SELECT CASE WHEN ("+statement+") THEN 1 ELSE json('ADMIN_CORRECTION_BLOCKED') END AS ok").bind(...args);
const summary=(k:Kind,r:Row)=>({id:r.id,kind:k,snapshot:JSON.stringify(r),label:k==='FINANCE'?'Finalized reconciliation':k==='COLLECTION'?String(r.collection_type)+' · ₹'+(Number(r.amount_paise)/100).toFixed(2):k==='NOZZLE'?String(r.nozzle_id)+' · '+(Number(r.net_sales_quantity_milliunits)/1000).toFixed(3)+' L':k==='DIP'?String(r.tank_id)+' · '+String(r.reading_type):k==='RECEIPT'?String(r.invoice_number)+' · '+String(r.status):'Legacy MFM · '+(Number(r.net_sales_kg_milliunits)/1000).toFixed(3)+' KG'});
const financeSourceTables=['operational_shift_product_prices','operational_shift_nozzles','nozzle_meter_readings','nozzle_unavailability_records','shift_collections','cng_shift_logs','cng_shift_workstreams','lube_shift_sales'];
export async function financeSourceSnapshots(d:D1Database,id:string){
 return Promise.all(financeSourceTables.map(t=>rowSnapshot(d,t,'operational_shift_id=?',[id])));
}
export function financeSourceFences(d:D1Database,ss:Snap[]){return ss.map(s=>fence(d,s));}
async function getShift(d:D1Database,b:Pick<Input,'shiftId'|'outletId'|'businessDate'>){
 if(!b.shiftId)return null;
 return d.prepare('SELECT * FROM operational_shifts WHERE id=? AND outlet_id=? AND business_date=?').bind(b.shiftId,b.outletId,b.businessDate).first<Row>();
}
const financePending=(d:D1Database,s:Row)=>requireSql(d,`SELECT EXISTS(SELECT 1 FROM operational_shifts s WHERE s.id=? AND s.outlet_id=? AND (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance f WHERE f.operational_shift_id=s.id AND f.finance_status='PENDING'))) AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations f WHERE f.operational_shift_id=s.id))`,[s.id,s.outlet_id]);
const noLaterSql=`SELECT NOT EXISTS(SELECT 1 FROM operational_shifts n WHERE n.outlet_id=? AND n.id<>? AND (n.business_date>? OR (n.business_date=? AND n.started_at>=?)))`;
const noLaterArgs=(s:Row)=>[s.outlet_id,s.id,s.business_date,s.business_date,s.started_at];
const noLater=(d:D1Database,s:Row)=>requireSql(d,noLaterSql,noLaterArgs(s));
const legacyReceiptGuard="SELECT NOT EXISTS(SELECT 1 FROM fuel_receipts WHERE outlet_id=? AND (id=substr(?,12) OR lower(trim(invoice_number))=lower(trim(?))) AND status!='CANCELLED')";
const receiptStockGuard=(onlyLegacyQuantity:boolean)=>`SELECT NOT EXISTS(SELECT 1 FROM shift_stock_reconciliations x JOIN operational_shifts s ON s.id=x.operational_shift_id WHERE s.outlet_id=? AND (s.business_date=? OR s.business_date BETWEEN ? AND substr(json_extract(?,'$.endAt'),1,10) OR EXISTS(SELECT 1 FROM json_each(?,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=s.business_date))${onlyLegacyQuantity?' AND x.receipt_quantity_milliunits<>0':''})`;
const receiptGuardArgs=(r:Row)=>[r.outlet_id,r.arrival_date,r.arrival_date,r.payload_json,r.payload_json];
async function guardWithReason(d:D1Database,statement:string,args:Scalar[],reason:string){
 const ok=await d.prepare('SELECT ('+statement+') AS ok').bind(...args).first<{ok:number}>();
 check(ok?.ok===1,reason);
 return requireSql(d,statement,args);
}
async function receiptPolicy(d:D1Database,r:Row,reopen:boolean){
 const imported=String(r.id).startsWith('ifr-legacy-');
 const independentDay=String(r.arrival_date)>=INDEPENDENT_RECEIPT_CUTOVER;
 if(imported){
   const source=String(r.id).slice(11);
   if(!reopen)return []; // Delete both linked records atomically in execute().
   return [await guardWithReason(d,"SELECT EXISTS(SELECT 1 FROM fuel_receipts WHERE id=? AND outlet_id=? AND status IN ('ARRIVED','VERIFIED','DECANTED'))",[source,r.outlet_id],'Original linked receipt is no longer pending.')];
 }
 return [
  await guardWithReason(d,legacyReceiptGuard,[r.outlet_id,r.id,r.invoice_number],'Invoice is linked to an original shift receipt; correct the original record first.'),
  ...(!independentDay?[await guardWithReason(d,receiptStockGuard(false),receiptGuardArgs(r),'Pre-cutover receipt is linked to saved shift stock quantities.')]:[])
 ];
}
function getScope(b:Input,table:string){return b.kind==='RECEIPT'?{where:'id=? AND outlet_id=? AND arrival_date=?',args:[b.recordId,b.outletId,b.businessDate]}:{where:'id=? AND outlet_id=? AND operational_shift_id=?',args:[b.recordId,b.outletId,b.shiftId]};}
function insertRow(d:D1Database,table:string,row:Row,cols:string[]){
 check(cols.every(c=>Object.prototype.hasOwnProperty.call(row,c)),'Archive does not match current schema.');
 return d.prepare('INSERT INTO '+ident(table)+'('+cols.map(ident).join(',')+') VALUES('+cols.map(()=>'?').join(',')+') RETURNING id').bind(...cols.map(c=>row[c]));
}
const audit=(c:AppContext,id:string,b:Input,old:unknown,archiveId:string,at:string)=>c.env.DB.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at) VALUES(?,?,?,?,?,?,?,?) RETURNING id").bind('aud-'+id,c.var.user!.user.id,'ADMIN_'+b.action,b.kind,b.recordId,old===null?null:JSON.stringify(old),JSON.stringify({archiveId,reason:b.reason,outletId:b.outletId,businessDate:b.businessDate}),at);
async function policy(d:D1Database,b:Input,s:Row|null,r:Row){
 const statements:D1PreparedStatement[]=[];
 if(b.kind==='RECEIPT'){
   check(b.shiftId===null,'Select the receipt without a shift scope.');
   // The independent register has no stock posting; after cutover daily DSR is recalculated from reviewed allocations.
   // Preserve stored shift reconciliations and block any legacy receipt quantity; independent zero-receipt ledgers remain unchanged on archive/restore.
   statements.push(...await receiptPolicy(d,r,b.action==='REOPEN'));
   return statements;
 }
 check(s,'Select exact outlet/date/shift.');
 if(b.kind==='FINANCE'){
   check(s.status==='CLOSED','Only finalized operationally closed finance can be reopened here.');
   statements.push(requireSql(d,"SELECT EXISTS(SELECT 1 FROM operational_shifts WHERE id=? AND status='CLOSED')",[s.id]));
 }else if(b.kind==='COLLECTION'||b.kind==='LEGACY_CNG'){
   statements.push(financePending(d,s));
   if(b.kind==='LEGACY_CNG'){statements.push(noLater(d,s));statements.push(requireSql(d,'SELECT NOT EXISTS(SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=?)',[s.id]));}
 }else{
   check(['OPEN','CLOSED'].includes(String(s.status)),'Shift is closing or locked. Refresh.');
   statements.push(requireSql(d,"SELECT EXISTS(SELECT 1 FROM operational_shifts WHERE id=? AND status IN ('OPEN','CLOSED'))",[s.id]));
   if(b.kind==='DIP'){check(['OPENING','CLOSING'].includes(String(r.reading_type)),'Receipt dip evidence must remain with the receipt.');statements.push(requireSql(d,'SELECT NOT EXISTS(SELECT 1 FROM fuel_receipt_tank_lines WHERE pre_decant_reading_id=? OR post_decant_reading_id=?)',[r.id,r.id]));}
 }
 return statements;
}
async function execute(c:AppContext,b:Input){
 const d=c.env.DB,table=kinds[b.kind],shift=await getShift(d,b),scope=getScope(b,table),snap=await rowSnapshot(d,table,scope.where,scope.args),at=new Date().toISOString(),event=crypto.randomUUID(),actor=c.var.user!.user.id;
 if(b.action==='RESTORE'){
   check(!snap.rows.length,'An active record with this ID exists. Restore would overwrite data.');
   const a=await d.prepare("SELECT a.* FROM admin_operation_archives a LEFT JOIN admin_operation_restores r ON r.archive_id=a.id WHERE a.id=? AND a.outlet_id=? AND a.business_date=? AND a.shift_id IS ? AND a.kind=? AND r.archive_id IS NULL AND a.action='ARCHIVE' AND NOT EXISTS(SELECT 1 FROM admin_operation_archives newer WHERE newer.kind=a.kind AND newer.record_id=a.record_id AND newer.outlet_id=a.outlet_id AND newer.rowid>a.rowid)").bind(b.recordId,b.outletId,b.businessDate,b.shiftId,b.kind).first<Row>();
   check(a,'Archive not found or already restored.');
   const old=JSON.parse(String(a.before_json)) as Row;
   const actual={...b,recordId:String(a.record_id)};
   const target=getScope(actual,table),empty=await rowSnapshot(d,table,target.where,target.args);
   check(!empty.rows.length,'An active record already exists. Restore blocked.');
   const writes=[fence(d,empty),...await policy(d,actual,shift,old)];
   if(b.kind==='FINANCE'){
     check(shift,'Shift not found.');
     writes.push(financePending(d,shift));
     const source=await financeSourceSnapshots(d,String(shift.id));
     check(JSON.stringify(source.map(s=>s.snapshot))===a.source_json,'Sales or collections changed. Re-finalize finance instead of restoring stale totals.');
     writes.push(...financeSourceFences(d,source));
   }
   if((b.kind==='NOZZLE'||b.kind==='DIP')&&shift)writes.push(...await invalidateShiftCalculations(c,shift,b.reason,at));
   writes.push(insertRow(d,table,old,empty.cols));
   if(b.kind==='NOZZLE'&&shift)writes.push(...continuityWrites(d,shift,[String(old.nozzle_id)],b.reason,at));
   if(b.kind==='FINANCE')writes.push(d.prepare("UPDATE deferred_shift_finance SET finance_status='COMPLETED',financial_reconciliation_id=?,financial_closed_at=?,financial_closed_by_user_id=? WHERE operational_shift_id=? AND finance_status='PENDING' RETURNING operational_shift_id").bind(old.id,at,actor,b.shiftId));
   writes.push(d.prepare('INSERT INTO admin_operation_restores(archive_id,actor_id,reason,created_at) VALUES(?,?,?,?) RETURNING archive_id').bind(a.id,actor,b.reason,at),audit(c,event,actual,null,String(a.id),at));
   await d.batch(writes);return;
 }
 check(snap.rows.length===1,'Record not found in selected outlet/date/shift.');
 const old=snap.rows[0];check(b.expectedSnapshot===JSON.stringify(old),'Saved record changed. Refresh before confirming.');
 if(b.kind==='RECEIPT'&&b.action==='ARCHIVE'&&String(old.id).startsWith('ifr-legacy-')){
   check(await directDeletionAvailable(d),'Direct linked receipt deletion is not enabled.');
   const source=String(old.id).slice(11);
   const linked=await d.prepare('SELECT s.* FROM operational_shifts s JOIN fuel_receipts r ON r.operational_shift_id=s.id AND r.outlet_id=s.outlet_id WHERE r.id=? AND s.outlet_id=?').bind(source,b.outletId).first<Row>();
   check(linked,'Original linked receipt no longer exists.');
   await changeLegacyReceipt(c,linked,source,undefined,b.reason,false,b.expectedSnapshot);return;
 }
 const writes=[fence(d,snap),...await policy(d,b,shift,old)];
 if((b.kind==='NOZZLE'||b.kind==='DIP')&&shift&&b.action==='ARCHIVE')writes.push(...await invalidateShiftCalculations(c,shift,b.reason,at));
 if(b.action==='REOPEN'){check(b.kind==='RECEIPT'&&old.status==='REVIEWED','Only reviewed independent receipts can reopen directly here. Use Safe Delete for finalized finance.');}
 let sourceJson:null|string=null;
 if(b.kind==='FINANCE'){
   check(shift&&shift.closed_at&&shift.closed_by_user_id,'Missing original operational closure evidence.');
   const sources=await financeSourceSnapshots(d,String(shift.id));sourceJson=JSON.stringify(sources.map(s=>s.snapshot));
   check(sourceJson.length<750000,'Finance source snapshot exceeds safe archive size.');writes.push(...financeSourceFences(d,sources));
   const marker=await rowSnapshot(d,'deferred_shift_finance','operational_shift_id=?',[shift.id]);writes.push(fence(d,marker));
   check(!marker.rows.length||marker.rows.length===1&&marker.rows[0].finance_status==='COMPLETED'&&marker.rows[0].financial_reconciliation_id===old.id,'Finance closure evidence inconsistent.');
   // Archive before deleting, keep the original liquid close and re-open only financial review.
   writes.push(d.prepare("INSERT INTO deferred_shift_finance(operational_shift_id,outlet_id,operational_closed_at,operational_closed_by_user_id,finance_status) VALUES(?,?,?,?,'PENDING') ON CONFLICT(operational_shift_id) DO UPDATE SET finance_status='PENDING',financial_reconciliation_id=NULL,financial_closed_at=NULL,financial_closed_by_user_id=NULL RETURNING operational_shift_id").bind(shift.id,shift.outlet_id,shift.closed_at,shift.closed_by_user_id));
 }
 writes.push(d.prepare('INSERT INTO admin_operation_archives(id,outlet_id,shift_id,business_date,kind,record_id,action,before_json,source_json,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id').bind(event,b.outletId,b.shiftId,b.businessDate,b.kind,b.recordId,b.action,JSON.stringify(old),sourceJson,b.reason,actor,at));
 if(b.action==='REOPEN'){
   // Retain before image for audit; a revised draft can be reviewed by normal receipt workflow.
   writes.push(d.prepare("UPDATE independent_fuel_receipts SET status='DRAFT',reviewed_by=NULL,reviewed_at=NULL,revision=revision+1,updated_at=? WHERE id=? AND outlet_id=? AND status='REVIEWED' RETURNING id").bind(at,b.recordId,b.outletId));
 }else writes.push(d.prepare('DELETE FROM '+ident(table)+' WHERE '+scope.where+' RETURNING id').bind(...scope.args));
 if(b.kind==='NOZZLE'&&shift&&b.action==='ARCHIVE')writes.push(...continuityWrites(d,shift,[String(old.nozzle_id)],b.reason,at));
 writes.push(audit(c,event,b,old,event,at));
 await d.batch(writes);
}
export async function adminOperationArchives(c:AppContext,write:boolean){
 const fail=(status:400|403|404|409,code:string,message:string)=>c.json({success:false,error:{code,message}},status);
 if(!c.var.user?.isGlobalAdmin)return fail(403,'FORBIDDEN','Global Administrator only.');
 const d=c.env.DB;
 if(!await schemaAvailable(d))return fail(409,'NOT_ENABLED','Admin correction migration is not enabled.');
 try{
   if(write){const parsed=input.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return fail(400,'VALIDATION_ERROR','Confirm exact outlet, date, record, action and reason.');
     const cmd=parsed.data;
     if(cmd.kind==='SHIFT'||cmd.kind==='LEGACY_RECEIPT'){
       check(cmd.action!=='RESTORE','Full shift/receipt backup is retained internally; restore is not available here.');
       const s=await getShift(d,cmd);check(s,'Select the exact outlet/date/shift.');
       check(await directDeletionAvailable(d),'Direct deletion is not enabled.');
       if(cmd.kind==='SHIFT'){check(cmd.action==='ARCHIVE'&&cmd.recordId===s.id,'Confirm the exact shift deletion.');await deleteShift(c,s,cmd.expectedSnapshot,cmd.reason);}
       else await changeLegacyReceipt(c,s,cmd.recordId,cmd.expectedSnapshot,cmd.reason,cmd.action==='REOPEN');
     }else await execute(c,cmd as Input);
     return c.json({success:true,data:{saved:true}});}
   const outletId=c.req.query('outletId')||'',businessDate=c.req.query('businessDate')||'',shiftId=c.req.query('shiftId')||null;
   if(!outletId||!/^\d{4}-\d{2}-\d{2}$/.test(businessDate))return fail(400,'VALIDATION_ERROR','Choose outlet and date.');
   const shift=await getShift(d,{outletId,businessDate,shiftId});
   if(shiftId&&!shift)return fail(404,'NOT_FOUND','Shift not found in selected outlet/date.');
   const records=[];
   if(c.req.query('only')==='SHIFT'){
     check(shift,'Select exact shift.');
     return c.json({success:true,data:{records:[await shiftDeletionPreview(d,shift)],archives:[],shiftStatus:shift.status}});
   }
   let liquidArchiveBlock:string|undefined;
   const enabled=await directDeletionAvailable(d);
   if(shift){
     if(!['OPEN','CLOSED'].includes(String(shift.status)))liquidArchiveBlock='Shift is closing or locked.';
     if(enabled){
       try{records.push(await shiftDeletionPreview(d,shift));}catch(e){if(!(e instanceof DirectDeletionError))throw e;records.push({id:shift.id,kind:'SHIFT',label:'Shift · '+shift.status,snapshot:'',archiveBlockedReason:e.message});}
       const legacy=(await rowSnapshot(d,'fuel_receipts','operational_shift_id=? AND outlet_id=?',[shift.id,outletId])).rows;
       for(const receipt of legacy){
         try{records.push(await legacyReceiptPreview(d,shift,String(receipt.id)));}catch(e){if(!(e instanceof DirectDeletionError))throw e;records.push({id:receipt.id,kind:'LEGACY_RECEIPT',label:String(receipt.invoice_number),snapshot:'',archiveBlockedReason:e.message,reopenBlockedReason:e.message});}
       }
     }
   }
   for(const [kind,table] of Object.entries(kinds) as [Kind,string][]){
     if(kind!=='RECEIPT'&&!shift)continue;
     const s=await rowSnapshot(d,table,kind==='RECEIPT'?'outlet_id=? AND arrival_date=?':'outlet_id=? AND operational_shift_id=?',[outletId,kind==='RECEIPT'?businessDate:shiftId]);
     for(const r of s.rows){
       const entry=summary(kind,r);
       let archiveBlockedReason:string|undefined,reopenBlockedReason:string|undefined;
       if(kind==='NOZZLE'||kind==='DIP'){
         if(liquidArchiveBlock)archiveBlockedReason=liquidArchiveBlock;
         else if(kind==='DIP'&&!['OPENING','CLOSING'].includes(String(r.reading_type)))archiveBlockedReason='Receipt dip evidence must remain with the receipt.';
       }
       if(kind==='RECEIPT'){
         try{await receiptPolicy(d,r,false);}catch(e){if(!(e instanceof Blocked))throw e;archiveBlockedReason=e.message;}
         if(r.status==='REVIEWED'){try{await receiptPolicy(d,r,true);}catch(e){if(!(e instanceof Blocked))throw e;reopenBlockedReason=e.message;}}
       }
       records.push({...entry,archiveBlockedReason,reopenBlockedReason});
     }
   }
   const archives=(await d.prepare('SELECT a.id,a.kind,a.record_id AS recordId,a.action,a.reason,a.created_at AS createdAt,a.shift_id AS shiftId, r.created_at AS restoredAt FROM admin_operation_archives a LEFT JOIN admin_operation_restores r ON r.archive_id=a.id WHERE a.outlet_id=? AND a.business_date=? AND (a.shift_id IS NULL OR a.shift_id=?) ORDER BY a.created_at DESC LIMIT 100').bind(outletId,businessDate,shiftId).all()).results;
   return c.json({success:true,data:{records,archives,shiftStatus:shift?.status??null}});
 }catch(e){return fail(409,'CORRECTION_BLOCKED',e instanceof Blocked||e instanceof DirectDeletionError?e.message:'Action blocked by linked evidence or concurrent changes. Refresh and review before retrying.');}
}

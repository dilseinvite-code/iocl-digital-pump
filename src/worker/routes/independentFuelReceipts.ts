import {Hono} from 'hono';
import {getDb} from '../../db';
import {FuelDailyOperationsService} from '../services/fuelDailyOperationsService';
import {PumpRepository} from '../repositories/pumpRepository';
import {formatMilliunits,parseMilliunits} from '../../shared/precision';
import type {TankStockReading} from '../../shared/types';
import {OutletRepository} from '../repositories/outletRepository';
import {ScopeService} from '../services/scopeService';
import {requireAuth,type AppContext,type EnvBindings} from '../middleware/auth';
import {requirePermission} from '../middleware/permission';
import {PERMISSIONS} from '../../shared/constants';
import {independentReceiptSchema,independentReceiptError,validReceiptDate,type IndependentReceiptRecord,type ReceiptTankOption,type LegacyFuelReceiptSummary,emptyIndependentLine,INDEPENDENT_RECEIPT_CUTOVER,originalIndependentId,originalReceiptId,type OriginalReceiptEvidence} from '../../shared/independentFuelReceipt';
const routes=new Hono<{Bindings:EnvBindings}>();
routes.use('*',requireAuth as any);
const fail=(c:AppContext,status:400|403|404|409|503,code:string,message:string)=>c.json({success:false,data:null,error:{code,message}},status);
const base='/outlets/:outletId/independent-fuel-receipts';
type Row={id:string;outlet_id:string;invoice_number:string;arrival_date:string;status:'DRAFT'|'REVIEWED';revision:number;payload_json:string;tanks_json:string;created_at:string;updated_at:string;reviewed_at:string|null;reviewed_by:string|null};
function decode(r:Row):IndependentReceiptRecord{return {id:r.id,outletId:r.outlet_id,status:r.status,revision:r.revision,payload:JSON.parse(r.payload_json),tanks:JSON.parse(r.tanks_json),createdAt:r.created_at,updatedAt:r.updated_at,reviewedAt:r.reviewed_at,reviewedBy:r.reviewed_by};}
async function allowed(c:AppContext){
  const outlet=c.req.param('outletId')!;
  const active=await c.env.DB.prepare("SELECT id FROM retail_outlets WHERE id=? AND status='ACTIVE'").bind(outlet).first();
  return !!active&&ScopeService.canAccessOutlet(c.var.user!,outlet,new OutletRepository(getDb(c.env.DB)));
}
async function ready(c:AppContext){return !!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'").first();}
async function tanks(c:AppContext){
  return (await c.env.DB.prepare("SELECT t.id,t.tank_number AS tankNumber,t.name,t.product_id AS productId,p.code AS productCode,p.name AS productName FROM tanks t JOIN products p ON p.id=t.product_id WHERE t.outlet_id=? AND t.status='ACTIVE' AND p.unit='LITRE' ORDER BY t.tank_number").bind(c.req.param('outletId')!).all<ReceiptTankOption>()).results;
}
// Manager attestation, not a zero-quantity receipt or a shift rewrite.
routes.post(base+'/confirm-no-delivery',requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any,async(c:AppContext)=>{
 if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
 if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent receipt register unavailable.');
 const body=await c.req.json().catch(()=>({})),date=body.businessDate,outlet=c.req.param('outletId')!;
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(typeof date!=='string'||!validReceiptDate(date)||date<INDEPENDENT_RECEIPT_CUTOVER||date>new Date(Date.now()+19800000).toISOString().slice(0,10)||body.confirm!==true||reason.length<10||reason.length>500)
   return fail(c,400,'VALIDATION_ERROR','Confirm no delivery for the exact business date and enter supporting register reference/reason (10–500 characters).');
 try{
  const summary=await FuelDailyOperationsService.getDailySummary(getDb(c.env.DB),outlet,date);
  if(summary.dailyStockReconciliation?.status==='CALCULATED'&&summary.dailyStockReconciliation.basis==='CONFIRMED_NO_DELIVERY')return c.json({success:true,data:summary,error:null});
  if(summary.dailyStockReconciliation?.status!=='PENDING'||!summary.dailyStockReconciliation.canConfirmNoDelivery)return fail(c,409,'NO_DELIVERY_NOT_ELIGIBLE','Current daily stock evidence does not permit no-delivery confirmation. Refresh and review existing deliveries/readings.');
  const shiftKey=JSON.stringify(summary.shifts.map(s=>[s.id,s.endedAt||null]));
  const now=new Date().toISOString(),entity=outlet+':'+date;
  // The declaration is checked again against current receipt evidence and closed shifts on every DSR read.
  // A concurrent/late receipt takes priority over this declaration. Never persist zero stock.
  await c.env.DB.prepare(`INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,ip_address,user_agent,created_at)
    SELECT ?,?,'DAILY_NO_DELIVERY_CONFIRMED','DAILY_STOCK',?,?,?,?,?
    WHERE NOT EXISTS(SELECT 1 FROM audit_logs d WHERE d.entity_type='DAILY_STOCK' AND d.entity_id=? AND d.action='DAILY_NO_DELIVERY_CONFIRMED' AND json_extract(d.new_value_json,'$.shiftKey')=?
    AND NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.entity_type='RECEIPT' AND a.action='ADMIN_ARCHIVE' AND a.created_at>=d.created_at AND json_extract(a.old_value_json,'$.outlet_id')=substr(d.entity_id,1,length(d.entity_id)-11)
    AND (substr(d.entity_id,-10) BETWEEN json_extract(a.old_value_json,'$.arrival_date') AND COALESCE(substr(json_extract(json_extract(a.old_value_json,'$.payload_json'),'$.endAt'),1,10),json_extract(a.old_value_json,'$.arrival_date')) OR EXISTS(SELECT 1 FROM json_each(json_extract(a.old_value_json,'$.payload_json'),'$.lines') l,json_each(l.value,'$.allocations') x WHERE json_extract(x.value,'$.date')=substr(d.entity_id,-10)))))
    AND NOT EXISTS(SELECT 1 FROM independent_fuel_receipts i WHERE i.outlet_id=? AND (i.arrival_date=? OR ? BETWEEN i.arrival_date AND substr(json_extract(i.payload_json,'$.endAt'),1,10) OR EXISTS(SELECT 1 FROM json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=?)))
    AND NOT EXISTS(SELECT 1 FROM fuel_receipts r JOIN operational_shifts s ON s.id=r.operational_shift_id WHERE r.outlet_id=? AND s.business_date=? AND r.status!='CANCELLED')`)
    .bind('aud-'+crypto.randomUUID(),c.var.user!.user.id,entity,JSON.stringify({businessDate:date,outletId:outlet,reason,shiftKey}),c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,entity,shiftKey,outlet,date,date,date,outlet,date).run();
  const result=await FuelDailyOperationsService.getDailySummary(getDb(c.env.DB),outlet,date);
  if(result.dailyStockReconciliation?.status!=='CALCULATED'||result.dailyStockReconciliation.basis!=='CONFIRMED_NO_DELIVERY')return fail(c,409,'NO_DELIVERY_REVIEW_REQUIRED','Evidence changed or confirmation not verified. Refresh the DSR.');
  return c.json({success:true,data:result,error:null});
 }catch{return fail(c,409,'NO_DELIVERY_REVIEW_REQUIRED','Confirmation could not be verified. Refresh DSR before retrying.');}
});
// Record explicit manager acceptance of reviewed independent receipt totals when
// unused original dip evidence exists. The daily service checks the exact evidence hash on every read.
routes.post(base+'/confirm-daily-receipts',requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any,async(c:AppContext)=>{
 if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
 if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent receipt register unavailable.');
 const body=await c.req.json().catch(()=>({})),date=body.businessDate,outlet=c.req.param('outletId')!,key=body.reviewKey;
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(typeof date!=='string'||!validReceiptDate(date)||date<INDEPENDENT_RECEIPT_CUTOVER||date>new Date(Date.now()+19800000).toISOString().slice(0,10)||body.confirm!==true||typeof key!=='string'||!(/^[a-f0-9]{64}$/).test(key)||reason.length<10||reason.length>500)
   return fail(c,400,'VALIDATION_ERROR','Verify the independent register and enter a supporting reference (10–500 characters).');
 try{
   const summary=await FuelDailyOperationsService.getDailySummary(getDb(c.env.DB),outlet,date);
   if(summary.dailyStockReconciliation?.status!=='PENDING'||summary.dailyStockReconciliation.receiptReviewKey!==key)
     return fail(c,409,'DAILY_STOCK_CHANGED','Receipt or reading evidence changed or is incomplete. Refresh and review.');
   await c.env.DB.prepare(`INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,ip_address,user_agent,created_at)
     VALUES(?,?,'DAILY_INDEPENDENT_RECEIPTS_CONFIRMED','DAILY_STOCK',?,?,?,?,?)`)
     .bind('aud-'+crypto.randomUUID(),c.var.user!.user.id,outlet+':'+date,JSON.stringify({businessDate:date,outletId:outlet,reason,reviewKey:key}),c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,new Date().toISOString()).run();
   const result=await FuelDailyOperationsService.getDailySummary(getDb(c.env.DB),outlet,date);
   if(result.dailyStockReconciliation?.status!=='CALCULATED'||!['CONFIRMED_INDEPENDENT','CONFIRMED_INDEPENDENT_INVOICE'].includes(result.dailyStockReconciliation.basis))return fail(c,409,'DAILY_STOCK_CHANGED','Evidence changed; refresh and review before confirming again.');
   return c.json({success:true,data:result,error:null});
 }catch{return fail(c,409,'DAILY_STOCK_CHANGED','Confirmation could not be verified. Refresh and review.');}
});
routes.get(base,requirePermission(PERMISSIONS.FUEL_RECEIPTS_READ) as any,async(c:AppContext)=>{
  if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
  if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent register is not available on this database.');
  const from=c.req.query('from')||'',to=c.req.query('to')||'';
  if(!validReceiptDate(from)||!validReceiptDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>92)return fail(c,400,'INVALID_DATE_RANGE','Choose a valid date range of up to 93 days.');
  // Independent, original and tank option reads share the same authorized outlet.
  // Fetch concurrently; keep both existing result caps and exact date filters.
  const [rowsResult,legacyResult,tankOptions]=await Promise.all([
    c.env.DB.prepare("SELECT * FROM independent_fuel_receipts WHERE outlet_id=? AND (status='DRAFT' OR arrival_date BETWEEN ? AND ? OR EXISTS(SELECT 1 FROM json_each(payload_json,'$.lines') l, json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date') BETWEEN ? AND ?) OR EXISTS(SELECT 1 FROM fuel_receipts r JOIN operational_shifts s ON s.id=r.operational_shift_id AND s.outlet_id=r.outlet_id WHERE independent_fuel_receipts.id='ifr-legacy-'||r.id AND r.outlet_id=independent_fuel_receipts.outlet_id AND (s.business_date BETWEEN ? AND ? OR r.invoice_date BETWEEN ? AND ?))) ORDER BY arrival_date DESC,created_at DESC LIMIT 501").bind(c.req.param('outletId')!,from,to,from,to,from,to,from,to).all<Row>(),
    c.env.DB.prepare(`SELECT r.id,r.outlet_id AS outletId,r.operational_shift_id AS shiftId,s.business_date AS businessDate,
    r.tt_number AS ttNumber,r.invoice_number AS invoiceNumber,r.invoice_date AS invoiceDate,r.arrival_at AS arrivalAt,r.status,
    COUNT(l.id) AS tankCount,COALESCE(SUM(l.invoice_quantity_milliunits),0) AS invoiceQuantityMilliunits,
    CASE WHEN COUNT(l.id)>0 AND COUNT(l.measured_received_quantity_milliunits)=COUNT(l.id) THEN SUM(l.measured_received_quantity_milliunits) ELSE NULL END AS measuredReceivedQuantityMilliunits
    FROM fuel_receipts r JOIN operational_shifts s ON s.id=r.operational_shift_id AND s.outlet_id=r.outlet_id
    LEFT JOIN fuel_receipt_tank_lines l ON l.fuel_receipt_id=r.id
    WHERE r.outlet_id=? AND NOT EXISTS(SELECT 1 FROM independent_fuel_receipts i WHERE i.id='ifr-legacy-'||r.id AND i.outlet_id=r.outlet_id) AND (r.status IN ('ARRIVED','VERIFIED','DECANTED') OR s.business_date BETWEEN ? AND ? OR date(r.arrival_at,'+05:30') BETWEEN ? AND ? OR r.invoice_date BETWEEN ? AND ?)
    GROUP BY r.id ORDER BY s.business_date DESC,r.created_at DESC LIMIT 501`).bind(c.req.param('outletId')!,from,to,from,to,from,to).all<LegacyFuelReceiptSummary>(),
    tanks(c),
  ]);
  const rows=rowsResult.results,legacy=legacyResult.results;
  if(rows.length>500)return fail(c,409,'TOO_MANY_RECORDS','Too many matching drafts or receipts. Reduce the date range.');
  if(legacy.length>500)return fail(c,409,'TOO_MANY_LEGACY_RECEIPTS','More than 500 original receipts match. Reduce the date range or review outstanding receipt backlog.');
  return c.json({success:true,data:{outletId:c.req.param('outletId'),records:rows.map(decode),legacyReceipts:legacy,tanks:tankOptions},error:null});
});
const asIst=(value:string|null|undefined)=>{
  if(!value||!Number.isFinite(Date.parse(value)))return '';
  return new Date(Date.parse(value)+19800000).toISOString().slice(0,16);
};
const decimal=(v:number|null|undefined)=>v==null?'':formatMilliunits(v);
async function originalEvidence(c:AppContext,id:string){
  const pump=new PumpRepository(getDb(c.env.DB)),outlet=c.req.param('outletId')!;
  const receipt=await pump.findFuelReceiptById(id);
  if(!receipt||receipt.outletId!==outlet)return null;
  const shift=await pump.findOperationalShiftById(receipt.operationalShiftId);
  if(!shift||shift.outletId!==outlet)return null;
  const lines=receipt.lines||[];
  const readings:OriginalReceiptEvidence['readings']=[];
  const exact:TankStockReading[]=[];
  const payload:OriginalReceiptEvidence['payload']={ttNumber:receipt.ttNumber,invoiceNumber:receipt.invoiceNumber,invoiceDate:receipt.invoiceDate,arrivalAt:asIst(receipt.arrivalAt),startAt:asIst(receipt.decantationStartedAt),endAt:asIst(receipt.decantationCompletedAt),seal:receipt.sealVerified?'INTACT':receipt.sealExceptionReason?'EXCEPTION':'UNKNOWN',sealNote:receipt.sealExceptionReason||'',remarks:'',lines:[]};
  const snapshot:ReceiptTankOption[]=[];
  for(const l of lines){
    const getReading=async(id:string|null|undefined,type:'PRE_RECEIPT'|'POST_RECEIPT')=>{
      if(!id)return null;
      const r=await pump.findTankReadingById(id);
      if(!r||r.outletId!==outlet||r.operationalShiftId!==shift.id||r.tankId!==l.tankId||r.productId!==l.productId||r.readingType!==type)throw new Error('Original dip evidence is inconsistent.');
      exact.push(r);return r;
    };
    const pre=await getReading(l.preDecantReadingId,'PRE_RECEIPT'),post=await getReading(l.postDecantReadingId,'POST_RECEIPT');
    snapshot.push({id:l.tankId,tankNumber:l.tankNumber||0,name:l.tankName||l.tankId,productId:l.productId,productCode:l.productCode||'',productName:l.productName||''});
    readings.push({tankId:l.tankId,preId:pre?.id||null,postId:post?.id||null,preRecordedAt:pre?.recordedAt||null,postRecordedAt:post?.recordedAt||null,measuredReceivedQuantityMilliunits:l.measuredReceivedQuantityMilliunits??null,qualityStatus:l.qualityStatus});
    payload.lines.push({...emptyIndependentLine(),tankId:l.tankId,invoiceQty:decimal(l.invoiceQuantityMilliunits),preDip:decimal(pre?.productDipMmMilliunits),preWater:decimal(pre?.waterDipMmMilliunits),preAt:asIst(pre?.recordedAt),postDip:decimal(post?.productDipMmMilliunits),postWater:decimal(post?.waterDipMmMilliunits),postAt:asIst(post?.recordedAt),density:decimal(l.densityMilliunits),invoiceDensity:decimal(l.invoiceDensityMilliunits),temperature:decimal(l.temperatureMilliunits)});
  }
  const evidence:OriginalReceiptEvidence={originalId:id,outletId:outlet,businessDate:shift.businessDate,status:receipt.status,payload,tanks:snapshot,readings};
  return {evidence,receipt,exact};
}
routes.get(base+'/original/:originalId',requirePermission(PERMISSIONS.FUEL_RECEIPTS_READ) as any,async(c:AppContext)=>{
  if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
  try{const found=await originalEvidence(c,c.req.param('originalId')!);
    return found?c.json({success:true,data:found.evidence,error:null}):fail(c,404,'NOT_FOUND','Original receipt not found.');
  }catch{return fail(c,409,'EVIDENCE_REVIEW_REQUIRED','Original reading links need authorized review. No evidence was changed.');}
});
routes.post(base+'/original/:originalId/continue',requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,async(c:AppContext)=>{
  if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
  if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent register is unavailable.');
  const raw=c.env.DB,outlet=c.req.param('outletId')!,sourceId=c.req.param('originalId')!,id=originalIndependentId(sourceId),actor=c.var.user!.user.id;
  try{
    const existing=await raw.prepare("SELECT * FROM independent_fuel_receipts WHERE id=? AND outlet_id=?").bind(id,outlet).first<Row>();
    if(existing)return c.json({success:true,data:decode(existing),error:null});
    const found=await originalEvidence(c,sourceId);
    if(!found)return fail(c,404,'NOT_FOUND','Original receipt not found.');
    const {evidence,receipt,exact}=found;
    if(evidence.businessDate<INDEPENDENT_RECEIPT_CUTOVER||!['ARRIVED','VERIFIED','DECANTED'].includes(receipt.status))return fail(c,409,'ORIGINAL_NOT_ELIGIBLE','Only pending receipts from 1 December 2026 can be continued independently. Finalized originals remain read-only.');
    const parsed=independentReceiptSchema.safeParse(evidence.payload);
    if(!parsed.success)return fail(c,409,'EVIDENCE_REVIEW_REQUIRED','Original invoice or tank data is incomplete. Authorized review is required.');
    // Preserve source rows; retain their exact timestamps and reading IDs in the audit.
    // The form uses minute-resolution IST values. Never infer verified received quantity.
    const now=new Date().toISOString(),audit='aud-'+crypto.randomUUID();
    const lineVersions=JSON.stringify((receipt.lines||[]).map(l=>[l.id,l.updatedAt,l.preDecantReadingId??null,l.postDecantReadingId??null]));
    const dipVersions=JSON.stringify(exact.map(r=>[r.id,r.updatedAt]));
    const guard="r.id=? AND r.outlet_id=? AND r.updated_at=? AND r.status=? AND r.status IN ('ARRIVED','VERIFIED','DECANTED') AND (SELECT COUNT(*) FROM fuel_receipt_tank_lines l WHERE l.fuel_receipt_id=r.id)=? AND NOT EXISTS(SELECT 1 FROM fuel_receipt_tank_lines l WHERE l.fuel_receipt_id=r.id AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$[0]')=l.id AND json_extract(j.value,'$[1]')=l.updated_at AND json_extract(j.value,'$[2]') IS l.pre_decant_reading_id AND json_extract(j.value,'$[3]') IS l.post_decant_reading_id)) AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM tank_stock_readings t WHERE t.id=json_extract(j.value,'$[0]') AND t.updated_at=json_extract(j.value,'$[1]'))) AND NOT EXISTS(SELECT 1 FROM independent_fuel_receipts i WHERE i.id=? OR (i.outlet_id=r.outlet_id AND lower(trim(i.invoice_number))=lower(trim(r.invoice_number))))";
    const results=await raw.batch([
      raw.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) SELECT ?,?,'INDEPENDENT_RECEIPT_IMPORT','INDEPENDENT_FUEL_RECEIPT',?,?,?,?,?,? FROM fuel_receipts r WHERE "+guard+" RETURNING id").bind(audit,actor,id,JSON.stringify({receipt,readings:exact}),JSON.stringify({originalId:sourceId,originalBusinessDate:evidence.businessDate,stockPosted:false,reason:'Continue original pending delivery independently'}),c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,sourceId,outlet,receipt.updatedAt,receipt.status,receipt.lines?.length||0,lineVersions,dipVersions,id),
      raw.prepare("INSERT INTO independent_fuel_receipts(id,outlet_id,invoice_number,arrival_date,status,revision,payload_json,tanks_json,created_by,created_at,updated_at) SELECT ?,?,?,?,'DRAFT',1,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(id,outlet,parsed.data.invoiceNumber,parsed.data.arrivalAt.slice(0,10),JSON.stringify(parsed.data),JSON.stringify(evidence.tanks),actor,now,now,audit)
    ]);
    if(!results.every(r=>r.success&&r.results.length===1))return fail(c,409,'ORIGINAL_CHANGED','Original receipt changed or already exists. Refresh the register.');
    const row=await raw.prepare("SELECT * FROM independent_fuel_receipts WHERE id=? AND outlet_id=?").bind(id,outlet).first<Row>();
    return row?c.json({success:true,data:decode(row),error:null},201):fail(c,503,'SAVE_UNVERIFIED','Refresh before retrying.');
  }catch{return fail(c,409,'IMPORT_CONFLICT','Independent continuation not confirmed. Original receipt remains unchanged; refresh and review.');}
});
async function save(c:AppContext){
  const outlet=c.req.param('outletId')!,id=c.req.param('id')||'ifr-'+crypto.randomUUID(),actor=c.var.user!.user.id;
  if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
  if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent register is not available on this database.');
  const body=await c.req.json().catch(()=>null);
  const parsed=independentReceiptSchema.safeParse(body?.payload);
  if(!parsed.success)return fail(c,400,'VALIDATION_ERROR','Check invoice, tanker, dates and tank allocations.');
  const review=body?.review===true;
  if(review&&!c.var.user!.roles.includes('ADMIN')&&!c.var.user!.permissions.includes(PERMISSIONS.SHIFTS_CLOSE))return fail(c,403,'FORBIDDEN','Manager authority is required to review a receipt document.');
  const input=parsed.data,err=independentReceiptError(input,review);
  if(err)return fail(c,400,'VALIDATION_ERROR',err);
  const raw=c.env.DB;
  const old=await raw.prepare("SELECT * FROM independent_fuel_receipts WHERE id=? AND outlet_id=?").bind(id,outlet).first<Row>();
  if(c.req.param('id')&&!old)return fail(c,404,'NOT_FOUND','Receipt not found in this outlet.');
  if(old&&(old.status!=='DRAFT'||old.revision!==body.expectedRevision))return fail(c,409,'STALE_OR_REVIEWED','Receipt changed or has already been reviewed. Refresh the register.');
  if(old&&(typeof body.reason!=='string'||body.reason.trim().length<5||body.reason.trim().length>500))return fail(c,400,'REASON_REQUIRED','Enter a correction reason of 5–500 characters.');
  if(review&&(!old||body.confirm!==true))return fail(c,400,'REVIEW_CONFIRM_REQUIRED','Save the draft first, then explicitly confirm manager document review.');
  // Date corrections on reopened independent documents are global-admin only.
  // Track both old and new business dates in the same atomic save, including
  // dates removed from the receipt interval, so DSR cannot reuse obsolete stock.
  let affectedDates:string[]=[];
  if(old&&await raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admin_operation_archives'").first()){
    const archive=await raw.prepare("SELECT before_json FROM admin_operation_archives WHERE outlet_id=? AND kind='RECEIPT' AND record_id=? AND action='REOPEN' ORDER BY rowid DESC LIMIT 1").bind(outlet,id).first<{before_json:string}>();
    if(archive){
      const previous=JSON.parse(JSON.parse(archive.before_json).payload_json) as typeof input;
      const dates=(p:typeof input)=>[...new Set(p.lines.flatMap(l=>l.allocations.map(a=>a.date)))].sort();
      const signature=(p:typeof input)=>JSON.stringify([p.arrivalAt.slice(0,10),p.startAt.slice(0,10),p.endAt.slice(0,10),dates(p)]);
      const prior=JSON.parse(old.payload_json) as typeof input;
      if(signature(input)!==signature(previous)||signature(input)!==signature(prior)){
        if(!c.var.user!.isGlobalAdmin||originalReceiptId(id)||previous.arrivalAt.slice(0,10)<INDEPENDENT_RECEIPT_CUTOVER||input.arrivalAt.slice(0,10)<INDEPENDENT_RECEIPT_CUTOVER)
          return fail(c,409,'HISTORICAL_RECEIPT_DATES_LOCKED','Only a global admin can correct dates on reopened independent receipts from 1 December 2026. Original shift-linked dates remain protected.');
        affectedDates=[...new Set([previous,prior,input].flatMap(p=>[p.arrivalAt.slice(0,10),p.startAt.slice(0,10),p.endAt.slice(0,10),...dates(p)]))].filter(validReceiptDate).sort();
      }
    }
  }
  const sourceId=old?originalReceiptId(id):null;
  const original=sourceId?await raw.prepare("SELECT id,invoice_number,status FROM fuel_receipts WHERE id=? AND outlet_id=?").bind(sourceId,outlet).first<{id:string;invoice_number:string;status:string}>():null;
  if(sourceId&&(!original||!['ARRIVED','VERIFIED','DECANTED'].includes(original.status)||input.invoiceNumber!==original.invoice_number.trim()))return fail(c,409,'ORIGINAL_LINK_CONFLICT','The linked original invoice or status changed. Do not post this document; authorized review is required.');
  const activeTanks=await tanks(c);
  const prior=old?decode(old):null;
  const available=sourceId&&prior?[...prior.tanks,...activeTanks.filter(t=>!prior.tanks.some(p=>p.id===t.id))]:activeTanks;
  if(sourceId&&prior){
    if(prior.payload.lines.some(l=>!input.lines.some(n=>n.tankId===l.tankId)))return fail(c,400,'ORIGINAL_TANK_MAPPING_LOCKED','Preserve existing tank rows and saved evidence.');
    const changed=input.lines.length!==prior.payload.lines.length||input.lines.some(l=>!prior.payload.lines.some(p=>p.tankId===l.tankId&&parseMilliunits(p.invoiceQty)===parseMilliunits(l.invoiceQty)));
    if(changed&&!c.var.user!.roles.includes('ADMIN')&&!c.var.user!.permissions.includes(PERMISSIONS.SHIFTS_CLOSE))return fail(c,403,'ALLOCATION_MANAGER_REQUIRED','Manager authority required to change imported allocation.');
    if(changed){
      const totals=(lines:typeof input.lines,options:ReceiptTankOption[])=>{
        const m=new Map<string,number>();
        for(const l of lines){const t=options.find(x=>x.id===l.tankId);if(t)m.set(t.productId,(m.get(t.productId)||0)+parseMilliunits(l.invoiceQty));}
        return JSON.stringify([...m.entries()].sort(([a],[b])=>a.localeCompare(b)));
      };
      if(totals(input.lines,available)!==totals(prior.payload.lines,prior.tanks))return fail(c,400,'INVOICE_ALLOCATION_TOTAL_MISMATCH','Redistribute the original invoice quantity per product; the product totals must match.');
    }
  }
  const snapshot=input.lines.map(l=>available.find(t=>t.id===l.tankId));
  if(snapshot.some(t=>!t))return fail(c,400,'INVALID_TANK','Every tank must be an active liquid fuel tank in this outlet.');
  if(old&&decode(old).tanks.some(previous=>snapshot.some(current=>current?.id===previous.id&&current.productId!==previous.productId)))return fail(c,409,'TANK_PRODUCT_CHANGED','Tank product changed after original entry. Authorized historical master review is required.');
  const duplicate=await raw.prepare("SELECT id FROM fuel_receipts WHERE outlet_id=? AND lower(trim(invoice_number))=lower(?) AND status!='CANCELLED' AND id<>? LIMIT 1").bind(outlet,input.invoiceNumber,sourceId||'').first();
  if(duplicate)return fail(c,409,'LEGACY_INVOICE_EXISTS','Invoice exists in the shift-linked register. Continue the original receipt; do not re-enter it.');
  const now=new Date().toISOString(),audit='aud-'+crypto.randomUUID(),status=review?'REVIEWED':'DRAFT',revision=old?old.revision+1:1;
  const p=JSON.stringify(input),ts=JSON.stringify(snapshot);
  const noLegacy="NOT EXISTS(SELECT 1 FROM fuel_receipts WHERE outlet_id=? AND lower(trim(invoice_number))=lower(?) AND status!='CANCELLED' AND id<>?)"+(sourceId?" AND EXISTS(SELECT 1 FROM fuel_receipts WHERE id=? AND outlet_id=? AND status IN ('ARRIVED','VERIFIED','DECANTED') AND trim(invoice_number)=?)":"");
  const sourceGuardArgs=sourceId?[sourceId,outlet,input.invoiceNumber]:[];
  const newAudit=JSON.stringify({revision,status,reason:old?body.reason.trim():'New independent receipt document',payload:input,stockPosted:false});
  const auditGuard=old?"EXISTS(SELECT 1 FROM independent_fuel_receipts WHERE id=? AND outlet_id=? AND revision=? AND status='DRAFT')":"NOT EXISTS(SELECT 1 FROM independent_fuel_receipts WHERE id=?)";
  const auditArgs=old?[id,outlet,old.revision]:[id];
  try{
    const batch=await raw.batch([
      raw.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) SELECT ?,? ,?,'INDEPENDENT_FUEL_RECEIPT',?,?,?,?,?,? WHERE "+auditGuard+" AND "+noLegacy+" RETURNING id").bind(audit,actor,review?'INDEPENDENT_RECEIPT_REVIEW':old?'INDEPENDENT_RECEIPT_EDIT':'INDEPENDENT_RECEIPT_CREATE',id,old?old.payload_json:null,newAudit,c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,...auditArgs,outlet,input.invoiceNumber,sourceId||'',...sourceGuardArgs),
      old?raw.prepare("UPDATE independent_fuel_receipts SET invoice_number=?,arrival_date=?,status=?,revision=?,payload_json=?,tanks_json=?,updated_at=?,reviewed_by=?,reviewed_at=? WHERE id=? AND outlet_id=? AND revision=? AND status='DRAFT' AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(input.invoiceNumber,input.arrivalAt.slice(0,10),status,revision,p,ts,now,review?actor:null,review?now:null,id,outlet,old.revision,audit):
      raw.prepare("INSERT INTO independent_fuel_receipts(id,outlet_id,invoice_number,arrival_date,status,revision,payload_json,tanks_json,created_by,created_at,updated_at) SELECT ?,?,?,?,'DRAFT',1,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(id,outlet,input.invoiceNumber,input.arrivalAt.slice(0,10),p,ts,actor,now,now,audit),
      ...(affectedDates.length?[raw.prepare(`INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at)
        SELECT ?||':'||j.value,?,'DAILY_RECEIPT_DATE_CHANGED','DAILY_STOCK',?||':'||j.value,?,?
        FROM json_each(?) j WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id`)
        .bind(audit,actor,outlet,JSON.stringify({receiptId:id,revision,reason:body.reason.trim()}),now,JSON.stringify(affectedDates),audit)]:[])
    ]);
    if(!batch.every((r,i)=>r.success&&r.results.length===(i===2?affectedDates.length:1)))return fail(c,409,'STALE_OR_DUPLICATE','Receipt was not saved. Refresh and check for a duplicate invoice.');
    const saved=await raw.prepare("SELECT * FROM independent_fuel_receipts WHERE id=? AND outlet_id=?").bind(id,outlet).first<Row>();
    if(!saved)return fail(c,503,'SAVE_UNVERIFIED','Save could not be verified. Refresh before retrying.');
    return c.json({success:true,data:decode(saved),error:null},old?200:201);
  }catch{return fail(c,409,'RECEIPT_CONFLICT','Receipt save not confirmed. Check duplicate invoice and refresh.');}
}
routes.post(base,requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,save as any);
routes.patch(base+'/:id',requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,save as any);
export default routes;

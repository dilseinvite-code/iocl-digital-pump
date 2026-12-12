import {Hono} from 'hono';
import {getDb} from '../../db';
import {OutletRepository} from '../repositories/outletRepository';
import {ScopeService} from '../services/scopeService';
import {requireAuth,type AppContext,type EnvBindings} from '../middleware/auth';
import {requirePermission} from '../middleware/permission';
import {PERMISSIONS} from '../../shared/constants';
import {independentReceiptSchema,independentReceiptError,validReceiptDate,type IndependentReceiptRecord,type ReceiptTankOption,type LegacyFuelReceiptSummary} from '../../shared/independentFuelReceipt';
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
routes.get(base,requirePermission(PERMISSIONS.FUEL_RECEIPTS_READ) as any,async(c:AppContext)=>{
  if(!await allowed(c))return fail(c,403,'FORBIDDEN','No authority over this outlet.');
  if(!await ready(c))return fail(c,503,'REGISTER_NOT_READY','Independent register is not available on this database.');
  const from=c.req.query('from')||'',to=c.req.query('to')||'';
  if(!validReceiptDate(from)||!validReceiptDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>92)return fail(c,400,'INVALID_DATE_RANGE','Choose a valid date range of up to 93 days.');
  const rows=(await c.env.DB.prepare("SELECT * FROM independent_fuel_receipts WHERE outlet_id=? AND (status='DRAFT' OR arrival_date BETWEEN ? AND ? OR EXISTS(SELECT 1 FROM json_each(payload_json,'$.lines') l, json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date') BETWEEN ? AND ?)) ORDER BY arrival_date DESC,created_at DESC LIMIT 501").bind(c.req.param('outletId')!,from,to,from,to).all<Row>()).results;
  if(rows.length>500)return fail(c,409,'TOO_MANY_RECORDS','Too many matching drafts or receipts. Reduce the date range.');
  // Read original records rather than copying invoices into the new register.
  // Include receiving business date and actual IST arrival date (as well as pending work).
  const legacy=(await c.env.DB.prepare(`SELECT r.id,r.outlet_id AS outletId,r.operational_shift_id AS shiftId,s.business_date AS businessDate,
    r.tt_number AS ttNumber,r.invoice_number AS invoiceNumber,r.invoice_date AS invoiceDate,r.arrival_at AS arrivalAt,r.status,
    COUNT(l.id) AS tankCount,COALESCE(SUM(l.invoice_quantity_milliunits),0) AS invoiceQuantityMilliunits,
    CASE WHEN COUNT(l.id)>0 AND COUNT(l.measured_received_quantity_milliunits)=COUNT(l.id) THEN SUM(l.measured_received_quantity_milliunits) ELSE NULL END AS measuredReceivedQuantityMilliunits
    FROM fuel_receipts r JOIN operational_shifts s ON s.id=r.operational_shift_id AND s.outlet_id=r.outlet_id
    LEFT JOIN fuel_receipt_tank_lines l ON l.fuel_receipt_id=r.id
    WHERE r.outlet_id=? AND (r.status IN ('ARRIVED','VERIFIED','DECANTED') OR s.business_date BETWEEN ? AND ? OR date(r.arrival_at,'+05:30') BETWEEN ? AND ? OR r.invoice_date BETWEEN ? AND ?)
    GROUP BY r.id ORDER BY s.business_date DESC,r.created_at DESC LIMIT 501`).bind(c.req.param('outletId')!,from,to,from,to,from,to).all<LegacyFuelReceiptSummary>()).results;
  if(legacy.length>500)return fail(c,409,'TOO_MANY_LEGACY_RECEIPTS','More than 500 original receipts match. Reduce the date range or review outstanding receipt backlog.');
  return c.json({success:true,data:{outletId:c.req.param('outletId'),records:rows.map(decode),legacyReceipts:legacy,tanks:await tanks(c)},error:null});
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
  const available=await tanks(c);
  const snapshot=input.lines.map(l=>available.find(t=>t.id===l.tankId));
  if(snapshot.some(t=>!t))return fail(c,400,'INVALID_TANK','Every tank must be an active liquid fuel tank in this outlet.');
  if(old&&decode(old).tanks.some(previous=>snapshot.some(current=>current?.id===previous.id&&current.productId!==previous.productId)))return fail(c,409,'TANK_PRODUCT_CHANGED','Tank product changed after original entry. Authorized historical master review is required.');
  const duplicate=await raw.prepare("SELECT id FROM fuel_receipts WHERE outlet_id=? AND lower(trim(invoice_number))=lower(?) AND status!='CANCELLED' LIMIT 1").bind(outlet,input.invoiceNumber).first();
  if(duplicate)return fail(c,409,'LEGACY_INVOICE_EXISTS','Invoice exists in the shift-linked register. Continue the original receipt; do not re-enter it.');
  const now=new Date().toISOString(),audit='aud-'+crypto.randomUUID(),status=review?'REVIEWED':'DRAFT',revision=old?old.revision+1:1;
  const p=JSON.stringify(input),ts=JSON.stringify(snapshot);
  const noLegacy="NOT EXISTS(SELECT 1 FROM fuel_receipts WHERE outlet_id=? AND lower(trim(invoice_number))=lower(?) AND status!='CANCELLED')";
  const newAudit=JSON.stringify({revision,status,reason:old?body.reason.trim():'New independent receipt document',payload:input,stockPosted:false});
  const auditGuard=old?"EXISTS(SELECT 1 FROM independent_fuel_receipts WHERE id=? AND outlet_id=? AND revision=? AND status='DRAFT')":"NOT EXISTS(SELECT 1 FROM independent_fuel_receipts WHERE id=?)";
  const auditArgs=old?[id,outlet,old.revision]:[id];
  try{
    const batch=await raw.batch([
      raw.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) SELECT ?,? ,?,'INDEPENDENT_FUEL_RECEIPT',?,?,?,?,?,? WHERE "+auditGuard+" AND "+noLegacy+" RETURNING id").bind(audit,actor,review?'INDEPENDENT_RECEIPT_REVIEW':old?'INDEPENDENT_RECEIPT_EDIT':'INDEPENDENT_RECEIPT_CREATE',id,old?old.payload_json:null,newAudit,c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,...auditArgs,outlet,input.invoiceNumber),
      old?raw.prepare("UPDATE independent_fuel_receipts SET invoice_number=?,arrival_date=?,status=?,revision=?,payload_json=?,tanks_json=?,updated_at=?,reviewed_by=?,reviewed_at=? WHERE id=? AND outlet_id=? AND revision=? AND status='DRAFT' AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(input.invoiceNumber,input.arrivalAt.slice(0,10),status,revision,p,ts,now,review?actor:null,review?now:null,id,outlet,old.revision,audit):
      raw.prepare("INSERT INTO independent_fuel_receipts(id,outlet_id,invoice_number,arrival_date,status,revision,payload_json,tanks_json,created_by,created_at,updated_at) SELECT ?,?,?,?,'DRAFT',1,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(id,outlet,input.invoiceNumber,input.arrivalAt.slice(0,10),p,ts,actor,now,now,audit)
    ]);
    if(!batch.every(r=>r.success&&r.results.length===1))return fail(c,409,'STALE_OR_DUPLICATE','Receipt was not saved. Refresh and check for a duplicate invoice.');
    const saved=await raw.prepare("SELECT * FROM independent_fuel_receipts WHERE id=? AND outlet_id=?").bind(id,outlet).first<Row>();
    if(!saved)return fail(c,503,'SAVE_UNVERIFIED','Save could not be verified. Refresh before retrying.');
    return c.json({success:true,data:decode(saved),error:null},old?200:201);
  }catch{return fail(c,409,'RECEIPT_CONFLICT','Receipt save not confirmed. Check duplicate invoice and refresh.');}
}
routes.post(base,requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,save as any);
routes.patch(base+'/:id',requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,save as any);
export default routes;

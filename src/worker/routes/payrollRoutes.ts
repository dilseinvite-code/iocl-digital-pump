import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../../db';
import { AppContext, EnvBindings, requireAuth } from '../middleware/auth';
import { parseMilliunits } from '../../shared/precision';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';
import { PAYROLL_SKILLS, PAYROLL_APPROVALS, PAYROLL_STAGE_LABELS, PayrollStage, isRealDate, monthBounds, istToday, providerIncentivePaise, payrollPaymentStatus, SPLIT_CLAIM_KINDS, isSplitClaim, payrollApproval, payrollStageLabel } from '../../shared/payroll';

export const payrollRoutes=new Hono<{Bindings:EnvBindings}>();
payrollRoutes.use('/payroll/*',requireAuth as any);
class PayrollError extends Error{constructor(public status:400|403|404|409,message:string){super(message)}}
const fail=(status:400|403|404|409,msg:string):never=>{throw new PayrollError(status,msg)};
const action=(c:AppContext,permission:string,role?:string)=>{
 const u=c.var.user;
 if(!(u.permissions as string[]).includes(permission)&&!(permission==='payroll.read'&&u.isGlobalAdmin))fail(403,'Missing payroll permission.');
 if(role&&!(u.roles as string[]).includes(role))fail(403,'Only the designated workflow role may perform this action.');
};
const all=async<T=any>(c:AppContext,sql:string,...args:any[])=>(await c.env.DB.prepare(sql).bind(...args).all<T>()).results;
const one=async<T=any>(c:AppContext,sql:string,...args:any[])=>c.env.DB.prepare(sql).bind(...args).first<T>();
const run=(c:AppContext,sql:string,...args:any[])=>c.env.DB.prepare(sql).bind(...args).run();
const now=()=>new Date().toISOString();
const id=()=>crypto.randomUUID();
const out=async(c:AppContext)=>{action(c,'payroll.read');const outletId=c.req.param('outletId');if(!outletId||!await ScopeService.canAccessOutlet(c.var.user,outletId,new OutletRepository(getDb(c.env.DB))))fail(403,'Outlet access denied.');
 const o=await one(c,'SELECT id,name,state_id,division_id,sales_area_id,outlet_type,status,is_archived FROM retail_outlets WHERE id=?',outletId);
 if(!o||o.outlet_type!=='COCO'||o.status!=='ACTIVE'||o.is_archived)fail(400,'Payroll is available only for accessible active COCO outlets.');return o;};
const validMonth=(month:string)=>{try{const b=monthBounds(month);if(b.start>istToday())fail(400,'Future months cannot be created.');return b;}catch(e){if(e instanceof PayrollError)throw e;return fail(400,'Invalid month.');}};
const dateSchema=z.string().refine(isRealDate,'Invalid date');
const notesSchema=z.string().trim().min(3).max(2000);
const money=z.number().int().min(0).max(100000000000);
const version=z.number().int().positive();
const wageInput=z.object({month:z.string(),staffId:z.string().min(1),payableDates:z.array(dateSchema).max(31),miscPaise:money,incentivePaise:money,deductionPaise:money,statutoryPaise:money,
 miscNote:z.string().trim().max(2000).default(''),incentiveNote:z.string().trim().max(2000).default(''),deductionNote:z.string().trim().max(2000).default(''),statutoryNote:z.string().trim().max(2000).default(''),
 remarks:notesSchema,attested:z.literal(true),expectedVersion:version.optional(),securityDgr:z.boolean().default(false)});
const providerInput=z.object({month:z.string(),miscPaise:money,miscNote:z.string().trim().max(2000).default(''),fixedPaise:money,remarks:notesSchema,contractReference:notesSchema,attested:z.literal(true),expectedVersion:version.optional()});
const stateAuthority=async(c:AppContext,stateId:string)=>{if(!await ScopeService.canAccessState(c.var.user,stateId))fail(403,'State authority required.');};
const handle=(fn:(c:AppContext)=>Promise<unknown>)=>async(c:AppContext)=>{
 try{return c.json({success:true,data:await fn(c),error:null});}
 catch(e:any){if(e instanceof PayrollError)return c.json({success:false,data:null,error:{code:'PAYROLL_ERROR',message:e.message}},e.status);
 if(e instanceof z.ZodError)return c.json({success:false,data:null,error:{code:'VALIDATION_ERROR',message:e.issues[0]?.message||'Invalid payroll input'}},400);
 if(/UNIQUE constraint|Payroll.*requires|Payment exceeds|Recorded payments exceed|Provider claim requires/i.test(String(e?.message)))return c.json({success:false,data:null,error:{code:'PAYROLL_CONFLICT',message:'Conflicting payroll record or payment. Refresh and check existing records.'}},409);
 console.error('Payroll request failed',e);return c.json({success:false,data:null,error:{code:'PAYROLL_FAILURE',message:'Unable to process payroll. Contact administrator; no payment was initiated.'}},500);}
};
const base='/payroll/outlets/:outletId';
const readRecord=async(c:AppContext,o:any,recordId:string)=>{
 const record=await one(c,'SELECT * FROM payroll_records WHERE id=? AND outlet_id=?',recordId,o.id)||await one(c,'SELECT * FROM payroll_provider_claims WHERE id=? AND outlet_id=?',recordId,o.id);
 if(!record)fail(404,'Payroll record not found.');return record;
};
const prepareActor=(c:AppContext)=>{action(c,'payroll.prepare');const roles=c.var.user.roles as string[];return roles.includes('CSP_MANAGER')?'CSP_MANAGER':roles.includes('CSP')?'CSP':fail(403,'Only assigned service provider personnel may prepare payroll.');};
const summaryRow=(r:any)=>({...r,basis:JSON.parse(r.basis_json),paymentStatus:payrollPaymentStatus(r.paid_paise||0,r.net_paise),pendingWith:payrollStageLabel(r.kind,r.stage),pendingDays:Math.max(0,Math.floor((Date.now()-Date.parse(r.stage_since))/86400000)),outstandingPaise:Math.max(0,r.net_paise-(r.paid_paise||0))});
const tables=(kind:string)=>isSplitClaim(kind)?{records:'payroll_provider_claims',events:'payroll_provider_claim_events',payments:'payroll_provider_claim_payments'}:{records:'payroll_records',events:'payroll_events',payments:'payroll_payments'};
const summarySql=(kind:string)=>{const t=tables(kind);return 'SELECT r.*, COALESCE((SELECT SUM(p.amount_paise) FROM '+t.payments+' p WHERE p.record_id=r.id),0) paid_paise FROM '+t.records+' r';};
const allSummaries=async(c:AppContext,where:string,...args:any[])=>[...await all(c,summarySql('EMPLOYEE')+where,...args),...await all(c,summarySql('WAGES_MISC')+where,...args)];
const listRecords=async(c:AppContext,o:any,month:string)=>{validMonth(month);return (await allSummaries(c,' WHERE r.outlet_id=? AND r.month=? ORDER BY r.kind,r.subject_name',o.id,month)).map(summaryRow);};
payrollRoutes.get('/payroll/queue',handle(async c=>{
 action(c,'payroll.read');const month=c.req.query('month')||'';validMonth(month);
 const outlets=(await ScopeService.getAccessibleOutlets(c.var.user,new OutletRepository(getDb(c.env.DB)))).filter(o=>o.outletType==='COCO'&&o.status==='ACTIVE'&&!o.isArchived);
 const names=new Map(outlets.map(o=>[o.id,o.name])), rows:any[]=[];
 for(let i=0;i<outlets.length;i+=50){const ids=outlets.slice(i,i+50).map(o=>o.id);
 const result=await allSummaries(c,' WHERE r.month=? AND r.outlet_id IN ('+ids.map(()=>'?').join(',')+') ORDER BY r.stage_since',month,...ids);
 rows.push(...result.map(r=>({...summaryRow(r),outletName:names.get(r.outlet_id)})));}
 return rows;
}));
payrollRoutes.get(base+'/records',handle(async c=>listRecords(c,await out(c),c.req.query('month')||'')));

/** Purpose-limited mobile export: same payroll.read, active COCO outlet and scope checks.
 * Omit internal basis JSON, source IDs, evidence references and personal attendance details. */
export const mobilePayrollReport = handle(async c=>{
 const o=await out(c),month=c.req.query('month')||'';
 const rows=await listRecords(c,o,month);
 return {outletId:o.id,month,records:rows.map(r=>({
  kind:r.kind,subjectName:r.subject_name,skillCategory:r.skill_category,wagePaise:r.wage_paise,
  miscPaise:r.misc_paise,incentivePaise:r.incentive_paise,deductionPaise:r.deduction_paise,
  statutoryPaise:r.statutory_paise,fixedPaise:r.fixed_paise,netPaise:r.net_paise,paidPaise:r.paid_paise,
  outstandingPaise:r.outstandingPaise,paymentStatus:r.paymentStatus,stage:r.stage,pendingWith:r.pendingWith,
  stageSince:r.stage_since,pendingDays:r.pendingDays,version:r.version
 }))};
});
payrollRoutes.get(base+'/records/:recordId',handle(async c=>{
 const o=await out(c),r=await readRecord(c,o,c.req.param('recordId')||'');
 const t=tables(r.kind);return {record:summaryRow(await one(c,summarySql(r.kind)+' WHERE r.id=?',r.id)),events:await all(c,'SELECT * FROM '+t.events+' WHERE record_id=? ORDER BY version',r.id),
 payments:await all(c,'SELECT p.*,u.name actor_name FROM '+t.payments+' p JOIN users u ON u.id=p.recorded_by WHERE p.record_id=? ORDER BY recorded_at',r.id)};
}));
// Rate records are immutable after decision; a newer effective date creates a new version.
payrollRoutes.get(base+'/rates',handle(async c=>{const o=await out(c);return all(c,'SELECT * FROM payroll_wage_rates WHERE state_id=? ORDER BY skill_category,effective_from DESC',o.state_id);}));
payrollRoutes.post(base+'/rates',handle(async c=>{
 const o=await out(c);action(c,'payroll.rates.manage');await stateAuthority(c,o.state_id);
 const p=z.object({skill:z.enum(PAYROLL_SKILLS),effectiveFrom:dateSchema,centralPaise:money.positive(),statePaise:money.positive(),sourceReference:notesSchema}).parse(await c.req.json());
 const key=id();await run(c,'INSERT INTO payroll_wage_rates(id,state_id,skill_category,effective_from,central_daily_paise,state_daily_paise,source_reference,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
 key,o.state_id,p.skill,p.effectiveFrom,p.centralPaise,p.statePaise,p.sourceReference,c.var.user.user.id,now());
 return {id:key};
}));
payrollRoutes.post(base+'/rates/:rateId/decision',handle(async c=>{
 const o=await out(c);action(c,'payroll.rates.approve','STATE_OFFICE');await stateAuthority(c,o.state_id);
 const p=z.object({decision:z.enum(['APPROVED','REJECTED']),note:notesSchema}).parse(await c.req.json());
 const r=await one(c,'SELECT * FROM payroll_wage_rates WHERE id=? AND state_id=?',c.req.param('rateId'),o.state_id);
 if(!r)fail(404,'Rate not found.');if(r.created_by===c.var.user.user.id)fail(403,'The rate maker cannot approve their own proposal.');
 const result=await run(c,"UPDATE payroll_wage_rates SET status=?,decided_by=?,decided_at=?,decision_note=? WHERE id=? AND status='DRAFT'",p.decision,c.var.user.user.id,now(),p.note,r.id);
 if(result.meta.changes<1)fail(409,'Rate was already decided.');return {id:r.id,status:p.decision};
}));
const staffFor=async(c:AppContext,o:any,month:string)=>{
 const b=validMonth(month),end=b.end<istToday()?b.end:istToday();
 const staff=await all(c,'SELECT s.id,s.employee_code,s.full_name,s.joining_date,s.exit_date,s.employment_status,d.name designation,d.skill_category FROM hr_staff s JOIN global_hr_designations d ON s.designation_id=d.id WHERE s.outlet_id=? AND s.joining_date<=? AND (s.exit_date IS NULL OR s.exit_date>=?) ORDER BY s.full_name',o.id,end,b.start);
 const att=await all(c,"SELECT DISTINCT staff_id,attendance_date FROM hr_attendance_records WHERE outlet_id=? AND attendance_date BETWEEN ? AND ? AND status='CHECKED_OUT'",o.id,b.start,end);
 const leaves=await all(c,"SELECT staff_id,from_date,to_date,leave_type FROM hr_leave_requests WHERE outlet_id=? AND status='APPROVED' AND from_date<=? AND to_date>=?",o.id,end,b.start);
 const roster=await all(c,"SELECT staff_id,roster_date FROM hr_roster_assignments WHERE outlet_id=? AND roster_date BETWEEN ? AND ? AND status='SCHEDULED'",o.id,b.start,end);
 return staff.map(s=>({...s,attendanceDates:att.filter(a=>a.staff_id===s.id).map(a=>a.attendance_date).sort(),approvedLeaves:leaves.filter(l=>l.staff_id===s.id),rosterDates:roster.filter(r=>r.staff_id===s.id).map(r=>r.roster_date).sort()}));
};
payrollRoutes.get(base+'/inputs',handle(async c=>staffFor(c,await out(c),c.req.query('month')||'')));
async function employeeCalculation(c:AppContext,o:any,p:z.infer<typeof wageInput>){
 const b=validMonth(p.month),staff=(await staffFor(c,o,p.month)).find(s=>s.id===p.staffId);
 if(!staff)fail(400,'Employee is not assigned to this outlet and month.');
 const skill=p.securityDgr?'SECURITY_DGR':staff.skill_category;
 if(!(PAYROLL_SKILLS as readonly string[]).includes(skill))fail(400,'Assign a skill category to this employee designation first.');
 if(p.securityDgr&&!/security|guard/i.test(staff.designation))fail(400,'DGR rate is restricted to security designations.');
 const dates=[...new Set(p.payableDates)].sort();if(dates.length!==p.payableDates.length)fail(400,'Duplicate payable day.');
 for(const d of dates)if(d<b.start||d>b.end||d>istToday()||d<staff.joining_date||(staff.exit_date&&d>staff.exit_date))fail(400,'Payable date outside employment or payroll period.');
 if(staff.attendanceDates.some((d:string)=>!dates.includes(d)))fail(400,'All completed attendance dates must be included. Correct HR attendance before excluding a worked day.');
 const rates=await all(c,"SELECT * FROM payroll_wage_rates WHERE state_id=? AND skill_category=? AND status='APPROVED' AND effective_from<=? ORDER BY effective_from DESC",o.state_id,skill,b.end);
 if(!rates.length)fail(400,'No approved wage rate for this skill category and month.');
 const used=dates.map(d=>{const rate=rates.find(r=>r.effective_from<=d);if(!rate)fail(400,'No approved rate effective on '+d);return {date:d,rateId:rate.id,centralPaise:rate.central_daily_paise,statePaise:rate.state_daily_paise,dailyPaise:Math.max(rate.central_daily_paise,rate.state_daily_paise)};});
 const wage=used.reduce((n,d)=>n+d.dailyPaise,0);
 if(p.miscPaise&&!p.miscNote||p.incentivePaise&&!p.incentiveNote||p.deductionPaise&&!p.deductionNote||p.statutoryPaise&&!p.statutoryNote)fail(400,'Explain each non-zero additional component, incentive, deduction or statutory cost.');
 const net=wage+p.miscPaise+p.incentivePaise-p.deductionPaise;if(net<0)fail(400,'Deductions exceed payable earnings.');
 return {name:staff.full_name,skill,wage,net,basis:JSON.stringify({payableDates:dates,rateDays:used,attendanceDates:staff.attendanceDates,approvedLeaves:staff.approvedLeaves,rosterDates:staff.rosterDates,attestation:p.remarks,miscNote:p.miscNote,incentiveNote:p.incentiveNote,deductionNote:p.deductionNote,statutoryNote:p.statutoryNote,statutoryCostNotEmployeeDeduction:true})};
}
// Affected-row metadata can include audit trigger writes. The unique record ID + version makes a positive change count a successful CAS.
const draftChange=async(c:AppContext,r:any,expected:number|undefined,params:any[],sql:string,role:string)=>{
 if(r.stage!=='DRAFT'&&r.stage!=='RETURNED')fail(409,'Only a draft or returned record may be edited.');
 if(r.created_by!==c.var.user.user.id)fail(403,'Only the original preparer may edit this statement.');
 if(expected!==r.version)fail(409,'Record changed. Reload before editing.');
 const t=now();const result=await run(c,sql+',stage=\'DRAFT\',version=version+1,last_actor_id=?,last_actor_role=?,stage_since=?,updated_at=?,last_action=\'REVISED\',last_note=\'Revised draft; full approval required\' WHERE id=? AND version=?',...params,c.var.user.user.id,role,t,t,r.id,expected);
 if(result.meta.changes<1)fail(409,'Record changed. Reload.');return {id:r.id};
};
payrollRoutes.post(base+'/employee',handle(async c=>{
 const o=await out(c),role=prepareActor(c);const p=wageInput.parse(await c.req.json()),calc=await employeeCalculation(c,o,p);
 const existing=await one(c,"SELECT * FROM payroll_records WHERE outlet_id=? AND month=? AND kind='EMPLOYEE' AND subject_id=?",o.id,p.month,p.staffId);
 if(existing)return draftChange(c,existing,p.expectedVersion,[calc.name,calc.skill,calc.wage,p.miscPaise,p.incentivePaise,p.deductionPaise,p.statutoryPaise,calc.net,calc.basis,p.remarks],
 'UPDATE payroll_records SET subject_name=?,skill_category=?,wage_paise=?,misc_paise=?,incentive_paise=?,deduction_paise=?,statutory_paise=?,net_paise=?,basis_json=?,remarks=?',role);
 const key=id(),t=now(),actor=c.var.user.user.id;
 await run(c,"INSERT INTO payroll_records(id,outlet_id,month,kind,subject_id,subject_name,staff_id,skill_category,wage_paise,misc_paise,incentive_paise,deduction_paise,statutory_paise,fixed_paise,net_paise,basis_json,remarks,created_by,last_actor_id,last_actor_role,stage_since,created_at,updated_at,last_action) VALUES (?,?,?,'EMPLOYEE',?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,'CREATED')",key,o.id,p.month,p.staffId,calc.name,p.staffId,calc.skill,calc.wage,p.miscPaise,p.incentivePaise,p.deductionPaise,p.statutoryPaise,calc.net,calc.basis,p.remarks,actor,actor,role,t,t,t);
 return {id:key};
}));
async function providerBasis(c:AppContext,o:any,month:string){
 const b=validMonth(month);
 const supply=await one(c,"SELECT COALESCE(SUM(l.invoice_quantity_milliunits),0) liquid,COUNT(DISTINCT r.id) receipts FROM fuel_receipts r JOIN fuel_receipt_tank_lines l ON l.fuel_receipt_id=r.id JOIN products p ON p.id=l.product_id WHERE r.outlet_id=? AND r.invoice_date BETWEEN ? AND ? AND r.status='COMPLETED' AND p.unit='LITRE' AND p.category IN ('MS','HSD','XP95','XP100','XTRAGREEN','AUTO_LPG','LPG')",o.id,b.start,b.end);
 const seenLegacy=await all(c,"SELECT id,lower(trim(invoice_number)) invoice FROM fuel_receipts WHERE outlet_id=? AND status<>'CANCELLED'",o.id);
 let independentPending=0,independentCount=0;
 if(await one(c,"SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'")){
  const rows=await all(c,"SELECT id,invoice_number,status,payload_json,tanks_json FROM independent_fuel_receipts WHERE outlet_id=? AND json_extract(payload_json,'$.invoiceDate') BETWEEN ? AND ?",o.id,b.start,b.end);
  const products=await all(c,"SELECT id,category,unit FROM products");
  const eligible=new Set(products.filter(p=>p.unit==='LITRE'&&['MS','HSD','XP95','XP100','XTRAGREEN','AUTO_LPG','LPG'].includes(p.category)).map(p=>p.id));
  const known=new Set(products.map(p=>p.id)), seen=new Set<string>();
  for(const r of rows){
   const invoice=String(r.invoice_number).trim().toLowerCase();
   if(seenLegacy.some(l=>'ifr-legacy-'+l.id===r.id||l.invoice===invoice))continue;
   if(r.status!=='REVIEWED'||r.id.startsWith('ifr-legacy-')||!invoice||seen.has(invoice)){independentPending++;continue;}
   seen.add(invoice);
   try{
    const payload=JSON.parse(r.payload_json), tanks=JSON.parse(r.tanks_json), lines=payload.lines;
    if(!Array.isArray(lines)||!lines.length||!Array.isArray(tanks))throw Error('Missing receipt source');
    let total=0;
    for(const l of lines){
     const tank=tanks.find((t:any)=>t.id===l.tankId);
     if(!tank||!known.has(tank.productId)||typeof l.invoiceQty!=='string'||!/^\d+(\.\d{1,3})?$/.test(l.invoiceQty))throw Error('Invalid receipt evidence');
     const qty=parseMilliunits(l.invoiceQty);
     if(!Number.isSafeInteger(qty)||qty<=0)throw Error('Invalid invoice quantity');
     if(eligible.has(tank.productId))total+=qty;
    }
    if(!Number.isSafeInteger(total+Number(supply.liquid)))throw Error('Invalid invoice total');
    supply.liquid=Number(supply.liquid)+total;independentCount++;
   }catch{independentPending++;}
  }
 }
 const cng=await one(c,"SELECT COALESCE(SUM(l.net_sales_kg_milliunits),0) cng,COUNT(*) logs FROM cng_shift_logs l JOIN operational_shifts s ON s.id=l.operational_shift_id WHERE l.outlet_id=? AND s.business_date BETWEEN ? AND ? AND s.status IN ('CLOSED','LOCKED')",o.id,b.start,b.end);
 const openCng=await one(c,"SELECT COUNT(*) n FROM cng_shift_logs l JOIN operational_shifts s ON s.id=l.operational_shift_id WHERE l.outlet_id=? AND s.business_date BETWEEN ? AND ? AND s.status NOT IN ('CLOSED','LOCKED')",o.id,b.start,b.end);
 if(await one(c,"SELECT name FROM sqlite_master WHERE type='table' AND name='cng_shift_workstreams'")){
  const modern=await one(c,"SELECT COALESCE(SUM(CASE WHEN w.status='COMPLETED' AND s.status IN ('CLOSED','LOCKED') THEN w.net_sales_kg_milliunits ELSE 0 END),0) cng, SUM(CASE WHEN w.status='COMPLETED' AND s.status IN ('CLOSED','LOCKED') THEN 1 ELSE 0 END) logs, SUM(CASE WHEN w.status!='COMPLETED' OR s.status NOT IN ('CLOSED','LOCKED') THEN 1 ELSE 0 END) incomplete FROM cng_shift_workstreams w JOIN operational_shifts s ON s.id=w.operational_shift_id WHERE w.outlet_id=? AND s.business_date BETWEEN ? AND ?",o.id,b.start,b.end);
  const overlap=await one(c,"SELECT COALESCE(SUM(l.net_sales_kg_milliunits),0) cng,COUNT(*) logs FROM cng_shift_logs l JOIN operational_shifts s ON s.id=l.operational_shift_id WHERE l.outlet_id=? AND s.business_date BETWEEN ? AND ? AND s.status IN ('CLOSED','LOCKED') AND EXISTS(SELECT 1 FROM cng_shift_workstreams w WHERE w.operational_shift_id=l.operational_shift_id AND w.outlet_id=l.outlet_id)",o.id,b.start,b.end);
  cng.cng=Number(cng.cng)-Number(overlap.cng)+Number(modern.cng);cng.logs=Number(cng.logs)-Number(overlap.logs)+Number(modern.logs);openCng.n=Number(openCng.n)+Number(modern.incomplete);
 }
 const incomplete=await one(c,"SELECT COUNT(*) n FROM fuel_receipts WHERE outlet_id=? AND invoice_date BETWEEN ? AND ? AND status NOT IN ('COMPLETED','CANCELLED')",o.id,b.start,b.end);
 const employees=await all(c,"SELECT id,version,subject_id,wage_paise,statutory_paise,stage FROM payroll_records WHERE outlet_id=? AND month=? AND kind='EMPLOYEE'",o.id,month);
 const approved=employees.filter(e=>e.stage==='APPROVED');
 const staff=await staffFor(c,o,month);
 const providers=await all(c,"SELECT DISTINCT p.id,p.provider_name,a.contract_number FROM outlet_service_provider_assignments a JOIN service_providers p ON p.id=a.service_provider_id WHERE a.outlet_id=? AND a.service_type='MANPOWER' AND a.status='ACTIVE' AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND p.status='ACTIVE'",o.id,b.end,b.start);
 return {liquidMilliunits:Number(supply.liquid),cngKgMilliunits:Number(cng.cng),receiptCount:Number(supply.receipts)+independentCount,independentReceiptCount:independentCount,cngLogCount:cng.logs,incompleteReceipts:Number(incomplete.n)+independentPending,incompleteCngLogs:openCng.n,
  incentivePaise:providerIncentivePaise(Number(supply.liquid),Number(cng.cng)),approvedEmployees:approved,
  missingStaff:staff.filter(s=>!approved.some(e=>e.subject_id===s.id)).map(s=>s.full_name),
  wagePaise:approved.reduce((n,e)=>n+e.wage_paise,0),statutoryPaise:approved.reduce((n,e)=>n+e.statutory_paise,0),providers};
}
payrollRoutes.get(base+'/provider-preview',handle(async c=>providerBasis(c,await out(c),c.req.query('month')||'')));
payrollRoutes.post(base+'/provider',handle(async c=>{
 const o=await out(c),role=prepareActor(c),p=providerInput.parse(await c.req.json()),b=validMonth(p.month);
 if(b.end>istToday())fail(400,'Provider monthly claim requires the full month.');
 const v=await providerBasis(c,o,p.month);
 if(v.providers.length!==1)fail(400,'Exactly one eligible manpower provider assignment must be present for the month.');
 if(v.incompleteReceipts||v.incompleteCngLogs)fail(400,'Complete or resolve outstanding fuel receipts and CNG shift logs before generating the provider claim.');
 if(v.missingStaff.length)fail(400,'All employee wage records for the month must be finally approved before creating the certified provider claim.');
 if(p.miscPaise&&!p.miscNote)fail(400,'Miscellaneous reimbursement requires a documented basis.');
 // Prevent overlap with historical manual wage claims; keep these records unchanged.
 const legacy=await one(c,"SELECT COUNT(*) n FROM coco_expense_claims WHERE outlet_id=? AND claim_category='WAGES_INCENTIVES_MISC' AND approval_status<>'REJECTED' AND COALESCE(period_start,'0000-01-01')<=? AND COALESCE(period_end,'9999-12-31')>=?",o.id,b.end,b.start);
 if(legacy?.n)fail(409,'An existing manual wages claim overlaps this period. Review legacy claim first; do not duplicate reimbursement.');
 const provider=v.providers[0],net=v.wagePaise+v.statutoryPaise+p.miscPaise+v.incentivePaise+p.fixedPaise;
 const basis=JSON.stringify({...v,contractReference:p.contractReference,miscNote:p.miscNote,attestation:p.remarks,formula:'COCO brochure 15 Dec 2023 clause 23B/G; liquid supplies in KL, CNG sales in MT'});
 const existing=await one(c,"SELECT * FROM payroll_records WHERE outlet_id=? AND month=? AND kind='PROVIDER'",o.id,p.month);
 if(existing){if(existing.provider_id!==provider.id)fail(409,'Provider assignment changed; review the existing claim.');return draftChange(c,existing,p.expectedVersion,[v.wagePaise,p.miscPaise,v.incentivePaise,v.statutoryPaise,p.fixedPaise,net,basis,p.remarks],
 'UPDATE payroll_records SET wage_paise=?,misc_paise=?,incentive_paise=?,statutory_paise=?,fixed_paise=?,net_paise=?,basis_json=?,remarks=?',role);}
 fail(409,'New claims must use Wages & Miscellaneous or Incentive. Existing combined claims remain historical.');
}));
payrollRoutes.post(base+'/provider-claims',handle(async c=>{
 const o=await out(c),role=prepareActor(c),p=providerInput.extend({kind:z.enum(SPLIT_CLAIM_KINDS)}).parse(await c.req.json()),b=validMonth(p.month);
 if(b.end>istToday())fail(400,'Provider monthly claim requires the full month.');
 if(await one(c,"SELECT id FROM payroll_records WHERE outlet_id=? AND month=? AND kind='PROVIDER'",o.id,p.month))fail(409,'Existing combined claim for this month. Continue the historical claim; do not duplicate.');
 const legacy=await one(c,"SELECT COUNT(*) n FROM coco_expense_claims WHERE outlet_id=? AND claim_category='WAGES_INCENTIVES_MISC' AND approval_status<>'REJECTED' AND COALESCE(period_start,'0000-01-01')<=? AND COALESCE(period_end,'9999-12-31')>=?",o.id,b.end,b.start);
 if(legacy?.n)fail(409,'Existing manual wage claim overlaps this month; resolve before creating a new claim.');
 const v=await providerBasis(c,o,p.month),wages=p.kind==='WAGES_MISC';
 if(v.providers.length!==1)fail(400,'Exactly one eligible manpower provider assignment is required.');
 if(wages&&v.missingStaff.length)fail(400,'Final employee wage statements are required for wages reimbursement.');
 if(wages&&p.miscPaise&&!p.miscNote)fail(400,'Miscellaneous reimbursement requires a documented basis.');
 if(!wages&&(p.miscPaise||p.fixedPaise))fail(400,'Incentive claim cannot contain wage or fixed service amounts.');
 if(!wages&&(v.incompleteReceipts||v.incompleteCngLogs))fail(400,'Resolve incomplete receipts and CNG logs before incentive submission.');
 const provider=v.providers[0],wage=wages?v.wagePaise:0,statutory=wages?v.statutoryPaise:0,misc=wages?p.miscPaise:0,fixed=wages?p.fixedPaise:0,incentive=wages?0:v.incentivePaise,net=wage+statutory+misc+fixed+incentive;
 if(!Number.isSafeInteger(net))fail(400,'Invalid claim amount.');
 const basis=JSON.stringify({...(wages?{approvedEmployees:v.approvedEmployees,wagePaise:wage,statutoryPaise:statutory,miscNote:p.miscNote}:{liquidMilliunits:v.liquidMilliunits,cngKgMilliunits:v.cngKgMilliunits,receiptCount:v.receiptCount,independentReceiptCount:v.independentReceiptCount,cngLogCount:v.cngLogCount,incentivePaise:incentive,formula:'Existing contract incentive formula; reviewed invoice supplies, deduplicated legacy receipts and closed CNG sales'}),contractReference:p.contractReference,attestation:p.remarks});
 const existing=await one(c,'SELECT * FROM payroll_provider_claims WHERE outlet_id=? AND month=? AND kind=?',o.id,p.month,p.kind);
 if(existing){if(existing.provider_id!==provider.id)fail(409,'Provider assignment changed. Review the claim.');
 return draftChange(c,existing,p.expectedVersion,[wage,misc,incentive,statutory,fixed,net,basis,p.remarks],'UPDATE payroll_provider_claims SET wage_paise=?,misc_paise=?,incentive_paise=?,statutory_paise=?,fixed_paise=?,net_paise=?,basis_json=?,remarks=?',role);}
 const key=id(),t=now(),actor=c.var.user.user.id;
 await run(c,"INSERT INTO payroll_provider_claims(id,outlet_id,month,kind,subject_id,subject_name,provider_id,wage_paise,misc_paise,incentive_paise,deduction_paise,statutory_paise,fixed_paise,net_paise,basis_json,remarks,created_by,last_actor_id,last_actor_role,stage_since,created_at,updated_at,last_action) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,'CREATED')",key,o.id,p.month,p.kind,provider.id,provider.provider_name,provider.id,wage,misc,incentive,statutory,fixed,net,basis,p.remarks,actor,actor,role,t,t,t);
 return {id:key};
}));
payrollRoutes.post(base+'/records/:recordId/decision',handle(async c=>{
 const o=await out(c),r=await readRecord(c,o,c.req.param('recordId')||''),p=z.object({action:z.enum(['SUBMIT','APPROVE','RETURN','REJECT']),expectedVersion:version,note:notesSchema}).parse(await c.req.json());
 if(r.version!==p.expectedVersion)fail(409,'Record changed. Reload first.');
 const actor=c.var.user.user.id,tablesForRecord=tables(r.kind);let next:string,role:string;
 if(p.action==='SUBMIT'){
  role=prepareActor(c);if(r.created_by!==actor||r.stage!=='DRAFT')fail(403,'Only the original preparer may submit a draft.');
  if(monthBounds(r.month).end>istToday())fail(400,'Monthly payroll cannot be submitted before month end.');
  next=isSplitClaim(r.kind)&&role==='CSP'?'BUSINESS_MANAGER':'CSP';
 } else {
  const step=payrollApproval(r.kind,r.stage);
  if(!step)return fail(409,'Statement is not awaiting an approval.');
  action(c,step.permission,step.role);role=step.role;
  if(actor===r.created_by||actor===r.last_actor_id)fail(403,'Maker-checker separation required.');
  // A person cannot perform multiple approval steps in the same revision.
  const already=await one(c,"SELECT COUNT(*) n FROM " +tablesForRecord.events+ " WHERE record_id=? AND version>(SELECT COALESCE(MAX(version),0) FROM " +tablesForRecord.events+ " WHERE record_id=? AND action='SUBMIT') AND actor_id=? AND action='APPROVE'",r.id,r.id,actor);
  if(already?.n)fail(403,'You already approved a previous step of this revision.');
  next=p.action==='APPROVE'?step.next:isSplitClaim(r.kind)||p.action==='RETURN'?'RETURNED':'REJECTED';
 }
 const t=now();const result=await run(c,'UPDATE '+tablesForRecord.records+' SET stage=?,stage_since=?,version=version+1,last_actor_id=?,last_actor_role=?,last_action=?,last_note=?,updated_at=? WHERE id=? AND version=?',next,t,actor,role,p.action,p.note,t,r.id,p.expectedVersion);
 if(result.meta.changes<1)fail(409,'Record changed. Reload first.');return {id:r.id,stage:next};
}));
payrollRoutes.post(base+'/records/:recordId/payments',handle(async c=>{
 const o=await out(c),r=await readRecord(c,o,c.req.param('recordId')||'');
 action(c,'payroll.payment.record',r.kind==='EMPLOYEE'?'CSP':'STATE_OFFICE');
 if(r.kind!=='EMPLOYEE'&&r.stage!=='APPROVED')fail(409,'Provider reimbursement requires final approval.');
 // Employees' actual wage payments are recorded independently of IOCL certification.
 const p=z.object({amountPaise:money.positive(),paymentDate:dateSchema,reference:notesSchema,evidenceDocumentId:z.string().min(1)}).parse(await c.req.json());
 if(p.paymentDate>istToday()||p.paymentDate<monthBounds(r.month).start)fail(400,'Invalid payment date.');
 if(!await one(c,'SELECT id FROM documents WHERE id=? AND outlet_id=?',p.evidenceDocumentId,o.id))fail(403,'Payment evidence must belong to this outlet.');
 const key=id();await run(c,'INSERT INTO '+tables(r.kind).payments+'(id,record_id,amount_paise,payment_date,reference,evidence_document_id,recorded_by,recorded_at) VALUES (?,?,?,?,?,?,?,?)',key,r.id,p.amountPaise,p.paymentDate,p.reference,p.evidenceDocumentId,c.var.user.user.id,now());
 return {id:key};
}));

import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../../db';
import { PERMISSIONS, PermissionCode } from '../../shared/constants';
import { forecourtDateSchema, forecourtLayoutSchema, forecourtContactSchema, forecourtBuildSchema } from '../../shared/forecourt';
import { canvasSaveSchema, canvasKey, canvasHasOverlap, bulkDutySchema } from '../../shared/forecourtCanvas';
import { requireAuth, AppContext, EnvBindings } from '../middleware/auth';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';

export const forecourtRoutes = new Hono<{Bindings:EnvBindings}>();
const base='/outlets/:outletId/forecourt';
forecourtRoutes.use(base+'/*',requireAuth as any);
class ForecourtError extends Error { constructor(public status:400|403|404|409|503, message:string){super(message);} }
const fail=(status:400|403|404|409|503,message:string):never=>{throw new ForecourtError(status,message);};
const has=(c:AppContext,permission:PermissionCode)=>c.var.user.roles.includes('ADMIN')||c.var.user.permissions.includes(permission);
const need=(c:AppContext,...permissions:PermissionCode[])=>{if(!permissions.every(p=>has(c,p)))fail(403,'Missing required permission.');};
const stmt=(c:AppContext,sql:string,...values:any[])=>c.env.DB.prepare(sql).bind(...values);
const one=<T=any>(c:AppContext,sql:string,...values:any[])=>stmt(c,sql,...values).first<T>();
const rows=async<T=any>(c:AppContext,sql:string,...values:any[])=>(await stmt(c,sql,...values).all<T>()).results;
const send=(fn:(c:AppContext)=>Promise<unknown>)=>async(c:AppContext)=>{
  c.header('Cache-Control','private, no-store');
  try{return c.json({success:true,data:await fn(c),error:null});}
  catch(e:any){
    if(e instanceof ForecourtError)return c.json({success:false,data:null,error:{code:'FORECOURT_ERROR',message:e.message}},e.status);
    if(e instanceof z.ZodError)return c.json({success:false,data:null,error:{code:'VALIDATION_ERROR',message:e.issues[0]?.message||'Invalid input'}},400);
    // Do not log SQL/bind values; these may include staff contact information.
    if(/unique constraint|not null constraint|constraint failed/i.test(String(e?.message)))return c.json({success:false,data:null,error:{code:'FORECOURT_CONFLICT',message:'Configuration changed or conflicts with existing records. Refresh and verify before retrying.'}},409);
    return c.json({success:false,data:null,error:{code:'FORECOURT_FAILURE',message:'Unable to confirm the operation. Refresh and verify saved records before retrying.'}},503);
  }
};
const scope=async(c:AppContext)=>{
  need(c,PERMISSIONS.TANKS_READ,PERMISSIONS.DISPENSERS_READ,PERMISSIONS.NOZZLES_READ);
  const outlet=c.req.param('outletId');
  if(!outlet||!await ScopeService.canAccessOutlet(c.var.user,outlet,new OutletRepository(getDb(c.env.DB))))fail(403,'Outlet access denied.');
  return outlet!;
};
const operationalOutlet=async(c:AppContext,outlet:string)=>{
  const row=await one(c,'SELECT status,is_archived FROM retail_outlets WHERE id=?',outlet);
  if(!row||row.status!=='ACTIVE'||row.is_archived)fail(409,'Only active, non-archived outlets may be edited.');
};
const available=async(c:AppContext,table:string)=>Boolean(await one(c,'SELECT name FROM sqlite_master WHERE type=\'table\' AND name=?',table));
const requireTable=async(c:AppContext,table:string)=>{if(!await available(c,table))fail(503,'Forecourt metadata migration is not active. Existing data remains unchanged.');};
const actor=(c:AppContext)=>c.var.user.user.id;
const audit=(c:AppContext,action:string,entityType:string,entityId:string,details:object,at:string,conditional=false)=>stmt(c,
  'INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at) SELECT ?,?,?,?,?,?,?'+(conditional?' WHERE changes()=1':''),
  crypto.randomUUID(),actor(c),action,entityType,entityId,JSON.stringify(details),at);
const dateShift=(c:AppContext)=>z.object({date:forecourtDateSchema,shiftTemplateId:z.string().min(1).max(160)})
  .parse({date:c.req.query('date'),shiftTemplateId:c.req.query('shiftTemplateId')});

forecourtRoutes.get(base+'/layout',send(async c=>{
  const outlet=await scope(c);
  if(!await available(c,'forecourt_layouts'))return {order:[],columns:2,version:0,editable:false};
  const r=await one(c,'SELECT * FROM forecourt_layouts WHERE outlet_id=?',outlet);
  return r?{order:JSON.parse(r.dispenser_order_json),columns:r.columns_count,version:r.version,editable:true}:{order:[],columns:2,version:0,editable:true};
}));
forecourtRoutes.put(base+'/layout',send(async c=>{
  const outlet=await scope(c); need(c,PERMISSIONS.DISPENSERS_WRITE); await operationalOutlet(c,outlet); await requireTable(c,'forecourt_layouts');
  const p=forecourtLayoutSchema.parse(await c.req.json());
  const actual=await rows<{id:string}>(c,'SELECT id FROM dispensers WHERE outlet_id=?',outlet);
  if(p.order.length!==actual.length||p.order.some(id=>!actual.some(d=>d.id===id)))fail(409,'Dispenser list changed. Reload before saving layout.');
  const at=new Date().toISOString();
  const result=await c.env.DB.batch([
    stmt(c,`INSERT INTO forecourt_layouts(outlet_id,dispenser_order_json,columns_count,version,updated_by,updated_at)
      SELECT ?,?,?,1,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM forecourt_layouts WHERE outlet_id=? AND version=?)
      ON CONFLICT(outlet_id) DO UPDATE SET dispenser_order_json=excluded.dispenser_order_json,columns_count=excluded.columns_count,
      version=forecourt_layouts.version+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at WHERE forecourt_layouts.version=? RETURNING outlet_id`,
      outlet,JSON.stringify(p.order),p.columns,actor(c),at,p.version,outlet,p.version,p.version),
    audit(c,'FORECOURT_LAYOUT_SAVE','RETAIL_OUTLET',outlet,{columns:p.columns,dispenserCount:p.order.length},at,true)
  ]);
  if(result[0].results?.length!==1)fail(409,'Layout changed concurrently. Reload.');
  return {order:p.order,columns:p.columns,version:p.version+1,editable:true};
}));
// Free-position canvas is independent from the existing grid ordering and fuel mappings.
forecourtRoutes.get(base+'/canvas',send(async c=>{
  const outlet=await scope(c);
  if(!await available(c,'forecourt_canvas_layouts'))return {nodes:[],version:0,editable:false};
  const r=await one(c,'SELECT nodes_json,version FROM forecourt_canvas_layouts WHERE outlet_id=?',outlet);
  return {nodes:r?JSON.parse(r.nodes_json):[],version:r?.version??0,editable:has(c,PERMISSIONS.DISPENSERS_WRITE)};
}));
forecourtRoutes.put(base+'/canvas',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.DISPENSERS_WRITE);await operationalOutlet(c,outlet);await requireTable(c,'forecourt_canvas_layouts');
  const p=canvasSaveSchema.parse(await c.req.json());
  const actual=await rows<{kind:'tank'|'du';id:string}>(c,"SELECT 'tank' kind,id FROM tanks WHERE outlet_id=? UNION ALL SELECT 'du' kind,id FROM dispensers WHERE outlet_id=?",outlet,outlet);
  const keys=new Set(actual.map(canvasKey));
  if(p.nodes.length!==keys.size||p.nodes.some(n=>!keys.has(canvasKey(n))))fail(409,'Equipment changed. Reload the canvas before saving.');
  if(canvasHasOverlap(p.nodes))fail(400,'Canvas equipment overlaps. Move the equipment apart before saving.');
  const at=new Date().toISOString(),json=JSON.stringify(p.nodes);
  // One JSON value avoids large D1 bind arrays; the same statement fences equipment and version.
  const result=await c.env.DB.batch([
    stmt(c,`INSERT INTO forecourt_canvas_layouts(outlet_id,nodes_json,version,updated_by,updated_at)
      SELECT ?,?,1,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM forecourt_canvas_layouts WHERE outlet_id=? AND version=?))
      AND EXISTS(SELECT 1 FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0)
      AND (SELECT COUNT(*) FROM tanks WHERE outlet_id=?)+(SELECT COUNT(*) FROM dispensers WHERE outlet_id=?)=?
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE
        (json_extract(j.value,'$.kind')='tank' AND NOT EXISTS(SELECT 1 FROM tanks WHERE outlet_id=? AND id=json_extract(j.value,'$.id')))
        OR (json_extract(j.value,'$.kind')='du' AND NOT EXISTS(SELECT 1 FROM dispensers WHERE outlet_id=? AND id=json_extract(j.value,'$.id'))))
      ON CONFLICT(outlet_id) DO UPDATE SET nodes_json=excluded.nodes_json,version=forecourt_canvas_layouts.version+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at
      WHERE forecourt_canvas_layouts.version=? RETURNING outlet_id`,
      outlet,json,actor(c),at,p.version,outlet,p.version,outlet,outlet,outlet,p.nodes.length,json,outlet,outlet,p.version),
    audit(c,'FORECOURT_CANVAS_SAVE','RETAIL_OUTLET',outlet,{equipmentCount:p.nodes.length},at,true)
  ]);
  if(result[0].results?.length!==1)fail(409,'Canvas or equipment changed concurrently. Refresh before saving.');
  return {nodes:p.nodes,version:p.version+1,editable:true};
}));

// Atomic same-person multi-nozzle assignment. Does not replace any existing
// assignments, does not open a shift and does not write operational readings.
forecourtRoutes.post(base+'/bulk-duty',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.HR_ATTENDANCE_READ,PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE);
  await operationalOutlet(c,outlet);await requireTable(c,'forecourt_bulk_duty_requests');
  const p=bulkDutySchema.parse(await c.req.json());
  p.nozzleIds.sort();const json=JSON.stringify(p);
  const getReplay=()=>one(c,'SELECT payload_json,assignment_ids_json FROM forecourt_bulk_duty_requests WHERE outlet_id=? AND request_id=?',outlet,p.requestId);
  const replayResult=(r:any)=>{if(r.payload_json!==json)fail(409,'Request key already used for another selection.');return {assignmentIds:JSON.parse(r.assignment_ids_json),replayed:true};};
  const replay=await getReplay();if(replay)return replayResult(replay);
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  const roster=await one(c,`SELECT r.staff_id FROM hr_roster_assignments r JOIN hr_staff s ON s.id=r.staff_id AND s.outlet_id=r.outlet_id AND s.employment_status='ACTIVE'
    JOIN global_shift_templates g ON g.id=r.shift_template_id AND g.status='ACTIVE'
    WHERE r.id=? AND r.outlet_id=? AND r.roster_date=? AND r.shift_template_id=? AND r.status='SCHEDULED'`,p.rosterAssignmentId,outlet,p.date,p.shiftTemplateId);
  if(!roster)fail(409,'Select an active employee scheduled for this outlet, date and shift.');
  const current=await one(c,'SELECT status FROM operational_shifts WHERE outlet_id=? AND business_date=? AND shift_template_id=?',outlet,p.date,p.shiftTemplateId);
  if((current&&current.status!=='OPEN')||(p.date<today&&current?.status!=='OPEN'))fail(409,'This shift is not available for duty changes.');
  const eligible=await rows<{id:string}>(c,`SELECT n.id FROM nozzles n JOIN dispensers d ON d.id=n.dispenser_id AND d.outlet_id=n.outlet_id AND d.status='ACTIVE' AND n.nozzle_number BETWEEN 1 AND d.nozzle_capacity
    JOIN tanks t ON t.id=n.tank_id AND t.outlet_id=n.outlet_id AND t.product_id=n.product_id AND t.status='ACTIVE'
    WHERE n.outlet_id=? AND n.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM hr_nozzle_assignments a WHERE a.nozzle_id=n.id AND a.assignment_date=? AND a.shift_template_id=? AND a.status!='CANCELLED')`,outlet,p.date,p.shiftTemplateId);
  const allowed=new Set(eligible.map(n=>n.id));if(p.nozzleIds.some(id=>!allowed.has(id)))fail(409,'One or more selected nozzles are occupied, inactive or invalid. Refresh and select free mapped nozzles.');
  const at=new Date().toISOString(),ids=p.nozzleIds.map(()=> 'nozz-'+crypto.randomUUID()),batch:D1PreparedStatement[]=[];
  for(let i=0;i<p.nozzleIds.length;i++){
    const n=p.nozzleIds[i],id=ids[i];
    // Fenced at insert time, not merely preflight. A NULL outlet aborts the entire D1 batch.
    batch.push(stmt(c,`INSERT INTO hr_nozzle_assignments(id,outlet_id,roster_assignment_id,staff_id,nozzle_id,assignment_date,shift_template_id,status,created_by,created_at,updated_at)
      VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0)
      AND EXISTS(SELECT 1 FROM hr_roster_assignments r JOIN hr_staff s ON s.id=r.staff_id AND s.outlet_id=r.outlet_id AND s.employment_status='ACTIVE' JOIN global_shift_templates g ON g.id=r.shift_template_id AND g.status='ACTIVE'
        WHERE r.id=? AND r.outlet_id=? AND r.staff_id=? AND r.roster_date=? AND r.shift_template_id=? AND r.status='SCHEDULED')
      AND EXISTS(SELECT 1 FROM nozzles n JOIN dispensers d ON d.id=n.dispenser_id AND d.outlet_id=n.outlet_id AND d.status='ACTIVE' AND n.nozzle_number BETWEEN 1 AND d.nozzle_capacity
        JOIN tanks t ON t.id=n.tank_id AND t.outlet_id=n.outlet_id AND t.product_id=n.product_id AND t.status='ACTIVE' WHERE n.id=? AND n.outlet_id=? AND n.status='ACTIVE')
      AND NOT EXISTS(SELECT 1 FROM operational_shifts WHERE outlet_id=? AND business_date=? AND shift_template_id=? AND status!='OPEN')
      AND (? >= ? OR EXISTS(SELECT 1 FROM operational_shifts WHERE outlet_id=? AND business_date=? AND shift_template_id=? AND status='OPEN'))
      THEN ? ELSE NULL END,?,?,?,?,?,'ASSIGNED',?,?,?)`,
      id,outlet,p.rosterAssignmentId,outlet,roster.staff_id,p.date,p.shiftTemplateId,n,outlet,outlet,p.date,p.shiftTemplateId,p.date,today,outlet,p.date,p.shiftTemplateId,outlet,p.rosterAssignmentId,roster.staff_id,n,p.date,p.shiftTemplateId,actor(c),at,at));
    batch.push(audit(c,'HR_NOZZLE_ASSIGNED','HR_NOZZLE_ASSIGNMENT',id,{source:'FORECOURT_BULK',rosterAssignmentId:p.rosterAssignmentId,staffId:roster.staff_id,nozzleId:n,assignmentDate:p.date,shiftTemplateId:p.shiftTemplateId},at));
  }
  batch.push(stmt(c,'INSERT INTO forecourt_bulk_duty_requests(outlet_id,request_id,payload_json,assignment_ids_json,created_by,created_at) VALUES(?,?,?,?,?,?)',outlet,p.requestId,json,JSON.stringify(ids),actor(c),at));
  try{await c.env.DB.batch(batch);}catch(e){const retry=await getReplay();if(retry)return replayResult(retry);throw e;}
  return {assignmentIds:ids,replayed:false};
}));

forecourtRoutes.get(base+'/duty',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.HR_ATTENDANCE_READ);
  const {date,shiftTemplateId}=dateShift(c);
  const assignments=await rows(c,`SELECT a.id,a.nozzle_id nozzleId,a.staff_id staffId,a.roster_assignment_id rosterAssignmentId,
    s.full_name staffName,s.employee_code employeeCode,COALESCE(g.name,d.name) designation,
    s.employment_status staffStatus,r.status rosterStatus,
    att.status attendanceStatus,att.check_in_at checkInAt,att.check_out_at checkOutAt
    FROM hr_nozzle_assignments a
    JOIN nozzles n ON n.id=a.nozzle_id AND n.outlet_id=a.outlet_id
    JOIN hr_staff s ON s.id=a.staff_id AND s.outlet_id=a.outlet_id
    JOIN hr_roster_assignments r ON r.id=a.roster_assignment_id AND r.outlet_id=a.outlet_id AND r.staff_id=a.staff_id
      AND r.roster_date=a.assignment_date AND r.shift_template_id=a.shift_template_id
    LEFT JOIN global_hr_designations g ON g.id=s.designation_id
    LEFT JOIN hr_designations d ON d.id=s.designation_id
    LEFT JOIN hr_attendance_records att ON att.id=(SELECT ar.id FROM hr_attendance_records ar
      WHERE ar.roster_assignment_id=r.id AND ar.outlet_id=a.outlet_id AND ar.staff_id=a.staff_id
      AND ar.attendance_date=a.assignment_date AND ar.shift_template_id=a.shift_template_id AND ar.status!='CANCELLED'
      ORDER BY ar.check_in_at DESC LIMIT 1)
    WHERE a.outlet_id=? AND a.assignment_date=? AND a.shift_template_id=? AND a.status='ASSIGNED'
    ORDER BY n.nozzle_number,a.created_at`,outlet,date,shiftTemplateId);
  const roster=has(c,PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE)?await rows(c,`SELECT r.id,s.id staffId,s.full_name staffName,s.employee_code employeeCode
    FROM hr_roster_assignments r JOIN hr_staff s ON s.id=r.staff_id AND s.outlet_id=r.outlet_id
    WHERE r.outlet_id=? AND r.roster_date=? AND r.shift_template_id=? AND r.status='SCHEDULED' AND s.employment_status='ACTIVE'
    ORDER BY s.full_name`,outlet,date,shiftTemplateId):[];
  return {assignments,roster};
}));
forecourtRoutes.get(base+'/staff/:staffId',send(async c=>{
  const outlet=await scope(c); need(c,PERMISSIONS.HR_ATTENDANCE_READ);
  // Managers with explicit assignment authority may read contact details for personnel assigned to that outlet.
  if(!has(c,PERMISSIONS.HR_READ)&&!has(c,PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE))fail(403,'Personnel details require HR or nozzle assignment authority.');
  const {date,shiftTemplateId}=dateShift(c);
  const staffId=c.req.param('staffId')!;
  const staff=await one(c,`SELECT s.id,s.full_name fullName,s.employee_code employeeCode,COALESCE(g.name,d.name) designation,
    s.joining_date joiningDate,s.employment_status employmentStatus,s.emergency_contact_name emergencyContactName,
    s.emergency_contact_phone emergencyContactPhone,s.photo_document_id photoDocumentId FROM hr_staff s
    LEFT JOIN global_hr_designations g ON g.id=s.designation_id LEFT JOIN hr_designations d ON d.id=s.designation_id
    WHERE s.outlet_id=? AND s.id=? AND EXISTS(SELECT 1 FROM hr_nozzle_assignments a
      JOIN hr_roster_assignments r ON r.id=a.roster_assignment_id AND r.outlet_id=a.outlet_id AND r.staff_id=a.staff_id
        AND r.roster_date=a.assignment_date AND r.shift_template_id=a.shift_template_id
      WHERE a.outlet_id=s.outlet_id AND a.staff_id=s.id AND a.assignment_date=? AND a.shift_template_id=? AND a.status='ASSIGNED')`,
      outlet,staffId,date,shiftTemplateId);
  if(!staff)fail(404,'Assigned personnel profile not found.');
  const enabled=await available(c,'forecourt_staff_contacts');
  const extra=enabled?await one(c,'SELECT mobile,emergency_relationship emergencyRelationship FROM forecourt_staff_contacts WHERE staff_id=? AND outlet_id=?',staffId,outlet):null;
  return {...staff,photoDocumentId:has(c,PERMISSIONS.DOCUMENTS_READ)?staff.photoDocumentId:null,
    mobile:extra?.mobile??null,emergencyRelationship:extra?.emergencyRelationship??null,
    contactEditingAvailable:enabled&&has(c,PERMISSIONS.HR_STAFF_WRITE)};
}));
forecourtRoutes.put(base+'/staff/:staffId/contact',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.HR_STAFF_WRITE);await operationalOutlet(c,outlet);await requireTable(c,'forecourt_staff_contacts');
  const staffId=c.req.param('staffId')!;
  if(!await one(c,'SELECT id FROM hr_staff WHERE id=? AND outlet_id=?',staffId,outlet))fail(404,'Staff member not found.');
  const p=forecourtContactSchema.parse(await c.req.json());
  const at=new Date().toISOString();
  const result=await c.env.DB.batch([
    stmt(c,`INSERT INTO forecourt_staff_contacts(staff_id,outlet_id,mobile,emergency_relationship,updated_by,updated_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(staff_id) DO UPDATE SET mobile=excluded.mobile,emergency_relationship=excluded.emergency_relationship,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at WHERE forecourt_staff_contacts.outlet_id=excluded.outlet_id RETURNING staff_id`,
      staffId,outlet,p.mobile||null,p.emergencyRelationship||null,actor(c),at),
    audit(c,'FORECOURT_STAFF_CONTACT_UPDATE','HR_STAFF',staffId,{contactUpdated:true},at,true)
  ]);
  if(result[0].results?.length!==1)fail(409,'Contact record changed; refresh.');
  return {mobile:p.mobile||null,emergencyRelationship:p.emergencyRelationship||null};
}));
forecourtRoutes.get(base+'/operations',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.SHIFTS_READ);
  const {date,shiftTemplateId}=dateShift(c);
  const shift=await one(c,'SELECT id,status FROM operational_shifts WHERE outlet_id=? AND business_date=? AND shift_template_id=?',outlet,date,shiftTemplateId);
  const meter=has(c,PERMISSIONS.METER_READINGS_READ), stock=has(c,PERMISSIONS.TANK_STOCK_READ);
  return {shiftStatus:shift?.status??null,
    readings:meter?(shift?await rows(c,`SELECT m.nozzle_id nozzleId,m.opening_totalizer_milliunits opening,m.closing_totalizer_milliunits closing,
      m.testing_quantity_milliunits testing,m.net_sales_quantity_milliunits net,m.updated_at updatedAt,
      sn.product_code productCode,sn.tank_number tankNumber
      FROM nozzle_meter_readings m JOIN operational_shift_nozzles sn ON sn.operational_shift_id=m.operational_shift_id AND sn.nozzle_id=m.nozzle_id
      WHERE m.outlet_id=? AND m.operational_shift_id=?`,outlet,shift.id):[]):null,
    unavailable:meter?(shift?await rows(c,'SELECT nozzle_id nozzleId,reason FROM nozzle_unavailability_records WHERE operational_shift_id=?',shift.id):[]):null,
    stock:stock?(shift?await rows(c,`SELECT r.tank_id tankId,r.net_product_volume_milliunits volume,r.recorded_at recordedAt,r.reading_type readingType,r.product_id productId
      FROM tank_stock_readings r WHERE r.outlet_id=? AND r.operational_shift_id=? ORDER BY r.recorded_at DESC,r.id DESC`,outlet,shift.id):[]):null};
}));
// New DU + all its slots or missing slots of an existing DU only. One atomic D1 batch;
// no existing master is updated or deleted and the original shift snapshots are untouched.
forecourtRoutes.post(base+'/build',send(async c=>{
  const outlet=await scope(c);need(c,PERMISSIONS.NOZZLES_WRITE);await operationalOutlet(c,outlet);await requireTable(c,'forecourt_build_requests');
  const p=forecourtBuildSchema.parse(await c.req.json());
  if(p.dispenser)need(c,PERMISSIONS.DISPENSERS_WRITE);
  const payload=JSON.stringify(p);
  const replay=await one(c,'SELECT payload_json,dispenser_id FROM forecourt_build_requests WHERE outlet_id=? AND request_id=?',outlet,p.requestId);
  if(replay){if(replay.payload_json!==payload)fail(409,'Request key already used for a different configuration.');return {dispenserId:replay.dispenser_id,replayed:true};}
  if(await one(c,"SELECT id FROM operational_shifts WHERE outlet_id=? AND status IN ('OPEN','CLOSING')",outlet))fail(409,'Close the active operational shift before building infrastructure.');
  const targetId=p.existingDispenserId||'disp-'+crypto.randomUUID();
  const at=new Date().toISOString();
  const batch:D1PreparedStatement[]=[];
  const noActiveShift="NOT EXISTS(SELECT 1 FROM operational_shifts WHERE outlet_id=? AND status IN ('OPEN','CLOSING')) AND EXISTS(SELECT 1 FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0)";
  if(p.dispenser){
    const d=p.dispenser;
    batch.push(stmt(c,`INSERT INTO dispensers(id,outlet_id,dispenser_number,name,manufacturer,model,serial_number,nozzle_capacity,status,commissioned_at,created_at,updated_at,created_by)
      VALUES(?,CASE WHEN ${noActiveShift} THEN ? ELSE NULL END,?,?,?,?,?,?, 'ACTIVE',?,?,?,?)`,
      targetId,outlet,outlet,outlet,d.dispenserNumber,d.name,d.manufacturer||null,d.model||null,d.serialNumber||null,d.nozzleCapacity,d.commissionedAt||null,at,at,actor(c)));
    batch.push(audit(c,'DISPENSER_CREATE','DISPENSER',targetId,{source:'FORECOURT_BUILDER',outletId:outlet,dispenserNumber:d.dispenserNumber,nozzleCapacity:d.nozzleCapacity},at));
  }else{
    const d=await one(c,'SELECT * FROM dispensers WHERE id=? AND outlet_id=?',targetId,outlet);
    if(!d||d.status!=='ACTIVE'||p.slots.some(s=>s.number>d.nozzle_capacity))fail(409,'Existing dispenser is not active or nozzle position exceeds capacity.');
  }
  for(const slot of p.slots){
    // Resolve product from the selected active same-outlet tank, not a client-supplied fuel grade.
    const tank=await one(c,`SELECT t.product_id FROM tanks t JOIN products p ON p.id=t.product_id AND p.status='ACTIVE'
      JOIN outlet_products op ON op.product_id=t.product_id AND op.outlet_id=t.outlet_id AND op.status='ACTIVE'
      WHERE t.outlet_id=? AND t.id=? AND t.status='ACTIVE' AND p.unit='LITRE'`,outlet,slot.tankId);
    if(!tank)fail(400,'A selected tank is not an active liquid-fuel tank at this outlet.');
    const nozzleId='noz-'+crypto.randomUUID();
    // NOT NULL guard makes any stale dependency or active shift roll back the whole batch.
    batch.push(stmt(c,`INSERT INTO nozzles(id,outlet_id,dispenser_id,nozzle_number,product_id,tank_id,status,created_at,updated_at,created_by)
      VALUES(?,CASE WHEN ${noActiveShift} THEN ? ELSE NULL END,
      (SELECT id FROM dispensers WHERE id=? AND outlet_id=? AND status='ACTIVE' AND nozzle_capacity>=?),?,
      (SELECT t.product_id FROM tanks t JOIN products p ON p.id=t.product_id AND p.status='ACTIVE' AND p.unit='LITRE'
        JOIN outlet_products op ON op.product_id=t.product_id AND op.outlet_id=t.outlet_id AND op.status='ACTIVE'
        WHERE t.id=? AND t.outlet_id=? AND t.status='ACTIVE' AND t.product_id=?),?,'ACTIVE',?,?,?)`,
      nozzleId,outlet,outlet,outlet,targetId,outlet,slot.number,slot.number,slot.tankId,outlet,tank.product_id,slot.tankId,at,at,actor(c)));
    batch.push(audit(c,'NOZZLE_CREATE','NOZZLE',nozzleId,{source:'FORECOURT_BUILDER',outletId:outlet,dispenserId:targetId,nozzleNumber:slot.number,tankId:slot.tankId,productId:tank.product_id},at));
  }
  batch.push(stmt(c,'INSERT INTO forecourt_build_requests(outlet_id,request_id,payload_json,dispenser_id,created_by,created_at) VALUES(?,?,?,?,?,?)',outlet,p.requestId,payload,targetId,actor(c),at));
  await c.env.DB.batch(batch);
  return {dispenserId:targetId,replayed:false};
}));

import type { AppContext } from '../middleware/auth';
import { dutyRangeSchema,dutyDates } from '../../shared/dutyRange';
import { PERMISSIONS } from '../../shared/constants';
import { HrError } from './hrService';

export async function createDutyRange(c:AppContext,outletId:string,raw:unknown) {
  const p=dutyRangeSchema.parse(raw);
  const actor=c.var.user.user.id;
  if(p.nozzleIds.length&&!c.var.user.roles.includes('ADMIN')&&!c.var.user.permissions.includes(PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE))throw new HrError('FORBIDDEN','Nozzle assignment permission is required.',403);
  let days:string[];
  try{days=dutyDates(p.fromDate,p.toDate,p.excludedWeekdays,p.excludedDates);}catch(e){throw new HrError('VALIDATION_ERROR',(e as Error).message,400);}
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  if(days.some(d=>d<today))throw new HrError('HISTORICAL_DUTY_PROTECTED','Select today or future dates only. Historical records are protected.',409);
  const db=c.env.DB;
  const stmt=(sql:string,...args:any[])=>db.prepare(sql).bind(...args);
  const one=(sql:string,...args:any[])=>stmt(sql,...args).first<any>();
  if(!await one("SELECT id FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0",outletId))throw new HrError('OUTLET_INACTIVE','Outlet must be active.',409);
  if(!await one("SELECT id FROM hr_staff WHERE id=? AND outlet_id=? AND employment_status='ACTIVE'",p.staffId,outletId))throw new HrError('HR_STAFF_NOT_ACTIVE','Select active staff at this outlet.',409);
  if(!await one("SELECT id FROM global_shift_templates WHERE id=? AND status='ACTIVE' UNION SELECT id FROM shift_templates WHERE id=? AND outlet_id=? AND status='ACTIVE'",p.shiftTemplateId,p.shiftTemplateId,outletId))throw new HrError('HR_SHIFT_TEMPLATE_NOT_ACTIVE','Select an active shift.',409);
  const validNozzles=await stmt("SELECT n.id,d.dispenser_number,n.nozzle_number FROM nozzles n JOIN dispensers d ON d.id=n.dispenser_id AND d.outlet_id=n.outlet_id WHERE n.outlet_id=? AND n.status='ACTIVE' AND d.status='ACTIVE' AND n.id IN (SELECT value FROM json_each(?))",outletId,JSON.stringify(p.nozzleIds)).all<{id:string;dispenser_number:number;nozzle_number:number}>();
  if(validNozzles.results.length!==p.nozzleIds.length)throw new HrError('HR_NOZZLE_NOT_ACTIVE','Select active nozzles at this outlet.',409);
  const nozzleLabels=validNozzles.results.map(n=>'DU '+n.dispenser_number+' / N'+n.nozzle_number).join(', ');
  const notes=['Duty: '+p.dutyType,'Location: '+(p.nozzleIds.length?nozzleLabels:p.dutyLocation),'Planned period: '+p.fromDate+' to '+p.toDate,p.notes?.trim()].filter(Boolean).join('\n');
  const now=new Date().toISOString(), batch:D1PreparedStatement[]=[],ids:string[]=[];
  // Preflight uses range queries, avoiding a D1 network call per day.
  const dayJson=JSON.stringify(days);
  const rosterConflict=await one("SELECT roster_date FROM hr_roster_assignments WHERE staff_id=? AND roster_date IN (SELECT value FROM json_each(?)) LIMIT 1",p.staffId,dayJson);
  if(rosterConflict)throw new HrError('HR_ROSTER_EXISTS','Existing roster on '+rosterConflict.roster_date+'. Exclude or review that day.',409);
  const leave=await one("SELECT j.value AS day FROM hr_leave_requests l JOIN json_each(?) j ON j.value BETWEEN l.from_date AND l.to_date WHERE l.staff_id=? AND l.status='APPROVED' LIMIT 1",dayJson,p.staffId);
  if(leave)throw new HrError('HR_LEAVE_CONFLICT','Approved leave on '+leave.day+'. Exclude this date.',409);
  const closed=await one("SELECT business_date FROM operational_shifts WHERE outlet_id=? AND business_date IN (SELECT value FROM json_each(?)) AND shift_template_id=? AND status!='OPEN' LIMIT 1",outletId,dayJson,p.shiftTemplateId);
  if(closed)throw new HrError('SHIFT_LOCKED','Shift is closed or locked on '+closed.business_date+'.',409);
  const conflict=await one("SELECT assignment_date FROM hr_nozzle_assignments WHERE assignment_date IN (SELECT value FROM json_each(?)) AND shift_template_id=? AND status!='CANCELLED' AND nozzle_id IN (SELECT value FROM json_each(?)) LIMIT 1",dayJson,p.shiftTemplateId,JSON.stringify(p.nozzleIds));
  if(conflict)throw new HrError('HR_NOZZLE_ALREADY_ASSIGNED','Nozzle conflict on '+conflict.assignment_date+'. Review the existing duty.',409);
  for(const day of days){
    const id='roster-'+crypto.randomUUID();ids.push(id);
    // A null NOT NULL outlet aborts the entire batch if a guard changes after preflight.
    batch.push(stmt("INSERT INTO hr_roster_assignments(id,outlet_id,staff_id,roster_date,shift_template_id,status,notes,created_by,created_at,updated_at) VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0) AND EXISTS(SELECT 1 FROM hr_staff WHERE id=? AND outlet_id=? AND employment_status='ACTIVE') AND (EXISTS(SELECT 1 FROM global_shift_templates WHERE id=? AND status='ACTIVE') OR EXISTS(SELECT 1 FROM shift_templates WHERE id=? AND outlet_id=? AND status='ACTIVE')) AND NOT EXISTS(SELECT 1 FROM hr_roster_assignments WHERE staff_id=? AND roster_date=?) AND NOT EXISTS(SELECT 1 FROM hr_leave_requests WHERE staff_id=? AND status='APPROVED' AND from_date<=? AND to_date>=?) AND NOT EXISTS(SELECT 1 FROM operational_shifts WHERE outlet_id=? AND business_date=? AND shift_template_id=? AND status!='OPEN') THEN ? ELSE NULL END,?,?,?,'SCHEDULED',?,?,?,?)",id,outletId,p.staffId,outletId,p.shiftTemplateId,p.shiftTemplateId,outletId,p.staffId,day,p.staffId,day,day,outletId,day,p.shiftTemplateId,outletId,p.staffId,day,p.shiftTemplateId,notes,actor,now,now));
    if(p.nozzleIds.length){
      const entries=p.nozzleIds.map(n=>({id:'nozz-'+crypto.randomUUID(),nozzleId:n,auditId:'aud-'+crypto.randomUUID()}));
      batch.push(stmt("INSERT INTO hr_nozzle_assignments(id,outlet_id,roster_assignment_id,staff_id,nozzle_id,assignment_date,shift_template_id,status,notes,created_by,created_at,updated_at) SELECT json_extract(j.value,'$.id'),CASE WHEN EXISTS(SELECT 1 FROM nozzles n JOIN dispensers d ON d.id=n.dispenser_id AND d.outlet_id=n.outlet_id WHERE n.id=json_extract(j.value,'$.nozzleId') AND n.outlet_id=? AND n.status='ACTIVE' AND d.status='ACTIVE') THEN ? ELSE NULL END,?,?,json_extract(j.value,'$.nozzleId'),?,?,'ASSIGNED',?,?,?,? FROM json_each(?) j",outletId,outletId,id,p.staffId,day,p.shiftTemplateId,notes,actor,now,now,JSON.stringify(entries)));
      batch.push(stmt("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at) SELECT json_extract(j.value,'$.auditId'),?,'HR_NOZZLE_ASSIGNED','HR_NOZZLE_ASSIGNMENT',json_extract(j.value,'$.id'),json_object('source','DUTY_RANGE','rosterAssignmentId',?,'staffId',?,'nozzleId',json_extract(j.value,'$.nozzleId'),'assignmentDate',?,'shiftTemplateId',?),? FROM json_each(?) j",actor,id,p.staffId,day,p.shiftTemplateId,now,JSON.stringify(entries)));
    }
    batch.push(stmt("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at) VALUES(?,?,'HR_ROSTER_CREATE','HR_ROSTER_ASSIGNMENT',?,?,?)",'aud-'+crypto.randomUUID(),actor,id,JSON.stringify({source:'DUTY_RANGE',staffId:p.staffId,rosterDate:day,shiftTemplateId:p.shiftTemplateId,dutyType:p.dutyType,dutyLocation:p.dutyLocation,nozzleIds:p.nozzleIds,fromDate:p.fromDate,toDate:p.toDate}),now));
  }
  try{await db.batch(batch);}catch{throw new HrError('DUTY_RANGE_CONFLICT','Duty range was not saved. A record changed or a conflict exists. Refresh and review.',409);}
  return {id:ids[0],rosterIds:ids,createdDays:days.length,nozzleAssignments:days.length*p.nozzleIds.length};
}

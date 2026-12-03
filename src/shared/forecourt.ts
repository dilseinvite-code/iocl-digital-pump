import { z } from 'zod';
import { DispenserSchema } from './validators';

export const forecourtDateSchema = z.string().refine(s => /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s, 'Invalid business date');
const id = z.string().trim().min(1).max(160);
export const forecourtLayoutSchema = z.object({
  order: z.array(id).max(500).refine(a => new Set(a).size === a.length, 'Duplicate dispenser'),
  columns: z.number().int().min(1).max(4),
  version: z.number().int().min(0),
}).strict();
export const forecourtContactSchema = z.object({
  mobile: z.string().trim().max(25).refine(v => !v || /^\+?[0-9 ()-]{7,25}$/.test(v) && v.replace(/\D/g,'').length >= 7 && v.replace(/\D/g,'').length <= 15, 'Invalid phone number').nullable(),
  emergencyRelationship: z.string().trim().max(80).nullable(),
}).strict();
const slotsSchema = z.array(z.object({number:z.number().int().min(1).max(6), tankId:id}).strict()).min(1).max(6)
  .refine(a => new Set(a.map(v=>v.number)).size===a.length, 'Duplicate nozzle position');
export const forecourtBuildSchema = z.object({
  requestId: z.string().uuid(),
  existingDispenserId: id.optional(),
  dispenser: DispenserSchema.optional(),
  slots: slotsSchema,
  confirmed: z.literal(true),
}).strict().refine(v=>Boolean(v.existingDispenserId)!==Boolean(v.dispenser),'Choose one target dispenser')
  .refine(v=>!v.dispenser || (v.dispenser.status==='ACTIVE' && v.slots.length===v.dispenser.nozzleCapacity &&
    v.slots.every(s=>s.number<=v.dispenser!.nozzleCapacity)), 'Map every position on a new active dispenser');

export interface ForecourtLayout { order: string[]; columns: number; version: number; }
export interface ForecourtAssignment {
  id:string; nozzleId:string; staffId:string; rosterAssignmentId:string; staffName:string;
  employeeCode:string; designation:string|null; attendanceStatus:string|null; checkInAt:string|null; checkOutAt:string|null;
  staffStatus:string; rosterStatus:string;
}
export interface ForecourtRoster { id:string; staffId:string; staffName:string; employeeCode:string; }
export interface ForecourtDuty { assignments:ForecourtAssignment[]; roster:ForecourtRoster[]; }
export interface ForecourtStaffProfile {
  id:string; fullName:string; employeeCode:string; designation:string|null; joiningDate:string;
  employmentStatus:string; emergencyContactName:string; emergencyContactPhone:string;
  mobile:string|null; emergencyRelationship:string|null; photoDocumentId:string|null; contactEditingAvailable:boolean;
}
export interface ForecourtOperations {
  readings:{nozzleId:string; opening:number; closing:number; testing:number; net:number; updatedAt:string; productCode:string; tankNumber:number}[] | null;
  unavailable:{nozzleId:string;reason:string}[] | null;
  stock:{tankId:string; volume:number; recordedAt:string; readingType:string; productId:string}[] | null;
  shiftStatus:string|null;
}
export function orderedDispensers<T extends {id:string;dispenserNumber:number}>(items:T[], order:string[]):T[] {
  const map=new Map(order.map((v,i)=>[v,i]));
  return [...items].sort((a,b)=>(map.get(a.id)??Infinity)-(map.get(b.id)??Infinity)||a.dispenserNumber-b.dispenserNumber);
}
export function assignmentCounts(assignments:ForecourtAssignment[]){
  const active=assignments.filter(a=>a.rosterStatus==='SCHEDULED'&&a.staffStatus==='ACTIVE');
  return {staff:new Set(active.map(a=>a.staffId)).size,nozzles:new Set(active.map(a=>a.nozzleId)).size};
}

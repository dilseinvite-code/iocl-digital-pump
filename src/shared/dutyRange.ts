import { z } from 'zod';
import { CreateHrRosterAssignmentSchema } from './validators';

export const dutyTypes = ['Fuel Dispensing','Air Pump / Air Tower','Housekeeping & Cleaning','Security / Marshal','Cash Counter','Supervision','Office & Accounts','Other Duties'] as const;
export type DutyType = typeof dutyTypes[number];

const designationDuty: Readonly<Record<string,DutyType>> = {
  CUSTOMER_ATTENDANT: 'Fuel Dispensing',
  FUEL_ATTENDANT: 'Fuel Dispensing',
  NOZZLE_OPERATOR: 'Fuel Dispensing',
  AIR_TOWER_CUSTOMER_ATTENDANT: 'Air Pump / Air Tower',
  AIR_TOWER_ATTENDANT: 'Air Pump / Air Tower',
  AIR_PUMP_ATTENDANT: 'Air Pump / Air Tower',
  HOUSEKEEPING: 'Housekeeping & Cleaning',
  HOUSE_KEEPING: 'Housekeeping & Cleaning',
  CLEANING_STAFF: 'Housekeeping & Cleaning',
  CLEANER: 'Housekeeping & Cleaning',
  SECURITY_MARSHAL: 'Security / Marshal',
  SECURITY: 'Security / Marshal',
  SECURITY_GUARD: 'Security / Marshal',
  MARSHAL: 'Security / Marshal',
  CASHIER: 'Cash Counter',
  SHIFT_SUPERVISOR: 'Supervision',
  FORECOURT_SHIFT_SUPERVISOR: 'Supervision',
  COCO_MANAGER: 'Supervision',
  PUMP_MANAGER: 'Supervision',
  ACCOUNTANT: 'Office & Accounts',
  OFFICE_STAFF: 'Office & Accounts',
};
export function getSuggestedDuty(designation?:{designationCode?:string|null;designationName?:string|null}):DutyType {
  const normalize=(value?:string|null)=>(value||'').trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  for(const key of [normalize(designation?.designationCode),normalize(designation?.designationName)]){
    if(Object.prototype.hasOwnProperty.call(designationDuty,key))return designationDuty[key];
  }
  return 'Other Duties';
}

export const dutyRangeSchema=CreateHrRosterAssignmentSchema.omit({rosterDate:true}).extend({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dutyType: z.enum(dutyTypes),
  dutyLocation: z.string().trim().max(300).default(''),
  nozzleIds: z.array(z.string().trim().min(1)).max(12).default([]),
  excludedWeekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  excludedDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(31).default([])
}).strict().refine(p=>p.dutyType==='Fuel Dispensing'?p.nozzleIds.length>0:p.nozzleIds.length===0&&!!p.dutyLocation,{message:'Select fuel nozzles, or enter a non-fuel duty location.'}).refine(p=>new Set(p.nozzleIds).size===p.nozzleIds.length,{message:'Duplicate nozzle selection.'});

export function dutyDates(from:string,to:string,excludedWeekdays:number[]=[],excludedDates:string[]=[]):string[] {
  const parse=(s:string)=>{const n=Date.parse(s+'T00:00:00Z');if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==s)throw Error('Enter valid calendar dates.');return n;};
  const a=parse(from),b=parse(to);
  if(b<a||b-a>30*86400000)throw Error('Choose an inclusive range of 1–31 calendar days.');
  excludedDates.forEach(d=>{const v=parse(d);if(v<a||v>b)throw Error('Excluded dates must be within the selected range.');});
  const result:string[]=[];
  for(let t=a;t<=b;t+=86400000){const d=new Date(t),day=d.toISOString().slice(0,10);if(!excludedWeekdays.includes(d.getUTCDay())&&!excludedDates.includes(day))result.push(day);}
  if(!result.length)throw Error('No duty days remain after exclusions.');
  return result;
}

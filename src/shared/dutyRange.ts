import { z } from 'zod';
import { CreateHrRosterAssignmentSchema } from './validators';

export const dutyTypes = ['Fuel Dispensing','Air Pump / Air Tower','Housekeeping & Cleaning','Security / Marshal','Cash Counter','Supervision','Office & Accounts','Other Duties'] as const;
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

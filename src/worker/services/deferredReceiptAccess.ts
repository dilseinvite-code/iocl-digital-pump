import { sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { historicalReceiptStates,historicalReceiptWritable,historicalReceiptPendingIds } from './historicalReceiptAccess';
import type { OperationalShift } from '../../shared/types';

export type DeferredReceiptStatus = 'PENDING' | 'COMPLETED' | 'REVIEW_REQUIRED';

export async function deferredReceiptsAvailable(db: AppDatabase): Promise<boolean> {
  return (await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='deferred_shift_receipts'`)).length === 1;
}
export async function deferredReceiptStates(db: AppDatabase, ids: string[]) {
  const result = new Map<string, DeferredReceiptStatus>();
  if (!ids.length) return result;
  if(await deferredReceiptsAvailable(db)) {
  for (let i=0;i<ids.length;i+=80) {
    const rows=await db.all<{id:string;state:string}>(sql`SELECT operational_shift_id AS id, receipt_status AS state
      FROM deferred_shift_receipts WHERE operational_shift_id IN (${sql.join(ids.slice(i,i+80).map(id=>sql`${id}`),sql`,`)})`);
    for(const row of rows) result.set(row.id,row.state==='FINALIZING'?'REVIEW_REQUIRED':row.state as DeferredReceiptStatus);
  }
  }
  for(const [id,entry] of await historicalReceiptStates(db,ids))if(entry.status!=='COMPLETED'||!result.has(id))result.set(id,entry.status);
  return result;
}
/** Only an OPEN shift or an explicitly deferred CLOSED shift may accept receipt evidence.
 * This expression is also used in the actual conditional INSERT/UPDATE, not merely its preflight. */
export async function receiptWritable(db: AppDatabase, id: SQL, status: SQL, outlet: SQL): Promise<SQL> {
  const open=sql`${status}='OPEN'`;
  const normal=await deferredReceiptsAvailable(db)?sql`EXISTS (SELECT 1 FROM deferred_shift_receipts d WHERE d.operational_shift_id=${id} AND d.outlet_id=${outlet} AND d.receipt_status='PENDING')`:sql`0=1`;
  const historical=await historicalReceiptWritable(db,id,outlet);
  return sql`(${open} OR (${status}='CLOSED' AND (${normal} OR ${historical})))`;
}
export async function receiptEntryAllowed(db: AppDatabase, shift: Pick<OperationalShift,'id'|'outletId'|'status'> | null): Promise<boolean> {
  if (!shift) return false;
  if (shift.status==='OPEN') return true;
  if (shift.status!=='CLOSED') return false;
  return (await deferredReceiptStates(db,[shift.id])).get(shift.id)==='PENDING';
}

/** Late receipt evidence must describe physical events in the receiving business
 * shift, not the time the clerk enters the data. IST is the outlet timezone. */
export function physicalTimeInReceivingShift(businessDate:string, startTime:string, endTime:string, timestamp:string):boolean {
  const actual=Date.parse(timestamp);
  const start=Date.parse(businessDate+'T'+startTime.slice(0,5)+':00+05:30');
  let end=Date.parse(businessDate+'T'+endTime.slice(0,5)+':00+05:30');
  if(end<=start)end+=86400000;
  return Number.isFinite(start)&&Number.isFinite(end)&&Number.isFinite(actual)&&actual>=start&&actual<=end&&actual<=Date.now();
}

export function overallDeferredClosure(receipt:DeferredReceiptStatus|undefined,finance:OperationalShift['deferredFinancialStatus']):OperationalShift['overallClosureStatus'] {
  if(!receipt)return undefined;
  if(receipt==='REVIEW_REQUIRED'||finance==='REVIEW_REQUIRED'||!finance)return 'REVIEW_REQUIRED';
  return receipt==='COMPLETED'&&finance==='COMPLETED'?'CLOSED':'PENDING';
}
export async function pendingReceiptShiftIds(db:AppDatabase,outletId:string) {
  const normal=await deferredReceiptsAvailable(db)?(await db.all<{id:string}>(sql`SELECT operational_shift_id AS id FROM deferred_shift_receipts WHERE outlet_id=${outletId} AND receipt_status IN ('PENDING','FINALIZING')`)).map(r=>r.id):[];
  return [...new Set([...normal,...await historicalReceiptPendingIds(db,outletId)])];
}

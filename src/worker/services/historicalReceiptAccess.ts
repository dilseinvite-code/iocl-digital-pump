import { sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import type { HistoricalReceiptCorrectionInfo } from '../../shared/types';

export async function historicalReceiptAvailable(db:AppDatabase) {
  return (await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='historical_receipt_corrections'`)).length===1;
}
export async function historicalReceiptStates(db:AppDatabase,ids:string[]) {
  const result=new Map<string,HistoricalReceiptCorrectionInfo>();
  if(!ids.length||!await historicalReceiptAvailable(db)) return result;
  for(let i=0;i<ids.length;i+=80){
    const rows=await db.all<{shiftId:string;id:string;status:string;reason:string;authorizedAt:string;approvedAt:string|null}>(sql`SELECT operational_shift_id AS shiftId,id,status,reason,authorized_at AS authorizedAt,approved_at AS approvedAt
      FROM historical_receipt_corrections WHERE operational_shift_id IN (${sql.join(ids.slice(i,i+80).map(id=>sql`${id}`),sql`,`)})
      ORDER BY CASE WHEN status IN ('PENDING','FINALIZING') THEN 1 ELSE 0 END ASC,authorized_at ASC,id ASC`);
    for(const r of rows)result.set(r.shiftId,{id:r.id,status:r.status==='FINALIZING'?'REVIEW_REQUIRED':r.status as HistoricalReceiptCorrectionInfo['status'],reason:r.reason,authorizedAt:r.authorizedAt,approvedAt:r.approvedAt});
  }
  return result;
}
export async function historicalReceiptPendingIds(db:AppDatabase,outletId:string){
  if(!await historicalReceiptAvailable(db))return [];
  return (await db.all<{id:string}>(sql`SELECT operational_shift_id AS id FROM historical_receipt_corrections WHERE outlet_id=${outletId} AND status IN ('PENDING','FINALIZING')`)).map(r=>r.id);
}
export async function historicalReceiptWritable(db:AppDatabase,id:SQL,outlet:SQL){
  if(!await historicalReceiptAvailable(db))return sql`0=1`;
  return sql`EXISTS (SELECT 1 FROM historical_receipt_corrections h WHERE h.operational_shift_id=${id} AND h.outlet_id=${outlet} AND h.status='PENDING')`;
}

export function historicalOverallClosure(receipt:HistoricalReceiptCorrectionInfo['status'],finance:string|undefined):'CLOSED'|'PENDING'|'REVIEW_REQUIRED'{
  if(receipt==='REVIEW_REQUIRED')return 'REVIEW_REQUIRED';
  if(receipt==='PENDING')return 'PENDING';
  return finance==='COMPLETED'?'CLOSED':finance==='PENDING'?'PENDING':'REVIEW_REQUIRED';
}

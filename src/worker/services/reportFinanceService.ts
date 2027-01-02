import { and, eq, gte, lte } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { operationalShifts, shiftFinancialReconciliations } from '../../db/schema';
import { financialShiftStatus } from '../../shared/dsrWorkflowStatus';
import { financeMetrics, type FinanceAmounts, type FinanceReportDay, type ReportFinance } from '../../shared/reportFinance';
import { deferredFinanceStates } from './deferredShiftFinance';

type Recon = typeof shiftFinancialReconciliations.$inferSelect;
type ReportRow = { id: string; businessDate: string; status: string; recon: Recon | null };
type Deferred = Awaited<ReturnType<typeof deferredFinanceStates>>;
function amounts(r: Recon): FinanceAmounts {
  return {salesPaise:r.authoritativeSalesRevenuePaise,cashPaise:r.cashCollectionPaise,posPaise:r.posCollectionPaise,
    upiPaise:r.upiCollectionPaise,fleetPaise:r.fleetCardCollectionPaise,creditPaise:r.creditSalesPaise,
    bankDropPaise:r.directBankDropPaise,collectionPaise:r.totalCollectionsPaise,variancePaise:r.salesCollectionVariancePaise};
}
function add(a: FinanceAmounts | null,b: FinanceAmounts): FinanceAmounts {
  const result = Object.fromEntries(financeMetrics.map(([key]) => [key,(a?.[key] ?? 0)+b[key]])) as FinanceAmounts;
  if (!financeMetrics.every(([key])=>Number.isSafeInteger(b[key])&&Number.isSafeInteger(result[key]))) throw Error('Invalid saved finance amounts');
  return result;
}
export function summarizeReportFinance(outletId:string,from:string,to:string,rows:ReportRow[],deferred:Deferred):ReportFinance {
  const days:FinanceReportDay[]=[];
  let total:FinanceAmounts|null=null,completedShifts=0,expectedShifts=0;
  const seen=new Set<string>();
  for(let ms=Date.parse(from+'T00:00:00Z');ms<=Date.parse(to+'T00:00:00Z');ms+=86400000){
    const businessDate=new Date(ms).toISOString().slice(0,10);
    const day:FinanceReportDay={businessDate,expectedShifts:0,completedShifts:0,amounts:null};
    for(const row of rows.filter(r=>r.businessDate===businessDate)){
      if(seen.has(row.id))throw Error('Duplicate shift finance evidence');
      seen.add(row.id);day.expectedShifts++;
      if(!row.recon||financialShiftStatus(row.status,true,deferred.get(row.id))!=='COMPLETED')continue;
      day.amounts=add(day.amounts,amounts(row.recon));day.completedShifts++;
    }
    if(day.amounts)total=add(total,day.amounts);
    completedShifts+=day.completedShifts;expectedShifts+=day.expectedShifts;days.push(day);
  }
  return {outletId,from,to,days,expectedShifts,completedShifts,completeDays:days.filter(d=>d.expectedShifts>0&&d.expectedShifts===d.completedShifts).length,amounts:total};
}
export async function loadReportFinance(db:AppDatabase,outletId:string,from:string,to:string):Promise<ReportFinance> {
  const rows=await db.select({id:operationalShifts.id,businessDate:operationalShifts.businessDate,status:operationalShifts.status,recon:shiftFinancialReconciliations})
    .from(operationalShifts).leftJoin(shiftFinancialReconciliations,and(eq(shiftFinancialReconciliations.operationalShiftId,operationalShifts.id),eq(shiftFinancialReconciliations.outletId,operationalShifts.outletId)))
    .where(and(eq(operationalShifts.outletId,outletId),gte(operationalShifts.businessDate,from),lte(operationalShifts.businessDate,to)));
  return summarizeReportFinance(outletId,from,to,rows,await deferredFinanceStates(db,rows.map(r=>r.id)));
}

import { describe,it,expect } from 'vitest';
import { summarizeReportFinance } from '../src/worker/services/reportFinanceService';
import { permissibleLossRates } from '../src/shared/reportFinance';
import type { shiftFinancialReconciliations } from '../src/db/schema';
const recon=(sales:number, cash:number):typeof shiftFinancialReconciliations.$inferSelect=>({
  authoritativeSalesRevenuePaise:sales,cashCollectionPaise:cash,posCollectionPaise:0,upiCollectionPaise:0,
  fleetCardCollectionPaise:0,creditSalesPaise:0,directBankDropPaise:0,totalCollectionsPaise:cash,
  salesCollectionVariancePaise:sales-cash,
} as typeof shiftFinancialReconciliations.$inferSelect);
const row=(id:string,businessDate:string,status:string,r:ReturnType<typeof recon>|null)=>({id,businessDate,status,recon:r});
describe('report finance and stock loss reference',()=>{
  it('counts only completed saved reconciliations, preserves coverage and signs',()=>{
    const f=summarizeReportFinance('co','2026-12-01','2026-12-04',[
      row('a','2026-12-01','CLOSED',recon(100000,98000)),
      row('b','2026-12-01','OPEN',recon(9999,9999)),
      row('c','2026-12-02','LOCKED',recon(50000,51000)),
      row('d','2026-12-02','CLOSED',recon(200,200)),
      row('e','2026-12-03','CLOSED',null),
      row('f','2026-12-03','CLOSED',recon(0,0)),
      row('outside','2026-12-05','CLOSED',recon(999999,999999)),
    ],new Map([['d','REVIEW_REQUIRED']]));
    expect(f.expectedShifts).toBe(6);expect(f.completedShifts).toBe(3);
    expect(f.completeDays).toBe(0);expect(f.amounts?.salesPaise).toBe(150000);
    expect(f.amounts?.collectionPaise).toBe(149000);expect(f.amounts?.variancePaise).toBe(1000);
    expect(f.days[2].amounts?.salesPaise).toBe(0);expect(f.days[3].amounts).toBeNull();
  });
  it('no reconciliation is not a zero balance',()=>{
    const f=summarizeReportFinance('co','2026-12-01','2026-12-01',[row('a','2026-12-01','CLOSED',null)],new Map());
    expect(f.amounts).toBeNull();expect(f.completedShifts).toBe(0);
  });
  it('rejects ambiguous duplicate evidence and preserves exact configured rates',()=>{
    const a=row('a','2026-12-01','CLOSED',recon(0,0));
    expect(()=>summarizeReportFinance('co','2026-12-01','2026-12-01',[a,a],new Map())).toThrow('Duplicate');
    expect(permissibleLossRates).toEqual({HSD:'0.15%',MS:'0.59%',XP95:'0.59%',XP100:'0.59%'});
  });
});

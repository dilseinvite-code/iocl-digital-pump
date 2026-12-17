import { describe, it, expect } from 'vitest';
import type { DailyShiftSummaryItem, DailyFuelSummary, OperationalShift } from '../src/shared/types';
import { receiptWorkstream, receiptWorkQueue, receiptShiftStatus, stockDayState, stockShiftLabel } from '../src/frontend/utils/receiptWorkstream';

const shift=(status:DailyShiftSummaryItem['status'],deferredReceiptStatus?:DailyShiftSummaryItem['deferredReceiptStatus'])=>({status,deferredReceiptStatus} as DailyShiftSummaryItem);
const day=(shifts:DailyShiftSummaryItem[],finance:DailyFuelSummary['financialReconciliationStatus']='COMPLETED',available=true)=>({shifts,shiftsCount:shifts.length,financialReconciliationStatus:finance,deferredReceiptClosureAvailable:available});
describe('independent receipt workstream visibility',()=>{
  it('shows no shift without claiming completed receipt approval',()=>expect(receiptWorkstream(day([]))).toMatchObject({status:'NOT STARTED',overall:'NOT STARTED'}));
  it('always identifies historical closed shifts as read-only, not newly approved',()=>{
    expect(receiptWorkstream(day([shift('CLOSED')]))).toMatchObject({status:'HISTORICAL · READ-ONLY',overall:'CLOSED'});
    expect(receiptWorkstream(day([shift('LOCKED')],'PENDING'))).toMatchObject({status:'HISTORICAL · READ-ONLY',overall:'PENDING'});
  });
  it('shows open and deferred receipt work as separately pending, even with completed finance',()=>{
    expect(receiptWorkstream(day([shift('OPEN')]))).toMatchObject({status:'PENDING',overall:'PENDING'});
    expect(receiptWorkstream(day([shift('CLOSED','PENDING')]))).toMatchObject({status:'PENDING',overall:'PENDING'});
  });
  it('never claims overall closure until the receipt and finance workstreams complete',()=>{
    expect(receiptWorkstream(day([shift('CLOSED','COMPLETED')],'PENDING'))).toMatchObject({status:'COMPLETED',overall:'PENDING'});
    expect(receiptWorkstream(day([shift('CLOSED','COMPLETED')]))).toMatchObject({status:'COMPLETED',overall:'CLOSED'});
    expect(receiptWorkstream(day([shift('CLOSED','REVIEW_REQUIRED')]))).toMatchObject({status:'REVIEW REQUIRED',overall:'REVIEW REQUIRED'});
    expect(receiptWorkstream(day([shift('OPEN')],'COMPLETED',false))).toMatchObject({status:'STATUS UNAVAILABLE',overall:'STATUS UNAVAILABLE'});
  });
  it('uses verified independent-period shift closure without claiming TT or stock approval',()=>{
    const row={...shift('CLOSED','PENDING'),overallClosureStatus:'CLOSED' as const};
    expect(receiptWorkstream({...day([row]),independentReceiptWorkflow:true})).toMatchObject({status:'INDEPENDENT',overall:'CLOSED'});
    expect(receiptWorkstream({...day([{...row,overallClosureStatus:'REVIEW_REQUIRED'}]),independentReceiptWorkflow:true})).toMatchObject({status:'INDEPENDENT',overall:'REVIEW REQUIRED'});
  });
  it('queues only outlet-scoped open, pending, or review-required shifts, never completed history',()=>{
    const row=(id:string,outletId:string,status:OperationalShift['status'],deferredReceiptStatus?:OperationalShift['deferredReceiptStatus'])=>({id,outletId,status,deferredReceiptStatus} as OperationalShift);
    const list=[row('a','ro','OPEN'),row('b','ro','CLOSED','PENDING'),row('c','ro','CLOSED'),row('d','ro','CLOSED','COMPLETED'),row('e','other','OPEN'),row('f','ro','CLOSED','REVIEW_REQUIRED')];
    expect(receiptWorkQueue(list,'ro').map(s=>s.id)).toEqual(['a','b','f']);
    expect(receiptShiftStatus(list[2])).toBe('HISTORICAL · READ-ONLY');
  });
});

describe('Date-level stock status synchronization',()=>{
 const row={id:'s1',outletId:'ro',businessDate:'2026-12-02',status:'CLOSED',deferredReceiptStatus:'PENDING',independentReceiptWorkflow:true} as OperationalShift;
 const daily={outletId:'ro',businessDate:row.businessDate,shiftsCount:1,shifts:[{id:row.id,businessDate:row.businessDate,status:'CLOSED',overallClosureStatus:'CLOSED'}],independentReceiptWorkflow:true,dailyStockReconciliation:{status:'CALCULATED',basis:'REVIEWED_MEASURED',tanks:[]},completion:{reconciliationComplete:true}} as unknown as DailyFuelSummary;
 it('uses verified daily result without rewriting shift approval',()=>{
   expect(stockDayState(row,daily)).toBe('CALCULATED');
   expect(stockShiftLabel(row,daily)).toBe('CLOSED · DAILY STOCK RECONCILED');
   expect(receiptWorkstream(daily).status).toBe('DAILY STOCK RECONCILED');
   expect(row.deferredReceiptStatus).toBe('PENDING');
 });
 it('does not claim completion for wrong outlet, wrong date, wrong shift, missing response or actual pending',()=>{
   for(const d of [null,{...daily,outletId:'other'},{...daily,businessDate:'2026-12-03'},{...daily,shifts:[{...daily.shifts[0],id:'other'}]},{...daily,completion:{...daily.completion,reconciliationComplete:false}}]){
     expect(stockDayState(row,d)).toBe('UNVERIFIED');
   }
   const pending={...daily,dailyStockReconciliation:{status:'PENDING' as const,reason:'Receipt review pending'}};
   expect(stockShiftLabel(row,pending)).toBe('CLOSED · DAILY STOCK PENDING');
 });
});

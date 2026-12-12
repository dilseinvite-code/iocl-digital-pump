import {describe,it,expect} from 'vitest';
import {shiftProgress} from '../src/frontend/utils/businessDateProgress';
import type {DailyOperationsShiftWorkspace,DailyShiftSummaryItem} from '../src/shared/types';
const workspace=(shift:object={},receipts:object[]=[])=>( {shift:{id:'s',status:'OPEN',...shift},receipts} as unknown as DailyOperationsShiftWorkspace);
const summary=(fields:object={})=>({expectedTanks:3,openingTankReadings:3,closingTankReadings:2,expectedNozzles:8,nozzleMeterReadings:7,unavailableNozzles:1,reconciliationComplete:true,financialReconciliationStatus:'PENDING',...fields} as DailyShiftSummaryItem);
const status=(id:string,w:DailyOperationsShiftWorkspace,s?:DailyShiftSummaryItem)=>shiftProgress(w,s).find(t=>t.id===id)?.status;
describe('Business date progress tracker',()=>{
 it('counts unavailable nozzles as recorded coverage, not extra sales',()=>{expect(status('meters',workspace(),summary())).toBe('COMPLETE');expect(status('closing',workspace(),summary())).toBe('PENDING');});
 it('does not infer delivery approval from no receipts',()=>expect(status('receipts',workspace(),summary())).toBe('PENDING'));
 it('keeps stock provisional after daily readings close',()=>{const w=workspace({status:'CLOSED',deferredReceiptStatus:'PENDING',overallClosureStatus:'PENDING'});expect(status('readings',w,summary())).toBe('CLOSED');expect(status('stock',w,summary())).toBe('PENDING');expect(status('overall',w,summary())).toBe('PENDING');});
 it('does not mark historical shifts as separately approved',()=>expect(status('receipts',workspace({status:'CLOSED'}),summary())).toBe('READ ONLY'));
 it('prioritizes review-required historical correction',()=>expect(status('overall',workspace({status:'CLOSED',overallClosureStatus:'CLOSED',historicalReceiptCorrection:{status:'REVIEW_REQUIRED'}}),summary())).toBe('REVIEW REQUIRED'));
 it('removes receipt and stock tasks from December shift completion counts but keeps verified closure',()=>{
  const w=workspace({status:'CLOSED',independentReceiptWorkflow:true,deferredReceiptStatus:'PENDING',overallClosureStatus:'CLOSED'},[{status:'VERIFIED'}]);
  const s=summary({closingTankReadings:3,financialReconciliationStatus:'COMPLETED',reconciliationComplete:false});
  expect(status('receipts',w,s)).toBeUndefined();expect(status('stock',w,s)).toBeUndefined();expect(status('overall',w,s)).toBe('CLOSED');
  expect(status('finance',w,s)).toBe('COMPLETE');
 });
 it('does not treat missing evidence as complete',()=>{expect(status('opening',workspace())).toBe('UNAVAILABLE');expect(status('finance',workspace())).toBe('UNAVAILABLE');});
});

import {describe,it,expect} from 'vitest';
import {calculateReviewedDayStock} from '../src/worker/services/reviewedDailyStock';
import {provisionalIndependentDsrRows} from '../src/frontend/utils/dailyReadingPresentation';
import type {DailyProductSummary,DailyFuelSummary} from '../src/shared/types';
const fixture=()=>{
 const product={productId:'ms',productCode:'MS',productName:'Petrol',unit:'LITRE',status:'COMPLETE',netSalesMilliunits:3000000} as DailyProductSummary;
 return {shifts:[{id:'s',status:'CLOSED'}],tanks:[{operationalShiftId:'s',tankId:'t',tankNumber:1,productId:'ms'}],dips:[{operationalShiftId:'s',tankId:'t',productId:'ms',readingType:'OPENING',netProductVolumeMilliunits:5000000},{operationalShiftId:'s',tankId:'t',productId:'ms',readingType:'CLOSING',netProductVolumeMilliunits:5880000}],nozzles:[{operationalShiftId:'s',nozzleId:'n',tankId:'t',productId:'ms'}],meters:[{operationalShiftId:'s',nozzleId:'n',netSalesQuantityMilliunits:3000000}],allocations:[{id:'receipt',tankId:'t',productId:'ms',quantityMilliunits:3880000,invoiceBasis:false}],products:[product],unresolvedReceipts:false,legacyReceiptsPresent:false,calibrationMissing:false};
};
describe('Reviewed daily stock cutover',()=>{
 it('uses date allocated measured litres once and recomputes book and variance from saved boundary readings',()=>{
  const e=fixture(),result=calculateReviewedDayStock(e);
  expect(result.status).toBe('CALCULATED');
  if(result.status!=='CALCULATED')throw Error(result.reason);
  expect(result.products[0]).toMatchObject({openingStockMilliunits:5000000,receiptsMilliunits:3880000,availableStockMilliunits:8880000,theoreticalClosingMilliunits:5880000,physicalClosingMilliunits:5880000,varianceMilliunits:0});
  expect(result.tanks[0].receiptsMilliunits).toBe(3880000);
  expect(calculateReviewedDayStock(e)).toEqual(result);
  expect(e.products[0].receiptsMilliunits).toBeUndefined();
  const day={businessDate:'2026-12-02',dailyStockReconciliation:{status:'CALCULATED'},independentIncoming:{status:'AVAILABLE',byProduct:[{quantityMilliunits:3880000}]},byProduct:result.products} as unknown as DailyFuelSummary;
  expect(provisionalIndependentDsrRows([day])).toEqual([]);
 });
 it('handles verified legacy plus independent allocations and explicit no-delivery evidence',()=>{
  const e=fixture();
  e.allocations.push({id:'original',tankId:'t',productId:'ms',quantityMilliunits:120000,invoiceBasis:false});
  const mixed=calculateReviewedDayStock(e);
  expect(mixed.status).toBe('CALCULATED');
  if(mixed.status==='CALCULATED')expect(mixed.products[0]).toMatchObject({receiptsMilliunits:4000000,theoreticalClosingMilliunits:6000000,varianceMilliunits:-120000});
  e.allocations=[];
  const noDelivery=calculateReviewedDayStock({...e,noDeliveryConfirmed:true});
  expect(noDelivery.status).toBe('CALCULATED');
  if(noDelivery.status==='CALCULATED')expect(noDelivery.products[0].receiptsMilliunits).toBe(0);
  expect(calculateReviewedDayStock({...e,noDeliveryConfirmed:true,unresolvedReceipts:true}).status).toBe('PENDING');
 });
 it('accepts reviewed invoice allocations only with explicit historical policy and never treats them as measured evidence',()=>{
  const e=fixture();e.allocations[0].invoiceBasis=true;
  expect(calculateReviewedDayStock(e).status).toBe('PENDING');
  const result=calculateReviewedDayStock({...e,acceptReviewedInvoiceBasis:true});
  expect(result.status).toBe('CALCULATED');
  if(result.status==='CALCULATED')expect(result.products[0].receiptsMilliunits).toBe(3880000);
  expect(calculateReviewedDayStock({...e,acceptReviewedInvoiceBasis:true,unresolvedReceipts:true}).status).toBe('PENDING');
  expect(calculateReviewedDayStock({...e,acceptReviewedInvoiceBasis:true,legacyReceiptsPresent:true}).status).toBe('PENDING');
 });
 it('does not finalize unresolved, invoice-only, legacy, incomplete or open-shift evidence',()=>{
  for(const mutate of [
   (e:ReturnType<typeof fixture>)=>{e.unresolvedReceipts=true;},
   (e:ReturnType<typeof fixture>)=>{e.legacyReceiptsPresent=true;},
   (e:ReturnType<typeof fixture>)=>{e.allocations[0].invoiceBasis=true;},
   (e:ReturnType<typeof fixture>)=>{e.dips.pop();},
   (e:ReturnType<typeof fixture>)=>{e.shifts[0].status='OPEN';},
   (e:ReturnType<typeof fixture>)=>{e.meters=[];},
   (e:ReturnType<typeof fixture>)=>{e.allocations[0].tankId='unknown';},
   (e:ReturnType<typeof fixture>)=>{e.calibrationMissing=true;},
   (e:ReturnType<typeof fixture>)=>{e.allocations=[];},
  ]){const e=fixture();mutate(e);expect(calculateReviewedDayStock(e).status).toBe('PENDING');}
 });
});

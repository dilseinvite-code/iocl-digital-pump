import { describe, expect, it } from 'vitest';
import type { OperationalShiftTankSnapshot } from '../src/shared/types';
import { allocationSummary, eligibleReceivingTanks, emptyReceivingTank, prepareReceivingTankLines, receiptNextAction } from '../src/frontend/utils/receiptOperatorWorkflow';
import { FuelReceiptCreateSchema } from '../src/shared/validators';
const tanks = [
  {tankId:'t1',tankNumber:1,productId:'ms',productUnit:'LITRE',productCode:'MS'},
  {tankId:'t3',tankNumber:3,productId:'ms',productUnit:'LITRE',productCode:'MS'},
  {tankId:'t4',tankNumber:4,productId:'xp',productUnit:'LITRE',productCode:'XP95'},
  {tankId:'gas',tankNumber:5,productId:'cng',productUnit:'KG',productCode:'CNG'},
] as OperationalShiftTankSnapshot[];
const row=(tankId:string,invoiceQuantity:string,patch={})=>({...emptyReceivingTank(),tankId,invoiceQuantity,...patch});
describe('Operator-friendly receipt allocation',()=>{
  it('saves one invoice payload with separate allocations to same-product and different-product tanks',()=>{
    const rows=[row('t1','8100',{density:'750.2',invoiceDensity:'750.6',temperature:'17.5'}),row('t3','6900'),row('t4','9000')];
    const res=prepareReceivingTankLines(rows,tanks);
    expect(res.ok).toBe(true);
    if(!res.ok)return;
    expect(res.total).toBe(24000000);
    expect(res.lines.map(l=>[l.tankId,l.productId,l.invoiceQuantity])).toEqual([['t1','ms','8100'],['t3','ms','6900'],['t4','xp','9000']]);
    expect(res.lines[1].density).toBeNull();
    expect(FuelReceiptCreateSchema.safeParse({ttNumber:'DEMO',invoiceNumber:'INV-1',invoiceDate:'2026-12-01',arrivalAt:'2026-12-01T11:00:00.000Z',sealVerified:true,lines:res.lines}).success).toBe(true);
    expect(allocationSummary(rows,tanks)).toEqual({total:'24000.000',products:[{label:'Petrol',quantity:'15000.000'},{label:'XP95',quantity:'9000.000'}]});
  });
  it('only offers unallocated liquid tanks and excludes duplicate or CNG assignments',()=>{
    const rows=[row('t1','8000'),emptyReceivingTank()];
    expect(eligibleReceivingTanks(tanks,rows,1).map(x=>x.tankId)).toEqual(['t3','t4']);
    expect(eligibleReceivingTanks(tanks,rows,0).map(x=>x.tankId)).toEqual(['t1','t3','t4']);
    expect(prepareReceivingTankLines([row('t1','1'),row('t1','2')],tanks).ok).toBe(false);
    expect(prepareReceivingTankLines([row('gas','1')],tanks).ok).toBe(false);
  });
  it('rejects empty, partial, zero, excessive precision and invalid quality fields',()=>{
    for(const rows of [[],[emptyReceivingTank()],[row('t1','')],[row('t1','0')],[row('t1','-1')],[row('t1','2.3333')],[row('bad','2')],[row('t1','1',{density:'not a density'})],[row('t1','1'),emptyReceivingTank()]])expect(prepareReceivingTankLines(rows,tanks).ok).toBe(false);
  });
  it('updates quantity summary from edited rows without duplicating the invoice quantity',()=>{
    const rows=[row('t1','8000.125'),row('t3','5999.875')];
    expect(allocationSummary(rows,tanks).total).toBe('14000.000');
    expect(allocationSummary(rows.slice(0,1),tanks).total).toBe('8000.125');
  });
  it('uses actionable labels based on saved receipt state',()=>{
    expect(receiptNextAction('ARRIVED',false)).toBe('Verify tanker & invoice');
    expect(receiptNextAction('VERIFIED',false)).toBe('Record tank readings');
    expect(receiptNextAction('VERIFIED',true)).toBe('Confirm unloading');
    expect(receiptNextAction('DECANTED',true)).toBe('Review & complete receipt');
    expect(receiptNextAction('COMPLETED',false)).toBe('View saved details');
  });
});

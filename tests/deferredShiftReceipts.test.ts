import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';
import {eq} from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import app from '../src/worker/app';
import * as schema from '../src/db/schema';

// Generated per-test credentials exist only in isolated SQLite fixtures.
const makeLocalPassword=()=>crypto.randomUUID()+'Aa!9';
describe('Independent fuel receipt and decantation approval',()=>{
  let localD1:ReturnType<typeof createLocalD1Database>;
  let testDbPath:string;
  let adminToken:string;
  beforeEach(async()=>{
    testDbPath='./.sqlite/test_deferred_receipts_'+crypto.randomUUID()+'.db';
    localD1=createLocalD1Database(testDbPath,{throughMigration:'additive/0050_deferred_shift_receipts.sql'});
    // Current shift APIs require the independent additive mode-policy schema, even in this historical fixture.
    for (const migration of ['0061_outlet_shift_modes.sql','0062_outlet_24h_conversion.sql']) await localD1.exec(fs.readFileSync('migrations/additive/'+migration,'utf8'));
    const db=getDb(localD1);
    await seedDatabase(db);
    const email='receipt-test-'+crypto.randomUUID()+'@example.invalid';
    const password=makeLocalPassword();
    await db.update(schema.users).set({email,passwordHash:bcrypt.hashSync(password,4)}).where(eq(schema.users.id,'user-admin'));
    const login=await req('/api/v1/auth/login','POST',{email,password},'');
    expect(login.status).toBe(200);
    adminToken=(await login.json() as any).data.token;
  });
  afterEach(()=>{
    for(const suffix of ['', '-wal','-shm']){
      try{fs.unlinkSync(testDbPath+suffix);}catch{}
    }
  });
  async function req(path:string,method='GET',body?:any,token=adminToken){
    const headers:Record<string,string>={Authorization:'Bearer '+token,Origin:'http://localhost:3000'};
    if(body!==undefined)headers['Content-Type']='application/json';
    return app.request(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)},{DB:localD1});
  }
  it('defers receipt work independently, accepts late multi-tank receipts, and finalizes stock without reopening the shift', async () => {
    const day='2026-10-15';
    const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:day});
    expect(opened.status).toBe(201);
    const shift=(await opened.json() as any).data;
    const base='/api/v1/shifts/'+shift.id;
    const ws=(await (await req('/api/v1/outlets/ro-1001/daily-operations?businessDate='+day)).json() as any).data.shifts[0];
    const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
    const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
    expect((await req(base+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
    expect((await req(base+'/readings/batch','POST',{readings:nozzles})).status).toBe(200);
    const closed=await req(base+'/close-operations','POST',{confirm:true,deferReceipts:true});
    expect(closed.status,await closed.clone().text()).toBe(200);
    expect((await closed.json() as any).data.deferredReceiptStatus).toBe('PENDING');
    expect((await req(base+'/tank-readings','POST',tanks[0])).status).toBe(409);
    expect((await req(base+'/stock-reconciliation/compute','POST',{})).status).toBe(409);
    const next=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:'2026-10-16'});
    expect(next.status).toBe(201);
    const nextShift=(await next.json() as any).data;
    const receipt=await req(base+'/fuel-receipts','POST',{ttNumber:'TT-LATE',invoiceNumber:'LATE-001',invoiceDate:day,arrivalAt:day+'T06:30:00+05:30',sealVerified:true,lines:ws.tanks.slice(0,2).map((t:any)=>({tankId:t.tankId,productId:t.productId,invoiceQuantity:'1000.000'}))});
    expect(receipt.status,await receipt.clone().text()).toBe(201);
    const item=(await receipt.json() as any).data;
    expect(item.lines).toHaveLength(2);
    expect((await req(base+'/finalize-receipts','POST',{confirm:true})).status).toBe(409);
    const rurl='/api/v1/fuel-receipts/'+item.id+'/status';
    expect((await req(rurl,'PATCH',{status:'VERIFIED'})).status).toBe(200);
    for(const line of item.lines){
      const pre=await req(base+'/tank-readings','POST',{tankId:line.tankId,readingType:'PRE_RECEIPT',source:'MANUAL',productDipMm:'500.000',recordedAt:day+'T07:00:00+05:30'});
      expect(pre.status,await pre.clone().text()).toBe(201);
      const post=await req(base+'/tank-readings','POST',{tankId:line.tankId,readingType:'POST_RECEIPT',source:'MANUAL',productDipMm:'600.000',recordedAt:day+'T08:00:00+05:30'});
      expect(post.status,await post.clone().text()).toBe(201);
      const updated=await req('/api/v1/fuel-receipt-lines/'+line.id,'PATCH',{preDecantReadingId:(await pre.json() as any).data.id,postDecantReadingId:(await post.json() as any).data.id});
      expect(updated.status,await updated.clone().text()).toBe(200);
    }
    expect((await req(rurl,'PATCH',{status:'DECANTED',decantationStartedAt:day+'T07:01:00+05:30'})).status).toBe(200);
    expect((await req(rurl,'PATCH',{status:'COMPLETED',decantationCompletedAt:day+'T08:00:00+05:30'})).status).toBe(200);
    const summaryBefore=(await (await req('/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate='+day)).json() as any).data;
    expect(summaryBefore.completion.reconciliationComplete).toBe(false);
    const finalized=await req(base+'/finalize-receipts','POST',{confirm:true});
    expect(finalized.status,await finalized.clone().text()).toBe(200);
    const detail=(await (await req(base)).json() as any).data;
    expect(detail.deferredReceiptStatus).toBe('COMPLETED');
    expect(detail.deferredFinancialStatus).toBe('PENDING');
    expect(detail.overallClosureStatus).toBe('PENDING');
    expect((await req(base+'/finalize-receipts','POST',{confirm:true})).status).toBe(409);
    expect((await req(base+'/fuel-receipts','POST',{ttNumber:'TT2',invoiceNumber:'LATE-002',invoiceDate:day,arrivalAt:day+'T06:30:00+05:30',lines:[{tankId:ws.tanks[0].tankId,productId:ws.tanks[0].productId,invoiceQuantity:'100.000'}]})).status).toBe(409);
    const recons=await getDb(localD1).select().from(schema.shiftStockReconciliations).where(eq(schema.shiftStockReconciliations.operationalShiftId,shift.id));
    expect(recons.filter(r=>r.receiptQuantityMilliunits>0)).toHaveLength(2);
    expect((await (await req('/api/v1/shifts/'+nextShift.id)).json() as any).data.status).toBe('OPEN');
  });

  it('captures explicit next-day receipt evidence but prevents legacy stock posting',async()=>{
    const day='2026-10-15';
    const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:day});
    expect(opened.status).toBe(201);
    const shift=(await opened.json() as any).data,base='/api/v1/shifts/'+shift.id;
    const ws=(await (await req('/api/v1/outlets/ro-1001/daily-operations?businessDate='+day)).json() as any).data.shifts[0];
    const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
    const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
    expect((await req(base+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
    expect((await req(base+'/readings/batch','POST',{readings:nozzles})).status).toBe(200);
    expect((await req(base+'/close-operations','POST',{confirm:true,deferReceipts:true})).status).toBe(200);
    const made=await req(base+'/fuel-receipts','POST',{ttNumber:'TT-CROSS',invoiceNumber:'CROSS-001',invoiceDate:day,arrivalAt:day+'T06:30:00+05:30',sealVerified:true,lines:[{tankId:ws.tanks[0].tankId,productId:ws.tanks[0].productId,invoiceQuantity:'1000.000'}]});
    expect(made.status).toBe(201);
    const item=(await made.json() as any).data,line=item.lines[0],rurl='/api/v1/fuel-receipts/'+item.id+'/status',lurl='/api/v1/fuel-receipt-lines/'+line.id;
    expect((await req(rurl,'PATCH',{status:'VERIFIED'})).status).toBe(200);
    const pre=await req(base+'/tank-readings','POST',{tankId:line.tankId,readingType:'PRE_RECEIPT',source:'MANUAL',productDipMm:'500.000',recordedAt:day+'T07:00:00+05:30'});
    expect(pre.status).toBe(201);
    expect((await req(lurl,'PATCH',{preDecantReadingId:(await pre.json() as any).data.id})).status).toBe(200);
    const postBody={tankId:line.tankId,readingType:'POST_RECEIPT',source:'MANUAL',productDipMm:'600.000',recordedAt:'2026-10-16T07:30:00+05:30'};
    expect((await req(base+'/tank-readings','POST',postBody)).status).toBe(400);
    const post=await req(base+'/tank-readings','POST',{...postBody,receiptLineId:line.id,crossShiftReason:'Delivery finished next day'});
    expect(post.status,await post.clone().text()).toBe(201);
    const saved=(await post.json() as any).data;
    expect(saved.recordedAt).toBe('2026-10-16T02:00:00.000Z');
    const linked=await req(lurl,'PATCH',{postDecantReadingId:saved.id});expect(linked.status).toBe(200);
    expect((await linked.json() as any).data.measuredReceivedQuantityMilliunits).toBeNull();
    expect((await req(rurl,'PATCH',{status:'DECANTED',decantationStartedAt:day+'T07:01:00+05:30',decantationCompletedAt:'2026-10-16T07:20:00+05:30',crossShiftReason:'Delivery finished next day'})).status).toBe(200);
    const blocked=await req(rurl,'PATCH',{status:'COMPLETED',decantationCompletedAt:'2026-10-16T07:20:00+05:30'});
    expect(blocked.status).toBe(409);expect((await blocked.json() as any).error.code).toBe('CROSS_SHIFT_STOCK_REVIEW_REQUIRED');
    expect((await req(rurl,'PATCH',{status:'COMPLETED',decantationCompletedAt:day+'T08:00:00+05:30'})).status).toBe(409);
    expect((await req(rurl,'PATCH',{status:'CANCELLED',cancellationReason:'Attempt to bypass allocation'})).status).toBe(409);
    expect((await req(base+'/finalize-receipts','POST',{confirm:true})).status).toBe(409);
    const recons=await getDb(localD1).select().from(schema.shiftStockReconciliations).where(eq(schema.shiftStockReconciliations.operationalShiftId,shift.id));
    expect(recons.every(r=>r.receiptQuantityMilliunits===0)).toBe(true);
  });

  it.each(['CSP_MANAGER','DEALER_MANAGER'])('keeps receipt work pending after finance completes; %s can confirm no delivery and close all workstreams', async (managerRole)=>{
    const day='2026-10-15';
    const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:day});
    expect(opened.status).toBe(201);
    const shift=(await opened.json() as any).data;
    const base='/api/v1/shifts/'+shift.id;
    const ws=(await (await req('/api/v1/outlets/ro-1001/daily-operations?businessDate='+day)).json() as any).data.shifts[0];
    const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
    const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
    expect((await req(base+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
    expect((await req(base+'/readings/batch','POST',{readings:nozzles})).status).toBe(200);
    expect((await req(base+'/close-operations','POST',{confirm:true,deferReceipts:true})).status).toBe(200);
    const manager={empCode:'REC-'+managerRole,name:'Receipt Test Manager',email:'rcpt-'+managerRole.toLowerCase()+'@example.invalid',phone:'1234567890',password:makeLocalPassword(),roleCodes:[managerRole],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
    expect((await req('/api/v1/users','POST',manager)).status).toBe(201);
    const token=(await (await req('/api/v1/auth/login','POST',{email:manager.email,password:manager.password},'')).json() as any).data.token;
    const finance=await req(base+'/finalize-finance','POST',{confirm:true,varianceReason:'Test collections variance reviewed'},token);
    expect(finance.status,await finance.clone().text()).toBe(200);
    expect((await finance.json() as any).data.overallClosureStatus).toBe('PENDING');
    const before=await getDb(localD1).select().from(schema.shiftFinancialReconciliations).where(eq(schema.shiftFinancialReconciliations.operationalShiftId,shift.id));
    const invalidTime=await req(base+'/tank-readings','POST',{tankId:ws.tanks[0].tankId,readingType:'POST_RECEIPT',source:'MANUAL',productDipMm:'100.000',recordedAt:'2026-10-16T07:00:00+05:30'},token);
    expect(invalidTime.status).toBe(400);
    const unconfirmed=await req(base+'/finalize-receipts','POST',{},token);
    expect(unconfirmed.status).toBe(400);
    const approved=await req(base+'/finalize-receipts','POST',{confirm:true},token);
    expect(approved.status,await approved.clone().text()).toBe(200);
    expect((await approved.json() as any).data.overallClosureStatus).toBe('CLOSED');
    const after=await getDb(localD1).select().from(schema.shiftFinancialReconciliations).where(eq(schema.shiftFinancialReconciliations.operationalShiftId,shift.id));
    expect(after).toEqual(before);
  });

});

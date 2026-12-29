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
describe('Historical receipt-only correction',()=>{
  let localD1:ReturnType<typeof createLocalD1Database>;
  let testDbPath:string;
  let adminToken:string;
  beforeEach(async()=>{
    testDbPath='./.sqlite/test_historical_receipts_'+crypto.randomUUID()+'.db';
    localD1=createLocalD1Database(testDbPath,{throughMigration:'additive/0051_historical_receipt_corrections.sql'});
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
  it.each([false,true])('authorizes only historical receipts and preserves original data (legacy finance=%s)', async (legacyFinance) => {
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
    expect((await req(base+'/stock-reconciliation/compute','POST',{})).status).toBe(200);
    const closed=await req(base+'/close-operations','POST',{confirm:true,deferReceipts:false});
    expect(closed.status,await closed.clone().text()).toBe(200);
    expect((await closed.json() as any).data.status).toBe('CLOSED');
    expect((await req(base+'/finalize-finance','POST',{confirm:true,varianceReason:'Fixture collection variance reviewed'})).status).toBe(200);
    const db=getDb(localD1);
    // Fixture only: emulate older completed finance created before independent finance markers existed.
    if(legacyFinance)await localD1.prepare('DELETE FROM deferred_shift_finance WHERE operational_shift_id=?').bind(shift.id).run();
    const beforeFinance=await db.select().from(schema.shiftFinancialReconciliations);
    const beforeShift=await db.select().from(schema.operationalShifts).where(eq(schema.operationalShifts.id,shift.id));
    const beforeDips=await db.select().from(schema.tankStockReadings);
    const beforeMeters=await db.select().from(schema.nozzleMeterReadings);
    const beforeRecon=await db.select().from(schema.shiftStockReconciliations);
    const auth={confirm:true,outletId:'ro-1001',businessDate:day,reason:'Missing physical tanker invoice from original shift'};
    const receiptBody={ttNumber:'TT-LATE',invoiceNumber:'LATE-001',invoiceDate:day,arrivalAt:day+'T06:30:00+05:30',sealVerified:true,lines:ws.tanks.slice(0,2).map((t:any)=>({tankId:t.tankId,productId:t.productId,invoiceQuantity:'1000.000'}))};
    expect((await req(base+'/fuel-receipts','POST',receiptBody)).status).toBe(409);
    expect((await req(base+'/authorize-historical-receipts','POST',{...auth,businessDate:'2026-10-16'})).status).toBe(400);
    const manager={empCode:'HIST-MGR',name:'Historical Test Manager',email:'history-mgr@example.invalid',phone:'1234567890',password:makeLocalPassword(),roleCodes:['CSP_MANAGER'],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
    expect((await req('/api/v1/users','POST',manager)).status).toBe(201);
    const managerToken=(await (await req('/api/v1/auth/login','POST',{email:manager.email,password:manager.password},'')).json() as any).data.token;
    expect((await req(base+'/authorize-historical-receipts','POST',auth,managerToken)).status).toBe(403);
    expect((await req(base+'/authorize-historical-receipts','POST',{...auth,outletId:'ro-1002'})).status).toBe(400);
    const authorized=await req(base+'/authorize-historical-receipts','POST',auth);
    expect(authorized.status,await authorized.clone().text()).toBe(201);
    expect((await req(base+'/authorize-historical-receipts','POST',auth)).status).toBe(409);
    expect((await req(base+'/fuel-receipts','POST',{...receiptBody,arrivalAt:'2026-10-16T06:30:00+05:30'})).status).toBe(400);
    expect((await req(base+'/historical-receipts/impact')).status).toBe(409);
    expect((await req(base+'/readings/batch','POST',{readings:nozzles})).status).toBe(409);
    expect((await req(base+'/finalize-receipts','POST',{confirm:true})).status).toBe(409);
    
    expect((await req(base+'/tank-readings','POST',tanks[0])).status).toBe(409);
    expect((await req(base+'/stock-reconciliation/compute','POST',{})).status).toBe(409);
    const next=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:'2026-10-16'});
    expect(next.status).toBe(201);
    const nextShift=(await next.json() as any).data;
    const later='/api/v1/shifts/'+nextShift.id;
    expect((await req(later+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
    const laterDips=await db.select().from(schema.tankStockReadings).where(eq(schema.tankStockReadings.operationalShiftId,nextShift.id));
    const receipt=await req(base+'/fuel-receipts','POST',receiptBody,managerToken);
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
    const preview=await req(base+'/historical-receipts/impact');
    expect(preview.status,await preview.clone().text()).toBe(200);
    const impact=(await preview.json() as any).data;
    expect(impact.newReceipts).toBe(1);
    expect(impact.tanks).toHaveLength(2);
    expect(impact.continuity).toHaveLength(2);
    expect(impact.continuity.every((c:any)=>c.status==='MATCH')).toBe(true);
    expect((await req(base+'/historical-receipts/approve','POST',{confirm:true,reviewToken:'0'.repeat(64)})).status).toBe(409);
    const finalized=await req(base+'/historical-receipts/approve','POST',{confirm:true,reviewToken:impact.reviewToken},managerToken);
    expect(finalized.status,await finalized.clone().text()).toBe(200);
    const detail=(await (await req(base)).json() as any).data;
    expect(detail.deferredReceiptStatus).toBe('COMPLETED');
    expect(detail.deferredFinancialStatus).toBe(legacyFinance?undefined:'COMPLETED');
    expect(detail.overallClosureStatus).toBe('CLOSED');
    expect(detail.historicalReceiptCorrection.status).toBe('COMPLETED');
    expect(await db.select().from(schema.shiftFinancialReconciliations)).toEqual(beforeFinance);
    expect(await db.select().from(schema.operationalShifts).where(eq(schema.operationalShifts.id,shift.id))).toEqual(beforeShift);
    expect((await db.select().from(schema.tankStockReadings)).filter(r=>beforeDips.some(b=>b.id===r.id))).toEqual(beforeDips);
    expect(await db.select().from(schema.nozzleMeterReadings)).toEqual(beforeMeters);
    expect(await db.select().from(schema.tankStockReadings).where(eq(schema.tankStockReadings.operationalShiftId,nextShift.id))).toEqual(laterDips);
    const correction=await localD1.prepare("SELECT status,baseline_json,approval_json FROM historical_receipt_corrections WHERE operational_shift_id=?").bind(shift.id).first<any>();
    expect(correction.status).toBe('COMPLETED');
    expect(JSON.parse(correction.baseline_json).reconciliations.length).toBe(beforeRecon.length);
    expect(JSON.parse(correction.approval_json)).toEqual(impact);
    const history=await localD1.prepare("SELECT action FROM audit_logs WHERE entity_id=? AND action LIKE 'HISTORICAL_RECEIPT_%' ORDER BY action").bind(shift.id).all();
    expect(history.results.map((r:any)=>r.action)).toEqual(['HISTORICAL_RECEIPT_APPROVED','HISTORICAL_RECEIPT_AUTHORIZED']);
    expect((await req(base+'/historical-receipts/approve','POST',{confirm:true,reviewToken:impact.reviewToken})).status).toBe(409);
    expect((await req(base+'/finalize-receipts','POST',{confirm:true})).status).toBe(409);
    expect((await req(base+'/fuel-receipts','POST',{ttNumber:'TT2',invoiceNumber:'LATE-002',invoiceDate:day,arrivalAt:day+'T06:30:00+05:30',lines:[{tankId:ws.tanks[0].tankId,productId:ws.tanks[0].productId,invoiceQuantity:'100.000'}]})).status).toBe(409);
    const recons=await getDb(localD1).select().from(schema.shiftStockReconciliations).where(eq(schema.shiftStockReconciliations.operationalShiftId,shift.id));
    expect(recons.filter(r=>r.receiptQuantityMilliunits>0)).toHaveLength(2);
    expect((await (await req('/api/v1/shifts/'+nextShift.id)).json() as any).data.status).toBe('OPEN');
  });

});

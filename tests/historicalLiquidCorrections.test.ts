import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';
import {eq,and} from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import app from '../src/worker/app';
import * as schema from '../src/db/schema';

// Generated per-test credentials exist only in isolated SQLite fixtures.
const makeLocalPassword=()=>crypto.randomUUID()+'Aa!9';
describe('Historical liquid correction',()=>{
  let localD1:ReturnType<typeof createLocalD1Database>;
  let testDbPath:string;
  let adminToken:string;
  beforeEach(async()=>{
    testDbPath='./.sqlite/test_historical_liquid_'+crypto.randomUUID()+'.db';
    localD1=createLocalD1Database(testDbPath);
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
  it.each(['legacy','modern','pipeline','pending'])('corrects liquid readings and preserves protected data (%s)', async (mode) => {
    const legacyFinance=mode==='legacy', pipeline=mode==='pipeline', pending=mode==='pending';
    const day=pipeline?'2026-12-01':'2026-10-15';
    const db=getDb(localD1);
    if(pipeline){
      await db.delete(schema.outletProductPrices).where(and(eq(schema.outletProductPrices.outletId,'ro-1001'),eq(schema.outletProductPrices.productId,'prod-cng')));
      await db.insert(schema.outletProducts).values({id:'op-correction-cng',outletId:'ro-1001',productId:'prod-cng',status:'ACTIVE',createdBy:'user-admin',createdAt:new Date().toISOString()});
      expect((await req('/api/v1/outlets/ro-1001/product-prices','POST',{productId:'prod-cng',pricePaisePerUnit:'104.00',effectiveFrom:'2026-10-01'})).status).toBe(201);
      expect((await req('/api/v1/outlets/ro-1001/cng/configuration','PUT',{supplyMode:'PIPELINE',meters:[{id:'M1',label:'DU1/N1'}],expectedUpdatedAt:null})).status).toBe(200);
    }
    const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:day});
    expect(opened.status).toBe(201);
    const shift=(await opened.json() as any).data;
    const base='/api/v1/shifts/'+shift.id;
    const ws=(await (await req('/api/v1/outlets/ro-1001/daily-operations?businessDate='+day)).json() as any).data.shifts[0];
    const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
    const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
    expect((await req(base+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
    expect((await req(base+'/readings/batch','POST',{readings:nozzles})).status).toBe(200);
    if(!pipeline)expect((await req(base+'/stock-reconciliation/compute','POST',{})).status).toBe(200);
    if(pipeline){
      const cng=await req(base+'/cng-workstream','PUT',{revision:0,evidence:{readings:[{meterId:'M1',openingKg:'100',closingKg:'6836.810'}],gridIntakeKg:'',openingStockKg:'',closingStockKg:'',receipts:[],notes:''},finalize:true});
      expect(cng.status,await cng.clone().text()).toBe(200);
    }
    expect((await req(base+'/collections','POST',{collectionType:'CASH',amount:'12345.00',collectedAt:day+'T08:00:00+05:30'})).status).toBe(201);
    const closed=await req(base+'/close-operations','POST',{confirm:true,deferReceipts:false});
    expect(closed.status,await closed.clone().text()).toBe(200);
    expect((await closed.json() as any).data.status).toBe('CLOSED');
    if(!pending)expect((await req(base+'/finalize-finance','POST',{confirm:true,varianceReason:'Fixture collection variance reviewed'})).status).toBe(200);
    // Fixture only: emulate older completed finance created before independent finance markers existed.
    if(legacyFinance)await localD1.prepare('DELETE FROM deferred_shift_finance WHERE operational_shift_id=?').bind(shift.id).run();
    const beforeFinance=await db.select().from(schema.shiftFinancialReconciliations);
    const beforeShift=await db.select().from(schema.operationalShifts).where(eq(schema.operationalShifts.id,shift.id));
    const beforeDips=await db.select().from(schema.tankStockReadings);
    const beforeMeters=await db.select().from(schema.nozzleMeterReadings);
    const beforeRecon=await db.select().from(schema.shiftStockReconciliations);

    const meter=beforeMeters[0],dip=beforeDips[0];
    const body={outletId:'ro-1001',businessDate:day,reason:'Verified physical nozzle and dip register correction',meters:[{id:meter.id,opening:(meter.openingTotalizerMilliunits/1000).toFixed(3),closing:((meter.closingTotalizerMilliunits+5000)/1000).toFixed(3),testing:'0.000'}],dips:[{id:dip.id,productDip:'1001.000',waterDip:'0.000'}]};
    const endpoint=base+'/historical-liquid-correction/';
    const manager={empCode:'HIST-MGR',name:'Historical Test Manager',email:'history-mgr@example.invalid',phone:'1234567890',password:makeLocalPassword(),roleCodes:['CSP_MANAGER'],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
    expect((await req('/api/v1/users','POST',manager)).status).toBe(201);
    const managerToken=(await (await req('/api/v1/auth/login','POST',{email:manager.email,password:manager.password},'')).json() as any).data.token;
    expect((await req(endpoint+'preview','POST',body,managerToken)).status).toBe(403);
    expect((await req(endpoint+'preview','POST',{...body,businessDate:'2026-10-17'})).status).toBe(409);
    expect((await req(endpoint+'preview','POST',{...body,dips:[{...body.dips[0],waterDip:'1002.000'}]})).status).toBe(409);
    const beforeCollections=await db.select().from(schema.shiftCollections);
    const beforeReceipts=await db.select().from(schema.fuelReceipts);
    const beforeCng=await db.select().from(schema.cngShiftLogs);
    const beforeCngWorkstream=await localD1.prepare('SELECT * FROM cng_shift_workstreams').all();
    const beforeIndependentReceipts=await localD1.prepare('SELECT * FROM independent_fuel_receipts').all();
    expect(beforeCollections.length).toBe(1);
    if(pipeline)expect(beforeCngWorkstream.results.length).toBe(1);
    const preview=await req(endpoint+'preview','POST',body);
    expect(preview.status,await preview.clone().text()).toBe(200);
    const result=(await preview.json() as any).data;
    expect(result.after.fuel).toBeGreaterThan(result.before.fuel);
    expect(result.after.collections).toBe(result.before.collections);
    if(pipeline)expect(result.after.cng).toBe(70062824);
    expect(await db.select().from(schema.nozzleMeterReadings)).toEqual(beforeMeters);
    expect((await req(endpoint+'apply','POST',{...body,reviewToken:'0'.repeat(64)})).status).toBe(409);
    const applied=await req(endpoint+'apply','POST',{...body,reviewToken:result.reviewToken});
    expect(applied.status,await applied.clone().text()).toBe(200);
    const after=await db.select().from(schema.nozzleMeterReadings);
    expect(after.find(r=>r.id===meter.id)?.closingTotalizerMilliunits).toBe(meter.closingTotalizerMilliunits+5000);
    const afterDips=await db.select().from(schema.tankStockReadings);
    expect(afterDips.find(r=>r.id===dip.id)?.productDipMmMilliunits).toBe(1001000);
    expect(await db.select().from(schema.shiftCollections)).toEqual(beforeCollections);
    expect(await db.select().from(schema.fuelReceipts)).toEqual(beforeReceipts);
    expect(await db.select().from(schema.cngShiftLogs)).toEqual(beforeCng);
    expect((await localD1.prepare('SELECT * FROM cng_shift_workstreams').all()).results).toEqual(beforeCngWorkstream.results);
    expect((await localD1.prepare('SELECT * FROM independent_fuel_receipts').all()).results).toEqual(beforeIndependentReceipts.results);
    expect(await db.select().from(schema.operationalShifts).where(eq(schema.operationalShifts.id,shift.id))).toEqual(beforeShift);
    const financial=await db.select().from(schema.shiftFinancialReconciliations);
    if(pending){expect(financial).toHaveLength(0);expect((await localD1.prepare('SELECT finance_status FROM deferred_shift_finance WHERE operational_shift_id=?').bind(shift.id).first())?.finance_status).toBe('PENDING');}
    else{expect(financial[0].fuelSalesRevenuePaise).toBe(result.after.fuel);expect(financial[0].totalCollectionsPaise).toBe(beforeFinance[0].totalCollectionsPaise);}
    const audit=await localD1.prepare("SELECT * FROM audit_logs WHERE action='HISTORICAL_LIQUID_CORRECTION' AND entity_id=?").bind(shift.id).first();
    expect(audit).toBeTruthy();
    expect((await req(endpoint+'apply','POST',{...body,reviewToken:result.reviewToken})).status).toBe(409);
    const nextDate=pipeline?'2026-12-02':'2026-10-16';
    const next=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:nextDate});
    expect(next.status,await next.clone().text()).toBe(201);
    const nextId=(await next.json() as any).data.id;
    const nextRead=await req('/api/v1/shifts/'+nextId+'/readings/batch','POST',{readings:nozzles.map((n:any)=>({...n,openingTotalizer:after.find(r=>r.nozzleId===n.nozzleId)!.closingTotalizerMilliunits/1000+'',closingTotalizer:(after.find(r=>r.nozzleId===n.nozzleId)!.closingTotalizerMilliunits/1000+100).toFixed(3)}))});
    expect(nextRead.status,await nextRead.clone().text()).toBe(200);
    const nextBefore=await db.select().from(schema.nozzleMeterReadings).where(and(eq(schema.nozzleMeterReadings.operationalShiftId,nextId),eq(schema.nozzleMeterReadings.nozzleId,meter.nozzleId)));
    const newBody={...body,meters:[{...body.meters[0],closing:((meter.closingTotalizerMilliunits+6000)/1000).toFixed(3)}],dips:[]};
    const nextPreview=await req(endpoint+'preview','POST',newBody);expect(nextPreview.status,await nextPreview.clone().text()).toBe(200);
    const nextPlan=(await nextPreview.json() as any).data;expect(nextPlan.nextVariances[0].newVariance).toBe(-1000);
    const nextApplied=await req(endpoint+'apply','POST',{...newBody,reviewToken:nextPlan.reviewToken});expect(nextApplied.status,await nextApplied.clone().text()).toBe(200);
    const nextAfter=await db.select().from(schema.nozzleMeterReadings).where(and(eq(schema.nozzleMeterReadings.operationalShiftId,nextId),eq(schema.nozzleMeterReadings.nozzleId,meter.nozzleId)));
    expect(nextAfter[0].openingTotalizerMilliunits).toBe(nextBefore[0].openingTotalizerMilliunits);
    expect(nextAfter[0].netSalesQuantityMilliunits).toBe(nextBefore[0].netSalesQuantityMilliunits);
    expect(nextAfter[0].openingVarianceMilliunits).toBe(-1000);expect(nextAfter[0].hasOpeningVariance).toBe(true);
  });
});

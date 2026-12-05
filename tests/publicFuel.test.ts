import { describe,it,expect,beforeEach,afterEach } from 'vitest';
import { app } from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import * as schema from '../src/db/schema';
import { aggregateFuel,fuelLevel,fuelLabel } from '../src/shared/publicFuel';

describe('Public fuel aggregation rules',()=>{
 const now=Date.parse('2026-12-05T03:00:00Z'),recent='2026-12-05T02:00:00Z';
 const sample=(volume:number|null,capacity=20000,recordedAt:string|null=recent,productMatches=true)=>({capacity,volumeMilliunits:volume===null?null:volume*1000,recordedAt,productMatches});
 it('aggregates full fuel grade totals and applies absolute red then capacity percentages',()=>{
  expect(aggregateFuel('Petrol',[sample(14000),sample(42000,50000)],now)).toEqual({name:'Petrol',litres:56000,percent:80,level:'green',recordedAt:recent.replace('Z','.000Z')});
  expect(fuelLevel(10000,20000)).toBe('red');expect(fuelLevel(10001,20000)).toBe('orange');
  expect(fuelLevel(12000,20000)).toBe('yellow');expect(fuelLevel(16000,20000)).toBe('green');
  expect(fuelLevel(0,20000)).toBe('red');expect(fuelLevel(20001,20000)).toBe('unknown');
  expect(fuelLabel('MS','Motor Spirit')).toBe('Petrol');expect(fuelLabel('HSD','High Speed Diesel')).toBe('Diesel');expect(fuelLabel('XP-95','Premium')).toBe('XP95');
 });
 it('never presents partial, future, invalid or outdated stock as known',()=>{
  for(const bad of [sample(null),sample(20001),sample(-1),sample(10000,20000,'2026-12-04T10:00:00Z'),sample(10000,20000,'2026-12-05T04:00:00Z'),sample(10000,20000,null),sample(10000,20000,recent,false)]){
   expect(aggregateFuel('Petrol',[sample(14000),bad],now)).toEqual({name:'Petrol',litres:null,percent:null,level:'unknown',recordedAt:null});
  }
  expect(aggregateFuel('Diesel',[sample(0)],now).litres).toBe(0);
 });
});

describe('Public fuel QR — anonymous opt-in, scope and stock integrity',()=>{
 let d1:any,env:any,admin:string;
 const base='/api/v1/public/fuel/outlets',settings='/api/v1/outlets/ro-1001/forecourt/public-fuel';
 async function req(path:string,method='GET',body?:any,token?:string){
  const r=await app.request(path,{method,headers:{'Content-Type':'application/json',Origin:'http://localhost:3000',...(token?{Cookie:token}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})},env);
  return {status:r.status,body:await r.json() as any,headers:r.headers};
 }
 async function login(email:string){
  const r=await app.request('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://localhost:3000'},body:JSON.stringify({email,password:'Password@123'})},env);
  expect(r.status).toBe(200);return r.headers.get('set-cookie')!.split(';')[0];
 }
 beforeEach(async()=>{d1=createLocalD1Database(':memory:');await seedDatabase(getDb(d1));env={DB:d1,ENVIRONMENT:'test',ALLOWED_ORIGINS:'http://localhost:3000'};admin=await login('admin@iocl.in');});
 afterEach(()=>d1?.close());
 const enable=()=>req(settings,'PUT',{enabled:true,version:0,confirmed:true},admin);
 const age=(hours:number)=>new Date(Date.now()-hours*3600000).toISOString();
 async function stockFixture(){
  const db=getDb(d1),now=age(1);
  await db.insert(schema.tanks).values({id:'test-tank-ms2',outletId:'ro-1001',tankNumber:99,name:'Second Petrol Tank',productId:'prod-ms',capacityLitres:50000,safeFillCapacityLitres:47500,minimumOperatingLevelLitres:1000,status:'ACTIVE',createdAt:now,updatedAt:now,createdBy:'user-admin'});
  await db.insert(schema.operationalShifts).values({id:'stock-qr-shift',outletId:'ro-1001',shiftTemplateId:'st-ro1-1',businessDate:now.slice(0,10),startedAt:now,status:'OPEN',openedByUserId:'user-admin',createdAt:now,updatedAt:now});
  async function reading(id:string,tankId:string,productId:string,litres:number,recordedAt=now){
   await db.insert(schema.tankStockReadings).values({id,operationalShiftId:'stock-qr-shift',outletId:'ro-1001',tankId,productId,readingType:'ADHOC',source:'MANUAL',productDipMmMilliunits:1000,waterDipMmMilliunits:0,grossObservedVolumeMilliunits:litres*1000,waterVolumeMilliunits:0,netProductVolumeMilliunits:litres*1000,recordedAt,recordedByUserId:'user-admin',notes:'internal-private-note',createdAt:now,updatedAt:now});
  }
  await reading('older','tank-ro1-1','prod-ms',5000,age(2));
  await reading('latest','tank-ro1-1','prod-ms',14000);
  await reading('second','test-tank-ms2','prod-ms',42000,age(1.5));
  await reading('diesel','tank-ro1-2','prod-hsd',8000);
  return reading;
 }
 it('starts private, requires explicit scoped permission, persists stable QR and disables public access immediately',async()=>{
  expect((await req(base)).body.data).toEqual({outlets:[],nextOffset:null});
  expect((await req(settings)).status).toBe(401);
  expect((await req(settings,'PUT',{enabled:true,version:0,confirmed:true})).status).toBe(401);
  expect((await req(settings,'GET',undefined,admin)).body.data.enabled).toBe(false);
  expect((await req(settings,'PUT',{enabled:true,version:0,confirmed:false},admin)).status).toBe(400);
  const dealer=await login('dealer.parkstreet@iocl.in');
  expect((await req('/api/v1/outlets/ro-1002/forecourt/public-fuel','PUT',{enabled:true,version:0,confirmed:true},dealer)).status).toBe(403);
  const published=await enable();expect(published.status,published.body.error?.message).toBe(200);
  const id=published.body.data.publicId;expect(id).toMatch(/^[0-9a-f-]{36}$/);expect(published.body.data.enabled).toBe(true);
  expect((await req(base+'/'+id)).status).toBe(200);
  expect((await req(base)).body.data.outlets).toHaveLength(1);
  expect((await req(base+'?q=Park')).body.data.outlets).toHaveLength(1);
  expect((await req(base+'?q=nonexistent')).body.data.outlets).toHaveLength(0);
  expect((await req(base+'?q=%25')).body.data.outlets).toHaveLength(0);
  expect((await req(base+'?offset=24')).body.data.outlets).toHaveLength(0);
  expect((await req(settings,'PUT',{enabled:false,version:0,confirmed:true},admin)).status).toBe(409);
  const disabled=await req(settings,'PUT',{enabled:false,version:1,confirmed:true},admin);expect(disabled.status).toBe(200);
  expect(disabled.body.data.publicId).toBe(id);
  expect((await req(base+'/'+id)).status).toBe(404);
  expect((await req(base)).body.data.outlets).toHaveLength(0);
  const republished=await req(settings,'PUT',{enabled:true,version:2,confirmed:true},admin);expect(republished.body.data.publicId).toBe(id);
  expect((await d1.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='PUBLIC_FUEL_PUBLICATION'").first()).n).toBe(3);
  await d1.prepare("UPDATE retail_outlets SET is_archived=1 WHERE id='ro-1001'").run();
  expect((await req(base+'/'+id)).status).toBe(404);
  expect((await req(base)).body.data.outlets).toHaveLength(0);
 });
 it('uses latest per-tank recorded readings, masks incomplete aggregates and returns only approved public shape',async()=>{
  const reading=await stockFixture();
  const p=await enable();expect(p.status,p.body.error?.message).toBe(200);
  const id=p.body.data.publicId;
  const result=await req(base+'/'+id);expect(result.status).toBe(200);expect(result.headers.get('cache-control')).toContain('no-store');
  expect(Object.keys(result.body.data).sort()).toEqual(['address','city','code','district','fuels','latitude','longitude','name','pincode','publicId'].sort());
  expect(result.body.data.fuels).toMatchObject([{name:'Petrol',litres:56000,percent:80,level:'green'},{name:'Diesel',litres:8000,percent:32,level:'red'},{name:'XP95',litres:null,percent:null,level:'unknown'}]);
  const payload=JSON.stringify(result.body);for(const privateValue of ['tank-ro1-1','test-tank-ms2','stock-qr-shift','internal-private-note','user-admin','capacity','productId','staff'])expect(payload).not.toContain(privateValue);
  await reading('newer','tank-ro1-1','prod-ms',10000,age(.5));
  expect((await req(base+'/'+id)).body.data.fuels[0]).toMatchObject({litres:52000,percent:74,level:'yellow'});
  await d1.prepare("UPDATE tank_stock_readings SET recorded_at=? WHERE id='second'").bind(age(13)).run();
  expect((await req(base+'/'+id)).body.data.fuels[0]).toEqual({name:'Petrol',litres:null,percent:null,level:'unknown',recordedAt:null});
  await d1.prepare("UPDATE tanks SET status='INACTIVE' WHERE id='test-tank-ms2'").run();
  expect((await req(base+'/'+id)).body.data.fuels[0]).toMatchObject({litres:10000,level:'red'});
 });
 it('fails closed before metadata migration and never exposes private stock',async()=>{
  await d1.prepare('DROP TABLE public_fuel_settings').run();
  expect((await req(base)).status).toBe(503);
 });
});

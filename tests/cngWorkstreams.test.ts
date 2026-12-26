import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import * as schema from '../src/db/schema';
import app from '../src/worker/app';
import {validateCngEvidence,cngConfigInput} from '../src/worker/services/cngWorkstreamService';
import {canConfigureCngMeters,type CngEvidence} from '../src/shared/cngWorkstream';
import {PERMISSIONS, ROLES} from '../src/shared/constants';
import {eq,and,sql} from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import {generateDsrPdf} from '../src/frontend/utils/dsrReportPdf';

const outlet='/api/v1/outlets/ro-1001', day='2026-10-15';
const meters=[{id:'M1',label:'CNG DU 1 / N1 & N2'},{id:'M2',label:'CNG DU 2 / N1'}];
const evidence:CngEvidence={readings:[{meterId:'M1',openingKg:'100.500',closingKg:'150.750'},{meterId:'M2',openingKg:'200',closingKg:'225'}],gridIntakeKg:'',openingStockKg:'',closingStockKg:'',receipts:[],notes:''};
describe('Independent CNG workstream',()=>{
 let local:ReturnType<typeof createLocalD1Database>,token:string;
 const call=async(path:string,method='GET',body?:unknown,auth=token)=>{
  const res=await app.request(path,{method,headers:{Authorization:'Bearer '+auth,Origin:'http://localhost:3000','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)},{DB:local});
  return {status:res.status,json:await res.json() as any};
 };
 const ok=async(path:string,method='GET',body?:unknown,status=200)=>{
  const r=await call(path,method,body);expect(r.status,JSON.stringify(r.json)).toBe(status);return r.json.data;
 };
 beforeEach(async()=>{
  local=createLocalD1Database(':memory:');const db=getDb(local);await seedDatabase(db);
  const password=crypto.randomUUID()+'Aa!9',email='cng-'+crypto.randomUUID()+'@example.invalid';
  await db.update(schema.users).set({email,passwordHash:bcrypt.hashSync(password,4)}).where(eq(schema.users.id,'user-admin'));
  token=(await call('/api/v1/auth/login','POST',{email,password},'')).json.data.token;
 });
 afterEach(()=>local.close());
 async function mapCng(){
  await getDb(local).delete(schema.outletProductPrices).where(and(eq(schema.outletProductPrices.outletId,'ro-1001'),eq(schema.outletProductPrices.productId,'prod-cng')));
  await getDb(local).insert(schema.outletProducts).values({id:'op-test-cng',outletId:'ro-1001',productId:'prod-cng',status:'ACTIVE',createdBy:'user-admin',createdAt:new Date().toISOString()});
  await ok(outlet+'/product-prices','POST',{productId:'prod-cng',pricePaisePerUnit:'104.00',effectiveFrom:'2026-10-01'},201);
 }
 async function open(date=day){return ok(outlet+'/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:date},201);}
 async function fillLiquid(id:string){
  const ws=(await ok(outlet+'/daily-operations?businessDate='+day)).shifts[0];
  const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
  const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
  await ok('/api/v1/shifts/'+id+'/tank-readings/batch','POST',{readings:tanks});
  await ok('/api/v1/shifts/'+id+'/readings/batch','POST',{readings:nozzles});
 }
 it('archives, restores and reopens CNG with an immutable audit history before finance',async()=>{
  await mapCng();await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:null});
  const s=await open(),base='/api/v1/shifts/'+s.id;
  const w=await ok(base+'/cng-workstream','PUT',{revision:0,evidence,finalize:true});
  const endpoint=base+'/cng-admin-correction';
  const action={confirm:true,outletId:'ro-1001',businessDate:day,revision:w.revision,reason:'Incorrect meter totals',action:'ARCHIVE'};
  expect((await call(endpoint,'POST',{...action,businessDate:'2026-10-16'})).status).toBe(400);
  const archived=await ok(endpoint,'POST',action);
  expect(archived.status).toBe('PENDING');expect(archived.evidence).toBeNull();expect(archived.netSalesKgMilliunits).toBeNull();
  expect((await ok(outlet+'/cng/daily-summary?businessDate='+day)).totalMfmSalesKgMilliunits).toBe(0);
  expect((await call(endpoint,'POST',action)).status).toBe(409);
  const preview=await ok(endpoint);expect(preview.restoreId).toBeTruthy();
  const restored=await ok(endpoint,'POST',{...action,revision:archived.revision,action:'RESTORE',sourceId:preview.restoreId});
  expect(restored.status).toBe('COMPLETED');expect(restored.evidence).toEqual(evidence);
  expect(restored.netSalesKgMilliunits).toBe(w.netSalesKgMilliunits);
  expect((await ok(outlet+'/cng/daily-summary?businessDate='+day)).totalMfmSalesKgMilliunits).toBe(75250);
  const reopened=await ok(endpoint,'POST',{...action,revision:restored.revision,action:'REOPEN'});
  expect(reopened.status).toBe('PENDING');expect(reopened.writable).toBe(true);expect(reopened.evidence).toEqual(evidence);
  expect((await ok(endpoint)).history.length).toBe(3);
  await expect(local.prepare('DELETE FROM cng_admin_corrections WHERE shift_id=?').bind(s.id).run()).rejects.toThrow();
 });
 it('non-CNG outlet has no workstream and no CNG pending status',async()=>{
  expect((await ok(outlet+'/cng/configuration')).applicable).toBe(false);
  const s=await open();
  expect(s.cngOperations).toBeUndefined();
  expect(await ok('/api/v1/shifts/'+s.id+'/cng-workstream')).toBeNull();
  expect((await ok(outlet+'/fuel/daily-summary?businessDate='+day)).cng).toBeUndefined();
  expect((await call(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:null})).status).toBe(409);
 });
 it('attaches only the selected open shift, closes liquid independently, defers gas, uses fixed price and closes finance',async()=>{
  await mapCng();const s=await open(),base='/api/v1/shifts/'+s.id;
  expect(s.cngOperations.supplyMode).toBe('LEGACY_MFM');
  await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:null});
  expect((await call(base+'/cng-workstream/attach','POST',{confirm:true,outletId:'ro-1001',businessDate:'2026-10-16'})).status).toBe(400);
  const w=await ok(base+'/cng-workstream/attach','POST',{confirm:true,outletId:'ro-1001',businessDate:day});
  expect(w.supplyMode).toBe('PIPELINE');expect(w.pricePaisePerUnit).toBe(10400);
  const draft={...evidence,readings:[evidence.readings[0],{meterId:'M2',openingKg:'200',closingKg:''}]};
  expect((await call(base+'/cng-workstream','PUT',{revision:0,evidence:draft,finalize:true})).status).toBe(409);
  const saved=await ok(base+'/cng-workstream','PUT',{revision:0,evidence:draft,finalize:false});
  expect(saved.status).toBe('PENDING');expect(saved.netSalesKgMilliunits).toBeNull();
  await fillLiquid(s.id);
  const closed=await ok(base+'/close-operations','POST',{confirm:true,deferReceipts:true});
  expect(closed.status).toBe('CLOSED');expect(closed.overallClosureStatus).toBe('PENDING');
  expect((await call(base+'/finalize-finance','POST',{confirm:true,varianceReason:'Test reviewed'})).status).toBe(409);
  const next=await open('2026-10-16');expect(next.cngOperations.supplyMode).toBe('PIPELINE');
  expect((await ok('/api/v1/shifts/'+next.id+'/cng-workstream')).status).toBe('PENDING');
  expect((await call(base+'/cng-workstream','PUT',{revision:0,evidence,finalize:true})).status).toBe(409);
  const completed=await ok(base+'/cng-workstream','PUT',{revision:saved.revision,evidence,finalize:true});
  expect(completed.netSalesKgMilliunits).toBe(75250);expect(completed.writable).toBe(false);
  expect((await call(base+'/cng-workstream','PUT',{revision:completed.revision,evidence,finalize:true})).status).toBe(409);
  const dsr=await ok(outlet+'/fuel/daily-summary?businessDate='+day);
  expect(dsr.cng.netSalesKgMilliunits).toBe(75250);expect(dsr.cng.revenuePaise).toBe(782600);
  expect(dsr.byProduct.some((p:any)=>p.productCode==='CNG')).toBe(false);
  const pdf=await generateDsrPdf({outletName:'Local test outlet',roCode:'TEST',days:[dsr],generatedAt:new Date().toISOString(),generatedBy:'Test',periodLabel:'Daily'});
  expect(new TextDecoder().decode(pdf.slice(0,4))).toBe('%PDF');
  expect((await ok(outlet+'/cng/daily-summary?businessDate='+day)).totalMfmSalesKgMilliunits).toBe(75250);
  expect(dsr.missingFields??[]).not.toContain('No opening tank reading');
  await ok(base+'/finalize-finance','POST',{confirm:true,varianceReason:'Test reviewed'});
  expect((await call(base+'/cng-admin-correction','POST',{confirm:true,revision:completed.revision,outletId:'ro-1001',businessDate:day,reason:'Should remain locked',action:'ARCHIVE'})).status).toBe(409);
  expect((await ok(base+'/cng-workstream')).netSalesKgMilliunits).toBe(75250);
  expect((await ok(base+'/finalize-receipts','POST',{confirm:true})).overallClosureStatus).toBe('CLOSED');
  expect((await getDb(local).select().from(schema.cngShiftLogs)).length).toBe(0);
 });
 it('explicitly updates only a blank open shift snapshot, preserving saved evidence and price',async()=>{
  await mapCng();let conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:null});
  const s=await open(),base='/api/v1/shifts/'+s.id;
  const old=await ok(base+'/cng-workstream');
  const expanded=Array.from({length:8},(_,i)=>({id:'N'+(i+1),label:'Independent nozzle '+(i+1)}));
  conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters:expanded,expectedUpdatedAt:conf.updatedAt});
  const pending=await ok(base+'/cng-workstream');
  expect(pending.meters).toEqual(meters);expect(pending.replacementConfiguration.meters).toEqual(expanded);
  const req={confirm:true,outletId:'ro-1001',businessDate:day,revision:old.revision,configurationUpdatedAt:conf.updatedAt};
  const endpoint=base+'/cng-workstream/reconfigure';
  expect((await call(endpoint,'POST',{...req,businessDate:'2026-10-16'})).status).toBe(400);
  expect((await call(endpoint,'POST',{...req,revision:old.revision+1})).status).toBe(409);
  expect((await call(endpoint,'POST',{...req,configurationUpdatedAt:'stale'})).status).toBe(409);
  const updated=await ok(endpoint,'POST',req);
  expect(updated.meters).toEqual(expanded);expect(updated.evidence).toBeNull();expect(updated.revision).toBe(old.revision+1);expect(updated.pricePaisePerUnit).toBe(old.pricePaisePerUnit);
  expect(updated.replacementConfiguration).toBeUndefined();
  expect((await call(endpoint,'POST',req)).status).toBe(409);
  const newEvidence={...evidence,readings:expanded.map(m=>({meterId:m.id,openingKg:'100',closingKg:'110'}))};
  const draft=await ok(base+'/cng-workstream','PUT',{revision:updated.revision,evidence:newEvidence,finalize:false});
  conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:conf.updatedAt});
  expect((await call(endpoint,'POST',{...req,revision:draft.revision,configurationUpdatedAt:conf.updatedAt})).status).toBe(409);
  const retained=await ok(base+'/cng-workstream');expect(retained.evidence).toEqual(newEvidence);expect(retained.meters).toEqual(expanded);expect(retained.replacementConfiguration).toBeUndefined();
  const completed=await ok(base+'/cng-workstream','PUT',{revision:draft.revision,evidence:newEvidence,finalize:true});
  expect(completed.netSalesKgMilliunits).toBe(80000);
  expect((await call(endpoint,'POST',{...req,revision:completed.revision,configurationUpdatedAt:conf.updatedAt})).status).toBe(409);
 });
 it('updates a blank CNG snapshot after liquid closure only while deferred finance is pending',async()=>{
  await mapCng();let conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:null});
  const s=await open(),base='/api/v1/shifts/'+s.id;
  await fillLiquid(s.id);
  const closed=await ok(base+'/close-operations','POST',{confirm:true,deferReceipts:true});
  expect(closed.status).toBe('CLOSED');expect(closed.overallClosureStatus).toBe('PENDING');
  const expanded=Array.from({length:8},(_,i)=>({id:'NOZZLE-'+(i+1),label:'Independent nozzle '+(i+1)}));
  conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters:expanded,expectedUpdatedAt:conf.updatedAt});
  const next=await open('2026-10-16');
  const pending=await ok(base+'/cng-workstream');
  expect(pending.writable).toBe(true);expect(pending.evidence).toBeNull();expect(pending.replacementConfiguration.meters).toEqual(expanded);
  const req={confirm:true,outletId:'ro-1001',businessDate:day,revision:pending.revision,configurationUpdatedAt:conf.updatedAt};
  const endpoint=base+'/cng-workstream/reconfigure';
  const db=getDb(local);
  const before=await db.all(sql`SELECT * FROM operational_shifts WHERE id=${s.id}`);
  const finance=await db.all(sql`SELECT * FROM deferred_shift_finance WHERE operational_shift_id=${s.id}`);
  const updated=await ok(endpoint,'POST',req);
  expect(updated.meters).toEqual(expanded);expect(updated.evidence).toBeNull();expect(updated.pricePaisePerUnit).toBe(pending.pricePaisePerUnit);
  expect(await db.all(sql`SELECT * FROM operational_shifts WHERE id=${s.id}`)).toEqual(before);
  expect(await db.all(sql`SELECT * FROM deferred_shift_finance WHERE operational_shift_id=${s.id}`)).toEqual(finance);
  expect((await ok('/api/v1/shifts/'+next.id+'/cng-workstream')).revision).toBe(0);
  const newEvidence={...evidence,readings:expanded.map(m=>({meterId:m.id,openingKg:'100',closingKg:'110'}))};
  const draft=await ok(base+'/cng-workstream','PUT',{revision:updated.revision,evidence:newEvidence,finalize:false});
  conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters,expectedUpdatedAt:conf.updatedAt});
  expect((await call(endpoint,'POST',{...req,revision:draft.revision,configurationUpdatedAt:conf.updatedAt})).status).toBe(409);
  expect((await ok(base+'/cng-workstream')).evidence).toEqual(newEvidence);
  expect((await ok(base+'/cng-workstream','PUT',{revision:draft.revision,evidence:newEvidence,finalize:true})).netSalesKgMilliunits).toBe(80000);
  expect((await call(endpoint,'POST',{...req,revision:draft.revision+1,configurationUpdatedAt:conf.updatedAt})).status).toBe(409);
 });
 it('snapshots cascade setup and lets a scoped CSP manager finalize actual KG evidence',async()=>{
  await mapCng();const conf=await ok(outlet+'/cng/configuration','PUT',{supplyMode:'CASCADE',meters,expectedUpdatedAt:null});
  const s=await open(),base='/api/v1/shifts/'+s.id;
  expect(s.cngOperations.supplyMode).toBe('CASCADE');
  const w=await ok(base+'/cng-workstream');
  await ok(outlet+'/cng/configuration','PUT',{supplyMode:'PIPELINE',meters:[meters[0]],expectedUpdatedAt:conf.updatedAt});
  expect((await ok(base+'/cng-workstream')).meters).toEqual(meters);
  const manager={empCode:'CNG-CSP',name:'Test CSP Manager',email:'cng-manager@example.invalid',phone:'1234567890',password:crypto.randomUUID()+'Aa!9',roleCodes:['CSP_MANAGER'],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
  await ok('/api/v1/users','POST',manager,201);
  const auth=(await call('/api/v1/auth/login','POST',{email:manager.email,password:manager.password},'')).json.data.token;
  const cascade={...evidence,openingStockKg:'100',closingStockKg:'49.75',receipts:[{reference:'DEL-1',receivedKg:'25'}]};
  const result=await call(base+'/cng-workstream','PUT',{revision:w.revision,evidence:cascade,finalize:true},auth);
  expect(result.status,JSON.stringify(result.json)).toBe(200);
  expect(result.json.data.status).toBe('COMPLETED');
  expect(result.json.data.netSalesKgMilliunits).toBe(75250);
  expect((await call(base+'/cng-admin-correction','GET',undefined,auth)).status).toBe(403);
  expect((await call(base+'/cng-admin-correction','POST',{confirm:true,revision:result.json.data.revision,outletId:'ro-1001',businessDate:day,reason:'Unauthorized attempt',action:'ARCHIVE'},auth)).status).toBe(403);
  expect((await call('/api/v1/outlets/ro-1002/cng/configuration','GET',undefined,auth)).status).toBe(403);
 });
 it('delegates CNG-only configuration, attachment and blank correction to an assigned CSP manager',async()=>{
  await mapCng();
  const s=await open(),base='/api/v1/shifts/'+s.id;
  const createManager=async(role:'CSP_MANAGER'|'DEALER_MANAGER',outletId:string,suffix:string)=>{
   const manager={empCode:'CNG-MAN-'+suffix,name:'Local Test Manager',email:'cng-'+suffix+'@example.invalid',phone:'1234567890',password:crypto.randomUUID()+'Aa!9',roleCodes:[role],initialScope:{scopeLevel:'OUTLET',outletId}};
   await ok('/api/v1/users','POST',manager,201);
   const login=await call('/api/v1/auth/login','POST',{email:manager.email,password:manager.password},'');
   expect(login.status).toBe(200);
   return login.json.data.token as string;
  };
  const manager=await createManager('CSP_MANAGER','ro-1001','own'),foreign=await createManager('CSP_MANAGER','ro-1002','foreign'),dealer=await createManager('DEALER_MANAGER','ro-1001','dealer');
  const me=(await call('/api/v1/auth/me','GET',undefined,manager)).json.data;
  expect(canConfigureCngMeters(me)).toBe(true);
  expect(me.permissions).not.toContain(PERMISSIONS.NOZZLES_WRITE);
  const configInput={supplyMode:'PIPELINE',meters,expectedUpdatedAt:null};
  const attachInput={confirm:true,outletId:'ro-1001',businessDate:day};
  for(const denied of [foreign,dealer]){
   expect((await call(outlet+'/cng/configuration','PUT',configInput,denied)).status).toBe(403);
   expect((await call(base+'/cng-workstream/attach','POST',attachInput,denied)).status).toBe(403);
  }
  const configure=await call(outlet+'/cng/configuration','PUT',configInput,manager);
  expect(configure.status,JSON.stringify(configure.json)).toBe(200);
  const attached=await call(base+'/cng-workstream/attach','POST',attachInput,manager);
  expect(attached.status,JSON.stringify(attached.json)).toBe(200);
  expect(attached.json.data.meters).toEqual(meters);
  const expanded=[...meters,{id:'M3',label:'Independent third meter'}];
  // The optimistic timestamp is only millisecond-resolution; ensure a distinct revision.
  const changed=await call(outlet+'/cng/configuration','PUT',{...configInput,meters:expanded,expectedUpdatedAt:configure.json.data.updatedAt},manager);
  expect(changed.status,JSON.stringify(changed.json)).toBe(200);
  const updateInput={...attachInput,revision:attached.json.data.revision,configurationUpdatedAt:changed.json.data.updatedAt};
  for(const denied of [foreign,dealer])expect((await call(base+'/cng-workstream/reconfigure','POST',updateInput,denied)).status).toBe(403);
  const corrected=await call(base+'/cng-workstream/reconfigure','POST',updateInput,manager);
  expect(corrected.status,JSON.stringify(corrected.json)).toBe(200);
  expect(corrected.json.data.meters).toEqual(expanded);
  expect(corrected.json.data.evidence).toBeNull();
  // The delegation does not confer general liquid nozzle or user administration.
  expect((await call('/api/v1/nozzles/missing','PUT',{},manager)).status).toBe(403);
  expect((await call('/api/v1/users','GET',undefined,manager)).status).toBe(403);
  expect((await call('/api/v1/outlets/ro-1002/cng/configuration','PUT',configInput,manager)).status).toBe(403);
 });
 it('does not delegate configuration to read-only, unscoped, or other operational roles',()=>{
  const manager={roles:[ROLES.CSP_MANAGER],permissions:[PERMISSIONS.CNG_OPERATIONS_READ,PERMISSIONS.CNG_OPERATIONS_WRITE],primaryScope:'OUTLET' as const,isGlobalScope:false};
  expect(canConfigureCngMeters(manager)).toBe(true);
  expect(canConfigureCngMeters({...manager,permissions:[PERMISSIONS.CNG_OPERATIONS_READ]})).toBe(false);
  expect(canConfigureCngMeters({...manager,roles:[ROLES.DEALER_MANAGER]})).toBe(false);
  expect(canConfigureCngMeters({...manager,primaryScope:'GLOBAL',isGlobalScope:true})).toBe(false);
  expect(canConfigureCngMeters(null)).toBe(false);
  expect(canConfigureCngMeters({...manager,roles:[ROLES.ADMIN],permissions:[]})).toBe(true);
 });
 it('validates cascade stock in KG and prohibits duplicate meters or receipts',()=>{
  expect(cngConfigInput.safeParse({supplyMode:'PIPELINE',meters:[meters[0],{id:'m1',label:'different'}],expectedUpdatedAt:null}).success).toBe(false);
  const cascade={...evidence,openingStockKg:'100',closingStockKg:'49.75',receipts:[{reference:'DEL-1',receivedKg:'25'}]};
  expect(validateCngEvidence('CASCADE',meters,cascade,true).sales).toBe(75250);
  expect(()=>validateCngEvidence('PIPELINE',meters,cascade,true)).toThrow();
  expect(()=>validateCngEvidence('CASCADE',meters,{...cascade,closingStockKg:'48'},true)).toThrow();
  expect(()=>validateCngEvidence('CASCADE',meters,{...cascade,receipts:[...cascade.receipts,...cascade.receipts]},true)).toThrow();
  expect(()=>validateCngEvidence('PIPELINE',meters,{...evidence,readings:[evidence.readings[0],evidence.readings[0]]},true)).toThrow();
 });
});

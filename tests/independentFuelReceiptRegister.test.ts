import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';
import {eq} from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import app from '../src/worker/app';
import * as schema from '../src/db/schema';
import {emptyIndependentLine,independentReceiptError,independentReceiptSchema,type IndependentReceiptInput} from '../src/shared/independentFuelReceipt';
import {independentReceiptPdf} from '../src/frontend/utils/independentReceiptPdf';
import {PDFDocument} from 'pdf-lib';
describe('Independent fuel receipt document register',()=>{
 let db:ReturnType<typeof createLocalD1Database>,file:string,token:string;
 const base='/api/v1/outlets/ro-1001/independent-fuel-receipts';
 async function req(path:string,method='GET',body?:unknown,auth=token){
   const headers:Record<string,string>={Authorization:'Bearer '+auth,Origin:'http://localhost:3000'};
   if(body!==undefined)headers['Content-Type']='application/json';
   return app.request(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)},{DB:db});
 }
 beforeEach(async()=>{
   file='./.sqlite/independent_receipt_'+crypto.randomUUID()+'.db';
   db=createLocalD1Database(file,{throughMigration:'additive/0055_independent_fuel_receipts.sql'});
   const orm=getDb(db);await seedDatabase(orm);
   const email='independent-'+crypto.randomUUID()+'@example.invalid',password=crypto.randomUUID()+'Aa!9';
   await orm.update(schema.users).set({email,passwordHash:bcrypt.hashSync(password,4)}).where(eq(schema.users.id,'user-admin'));
   const login=await req('/api/v1/auth/login','POST',{email,password},'');expect(login.status).toBe(200);token=(await login.json() as any).data.token;
 });
 afterEach(()=>{try{db.close();}catch{}for(const ext of ['', '-wal','-shm'])try{fs.unlinkSync(file+ext);}catch{}});
 const data=():IndependentReceiptInput=>({ttNumber:'TT-INDEPENDENT',invoiceNumber:'INV-INDEPENDENT-1',invoiceDate:'2026-10-15',arrivalAt:'2026-10-15T21:00',startAt:'2026-10-15T21:20',endAt:'2026-10-16T01:00',seal:'INTACT',sealNote:'',remarks:'Delivery spans midnight',lines:[{...emptyIndependentLine(),tankId:'tank-ro1-1',invoiceQty:'1000',preDip:'500',preWater:'0',preAt:'2026-10-15T21:10',postDip:'600',postWater:'0',postAt:'2026-10-16T01:15',density:'740',invoiceDensity:'740',temperature:'25',receivedQty:'1000',source:'Verified unloading record ref 123',allocations:[{date:'2026-10-15',qty:'600'},{date:'2026-10-16',qty:'400'}]}]});
 it('saves, edits and reviews cross-day evidence with no operational shift; rejects duplicate and stale edits',async()=>{
   expect((await req(base+'?from=2026-10-15&to=2026-10-16','GET',undefined,'')).status).toBe(401);
   const empty=await req(base+'?from=2026-10-15&to=2026-10-16');expect(empty.status).toBe(200);
   const d=data();const result=await req(base,'POST',{payload:d});expect(result.status,await result.clone().text()).toBe(201);
   const saved=(await result.json() as any).data;expect(saved.status).toBe('DRAFT');expect(saved.revision).toBe(1);
   expect((await req(base,'POST',{payload:d})).status).toBe(409);
   const changed={...d,remarks:'Updated documentary evidence'};
   const updated=await req(base+'/'+saved.id,'PATCH',{payload:changed,expectedRevision:1,reason:'Corrected remarks'});expect(updated.status,await updated.clone().text()).toBe(200);
   expect((await req(base+'/'+saved.id,'PATCH',{payload:d,expectedRevision:1,reason:'Stale edit'})).status).toBe(409);
   const bad=data();bad.lines[0].allocations[1].qty='399';
   expect((await req(base+'/'+saved.id,'PATCH',{payload:bad,expectedRevision:2,reason:'Review evidence',review:true,confirm:true})).status).toBe(400);
   const reviewed=await req(base+'/'+saved.id,'PATCH',{payload:changed,expectedRevision:2,reason:'Reviewed evidence',review:true,confirm:true});expect(reviewed.status,await reviewed.clone().text()).toBe(200);
   const record=(await reviewed.json() as any).data;expect(record.status).toBe('REVIEWED');
   expect((await req(base+'/'+saved.id,'PATCH',{payload:d,expectedRevision:3,reason:'Locked edit'})).status).toBe(409);
   const nextDate=await req(base+'?from=2026-10-16&to=2026-10-16');expect((await nextDate.json() as any).data.records[0].id).toBe(saved.id);
   expect((await getDb(db).select().from(schema.operationalShifts)).length).toBe(0);
   expect((await getDb(db).select().from(schema.fuelReceipts)).length).toBe(0);
   expect((await getDb(db).select().from(schema.shiftStockReconciliations)).length).toBe(0);
   const pdf=await independentReceiptPdf([record],'COCO Test','1001','Receipt document');expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
 });
 it('lists original historical receipts in the same outlet register without duplicating invoices or stock',async()=>{
   const date='2026-10-15';
   const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:date});
   expect(opened.status,await opened.clone().text()).toBe(201);
   const shift=(await opened.json() as any).data;
   const created=await req('/api/v1/shifts/'+shift.id+'/fuel-receipts','POST',{ttNumber:'TT-ORIGINAL',invoiceNumber:'OLD-001',invoiceDate:date,arrivalAt:date+'T06:30:00+05:30',sealVerified:true,lines:[{tankId:'tank-ro1-1',productId:'prod-ms',invoiceQuantity:'1000.000'}]});
   expect(created.status,await created.clone().text()).toBe(201);
   const original=(await created.json() as any).data;
   const listing=await req(base+'?from='+date+'&to='+date);
   expect(listing.status,await listing.clone().text()).toBe(200);
   const data=(await listing.json() as any).data;
   expect(data.records).toHaveLength(0);expect(data.legacyReceipts).toHaveLength(1);
   expect(data.legacyReceipts[0]).toMatchObject({id:original.id,outletId:'ro-1001',shiftId:shift.id,businessDate:date,invoiceNumber:'OLD-001',invoiceQuantityMilliunits:1000000,tankCount:1,status:'ARRIVED'});
   const future=await req(base+'?from=2026-10-16&to=2026-10-16');
   expect((await future.json() as any).data.legacyReceipts[0].id).toBe(original.id);
   const other=await req('/api/v1/outlets/ro-1002/independent-fuel-receipts?from='+date+'&to='+date);
   expect(other.status).toBe(200);expect((await other.json() as any).data.legacyReceipts).toHaveLength(0);
   expect((await getDb(db).select().from(schema.fuelReceipts)).length).toBe(1);
   expect((await getDb(db).select().from(schema.shiftStockReconciliations)).length).toBe(0);
 });
 it('rejects future and reversed timestamps, duplicate dates and invalid water dip',()=>{
   const now=Date.parse('2026-10-17T00:00:00Z');
   const valid=data();expect(independentReceiptSchema.safeParse(valid).success).toBe(true);expect(independentReceiptError(valid,true,now)).toBeNull();
   const bad=data();bad.lines[0].preWater='501';expect(independentReceiptError(bad,true,now)).toContain('Water dip');
   const reversed=data();reversed.lines[0].postAt='2026-10-15T20:00';expect(independentReceiptError(reversed,true,now)).toContain('POST dip');
   const duplicate=data();duplicate.lines[0].allocations[1].date='2026-10-15';expect(independentReceiptError(duplicate,true,now)).toContain('unique');
   expect(independentReceiptError(valid,true,Date.parse('2026-10-14T00:00:00Z'))).toContain('future');
 });
});

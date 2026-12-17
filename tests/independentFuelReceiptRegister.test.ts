import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';
import {eq} from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import {createLocalD1Database} from '../src/db/localD1';
import {getDb} from '../src/db';
import {seedDatabase} from '../src/db/seed';
import app from '../src/worker/app';
import * as schema from '../src/db/schema';
import {emptyIndependentLine,independentReceiptError,independentReceiptIssues,independentReceiptSchema,type IndependentReceiptInput} from '../src/shared/independentFuelReceipt';
import {independentReceiptPdf} from '../src/frontend/utils/independentReceiptPdf';
import {PDFDocument} from 'pdf-lib';
import {provisionalIndependentDsrRows} from '../src/frontend/utils/dailyReadingPresentation';
import type {DailyFuelSummary} from '../src/shared/types';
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
 it('identifies each tank allocation mismatch without weakening review validation',()=>{
   const now=Date.parse('2026-12-17T12:00:00Z');
   const d=data();
   d.lines=['4000','5000','5000'].map((invoiceQty,i)=>({...d.lines[0],tankId:'tank-'+i,invoiceQty,receivedQty:['3880','4776','4690'][i],allocations:[{date:'2026-10-15',qty:invoiceQty}]}));
   const issues=independentReceiptIssues(d,true,now);
   expect(issues.map(x=>x.path)).toEqual(['lines.0.allocations','lines.1.allocations','lines.2.allocations']);
   expect(issues[0].message).toContain('4000.000 L');
   expect(issues[0].message).toContain('3880.000 L');
   expect(independentReceiptError(d,true,now)).toContain('Date allocation total');
   d.lines.forEach(l=>{l.allocations[0].qty=l.receivedQty;});
   expect(independentReceiptIssues(d,true,now)).toEqual([]);
 });
 it('reports missing measured fields and missing allocations; permits incomplete drafts',()=>{
   const d=data();const now=Date.parse('2026-10-17T00:00:00Z');
   d.lines[0].preWater='';d.lines[0].postWater='';d.lines[0].receivedQty='';d.lines[0].allocations=[];
   expect(independentReceiptIssues(d,true,now).map(i=>i.path)).toEqual(['lines.0.preWater','lines.0.postWater','lines.0.receivedQty','lines.0.allocations']);
   expect(independentReceiptIssues(d,false,now)).toEqual([]);
   d.lines[0].allocations=[{date:'2026-10-15',qty:'1000'}];
   expect(independentReceiptIssues(d,true,now).map(i=>i.path)).toContain('lines.0.receivedQty');
 });
 it('keeps recorded zero water dips valid and uses invoice basis only with historical evidence',()=>{
   const d=data();const now=Date.parse('2026-12-17T00:00:00Z');
   expect(independentReceiptIssues(d,true,now)).toEqual([]);
   d.arrivalAt='2026-12-02T21:00';d.startAt='2026-12-02T21:20';d.endAt='2026-12-02T22:00';
   const l=d.lines[0];l.quantityBasis='INVOICE';l.preAt='';l.postAt='';l.preDip='';l.postDip='';l.receivedQty='';l.missingDipReason='Historical dip records missing';l.allocations=[{date:'2026-12-02',qty:'1000'}];
   expect(independentReceiptIssues(d,true,now)).toEqual([]);
   l.receivedQty='1000';expect(independentReceiptIssues(d,true,now).map(i=>i.path)).toContain('lines.0.receivedQty');
 });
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
   const report=await req('/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate=2026-10-16');expect(report.status).toBe(200);
   expect((await report.json() as any).data.independentIncoming).toMatchObject({status:'AVAILABLE',reviewedReceiptCount:1,byProduct:[{productId:'prod-ms',quantityMilliunits:400000}]});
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
 it('continues December original pending receipts independently with evidence, original ID and no stock posting',async()=>{
   const date='2026-12-01';
   const opened=await req('/api/v1/outlets/ro-1001/shifts/open','POST',{shiftTemplateId:'st-ro1-1',businessDate:date});
   expect(opened.status,await opened.clone().text()).toBe(201);
   const shift=(await opened.json() as any).data;
   const created=await req('/api/v1/shifts/'+shift.id+'/fuel-receipts','POST',{ttNumber:'TT-DEC',invoiceNumber:'DEC-001',invoiceDate:date,arrivalAt:date+'T06:30:00+05:30',sealVerified:true,lines:[{tankId:'tank-ro1-1',productId:'prod-ms',invoiceQuantity:'1000.000'}]});
   expect(created.status,await created.clone().text()).toBe(201);
   const old=(await created.json() as any).data;
   const oldStatus='/api/v1/fuel-receipts/'+old.id+'/status';
   expect((await req(oldStatus,'PATCH',{status:'VERIFIED'})).status).toBe(200);
   const pre=await req('/api/v1/shifts/'+shift.id+'/tank-readings','POST',{tankId:'tank-ro1-1',readingType:'PRE_RECEIPT',source:'MANUAL',productDipMm:'500.000',waterDipMm:'0.000'});
   expect(pre.status,await pre.clone().text()).toBe(201);
   const preRow=(await pre.json() as any).data;
   expect((await req('/api/v1/fuel-receipt-lines/'+old.lines[0].id,'PATCH',{preDecantReadingId:preRow.id,density:'740',invoiceDensity:'740',temperature:'25'})).status).toBe(200);
   const source=base+'/original/'+old.id;
   const detail=await req(source);expect(detail.status,await detail.clone().text()).toBe(200);
   expect((await detail.json() as any).data.readings[0].preId).toBe(preRow.id);
   const denied=await req('/api/v1/outlets/ro-1002/independent-fuel-receipts/original/'+old.id+'/continue','POST',{});expect(denied.status).toBe(404);
   const imported=await req(source+'/continue','POST',{});expect(imported.status,await imported.clone().text()).toBe(201);
   const record=(await imported.json() as any).data;
   expect(record.id).toBe('ifr-legacy-'+old.id);expect(record.payload.lines[0]).toMatchObject({preDip:'500.000',preWater:'0.000',receivedQty:'',allocations:[]});
   const again=await req(source+'/continue','POST',{});expect(again.status).toBe(200);expect((await again.json() as any).data.id).toBe(record.id);
   const listing=await req(base+'?from='+date+'&to='+date);const list=(await listing.json() as any).data;
   expect(list.legacyReceipts).toHaveLength(0);expect(list.records).toHaveLength(1);
   expect((await req(oldStatus,'PATCH',{status:'CANCELLED',cancellationReason:'Old workflow attempt'})).status).toBe(409);
   const edit=await req(base+'/'+record.id,'PATCH',{payload:{...record.payload,remarks:'Verified documentary details'},expectedRevision:1,reason:'Continue receipt independently'});expect(edit.status,await edit.clone().text()).toBe(200);
   const invalid={...record.payload,lines:record.payload.lines.map((l:any)=>({...l,invoiceQty:'999'}))};
   expect((await req(base+'/'+record.id,'PATCH',{payload:invalid,expectedRevision:2,reason:'Invalid invoice allocation'})).status).toBe(400);
   const ws=(await (await req('/api/v1/outlets/ro-1001/daily-operations?businessDate='+date)).json() as any).data.shifts[0];
   const tanks=ws.tanks.flatMap((t:any)=>['OPENING','CLOSING'].map(readingType=>({tankId:t.tankId,readingType,source:'MANUAL',productDipMm:'1000.000',waterDipMm:'0.000'})));
   const nozzles=ws.nozzles.map((n:any)=>({nozzleId:n.nozzleId,openingTotalizer:n.suggestedOpeningTotalizer||'0.000',closingTotalizer:(Number(n.suggestedOpeningTotalizer||'0.000')+100).toFixed(3),testingQuantity:'0.000'}));
   const shiftBase='/api/v1/shifts/'+shift.id;
   expect((await req(shiftBase+'/tank-readings/batch','POST',{readings:tanks})).status).toBe(200);
   expect((await req(shiftBase+'/readings/batch','POST',{readings:nozzles})).status).toBe(200);
   const closed=await req(shiftBase+'/close-operations','POST',{confirm:true,deferReceipts:false});expect(closed.status,await closed.clone().text()).toBe(200);
   expect((await closed.json() as any).data.deferredReceiptStatus).toBe('PENDING');
   const pendingSummary=(await (await req('/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate='+date)).json() as any).data;
   expect(pendingSummary.independentReceiptWorkflow).toBe(true);
   expect(pendingSummary.shifts[0].overallClosureStatus).toBe('PENDING');
   expect(pendingSummary.separateStockReviewWarnings.some((v:string)=>v.includes('TT-DEC'))).toBe(true);
   expect(pendingSummary.completion.reconciliationComplete).toBe(false);
   // Explicit fixture-only verified finance evidence exercises the same closed historical state as COCO 33.
   const financeRepo=(await req(shiftBase+'/finalize-finance','POST',{confirm:true,varianceReason:'Fixture verified collection variance'}));
   expect(financeRepo.status,await financeRepo.clone().text()).toBe(200);
   const finished=(await (await req('/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate='+date)).json() as any).data;
   expect(finished.shifts[0].overallClosureStatus).toBe('CLOSED');
   expect(finished.shifts[0].deferredReceiptStatus).toBe('PENDING');
   expect(finished.completion.reconciliationComplete).toBe(false);
   expect(finished.operationalDsrStatus).not.toBe('COMPLETED');
   expect((await (await req(shiftBase)).json() as any).data.overallClosureStatus).toBe('CLOSED');
   // Add a second petrol tank after daily readings are closed. Independent receipt
   // documentation does not require a new shift or new operational snapshot.
   const [template]=await getDb(db).select().from(schema.tanks).where(eq(schema.tanks.id,'tank-ro1-1'));
   await getDb(db).insert(schema.tanks).values({...template,id:'tank-ro1-split-test',tankNumber:99,name:'Second petrol receiving tank'});
   const split={...record.payload,lines:[{...record.payload.lines[0],invoiceQty:'600'},{...emptyIndependentLine(),tankId:'tank-ro1-split-test',invoiceQty:'400'}]};
   const allocation=await req(base+'/'+record.id,'PATCH',{payload:split,expectedRevision:2,reason:'Correct tank-wise invoice allocation'});
   expect(allocation.status,await allocation.clone().text()).toBe(200);
   const savedAllocation=(await allocation.json() as any).data;
   expect(savedAllocation.payload.lines).toHaveLength(2);expect(savedAllocation.payload.lines[0].preDip).toBe('500.000');
   const originals=await getDb(db).select().from(schema.fuelReceipts);expect(originals).toHaveLength(1);expect(originals[0].status).toBe('VERIFIED');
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

describe('Historical invoice basis',()=>{
 const d=():IndependentReceiptInput=>({ttNumber:'TT-1',invoiceNumber:'INV-1',invoiceDate:'2026-12-01',arrivalAt:'2026-12-01T20:30',startAt:'2026-12-01T20:45',endAt:'2026-12-01T21:10',seal:'INTACT',sealNote:'',remarks:'',lines:[{...emptyIndependentLine(),tankId:'tank-ro1-1',invoiceQty:'8100',quantityBasis:'INVOICE',missingDipReason:'Historical dips unavailable',source:'Original invoice and delivery register',allocations:[{date:'2026-12-01',qty:'8100'}]}]});
 const now=Date.parse('2026-12-20T00:00:00Z');
 it('accepts historical invoice evidence without fabricating dips or measured quantity',()=>{const v=d();expect(independentReceiptError(independentReceiptSchema.parse(v),true,now)).toBeNull();});
 it('rejects false measured quantities, missing reason, and mismatched allocations',()=>{let v=d();v.lines[0].receivedQty='8100';expect(independentReceiptError(v,true,now)).not.toBeNull();v=d();v.lines[0].missingDipReason='';expect(independentReceiptError(v,true,now)).not.toBeNull();v=d();v.lines[0].allocations[0].qty='8099';expect(independentReceiptError(v,true,now)).not.toBeNull();});
 it('does not relax the standard measured review or allow future regular receipts to use the historical exception',()=>{let v=d();v.lines[0].quantityBasis='MEASURED';expect(independentReceiptError(v,true,now)).not.toBeNull();v=d();v.arrivalAt='2026-12-16T20:30';v.startAt='2026-12-16T20:45';v.endAt='2026-12-16T21:10';v.lines[0].allocations[0].date='2026-12-16';expect(independentReceiptError(v,true,now)).not.toBeNull();});
});

describe('Provisional combined DSR',()=>{
 const day=()=>({businessDate:'2026-12-01',independentIncoming:{status:'AVAILABLE',reviewedReceiptCount:1,byProduct:[{productId:'prod-ms',productName:'Petrol',quantityMilliunits:8100000,invoiceBasisMilliunits:8100000}]},byProduct:[{productId:'prod-ms',productName:'Petrol',unit:'LITRE',status:'COMPLETE',missingFields:[],receiptsMilliunits:0,openingStockMilliunits:5000000,netSalesMilliunits:3000000,physicalClosingMilliunits:10080000,tankReadings:[{readingType:'OPENING'},{readingType:'CLOSING'}],nozzleReadings:[{openingTotalizerMilliunits:0,closingTotalizerMilliunits:3000000}]}]}) as unknown as DailyFuelSummary;
 it('computes invoice-basis daily variance from shift readings without modifying the official summary',()=>{const d=day();const rows=provisionalIndependentDsrRows([d]);expect(rows[0]).toEqual(['2026-12-01','Petrol','8100.000','8100.000','10100.000','-20.000','Includes invoice basis']);expect(d.byProduct[0].receiptsMilliunits).toBe(0);});
 it('does not show gain/loss when a closing dip or meter is missing',()=>{let d=day();d.byProduct[0].missingFields=['No closing tank reading'];expect(provisionalIndependentDsrRows([d])[0][5]).toBe('Not recorded');d=day();d.byProduct[0].nozzleReadings[0].closingTotalizerMilliunits=null;expect(provisionalIndependentDsrRows([d])[0][5]).toBe('Not recorded');});
});

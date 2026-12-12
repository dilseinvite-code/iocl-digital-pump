// Browser-only test: every API read/write is intercepted. Never contacts the production API.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base='http://127.0.0.1:4173', shiftId='qa-shift', outletId='qa-outlet';
const outlet={id:outletId,roCode:'000000',name:'QA Outlet',status:'ACTIVE',outletType:'COCO',stateId:'qa-state',stateName:'QA',divisionId:'qa-div',divisionName:'QA',salesAreaId:'qa-area',salesAreaName:'QA'};
const user={user:{id:'qa-admin',name:'QA Admin',empCode:'QA',email:'qa@example.invalid'},roles:['ADMIN'],permissions:[],isGlobalAdmin:true,isGlobalScope:true,primaryScope:'GLOBAL',scopes:[]};
const shift={id:shiftId,outletId,businessDate:'2026-11-30',shiftTemplateId:'qa-general',shiftTemplateName:'General Shift',status:'CLOSED',deferredReceiptStatus:'PENDING',deferredFinancialStatus:'COMPLETED'};
const prefix='/api/v1/shifts/'+shiftId;
const tank=(id,tankNumber,productCode)=>({id:'snap-'+id,tankId:id,tankNumber,tankName:'Tank '+tankNumber,productId:productCode,productCode,productName:productCode,productUnit:'LITRE',capacityMilliunits:20000000,capacityLitresStr:'20000',safeFillCapacityMilliunits:18000000,operationalShiftId:shiftId,outletId});
const tanks=[tank('t1',1,'MS'),tank('t2',2,'MS'),tank('t3',3,'HSD')];
const receipts=[],readings=[],writes=[];
const ok=data=>({success:true,data,error:null});
const fmt=n=>(n/1000).toFixed(3);
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.QA_CHROMIUM_EXECUTABLE?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Kolkata'});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;
  if(url.origin!==base)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  const method=req.method();
  if(method==='POST'&&p===prefix+'/fuel-receipts'){
   const body=req.postDataJSON();writes.push({p,body});
   assert.equal(body.ttNumber,'QA-TT');assert.equal(body.invoiceNumber,'QA-INV');
   assert.deepEqual(body.lines.map(x=>[x.tankId,x.invoiceQuantity]),[['t1','8000'],['t2','6000']]);
   const r={...body,id:'receipt-1',outletId,operationalShiftId:shiftId,status:'ARRIVED',lines:body.lines.map((l,i)=>({...tanks.find(t=>t.tankId===l.tankId),...l,id:'line-'+i,fuelReceiptId:'receipt-1',invoiceQuantityMilliunits:Number(l.invoiceQuantity)*1000,invoiceQuantityStr:Number(l.invoiceQuantity).toFixed(3),qualityStatus:'NOT_EVALUATED'}))};
   receipts.push(r);return route.fulfill({json:ok(r)});
  }
  if(method==='POST'&&p===prefix+'/tank-readings'){
   const body=req.postDataJSON();writes.push({p,body});assert.ok(body.recordedAt.startsWith('2026-11-30'));
   const vol=Number(body.productDipMm)*10000;const r={...body,id:'dip-'+readings.length,productId:'MS',outletId,operationalShiftId:shiftId,netProductVolumeMilliunits:vol,netProductVolumeStr:fmt(vol),productDipMmStr:body.productDipMm,waterDipMmStr:body.waterDipMm};
   readings.push(r);return route.fulfill({json:ok(r)});
  }
  if(method==='PATCH'&&p.startsWith('/api/v1/fuel-receipt-lines/')){
   const body=req.postDataJSON();writes.push({p,body});const l=receipts[0].lines.find(x=>p.endsWith('/'+x.id));Object.assign(l,body);
   if(Object.hasOwn(body,'density'))Object.assign(l,{densityStr:Number(body.density).toFixed(3),invoiceDensityStr:Number(body.invoiceDensity).toFixed(3),temperatureStr:Number(body.temperature).toFixed(3),qualityStatus:'PASS'});
   return route.fulfill({json:ok(l)});
  }
  if(method==='PATCH'&&p==='/api/v1/fuel-receipts/receipt-1/status'){
   const body=req.postDataJSON();writes.push({p,body});Object.assign(receipts[0],body);
   return route.fulfill({json:ok(receipts[0])});
  }
  if(method!=='GET')throw Error('Unexpected write '+method+' '+p);
  const payloads={'/api/v1/auth/me':user,'/api/v1/outlets':[outlet],['/api/v1/outlets/'+outletId+'/shifts']:[shift],[prefix]:shift,[prefix+'/fuel-receipts']:receipts,[prefix+'/tank-readings']:readings,[prefix+'/tank-snapshots']:tanks,[prefix+'/stock-reconciliation']:{outletId,operationalShiftId:shiftId,byTank:[],byProduct:[]}};
  if(Object.hasOwn(payloads,p))return route.fulfill({json:ok(payloads[p])});
  return route.fulfill({json:ok([])});
 });
 await page.goto(base+'/fuel-receipts');
 await page.locator('#stock-outlet').selectOption(outletId);
 await page.locator('#stock-shift').selectOption(shiftId);
 await page.getByRole('button',{name:'New Fuel Receipt',exact:true}).click();
 let dialog=page.getByRole('dialog');
 await dialog.getByLabel('TT / tanker number').fill('QA-TT');
 await dialog.getByLabel('Invoice number').fill('QA-INV');
 await dialog.getByLabel('Actual arrival date & time').fill('2026-11-30T10:00');
 await dialog.getByLabel('Yes, verified').check();
 await dialog.getByRole('button',{name:'Next: allocate fuel'}).click();
 await dialog.getByRole('heading',{name:'Which tanks received fuel?'}).waitFor();
 const receivingTanks=dialog.locator('.receipt-allocation select');
 await receivingTanks.first().selectOption('t1');
 await dialog.getByLabel('Quantity allocated (L)').fill('8000');
 await dialog.getByRole('button',{name:'Add another receiving tank'}).click();
 assert.equal(await receivingTanks.nth(1).locator('option[value="t1"]').count(),0);
 await receivingTanks.nth(1).selectOption('t2');
 await dialog.getByLabel('Quantity allocated (L)').nth(1).fill('6000');
 await dialog.getByText('14000.000 L',{exact:true}).first().waitFor();
 for(const width of [320,390,1440]){
   await page.setViewportSize({width,height:width===1440?900:844});
   const box=await dialog.boundingBox();assert(box.x>=0&&box.x+box.width<=width+1,'Modal spills viewport');assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Modal horizontal overflow');
 }
 await page.setViewportSize({width:390,height:844});
 if(process.env.QA_SCREENSHOT_DIR)await page.screenshot({path:process.env.QA_SCREENSHOT_DIR+'/receipt-new.png'});
 await dialog.getByRole('button',{name:'Save receipt & continue'}).click();
 dialog=page.getByRole('dialog');
 await dialog.getByRole('button',{name:'Verify & continue'}).click();
 await dialog.getByRole('button',{name:/Tank 1 · Petrol/}).waitFor();
 const enter=async(pre,mm,time)=>{
   const panel=dialog.locator('.receipt-dip').nth(pre?0:1);
   await panel.getByLabel('Fuel dip (mm)').fill(mm);
   await panel.getByLabel('Actual dip date & time').fill(time);
   await panel.getByRole('button',{name:pre?'Save before reading':'Save after reading'}).click();
   await panel.getByText('Saved',{exact:true}).waitFor();
 };
 await enter(true,'1000','2026-11-30T10:05');
 // Save progress then resume later from the pending receipt.
 await dialog.getByRole('button',{name:'Close & return to receipts'}).click();
 await page.getByRole('button',{name:'Continue Receipt'}).click();
 await dialog.getByText('1000 mm · 10000.000 L net').waitFor();
 await enter(false,'1800','2026-11-30T11:00');
 await dialog.getByRole('button',{name:'Next tank'}).click();
 await enter(true,'500','2026-11-30T10:06');
 await enter(false,'1100','2026-11-30T11:01');
 const quality=dialog.locator('.receipt-quality').filter({hasText:'Density & temperature'}).first();
 await quality.locator('summary').click();
 await quality.getByLabel('Observed density (kg/m³)').fill('750.2');
 await quality.getByLabel('Invoice density (kg/m³)').fill('750.6');
 await quality.getByLabel('Temperature (°C)').fill('17.5');
 await quality.getByRole('button',{name:'Save quality details'}).click();
 await quality.getByLabel('Observed density (kg/m³)').evaluate(el=>new Promise((res,rej)=>{let attempts=0;const timer=setInterval(()=>{if(el.value==='750.200'){clearInterval(timer);res(true);}else if(++attempts>100){clearInterval(timer);rej(Error('Quality not normalized'));}},50);}));
 if(process.env.QA_SCREENSHOT_DIR)await page.screenshot({path:process.env.QA_SCREENSHOT_DIR+'/receipt-manage.png'});
 await dialog.getByLabel('Actual unloading start (required)').fill('2026-11-30T10:10');
 await dialog.getByRole('button',{name:'Confirm unloading completed'}).click();
 await dialog.getByLabel('Actual unloading end (required)').fill('2026-11-30T11:02');
 await dialog.getByRole('button',{name:'Complete fuel receipt'}).click();
 await page.getByRole('button',{name:'Approve receipts & final stock'}).waitFor();
 assert.equal(receipts[0].status,'COMPLETED');assert.equal(receipts.length,1);assert.equal(readings.length,4);assert.equal(writes.filter(w=>w.p===prefix+'/fuel-receipts').length,1);
 assert.equal(errors.length,0,errors.join('\n'));
 // The December cutover intentionally hides legacy creation; retain the entire
 // pre-cutover regression above and explicitly exercise the new destination.
 shift.businessDate='2026-12-01';
 await page.reload();
 await page.locator('#stock-outlet').selectOption(outletId);
 await page.locator('#stock-shift').selectOption(shiftId);
 await page.getByRole('button',{name:'Open Fuel Receipt & Decantation',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'New Fuel Receipt',exact:true}).count(),0,'December legacy receipt creation must stay hidden');
 await page.getByRole('button',{name:'Open Fuel Receipt & Decantation',exact:true}).click();
 await page.waitForURL('**/independent-fuel-receipts');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS: historical two-tank receipt workflow and December independent receipt navigation.');
 }catch(error){
  const page=browser.contexts()[0]?.pages()[0];
  if(page)console.error('Receipt dialog at failure:',await page.getByRole('dialog').innerText({timeout:1000}).catch(()=>'(no dialog)'));
  throw error;
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

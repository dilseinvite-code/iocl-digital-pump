// Isolated fixture only: no production access, no real outlet is published.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {PNG}=require('pngjs');
const fs=require('node:fs/promises');
const base='http://127.0.0.1:4173',id='00000000-0000-4000-8000-000000000123',outletId='qr-fixture';
const outlet={id:outletId,name:'Fixture COCO 33',roCode:'000033',status:'ACTIVE',outletType:'COCO',stateId:'fixture-state',divisionId:'fixture-division',salesAreaId:'fixture-area',stateName:'Fixture State',divisionName:'Fixture Division',salesAreaName:'Fixture Area',address:'Fixture address',city:'Fixture City',district:'Fixture District',pincode:'000000',assignedUsersCount:0};
const auth={user:{id:'fixture-admin',name:'Fixture Admin',empCode:'QA-01',email:'fixture@example.invalid'},roles:['ADMIN'],permissions:[],primaryScope:'GLOBAL',isGlobalAdmin:true,isGlobalScope:true,scopes:[]};
const recordedAt='2026-12-05T01:00:00Z';
const fuels=[{name:'Petrol',litres:56000,level:'green',percent:80,recordedAt},{name:'Diesel',litres:8000,level:'red',percent:16,recordedAt},{name:'XP95',litres:11000,level:'orange',percent:55,recordedAt},{name:'XP100',litres:15000,level:'yellow',percent:75,recordedAt},{name:'XTRAGREEN Diesel',litres:null,level:'unknown',percent:null,recordedAt:null}];
const currentOutlet=()=>({publicId:enabled?id:null,name:outlet.name,code:outlet.roCode,address:outlet.address,city:outlet.city,district:outlet.district,pincode:outlet.pincode,latitude:null,longitude:null,fuels});
let enabled=false,version=0,writes=[],publicCalls=[],errors=[];
const settings=()=>({enabled,publicId:version?id:null,version,editable:true,preview:currentOutlet()});
const ok=data=>({success:true,data,error:null});
async function routeAll(page,isPublic){
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  const path=url.pathname,prefix='/api/v1/outlets/'+outletId;
  if(isPublic){
   publicCalls.push({path,method:req.method(),headers:req.headers()});
   assert.equal(req.method(),'GET');assert(!req.headers().authorization);assert(!req.headers().cookie);assert(path.startsWith('/api/v1/public/fuel/outlets'));
  }
  if(path===prefix+'/forecourt/public-fuel'&&req.method()==='PUT'){
   assert.equal(isPublic,false);const body=req.postDataJSON();assert.deepEqual(body,{enabled:!enabled,version,confirmed:true});enabled=body.enabled;version++;writes.push(enabled?'publish':'unpublish');return route.fulfill({json:ok(settings())});
  }
  if(req.method()!=='GET')throw Error('Unexpected write '+path);
  if(path==='/api/v1/public/fuel/outlets'){
   const q=url.searchParams.get('q')||'';return route.fulfill({json:ok({outlets:enabled&&(!q||outlet.name.toLowerCase().includes(q.toLowerCase())||outlet.city.toLowerCase().includes(q.toLowerCase()))?[currentOutlet()]:[],nextOffset:null})});
  }
  if(path==='/api/v1/public/fuel/outlets/'+id)return enabled?route.fulfill({json:ok(currentOutlet())}):route.fulfill({status:404,json:{success:false}});
  const m={'/api/v1/auth/me':auth,'/api/v1/outlets':[outlet,{...outlet,id:'other-fixture',name:'Other Fixture',roCode:'000034'}],'/api/v1/products':[],'/api/v1/shift-templates':[],[prefix+'/products']:[],[prefix+'/tanks']:[],[prefix+'/dispensers']:[],[prefix+'/nozzles']:[],[prefix+'/pending-tanks']:[],[prefix+'/forecourt/public-fuel']:settings()};
  if(Object.hasOwn(m,path))return route.fulfill({json:ok(m[path])});
  return route.fulfill({status:503,json:{success:false,data:null,error:{code:'FIXTURE_EMPTY',message:'Fixture endpoint unavailable'}}});
 });
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.QA_CHROMIUM_EXECUTABLE?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE}:{})});
 try{
  const admin=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});await routeAll(admin,false);
  await admin.goto(base+'/pump-infrastructure');
  const sel=admin.getByRole('combobox',{name:'Active retail outlet'});await sel.waitFor();await sel.selectOption(outletId);
  await admin.getByRole('button',{name:'4. Digital Forecourt',exact:true}).click();
  await admin.getByRole('button',{name:'Customer Fuel QR',exact:true}).click();
  const section=admin.getByRole('region',{name:'Customer fuel availability settings'});
  await section.getByText('Private — not visible to customers',{exact:true}).waitFor();
  assert(await section.getByRole('button',{name:'Publish outlet & generate QR'}).isDisabled());
  await section.getByRole('checkbox').check();
  await section.getByRole('button',{name:'Publish outlet & generate QR'}).click();
  await section.getByText('Published — visible to customers',{exact:true}).waitFor();
  const img=section.getByRole('img',{name:'Scannable QR code for public fuel availability'});await img.waitFor();
  const qr=await img.getAttribute('src');const png=PNG.sync.read(Buffer.from(qr.split(',')[1],'base64'));
  const decoded=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);
  assert.equal(decoded?.data,base+'/fuel/'+id);
  const [download]=await Promise.all([admin.waitForEvent('download'),section.getByRole('button',{name:'Printable poster'}).click()]);
  const poster=PNG.sync.read(await fs.readFile(await download.path()));assert.equal(poster.width,1200);assert.equal(poster.height,1600);
  assert.equal(jsQR(new Uint8ClampedArray(poster.data),poster.width,poster.height)?.data,base+'/fuel/'+id,'Printed QR decodes to correct public URL');
  const customer=await browser.newPage({viewport:{width:390,height:844}});await routeAll(customer,true);
  await customer.goto(decoded.data);
  await customer.getByRole('heading',{name:'Fixture COCO 33'}).waitFor();
  assert.equal(await customer.locator('.pf-grade').count(),5);
  for(const level of ['red','orange','yellow','green','unknown'])assert.equal(await customer.locator('.pf-'+level).count(),1);
  assert.equal(await customer.getByText('56,000',{exact:false}).count(),1);
  assert.equal(await customer.getByText('Check at station',{exact:true}).count(),1);
  assert.equal(await customer.getByRole('link',{name:'Directions'}).count(),1);
  for(const width of [320,390,768,1440]){
   await customer.setViewportSize({width,height:900});assert(await customer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Public overflow '+width);
   if(width===390&&process.env.QA_SCREENSHOT_DIR){await fs.mkdir(process.env.QA_SCREENSHOT_DIR,{recursive:true});await customer.screenshot({path:process.env.QA_SCREENSHOT_DIR+'/fuel-qr-customer-mobile.png',fullPage:true});}
  }
  await customer.getByRole('link',{name:'All petrol pumps'}).click();
  await customer.getByRole('heading',{name:'Fixture COCO 33'}).waitFor();
  await customer.getByRole('textbox',{name:'Search petrol pumps'}).fill('missing');
  await customer.getByRole('button',{name:'Search',exact:true}).click();
  await customer.getByText('No participating pumps found for this search.',{exact:false}).waitFor();
  await customer.getByRole('textbox',{name:'Search petrol pumps'}).fill('Fixture');
  await customer.getByRole('button',{name:'Search',exact:true}).click();
  await customer.getByRole('link',{name:'View outlet'}).click();
  await customer.getByRole('heading',{name:'Fixture COCO 33'}).waitFor();
  await section.getByRole('checkbox').check();
  await section.getByRole('button',{name:'Unpublish outlet'}).click();
  await section.getByText('Private — not visible to customers',{exact:true}).waitFor();
  await customer.getByRole('button',{name:'Refresh fuel stock'}).click();
  await customer.getByRole('alert').getByText('This outlet has not published fuel stock information.').waitFor();
  assert.deepEqual(writes,['publish','unpublish']);assert.deepEqual(errors,[]);assert(publicCalls.length>=5);
  console.log('PASS customer QR: publication confirmation, decoded PNG & printable poster, anonymous mobile detail/search/directory, all 5 colors, unpublish and refresh, no authentication or real writes');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

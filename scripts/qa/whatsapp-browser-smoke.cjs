// Fixture-only browser smoke; no live API, provider credentials or sends.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = 'http://127.0.0.1:4173';
const ok = data => ({success:true,data,error:null});
const outlet = (id,name,roCode) => ({id,name,roCode,status:'ACTIVE',outletType:'COCO',stateId:'st',divisionId:'dv',salesAreaId:'sa',stateName:'State',divisionName:'Division',salesAreaName:'Area',city:'City',district:'District',pincode:'000000',assignedUsersCount:0});
const outlets=[outlet('pilot-a','COCO 33','394535'),outlet('pilot-b','COCO 56','369465')];
const admin={user:{id:'admin-fixture',name:'Fixture Admin',empCode:'QA',email:'fixture@example.invalid'},roles:['ADMIN'],permissions:[],primaryScope:'GLOBAL',isGlobalAdmin:true,isGlobalScope:true,scopes:[]};
const restricted={...admin,user:{...admin.user,id:'reader-fixture'},roles:['FIELD_OFFICER'],permissions:['outlets.read','shifts.read'],primaryScope:'OUTLET',isGlobalAdmin:false,isGlobalScope:false};
const reader={...restricted,permissions:['outlets.read','documents.read']};
async function main() {
  const browser=await chromium.launch({headless:true,...(process.env.QA_CHROMIUM_EXECUTABLE?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE}:{})});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const requests=[], errors=[], blocked=[], operationalDates=[];
    let auth=admin;
    page.on('pageerror',e=>errors.push(String(e)));
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      requests.push(url.pathname);
      if(req.method()!=='GET'){blocked.push(req.method()+' '+url.pathname);return route.abort();}
      if(url.pathname==='/api/v1/auth/me')return route.fulfill({json:ok(auth)});
      if(url.pathname==='/api/v1/outlets')return route.fulfill({json:ok(outlets)});
      if(url.pathname==='/api/v1/outlet-shift-modes')return route.fulfill({json:ok({settings:{},defaultMode:'ADVANCE_SHIFTS'})});
      if(url.pathname.endsWith('/whatsapp-pilot'))return route.fulfill({json:ok({enabled:false})});
      if(url.pathname.endsWith('/fuel/daily-summary')){
        const outletId=url.pathname.split('/')[4], businessDate=url.searchParams.get('businessDate');
        operationalDates.push(businessDate);
        return route.fulfill({json:ok({outletId,businessDate,status:'NOT_STARTED',operationalDsrStatus:'NOT_STARTED',financialReconciliationStatus:'NOT_STARTED',shiftsCount:0,shifts:[]})});
      }
      if(url.pathname==='/api/v1/documents/compliance/register'){
        const outletId=url.searchParams.get('outletId'),reportDate=url.searchParams.get('reportDate');
        return route.fulfill({json:ok({outlet:{id:outletId},reportDate,items:[{outletId,categoryCode:'PESO_LICENCE',categoryName:'Fixture licence',complianceStatus:'VALID',documentValidityStatus:'EXPIRED',statusYesNo:'YES',validityDueDate:'2000-01-01',paymentStatus:'NOT_APPLICABLE',hasDiscrepancy:false,linkedModuleData:null}]})});
      }
      return route.fulfill({status:503,json:{success:false,data:null,error:{code:'FIXTURE_UNAVAILABLE',message:'Not part of WhatsApp fixture'}}});
    });
    await page.goto(base+'/whatsapp-alerts');
    await page.getByRole('heading',{name:'WhatsApp Alerts',exact:true}).waitFor();
    const outletSelect=page.getByRole('combobox',{name:'WhatsApp retail outlet'});
    await outletSelect.locator('option[value="pilot-a"]').waitFor({state:'attached'});
    await outletSelect.selectOption('pilot-a');
    await page.getByRole('button',{name:'Check pilot & preview'}).click();
    await page.getByText('Disabled: pilot outlet, approved template, consent and server credentials must be configured.').waitFor();
    assert(requests.includes('/api/v1/outlets/pilot-a/whatsapp-pilot'));
    assert.equal(await page.getByRole('button',{name:'Send approved reminder'}).count(),0);
    const businessDate=page.getByLabel('Operational business date (IST)');
    const today=await businessDate.getAttribute('max');
    const yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
    assert.equal(await businessDate.inputValue(), yesterday);
    await page.getByRole('button',{name:'Today',exact:true}).click();
    assert.equal(await businessDate.inputValue(),today);
    await page.getByRole('button',{name:'Generate preview'}).click();
    await page.getByRole('heading',{name:'Daily Operations · '+today}).waitFor();
    assert(operationalDates.includes(today));
    await page.getByRole('button',{name:'Copy Draft'}).waitFor();
    const custom=new Date(Date.parse(today)-28*86400000).toISOString().slice(0,10);
    await businessDate.fill(custom);
    assert.equal(await page.getByRole('button',{name:'Copy Draft'}).count(),0);
    await page.getByRole('button',{name:'Generate preview'}).click();
    await page.getByRole('heading',{name:'Daily Operations · '+custom}).waitFor();
    assert(operationalDates.includes(custom));
    const future=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
    await businessDate.fill(future);
    assert(await page.getByRole('button',{name:'Generate preview'}).isDisabled());
    await page.getByRole('button',{name:'Yesterday',exact:true}).click();
    assert.equal(await businessDate.inputValue(),yesterday);
    await page.getByRole('checkbox',{name:/Include DSR, shift and stock exceptions/}).uncheck();
    await page.getByRole('button',{name:'Generate preview'}).click();
    await page.getByText('Fixture licence · Expired document / validity').waitFor();
    await page.getByRole('button',{name:'Copy Draft'}).waitFor();
    await outletSelect.selectOption('pilot-b');
    assert.equal(await page.getByRole('button',{name:'Copy Draft'}).count(),0);
    await page.getByRole('button',{name:'Check pilot & preview'}).click();
    await page.getByText('Disabled: pilot outlet, approved template, consent and server credentials must be configured.').waitFor();
    assert(requests.includes('/api/v1/outlets/pilot-b/whatsapp-pilot'));
    await page.getByRole('combobox',{name:'Alert scope'}).selectOption('summary');
    assert.equal(await page.getByRole('button',{name:'Check pilot & preview'}).count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Mobile horizontal overflow');
    await page.setViewportSize({width:1440,height:900});
    assert(await page.getByRole('button',{name:'WhatsApp Alerts',exact:true}).isVisible(),'Sidebar link unavailable');
    // A reader with document permission can preview but never sees admin send controls.
    auth=reader;
    await page.reload();
    await page.getByRole('heading',{name:'WhatsApp Alerts',exact:true}).waitFor();
    await page.getByRole('combobox',{name:'WhatsApp retail outlet'}).locator('option[value="pilot-a"]').waitFor({state:'attached'});
    assert.equal(await page.getByRole('button',{name:'Check pilot & preview'}).count(),0);
    // Deep links cannot expose a workspace without document permission.
    auth=restricted;
    await page.reload();
    await page.waitForURL(base+'/dashboard');
    assert.equal(await page.getByRole('heading',{name:'WhatsApp Alerts',exact:true}).count(),0);
    assert.deepEqual(blocked,[]);
    assert.deepEqual(errors,[]);
    console.log('WhatsApp workspace: deep link, admin pilot OFF, outlet switch, preview, batch and restricted access passed.');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

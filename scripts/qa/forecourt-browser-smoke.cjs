// Isolated frontend test, all API requests intercepted. Never writes to live data.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs/promises');
const base = 'http://127.0.0.1:4173';
const outletId = 'forecourt-fixture';
const outlet = {id:outletId,name:'Fixture Forecourt',roCode:'000033',status:'ACTIVE',outletType:'COCO',stateId:'fixture-state',divisionId:'fixture-division',salesAreaId:'fixture-area',stateName:'Fixture State',divisionName:'Fixture Division',salesAreaName:'Fixture Area',address:'Fixture address',city:'Fixture City',district:'Fixture District',pincode:'000000',assignedUsersCount:0};
const auth = {user:{id:'fixture-admin',name:'Fixture Admin',empCode:'QA-01',email:'fixture@example.invalid'},roles:['ADMIN'],permissions:[],primaryScope:'GLOBAL',isGlobalAdmin:true,isGlobalScope:true,scopes:[]};
const tankGrades=['MS','HSD','MS','XP95','HSD','XP100'];
const common={outletId,status:'ACTIVE',createdAt:'2000-01-01T00:00:00Z',updatedAt:'2000-01-01T00:00:00Z',createdBy:'fixture-admin'};
const tanks=tankGrades.map((productCode,i)=>({...common,id:'t'+(i+1),tankNumber:i+1,name:'Tank '+(i+1),productId:productCode,productCode,capacityLitres:20000,safeFillCapacityLitres:19000,minimumOperatingLevelLitres:1000}));
const du=Array.from({length:8},(_,i)=>({...common,id:'du'+(i+1),dispenserNumber:i+1,name:'DU '+(i+1),nozzleCapacity:4,nozzlesCount:4}));
const links=[[2,1],[2,1],[5,3],[5,3],[3,4],[4,6],[3,4],[3,4]];
const nozzles=du.flatMap((d,i)=>Array.from({length:4},(_,j)=>{
  const t=tanks[links[i][j%2]-1];
  return {...common,id:d.id+'n'+(j+1),dispenserId:d.id,dispenserNumber:d.dispenserNumber,nozzleNumber:j+1,tankId:t.id,tankNumber:t.tankNumber,productId:t.productId,productCode:t.productCode,integrityStatus:'VALID'};
}));
const shift={id:'fixture-shift',code:'M',name:'Morning',startTime:'06:00',endTime:'14:00',sequence:1,status:'ACTIVE'};
const ok=data=>({success:true,data,error:null});
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.QA_CHROMIUM_EXECUTABLE?{executablePath:process.env.QA_CHROMIUM_EXECUTABLE}:{})});
  try{
    const page=await browser.newPage({viewport:{width:1600,height:900}});
    const errors=[],writes=[];
    page.on('pageerror',e=>errors.push(String(e)));
    let opened=false,canvas={nodes:[],version:0,editable:true},assignments=[];
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      const path=url.pathname, prefix='/api/v1/outlets/'+outletId;
      if(req.method()==='PUT'&&path===prefix+'/forecourt/canvas'){
        const body=req.postDataJSON();assert.equal(body.version,canvas.version);assert.equal(body.nodes.length,14);
        assert.equal(new Set(body.nodes.map(n=>n.kind+':'+n.id)).size,14);
        canvas={nodes:body.nodes,version:canvas.version+1,editable:true};writes.push('fixture canvas');return route.fulfill({json:ok(canvas)});
      }
      if(req.method()==='POST'&&path===prefix+'/forecourt/bulk-duty'){
        const body=req.postDataJSON();
        assert.equal(body.rosterAssignmentId,'roster1');assert.equal(body.shiftTemplateId,shift.id);assert.equal(body.confirmed,true);
        assert.deepEqual([...body.nozzleIds].sort(),['du1n2','du1n4']);assert.match(body.date,/^\d{4}-\d{2}-\d{2}$/);
        assignments=body.nozzleIds.map((nozzleId,i)=>({id:'a'+i,nozzleId,staffId:'person1',rosterAssignmentId:'roster1',staffName:'Fixture Attendant',employeeCode:'QA-02',designation:'Attendant',attendanceStatus:null,checkInAt:null,checkOutAt:null,staffStatus:'ACTIVE',rosterStatus:'SCHEDULED'}));
        writes.push('fixture bulk assignment');return route.fulfill({json:ok({assignmentIds:assignments.map(a=>a.id),replayed:false})});
      }
      if(req.method()!=='GET'){writes.push(req.method()+' '+url.pathname);return route.abort();}
      const payloads={
        '/api/v1/auth/me':auth,'/api/v1/outlets':[outlet,{...outlet,id:'other-fixture',name:'Other Fixture',roCode:'000034'}],'/api/v1/products':[],
        '/api/v1/shift-templates':[shift],
        [prefix+'/products']:[...new Set(tankGrades)].map(productId=>({...common,id:'mapped-'+productId,productId,product:{id:productId,code:productId,name:productId,unit:'LITRE',status:'ACTIVE'}})),[prefix+'/tanks']:tanks,[prefix+'/dispensers']:du,[prefix+'/nozzles']:nozzles,[prefix+'/pending-tanks']:[],
        [prefix+'/forecourt/layout']:{order:[],columns:2,version:0,editable:true},
        [prefix+'/forecourt/canvas']:canvas,
        [prefix+'/forecourt/staff/person1']:{id:'person1',fullName:'Fixture Attendant',employeeCode:'QA-02',designation:'Attendant',joiningDate:'2025-01-01',employmentStatus:'ACTIVE',emergencyContactName:'Fixture Emergency',emergencyContactPhone:'9000000000',mobile:'9000000001',emergencyRelationship:'Sibling',photoDocumentId:null,contactEditingAvailable:false},
        [prefix+'/forecourt/duty']:{assignments,roster:opened?[{id:'roster1',staffId:'person1',staffName:'Fixture Attendant',employeeCode:'QA-02'}]:[]},
        [prefix+'/forecourt/operations']:{shiftStatus:opened?'OPEN':null,readings:[],stock:opened?[{tankId:'t1',productId:'MS',volume:0,readingType:'OPENING',recordedAt:'2026-12-04T01:00:00Z'}]:[],unavailable:opened?[{nozzleId:'du1n1',reason:'Fixture repair'}]:[]},
      };
      if(Object.hasOwn(payloads,path))return route.fulfill({json:ok(payloads[path])});
      if(path.endsWith('/calibration')||path==='/api/v1/hierarchy/states')return route.fulfill({json:ok([])});
      return route.fulfill({status:503,json:{success:false,data:null,error:{code:'FIXTURE_EMPTY',message:'Fixture endpoint intentionally unavailable'}}});
    });
    await page.goto(base+'/pump-infrastructure');
    const outletSelect=page.getByRole('combobox',{name:'Active retail outlet'});
    await outletSelect.waitFor();await outletSelect.selectOption(outletId);
    await page.getByRole('button',{name:'4. Digital Forecourt',exact:true}).click();
    const map=page.getByRole('region',{name:'Digital forecourt visual layout'});
    await map.waitFor();
    await map.locator('.fc-tank').first().getByText('Selected shift not opened',{exact:true}).waitFor();
    assert.equal(await map.locator('.fc-nozzle').count(),32);
    assert.equal(await map.locator('.fc-inspector').count(),0);
    await map.locator('.fc-nozzle').first().click();
    const inspector=map.getByRole('complementary',{name:'Nozzle information'});
    await inspector.getByText('No scheduled staff for this business date and shift.',{exact:false}).waitFor();
    assert.equal(await inspector.locator('.fc-row').first().evaluate(e=>getComputedStyle(e).backgroundImage),'none','navigation gradient leaked into inspector');
    assert.equal(await inspector.locator('.fc-fields').evaluate(e=>getComputedStyle(e).backgroundImage),'none','navigation gradient leaked into assignment form');
    await inspector.getByText('Active master',{exact:true}).waitFor();
    await inspector.getByText('Shift not opened',{exact:true}).waitFor();
    await inspector.getByText('Unassigned',{exact:true}).waitFor();
    await inspector.getByRole('button',{name:'Close nozzle information'}).click();
    await map.getByRole('button',{name:'Compact view'}).click();
    assert.equal(await map.locator('.fc-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),4);
    const capture=async name=>{if(process.env.QA_SCREENSHOT_DIR){await fs.mkdir(process.env.QA_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.QA_SCREENSHOT_DIR+'/'+name+'.png',animations:'disabled',fullPage:true});}};
    await map.scrollIntoViewIfNeeded();await capture('forecourt-compact-desktop');
    await map.getByRole('button',{name:'Fullscreen',exact:true}).click();
    await page.waitForFunction(()=>!!document.fullscreenElement||document.querySelector('.fc-shell')?.textContent?.includes('Compact view is enabled instead.'));
    if(await page.evaluate(()=>!!document.fullscreenElement)){
      await map.getByRole('button',{name:'Exit fullscreen'}).click();
      await page.waitForFunction(()=>!document.fullscreenElement);
    }else await map.getByText('Compact view is enabled instead.',{exact:false}).waitFor();
    opened=true;
    await map.getByRole('button',{name:'Refresh',exact:true}).click();
    await map.locator('.fc-tank').first().getByText('0.000 L · OPENING',{exact:true}).waitFor();
    await map.locator('.fc-tank').nth(1).getByText('No stock reading in this shift',{exact:true}).waitFor();
    await map.locator('.fc-nozzle').first().click();
    await inspector.getByText('Unavailable in shift',{exact:true}).waitFor();
    await inspector.getByText('Unavailable for selected shift: Fixture repair',{exact:false}).waitFor();
    await inspector.getByRole('combobox',{name:'Assign scheduled staff'}).selectOption('roster1');
    assert.equal(await inspector.getByRole('button',{name:'Assign nozzle'}).isEnabled(),true);
    await capture('forecourt-inspector-desktop');
    for(const [width,height] of [[320,640],[390,844],[768,1024],[1024,768],[1440,900]]){
      await page.setViewportSize({width,height});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Horizontal overflow at '+width);
      for(const card of await map.locator('.fc-nozzle').all()){
        const rect=await card.boundingBox();
        assert(rect&&rect.x>=0&&rect.x+rect.width<=width+1,'Nozzle card clipped at '+width);
      }
      if(width===390)await capture('forecourt-compact-mobile');
    }
    assert.deepEqual(writes,[]);
    await page.setViewportSize({width:1600,height:900});
    await inspector.getByRole('button',{name:'Close nozzle information'}).click();
    await map.getByRole('button',{name:'Canvas view',exact:true}).click();
    await map.getByRole('button',{name:'Edit canvas'}).waitFor();
    assert.equal(await map.locator('.fcc-node').count(),14);
    assert.equal(await map.locator('.fcc-nozzle').count(),32);
    assert.equal(await map.locator('.fcc-links path').count(),32);
    await map.getByRole('button',{name:'DU 7 nozzle 2',exact:true}).click();
    await inspector.getByText('Tank 4',{exact:true}).waitFor();
    await map.getByRole('combobox',{name:'Connections'}).selectOption('selected');
    assert.equal(await map.locator('.fcc-links path').count(),1);
    await inspector.getByRole('button',{name:'Close nozzle information'}).click();
    await map.getByRole('combobox',{name:'Connections'}).selectOption('all');
    await map.getByRole('button',{name:'Edit canvas'}).click();
    const handle=map.getByRole('button',{name:'Move DU 1',exact:true});
    await handle.focus();const initialX=await handle.locator('..').evaluate(e=>parseInt(e.style.left,10));
    await handle.press('ArrowRight');await handle.press('ArrowRight');
    assert.equal(await handle.locator('..').evaluate(e=>parseInt(e.style.left,10)),initialX+10);
    const handleBox=await handle.boundingBox();
    assert(handleBox,'Move handle visible');
    const initialY=await handle.locator('..').evaluate(e=>parseInt(e.style.top,10));
    await page.mouse.move(handleBox.x+handleBox.width/2,handleBox.y+handleBox.height/2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x+handleBox.width/2,handleBox.y+handleBox.height/2+5,{steps:3});
    await page.mouse.up();
    assert((await handle.locator('..').evaluate(e=>parseInt(e.style.top,10)))>initialY,'Pointer drag moved DU');
    await map.getByRole('button',{name:'Save canvas'}).click();
    await map.getByText('Canvas arrangement saved. Fuel mapping unchanged.',{exact:true}).waitFor();
    assert.equal(canvas.nodes.find(n=>n.id==='du1').x,initialX+10);
    await map.getByRole('button',{name:'Reload canvas'}).click();
    await map.getByRole('button',{name:'Edit canvas'}).waitFor();
    assert.equal(await map.locator('.fcc-node').filter({has:page.getByRole('button',{name:'DU 1 nozzle 1',exact:true})}).evaluate(e=>parseInt(e.style.left,10)),initialX+10);
    await map.getByRole('button',{name:'Fit map'}).click();
    if(process.env.QA_SCREENSHOT_DIR)await map.locator('.fcc-shell').screenshot({path:process.env.QA_SCREENSHOT_DIR+'/phase2-canvas-desktop.png',animations:'disabled'});
    await map.getByRole('button',{name:'Select multiple nozzles'}).click();
    await map.getByRole('combobox',{name:'Scheduled employee'}).selectOption('roster1');
    await map.getByRole('button',{name:'DU 1 nozzle 2',exact:true}).click();
    await map.getByRole('button',{name:'DU 1 nozzle 4',exact:true}).click();
    assert(await map.getByRole('button',{name:'Assign 2 nozzles'}).isDisabled());
    await map.getByRole('checkbox',{name:/Confirm this employee/}).check();
    await map.getByRole('button',{name:'Assign 2 nozzles'}).click();
    await map.getByText('2 nozzle assignment(s) saved. One roster member; no existing duties replaced.',{exact:true}).waitFor();
    await map.locator('.fc-stats>div').nth(3).getByText('2',{exact:true}).waitFor();
    assert.equal(await map.locator('.fc-stats>div').nth(4).locator('strong').innerText(),'1');
    await map.getByRole('button',{name:'DU 1 nozzle 2',exact:true}).click();
    await inspector.getByText('9000000000',{exact:true}).waitFor();
    assert.equal(await map.locator('.fcc-nozzle-peer').count(),1);
    await inspector.getByRole('button',{name:'Close nozzle information'}).click();
    await map.getByRole('button',{name:'Select multiple nozzles'}).click();
    assert(await map.getByRole('button',{name:'DU 1 nozzle 2',exact:true}).isDisabled());
    await map.getByRole('button',{name:'Cancel selection'}).click();
    for(const [width,height] of [[320,640],[390,844],[768,1024],[1440,900]]){
      await page.setViewportSize({width,height});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Canvas escaped viewport at '+width);
      if(width===390&&process.env.QA_SCREENSHOT_DIR)await map.locator('.fcc-shell').screenshot({path:process.env.QA_SCREENSHOT_DIR+'/phase2-canvas-mobile.png',animations:'disabled'});
    }
    await page.getByRole('button',{name:'Visual Setup Builder',exact:true}).click();
    await page.getByRole('heading',{name:'Existing infrastructure review'}).waitFor();
    assert(await page.getByRole('button',{name:'Fill missing positions (0 DUs)'}).isDisabled());
    await page.getByRole('button',{name:'Add a new DU'}).click();
    await page.getByLabel('Clone tank mapping (optional)').selectOption('du1');
    assert(await page.getByRole('button',{name:'Review configuration'}).isEnabled());
    await page.getByRole('button',{name:'Review configuration'}).click();
    assert(await page.getByRole('button',{name:'Confirm & save'}).isDisabled());
    assert.deepEqual(writes,['fixture canvas','fixture bulk assignment']);assert.deepEqual(errors,[]);
    console.log('PASS forecourt: 32 nozzles, contrast, truthful status, compact/fullscreen, canvas links, persisted keyboard/pointer movement, bulk duty confirmation and unique staff count, setup review, responsive widths; only isolated fixture writes');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

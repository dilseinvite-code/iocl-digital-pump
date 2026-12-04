import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { app } from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { assignmentCounts, orderedDispensers, forecourtBuildSchema, forecourtContactSchema } from '../src/shared/forecourt';
import { autoCanvas } from '../src/shared/forecourtCanvas';
import * as schema from '../src/db/schema';

describe('Digital forecourt: scoped views and additive builder',()=>{
  let d1:any, env:any, admin:string;
  const base='/api/v1/outlets/ro-1001/forecourt';
  const date='2026-12-03', shift='st-ro1-1', query='?date='+date+'&shiftTemplateId='+shift;
  const now='2026-12-03T01:00:00.000Z';
  async function req(path:string, method='GET', body?:any,token=admin){
    const r=await app.request(path,{method,headers:{'Content-Type':'application/json',Cookie:token,Origin:'http://localhost:3000'},...(body!==undefined?{body:JSON.stringify(body)}:{})},env);
    return {status:r.status,body:await r.json() as any,headers:r.headers};
  }
  async function login(email:string){
    const r=await app.request('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://localhost:3000'},body:JSON.stringify({email,password:'Password@123'})},env);
    expect(r.status).toBe(200);return r.headers.get('set-cookie')!.split(';')[0];
  }
  const build=(overrides:object={})=>({requestId:crypto.randomUUID(),dispenser:{dispenserNumber:77,name:'New DU',nozzleCapacity:2,status:'ACTIVE'},slots:[{number:1,tankId:'tank-ro1-1'},{number:2,tankId:'tank-ro1-2'}],confirmed:true,...overrides});
  beforeEach(async()=>{
    d1=createLocalD1Database(':memory:');await seedDatabase(getDb(d1));
    env={DB:d1,ENVIRONMENT:'test',ALLOWED_ORIGINS:'http://localhost:3000'};
    admin=await login('admin@iocl.in');
  });
  afterEach(()=>d1?.close());
  async function staffFixture(){
    const db=getDb(d1);
    await db.insert(schema.globalHrDesignations).values({id:'forecourt-designation',code:'FORECOURT_TEST',name:'Attendant',status:'ACTIVE',createdBy:'user-admin',createdAt:now,updatedAt:now});
    for(const id of ['worker-a','worker-b']){
      await db.insert(schema.hrStaff).values({id,outletId:'ro-1001',employeeCode:id,fullName:id==='worker-a'?'Demo Worker A':'Demo Worker B',designationId:'forecourt-designation',aadhaarLast4:'5678',emergencyContactName:'Demo family',emergencyContactPhone:'9000000000',joiningDate:'2025-01-01',employmentStatus:'ACTIVE',createdBy:'user-admin',createdAt:now,updatedAt:now});
      await db.insert(schema.hrRosterAssignments).values({id:'roster-'+id,outletId:'ro-1001',staffId:id,rosterDate:date,shiftTemplateId:shift,status:'SCHEDULED',createdBy:'user-admin',createdAt:now,updatedAt:now});
    }
  }
  it('allows the same employee on several nozzles and counts one employee; conflicting nozzle assignment is blocked',async()=>{
    await staffFixture();
    const url='/api/v1/outlets/ro-1001/hr/nozzle-assignments';
    for(const nozzleId of ['nozz-ro1-1-1','nozz-ro1-1-2']){
      const a=await req(url,'POST',{rosterAssignmentId:'roster-worker-a',nozzleId});expect(a.status).toBe(201);
    }
    const conflict=await req(url,'POST',{rosterAssignmentId:'roster-worker-b',nozzleId:'nozz-ro1-1-1'});expect(conflict.status).toBe(409);
    const r=await req(base+'/duty'+query);expect(r.status).toBe(200);expect(r.body.data.assignments).toHaveLength(2);
    expect(assignmentCounts(r.body.data.assignments)).toEqual({staff:1,nozzles:2});
    expect(r.body.data.assignments[0].designation).toBe('Attendant');
    const other=await req(base+'/duty?date=2026-12-03&shiftTemplateId=st-ro1-2');expect(other.body.data.assignments).toHaveLength(0);
    expect(JSON.stringify(r.body)).not.toContain('9000000000');
  });
  it('returns only permitted assigned personnel details; optional contact data is editable and audits exclude contact numbers',async()=>{
    await staffFixture();
    await req('/api/v1/outlets/ro-1001/hr/nozzle-assignments','POST',{rosterAssignmentId:'roster-worker-a',nozzleId:'nozz-ro1-1-1'});
    const profile=await req(base+'/staff/worker-a'+query);expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({fullName:'Demo Worker A',mobile:null,emergencyContactPhone:'9000000000'});
    expect(profile.body.data).not.toHaveProperty('aadhaarLast4');
    expect(profile.headers.get('cache-control')).toContain('no-store');
    expect((await req(base+'/staff/worker-b'+query)).status).toBe(404);
    expect((await req(base+'/staff/worker-a/contact','PUT',{mobile:'9000000001',emergencyRelationship:'Sibling'})).status).toBe(200);
    const updated=await req(base+'/staff/worker-a'+query);expect(updated.body.data.mobile).toBe('9000000001');
    const audit=await d1.prepare("SELECT new_value_json FROM audit_logs WHERE action='FORECOURT_STAFF_CONTACT_UPDATE'").first();
    expect(audit.new_value_json).toBe('{"contactUpdated":true}');
    const other=await login('dealer.parkstreet@iocl.in');
    expect((await req('/api/v1/outlets/ro-1002/forecourt/layout','GET',undefined,other)).status).toBe(403);
    expect((await req(base+'/staff/worker-a/contact','PUT',{mobile:'!',emergencyRelationship:null})).status).toBe(400);
  });
  it('creates and replays one atomic new DU with server-derived products and leaves old nozzles intact',async()=>{
    const input=build();const r=await req(base+'/build','POST',input);expect(r.status,r.body.error?.message).toBe(200);
    const id=r.body.data.dispenserId;
    const ns=await d1.prepare('SELECT nozzle_number,product_id,tank_id FROM nozzles WHERE dispenser_id=? ORDER BY nozzle_number').bind(id).all();
    expect(ns.results).toEqual([{nozzle_number:1,product_id:'prod-ms',tank_id:'tank-ro1-1'},{nozzle_number:2,product_id:'prod-hsd',tank_id:'tank-ro1-2'}]);
    expect((await d1.prepare("SELECT COUNT(*) n FROM nozzles WHERE id LIKE 'nozz-ro1-%'").first()).n).toBe(4);
    expect((await req(base+'/build','POST',input)).body.data).toEqual({dispenserId:id,replayed:true});
    expect((await req(base+'/build','POST',{...input,dispenser:{...input.dispenser,name:'Changed'}})).status).toBe(409);
    expect((await d1.prepare("SELECT COUNT(*) n FROM dispensers WHERE dispenser_number=77").first()).n).toBe(1);
  });
  it('rolls back partial writes when an occupied nozzle position is submitted, rejects invalid tank and active shift',async()=>{
    const existing=await req(base+'/build','POST',build({dispenser:undefined,existingDispenserId:'disp-ro1-1',slots:[{number:3,tankId:'tank-ro1-1'},{number:1,tankId:'tank-ro1-2'}]}));
    expect(existing.status).toBe(409);
    expect(await d1.prepare("SELECT id FROM nozzles WHERE dispenser_id='disp-ro1-1' AND nozzle_number=3").first()).toBeNull();
    const bad=await req(base+'/build','POST',build({slots:[{number:1,tankId:'tank-ro1-1'},{number:2,tankId:'missing-tank'}]}));expect(bad.status).toBe(400);
    expect(await d1.prepare("SELECT id FROM dispensers WHERE dispenser_number=77").first()).toBeNull();
    await getDb(d1).insert(schema.operationalShifts).values({id:'fc-active-shift',outletId:'ro-1001',shiftTemplateId:shift,businessDate:date,startedAt:now,status:'OPEN',openedByUserId:'user-admin',createdAt:now,updatedAt:now});
    expect((await req(base+'/build','POST',build())).status).toBe(409);
    expect(await d1.prepare("SELECT id FROM dispensers WHERE dispenser_number=77").first()).toBeNull();
  });
  it('saves presentation ordering persistently without changing nozzle links, rejects stale or foreign layout',async()=>{
    const r=await req(base+'/layout','PUT',{order:['disp-ro1-2','disp-ro1-1'],columns:2,version:0});expect(r.status,r.body.error?.message).toBe(200);
    expect((await req(base+'/layout')).body.data.order).toEqual(['disp-ro1-2','disp-ro1-1']);
    expect((await req(base+'/layout','PUT',{order:['disp-ro1-1','disp-ro1-2'],columns:1,version:0})).status).toBe(409);
    expect((await req(base+'/layout','PUT',{order:['disp-ro1-1','foreign'],columns:1,version:1})).status).toBe(409);
    expect((await d1.prepare("SELECT tank_id FROM nozzles WHERE id='nozz-ro1-1-1'").first()).tank_id).toBe('tank-ro1-1');
  });
  it('saves all canvas coordinates with version and outlet fencing without changing hardware or grid',async()=>{
    const db=getDb(d1);
    const tanks=(await d1.prepare("SELECT id,tank_number tankNumber FROM tanks WHERE outlet_id='ro-1001'").all()).results;
    const dus=(await d1.prepare("SELECT id,dispenser_number dispenserNumber FROM dispensers WHERE outlet_id='ro-1001'").all()).results;
    const nodes=autoCanvas(tanks,dus);
    const original=(await d1.prepare("SELECT id,tank_id,product_id FROM nozzles WHERE outlet_id='ro-1001' ORDER BY id").all()).results;
    const saved=await req(base+'/canvas','PUT',{nodes,version:0});expect(saved.status,saved.body.error?.message).toBe(200);
    expect(saved.body.data).toEqual({nodes,version:1,editable:true});
    expect((await req(base+'/canvas')).body.data).toEqual(saved.body.data);
    expect((await req(base+'/canvas','PUT',{nodes,version:0})).status).toBe(409);
    expect((await req(base+'/canvas','PUT',{nodes:[...nodes.slice(1)],version:1})).status).toBe(409);
    expect((await req(base+'/canvas','PUT',{nodes:[{...nodes[0],id:'other'},...nodes.slice(1)],version:1})).status).toBe(409);
    expect((await req(base+'/canvas','PUT',{nodes:[nodes[0],{...nodes[1],x:nodes[0].x,y:nodes[0].y},...nodes.slice(2)],version:1})).status).toBe(400);
    expect((await d1.prepare("SELECT id,tank_id,product_id FROM nozzles WHERE outlet_id='ro-1001' ORDER BY id").all()).results).toEqual(original);
    expect((await req(base+'/layout')).body.data.version).toBe(0);
    const other=await login('dealer.parkstreet@iocl.in');
    expect((await req('/api/v1/outlets/ro-1002/forecourt/canvas','GET',undefined,other)).status).toBe(403);
    // A new DU invalidates an old equipment set, but the old stored configuration remains readable.
    expect((await req(base+'/build','POST',build())).status).toBe(200);
    expect((await req(base+'/canvas','PUT',{nodes,version:1})).status).toBe(409);
    expect((await req(base+'/canvas')).body.data.nodes).toEqual(nodes);
  });
  const bulk=(overrides:object={})=>({requestId:crypto.randomUUID(),date,shiftTemplateId:shift,rosterAssignmentId:'roster-worker-a',nozzleIds:['nozz-ro1-1-1','nozz-ro1-1-2'],confirmed:true,...overrides});
  async function openFixtureShift(){
    await getDb(d1).insert(schema.operationalShifts).values({id:'bulk-test-shift',outletId:'ro-1001',shiftTemplateId:shift,businessDate:date,startedAt:now,status:'OPEN',openedByUserId:'user-admin',createdAt:now,updatedAt:now});
  }
  it('bulk duty is all-or-nothing, replay-safe and counts one employee across two nozzles',async()=>{
    await staffFixture();await openFixtureShift();
    const p=bulk();const r=await req(base+'/bulk-duty','POST',p);expect(r.status,r.body.error?.message).toBe(200);
    expect(r.body.data.assignmentIds).toHaveLength(2);expect(r.body.data.replayed).toBe(false);
    expect((await req(base+'/bulk-duty','POST',{...p,nozzleIds:[...p.nozzleIds].reverse()})).body.data).toEqual({...r.body.data,replayed:true});
    const view=await req(base+'/duty'+query);expect(assignmentCounts(view.body.data.assignments)).toEqual({staff:1,nozzles:2});
    const conflict=await req(base+'/bulk-duty','POST',bulk({rosterAssignmentId:'roster-worker-b',nozzleIds:['nozz-ro1-1-1','nozz-ro1-2-1']}));
    expect(conflict.status).toBe(409);expect((await req(base+'/duty'+query)).body.data.assignments).toHaveLength(2);
    expect((await req(base+'/bulk-duty','POST',{...p,nozzleIds:['nozz-ro1-2-1']})).status).toBe(409);
    expect((await d1.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='HR_NOZZLE_ASSIGNED'").first()).n).toBe(2);
    expect((await d1.prepare("SELECT COUNT(*) n FROM nozzle_meter_readings").first()).n).toBe(0);
  });
  it('bulk duty rejects historical unopened, other date, invalid, occupied, duplicate and unauthorized selections',async()=>{
    await staffFixture();
    expect((await req(base+'/bulk-duty','POST',bulk({date:'2000-01-01'}))).status).toBe(409);
    await openFixtureShift();
    expect((await req(base+'/bulk-duty','POST',bulk({shiftTemplateId:'st-ro1-2'}))).status).toBe(409);
    expect((await req(base+'/bulk-duty','POST',bulk({nozzleIds:['nozz-ro1-1-1','not-a-nozzle']}))).status).toBe(409);
    expect((await req(base+'/bulk-duty','POST',bulk({nozzleIds:['nozz-ro1-1-1','nozz-ro1-1-1']}))).status).toBe(400);
    const other=await login('dealer.parkstreet@iocl.in');
    expect((await req('/api/v1/outlets/ro-1002/forecourt/bulk-duty','POST',bulk(),other)).status).toBe(403);
    expect((await req(base+'/duty'+query)).body.data.assignments).toHaveLength(0);
  });
  it('rolls back previously inserted nozzle and audit if a later bulk insertion fails',async()=>{
    await staffFixture();await openFixtureShift();
    await d1.prepare("CREATE TRIGGER fail_bulk_fixture BEFORE INSERT ON hr_nozzle_assignments WHEN NEW.nozzle_id='nozz-ro1-1-2' BEGIN SELECT RAISE(ABORT,'constraint failed: fixture race'); END").run();
    const r=await req(base+'/bulk-duty','POST',bulk());expect(r.status).toBe(409);
    expect((await req(base+'/duty'+query)).body.data.assignments).toHaveLength(0);
    expect((await d1.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='HR_NOZZLE_ASSIGNED'").first()).n).toBe(0);
    expect((await d1.prepare("SELECT COUNT(*) n FROM forecourt_bulk_duty_requests").first()).n).toBe(0);
  });
  it('no shift readings are not represented as zero sales and invalid dates are rejected',async()=>{
    const r=await req(base+'/operations'+query);expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({shiftStatus:null,readings:[],stock:[],unavailable:[]});
    expect((await req(base+'/duty?date=2026-02-31&shiftTemplateId='+shift)).status).toBe(400);
    expect((await req(base+'/layout','GET',undefined,'')).status).toBe(401);
  });
  it('displays saved shift readings and a snapshot only for the requested outlet and shift',async()=>{
    const db=getDb(d1);
    const sid='fc-recorded-shift';
    await db.insert(schema.operationalShifts).values({id:sid,outletId:'ro-1001',shiftTemplateId:shift,businessDate:date,startedAt:now,status:'OPEN',openedByUserId:'user-admin',createdAt:now,updatedAt:now});
    await db.insert(schema.operationalShiftNozzles).values({id:'fc-snapshot',operationalShiftId:sid,outletId:'ro-1001',nozzleId:'nozz-ro1-1-1',dispenserId:'disp-ro1-1',dispenserNumber:1,dispenserName:'DU 1',nozzleNumber:1,productId:'prod-ms',productCode:'MS',productName:'Petrol',productCategory:'FUEL',productUnit:'LITRE',tankId:'tank-ro1-1',tankNumber:1,createdAt:now});
    await db.insert(schema.nozzleMeterReadings).values({id:'fc-reading',outletId:'ro-1001',operationalShiftId:sid,nozzleId:'nozz-ro1-1-1',openingTotalizerMilliunits:100000,closingTotalizerMilliunits:180000,testingQuantityMilliunits:5000,grossSalesQuantityMilliunits:80000,netSalesQuantityMilliunits:75000,recordedByUserId:'user-admin',createdAt:now,updatedAt:now});
    await db.insert(schema.tankStockReadings).values({id:'fc-stock',outletId:'ro-1001',operationalShiftId:sid,tankId:'tank-ro1-1',productId:'prod-ms',readingType:'OPENING',source:'MANUAL',productDipMmMilliunits:80000,grossObservedVolumeMilliunits:12300000,netProductVolumeMilliunits:12300000,recordedByUserId:'user-admin',recordedAt:now,createdAt:now,updatedAt:now});
    await db.insert(schema.nozzleUnavailabilityRecords).values({id:'fc-unavailable',operationalShiftId:sid,nozzleId:'nozz-ro1-1-2',reason:'Recorded maintenance',recordedBy:'user-admin',createdAt:now});
    const r=await req(base+'/operations'+query);expect(r.status,r.body.error?.message).toBe(200);
    expect(r.body.data).toMatchObject({shiftStatus:'OPEN',readings:[{nozzleId:'nozz-ro1-1-1',opening:100000,closing:180000,net:75000,testing:5000,productCode:'MS',tankNumber:1}],stock:[{tankId:'tank-ro1-1',volume:12300000,readingType:'OPENING'}],unavailable:[{nozzleId:'nozz-ro1-1-2',reason:'Recorded maintenance'}]});
    expect((await req(base+'/operations?date='+date+'&shiftTemplateId=st-ro1-2')).body.data.readings).toEqual([]);
  });
  it('validates builder slot count and contacts; preserves automatic order for new DUs',()=>{
    expect(forecourtBuildSchema.safeParse(build({slots:[{number:1,tankId:'tank-ro1-1'}]})).success).toBe(false);
    expect(forecourtContactSchema.safeParse({mobile:'not a phone',emergencyRelationship:null}).success).toBe(false);
    expect(orderedDispensers([{id:'a',dispenserNumber:1},{id:'b',dispenserNumber:2},{id:'c',dispenserNumber:3}],['b','a']).map(x=>x.id)).toEqual(['b','a','c']);
  });
});

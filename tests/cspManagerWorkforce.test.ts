import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import app from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { users } from '../src/db/schema';
import { CSP_MANAGER_WORKFORCE_PERMISSION_CODES as grants } from '../src/shared/constants';
import { HrStaffPanel } from '../src/frontend/components/hr/HrStaffPanel';

describe('CSP Manager workforce delegation', () => {
  it('adds only the approved permission definition and three CSP Manager grants to populated 0051; preserves data and user denials on rerun', async () => {
    const path='./.sqlite/csp-workforce-'+crypto.randomUUID()+'.db';
    const local=createLocalD1Database(path,{throughMigration:'additive/0051_historical_receipt_corrections.sql'});
    const all=async(sql:string)=>(await local.prepare(sql).all<any>()).results;
    try {
      await seedDatabase(getDb(local));
      const tables=(await all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).map(r=>r.name);
      const snap=async(name:string)=>(await all('SELECT * FROM "'+name+'"')).map(r=>JSON.stringify(r)).sort();
      const protectedTables=tables.filter(t=>!['permissions','role_permissions'].includes(t));
      const before=await Promise.all(protectedTables.map(snap));
      const permissionsBefore=await snap('permissions');
      const roleGrantsBefore=await snap('role_permissions');
      const sql=fs.readFileSync('migrations/additive/0052_csp_manager_workforce.sql','utf8');
      await local.exec(sql);
      const permissionsAfter=await snap('permissions'), roleGrantsAfter=await snap('role_permissions');
      expect(permissionsBefore.every(p=>permissionsAfter.includes(p))).toBe(true);
      expect(permissionsAfter.filter(p=>!permissionsBefore.includes(p)).map(p=>JSON.parse(p).code)).toEqual(['hr.staff.create']);
      expect(roleGrantsBefore.every(p=>roleGrantsAfter.includes(p))).toBe(true);
      const added=roleGrantsAfter.filter(p=>!roleGrantsBefore.includes(p)).map(p=>JSON.parse(p));
      expect(added).toHaveLength(3);
      expect(added.every(p=>p.role_id==='role-csp-manager')).toBe(true);
      expect((await all("SELECT p.code FROM role_permissions rp JOIN permissions p ON rp.permission_id=p.id WHERE rp.role_id='role-csp-manager' AND p.code LIKE 'hr.%'")).map(r=>r.code)).toEqual(expect.arrayContaining([...grants]));
      await local.exec(sql);
      expect(await snap('permissions')).toEqual(permissionsAfter);
      expect(await snap('role_permissions')).toEqual(roleGrantsAfter);
      expect(await Promise.all(protectedTables.map(snap))).toEqual(before);
    } finally {local.close();for(const suffix of ['','-wal','-shm'])try{fs.unlinkSync(path+suffix)}catch{}}
  });

  it('allows a manager to create employees and schedule/edit/cancel their own outlet roster, but blocks foreign outlet and privileged writes', async () => {
    const path='./.sqlite/csp-workforce-api-'+crypto.randomUUID()+'.db';
    const local=createLocalD1Database(path);
    const db=getDb(local);
    const env={DB:local,DOCUMENTS_BUCKET:{},ENVIRONMENT:'test',ALLOWED_ORIGINS:'http://localhost:3000'};
    let admin='';
    const req=async(path:string,method='GET',body?:unknown,cookie=admin)=>{
      const res=await app.request('/api/v1'+path,{method,headers:{Origin:'http://localhost:3000','Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})},env as any);
      return {status:res.status,data:await res.json() as any,cookie:res.headers.get('set-cookie')?.split(';')[0]||''};
    };
    try {
      await seedDatabase(db);
      const password=crypto.randomUUID()+'Aa!9';
      const email='admin-fixture-'+crypto.randomUUID()+'@example.invalid';
      await db.update(users).set({email,passwordHash:bcrypt.hashSync(password,4)}).where(eq(users.id,'user-admin'));
      const ad=await req('/auth/login','POST',{email,password},'');expect(ad.status).toBe(200);admin=ad.cookie;
      const manager={empCode:'CSP-WORKFORCE',name:'Fixture CSP Manager',email:'csp-workforce@example.invalid',phone:'1234567890',password:crypto.randomUUID()+'Aa!9',roleCodes:['CSP_MANAGER'],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
      const provisioning=await req('/users','POST',manager);expect(provisioning.status).toBe(201);
      const login=await req('/auth/login','POST',{email:manager.email,password:manager.password},'');expect(login.status).toBe(200);
      const cookie=login.cookie;
      const me=await req('/auth/me','GET',undefined,cookie);
      expect(me.data.data.permissions).toEqual(expect.arrayContaining([...grants]));
      for(const forbidden of ['hr.staff.write','hr.manpower.write','users.create','scopes.assign','documents.write'])expect(me.data.data.permissions).not.toContain(forbidden);
      const designation=await req('/hr/designations','POST',{code:'CSP-FIXTURE',name:'Fixture Attendant',skillCategory:'SKILLED'});
      expect(designation.status,JSON.stringify(designation.data)).toBe(201);
      const designationId=designation.data.data.id;
      expect((await req('/hr/designations','GET',undefined,cookie)).status).toBe(200);
      const employee={employeeCode:'CSP-EMP-001',fullName:'Fixture Employee',designationId,aadhaarLast4:'0000',emergencyContactName:'Fixture Contact',emergencyContactPhone:'0000000000',joiningDate:'2026-12-01'};
      const own='/outlets/ro-1001/hr',foreign='/outlets/ro-1002/hr';
      const staff=await req(own+'/staff','POST',employee,cookie);
      expect(staff.status,JSON.stringify(staff.data)).toBe(201);
      const staffId=staff.data.data.id;
      expect((await req(own+'/staff','GET',undefined,cookie)).data.data.some((s:any)=>s.id===staffId)).toBe(true);
      expect((await req(foreign+'/staff','POST',employee,cookie)).status).toBe(403);
      expect((await req(foreign+'/staff','GET',undefined,cookie)).status).toBe(403);
      expect((await req('/hr/staff/'+staffId,'PUT',{fullName:'Disallowed change'},cookie)).status).toBe(403);
      expect((await req('/hr/designations','POST',{code:'BLOCKED',name:'Blocked',skillCategory:'SKILLED'},cookie)).status).toBe(403);
      expect((await req('/hr/designations/'+designationId,'PATCH',{status:'INACTIVE'},cookie)).status).not.toBe(200);
      expect((await req('/hr/designations/'+designationId+'/status','PATCH',{status:'INACTIVE'},cookie)).status).toBe(403);
      expect((await req(own+'/designations','POST',{code:'BLOCKED',name:'Blocked',skillCategory:'SKILLED'},cookie)).status).toBe(403);
      expect((await req('/users','POST',{...manager,empCode:'BLOCKED',email:'blocked@example.invalid'},cookie)).status).toBe(403);
      const roster={staffId,rosterDate:'2026-12-08',shiftTemplateId:'st-ro1-1'};
      const assignment=await req(own+'/roster','POST',roster,cookie);
      expect(assignment.status,JSON.stringify(assignment.data)).toBe(201);
      const id=assignment.data.data.id;
      expect((await req(own+'/roster','GET',undefined,cookie)).data.data.some((r:any)=>r.id===id)).toBe(true);
      expect((await req('/hr/roster/'+id,'PUT',{notes:'Fixture roster updated'},cookie)).status).toBe(200);
      expect((await req('/hr/roster/'+id,'PUT',{status:'CANCELLED'},cookie)).status).toBe(200);
      expect((await req(foreign+'/roster','POST',roster,cookie)).status).toBe(403);
      expect((await req(foreign+'/roster','GET',undefined,cookie)).status).toBe(403);
      const foreignStaff=await req(foreign+'/staff','POST',{...employee,employeeCode:'FOREIGN-EMP'},admin);
      expect(foreignStaff.status).toBe(201);
      expect((await req('/hr/staff/'+foreignStaff.data.data.id,'GET',undefined,cookie)).status).toBe(403);
      expect((await req(own+'/roster','POST',{...roster,staffId:foreignStaff.data.data.id},cookie)).status).toBe(400);
      // Explicit user-level denies still take precedence over the default role.
      expect((await req('/users/'+provisioning.data.data.id+'/permissions/hr.staff.create','PATCH',{enabled:false})).status).toBe(200);
      expect((await req(own+'/staff','POST',{...employee,employeeCode:'BLOCKED-BY-OVERRIDE'},cookie)).status).toBe(403);
      expect((await req(own+'/roster','GET',undefined,cookie)).status).toBe(200);
    } finally {local.close();for(const suffix of ['','-wal','-shm'])try{fs.unlinkSync(path+suffix)}catch{}}
  });

  it('exposes add employee for create-only access but not staff editing', () => {
    const filters={designationId:'',employmentStatus:'',search:'',joinedFrom:'',joinedTo:''};
    const props={staffList:[],designations:[],isLoading:false,canWriteStaff:false,filters,onFilterChange:()=>{},onClearFilters:()=>{},onAddStaff:()=>{},onViewStaff:()=>{},onEditStaff:()=>{}};
    const allowed=renderToStaticMarkup(React.createElement(HrStaffPanel,{...props,canCreateStaff:true}));
    expect(allowed).toContain('Add Staff Member');
    expect(allowed).toContain('Add First Staff Member');
    const readOnly=renderToStaticMarkup(React.createElement(HrStaffPanel,{...props,canCreateStaff:false}));
    expect(readOnly).not.toContain('Add Staff Member');
    expect(readOnly).not.toContain('Add First Staff Member');
  });
});

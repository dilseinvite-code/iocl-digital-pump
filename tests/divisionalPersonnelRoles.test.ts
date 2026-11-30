import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import app from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { DIVISIONAL_HEAD_PERMISSION_CODES, DIVISIONAL_MANAGER_PERMISSION_CODES } from '../src/shared/constants';
import { ScopeService } from '../src/worker/services/scopeService';

describe('Divisional office subordinate personnel',()=>{
  let db: ReturnType<typeof createLocalD1Database>, file:string, env:any, admin:string;
  const origin='http://localhost:3000';
  const request=async(path:string,method='GET',body?:any,cookie=admin)=>{
    const response=await app.fetch(new Request('http://localhost/api/v1'+path,{
      method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    }),env);
    return {status:response.status,json:await response.json() as any,cookie:response.headers.get('set-cookie')?.split(';')[0]||''};
  };
  const login=(email:string)=>request('/auth/login','POST',{email,password:'Password@123'},'');
  const payload=(role:string,divisionId='div-kol')=>({empCode:'MAN-'+role,name:'Manager '+role,email:role.toLowerCase()+'@example.invalid',phone:'1234567890',password:'Password@123',roleCodes:[role],initialScope:{scopeLevel:'DIVISION',divisionId}});
  const create=async(role:string,divisionId='div-kol')=>{
    const response=await request('/users','POST',payload(role,divisionId));
    expect(response.status).toBe(201);
    return response.json.data;
  };
  beforeEach(async()=>{
    file='./.sqlite/test_divisional_'+crypto.randomUUID()+'.db';
    db=createLocalD1Database(file); await seedDatabase(getDb(db as any));
    env={DB:db,DOCUMENTS_BUCKET:{}}; const res=await login('admin@iocl.in');expect(res.status).toBe(200);admin=res.cookie;
  });
  afterEach(()=>{db?.close();for(const suffix of ['','-wal','-shm'])try{fs.unlinkSync(file+suffix)}catch{}});

  it('installs two ordered child roles with conservative parent-subset grants and idempotent migration',async()=>{
    const roles=(await request('/roles')).json.data, parent=roles.find((r:any)=>r.code==='DIVISIONAL_OFFICE');
    for(const [i,code,allowed] of [[1,'DIVISIONAL_HEAD',DIVISIONAL_HEAD_PERMISSION_CODES],[2,'DIVISIONAL_MANAGER',DIVISIONAL_MANAGER_PERMISSION_CODES]] as const){
      const child=roles.find((r:any)=>r.code===code);
      expect(child.parentRoleCode).toBe('DIVISIONAL_OFFICE');
      expect(roles.indexOf(child)).toBe(roles.indexOf(parent)+i);
      const payrollGrants=child.permissions.map((p:any)=>p.code).filter((p:string)=>p.startsWith('payroll.')).sort();
      expect(payrollGrants).toEqual(code==='DIVISIONAL_HEAD'?['payroll.head.approve','payroll.read']:['payroll.division.review','payroll.read']);
      const grants=child.permissions.map((p:any)=>p.code).filter((p:string)=>!p.startsWith('payroll.'));
      expect(grants).toContain('outlets.read');expect(grants).toContain('reports.read');
      expect(grants.every((g:string)=>parent.permissions.some((p:any)=>p.code===g)&&(allowed as readonly string[]).includes(g))).toBe(true);
      expect(grants).not.toContain('users.create');expect(grants).not.toContain('hierarchy.write');
      expect(grants.includes('users.read')).toBe(code==='DIVISIONAL_HEAD');
      expect(ScopeService.getRoleLevel(code)).toBeLessThan(ScopeService.getRoleLevel('DIVISIONAL_OFFICE'));
    }
    const select=()=>db.prepare('SELECT * FROM role_permissions ORDER BY role_id,permission_id').all();
    const before=(await select()).results;
    const sql=fs.readFileSync('migrations/additive/0044_divisional_personnel_roles.sql','utf8');
    await db.exec(sql);await db.exec(sql);
    expect((await select()).results).toEqual(before);
  });
  it('provisions assigned divisions only, prevents scope escalation and fails closed after scope revocation',async()=>{
    for(const role of ['DIVISIONAL_HEAD','DIVISIONAL_MANAGER']){
      const user=await create(role), session=await login(payload(role).email);
      expect(session.status).toBe(200);
      const me=await request('/auth/me','GET',undefined,session.cookie);
      expect(me.json.data.roles).toEqual([role]);expect(me.json.data.isGlobalScope).toBe(false);
      expect(me.json.data.accessibleDivisionIds).toEqual(['div-kol']);
      expect(me.json.data.accessibleOutletIds).toEqual([]);
      const outlets=await request('/outlets','GET',undefined,session.cookie);
      expect(outlets.json.data.map((o:any)=>o.id).sort()).toEqual(['ro-1001','ro-1002']);
      expect((await request('/outlets/ro-1003','GET',undefined,session.cookie)).status).toBe(403);
      expect((await request('/users','POST',payload('DEALER_MANAGER'),session.cookie)).status).toBe(403);
      expect((await request('/scopes','POST',{userId:user.id,scopeLevel:'GLOBAL'},session.cookie)).status).toBe(403);
      expect((await request('/scopes','POST',{userId:user.id,scopeLevel:'GLOBAL'})).status).toBe(400);
      expect((await request('/scopes','POST',{userId:user.id,scopeLevel:'OUTLET',outletId:'ro-1003'})).status).toBe(400);
      expect((await request('/outlets/ro-1003/assignments','POST',{userId:user.id,assignmentType:'DEALER'})).status).toBe(400);
      expect((await request('/scopes/'+user.initialScope.id,'DELETE')).status).toBe(200);
      expect((await request('/auth/me','GET',undefined,session.cookie)).status).toBe(403);
      expect((await login(payload(role).email)).status).toBe(403);
    }
  });
  it('rejects missing, mixed, or incorrectly scoped roles and enforces the provisioning ceiling',async()=>{
    const data=payload('DIVISIONAL_MANAGER');
    for(const invalid of [{...data,initialScope:undefined},{...data,initialScope:{scopeLevel:'GLOBAL'}},{...data,initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}},{...data,initialScope:{scopeLevel:'DIVISION'}},{...data,roleCodes:['DIVISIONAL_MANAGER','ADMIN']}]){
      expect((await request('/users','POST',invalid)).status).toBe(400);
    }
    const parent=(await login('kolkatado@iocl.in')).cookie;
    expect((await request('/users','POST',payload('DIVISIONAL_MANAGER','div-ldh'),parent)).status).toBe(403);
    expect((await request('/users','POST',payload('DIVISIONAL_MANAGER'),parent)).status).toBe(201);
  });
  it('ignores erroneous wider scopes and standalone outlet assignments even if present in DB',async()=>{
    const user=await create('DIVISIONAL_HEAD'),now=new Date().toISOString();
    await db.prepare("INSERT INTO user_scope_assignments(id,user_id,scope_level,created_at,created_by) VALUES ('bad-global',?,'GLOBAL',?,'user-admin')").bind(user.id,now).run();
    await db.prepare("INSERT INTO outlet_user_assignments(id,outlet_id,user_id,assignment_type,effective_from,is_active,created_at,created_by) VALUES ('bad-assignment','ro-1003',?,'CSP',?,1,?,'user-admin')").bind(user.id,now,now).run();
    const session=await login(payload('DIVISIONAL_HEAD').email);
    expect(session.status).toBe(200);
    const me=await request('/auth/me','GET',undefined,session.cookie);
    expect(me.json.data.isGlobalScope).toBe(false);
    expect(me.json.data.accessibleDivisionIds).toEqual(['div-kol']);
    expect(me.json.data.accessibleOutletIds).toEqual([]);
    expect((await request('/outlets/ro-1003','GET',undefined,session.cookie)).status).toBe(403);
  });
});

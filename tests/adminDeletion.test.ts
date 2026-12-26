import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import app from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { users } from '../src/db/schema';
import { DELETION_REFERENCES } from '../src/worker/services/adminDeletionReferences';

describe('Global admin safe deletion', () => {
  it('covers every employee and account foreign key and protects linked records with transactional audit', async () => {
    const file='./.sqlite/admin-deletion-'+crypto.randomUUID()+'.db';
    const local=createLocalD1Database(file);
    const db=getDb(local);
    const env={DB:local,DOCUMENTS_BUCKET:{},ENVIRONMENT:'test',ALLOWED_ORIGINS:'http://localhost:3000'};
    let admin='';
    const req=async(path:string,method='GET',body?:unknown,cookie=admin)=>{
      const res=await app.request('/api/v1'+path,{method,headers:{Origin:'http://localhost:3000','Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})},env as any);
      return {status:res.status,data:await res.json() as any,cookie:res.headers.get('set-cookie')?.split(';')[0]||''};
    };
    const all=async(sql:string,...args:any[])=>(await local.prepare(sql).bind(...args).all<any>()).results;
    const preview=async(p:string)=>{
      const r=await req(p+'/deletion-check');
      expect(r.status,JSON.stringify(r.data)).toBe(200);
      return r.data.data;
    };
    const confirmation=(p:any)=>({confirmationCode:p.target.code,reason:'Unused duplicate fixture',expectedUpdatedAt:p.target.updatedAt});
    try {
      const tables=await all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
      for(const {name} of tables) {
        for(const fk of await all('PRAGMA foreign_key_list("'+name+'")')) {
          if(fk.table==='hr_staff' && !(name==='hr_staff_admin_deletion_permits'&&fk.from==='staff_id')) expect(DELETION_REFERENCES.employee[name],name).toContain(fk.from);
          if(fk.table==='users' && !(['user_roles','sessions','user_scope_assignments','user_permission_overrides'].includes(name)&&fk.from==='user_id')){
            expect(DELETION_REFERENCES.user[name],name).toContain(fk.from);
          }
        }
      }
      await seedDatabase(db);
      const password=crypto.randomUUID()+'Aa!9';
      const email='delete-fixture-admin@example.invalid';
      await db.update(users).set({email,passwordHash:bcrypt.hashSync(password,4)}).where(eq(users.id,'user-admin'));
      const login=await req('/auth/login','POST',{email,password},'');expect(login.status).toBe(200);admin=login.cookie;
      const makeUser=async(code:string)=>{
        const body={empCode:code,name:code,email:code.toLowerCase()+'@example.invalid',phone:'1234567890',password:crypto.randomUUID()+'Aa!9',roleCodes:['CSP_MANAGER'],initialScope:{scopeLevel:'OUTLET',outletId:'ro-1001'}};
        const r=await req('/users','POST',body);expect(r.status,JSON.stringify(r.data)).toBe(201);
        return {...body,id:r.data.data.id};
      };
      const manager=await makeUser('DEL-MANAGER');
      const mgrLogin=await req('/auth/login','POST',{email:manager.email,password:manager.password},'');
      expect(mgrLogin.status).toBe(200);
      const unused=await makeUser('DEL-UNUSED');
      const receiptAuthor=await makeUser('DEL-RECEIPT-AUTHOR');
      await local.prepare("INSERT INTO independent_fuel_receipts(id,outlet_id,invoice_number,arrival_date,payload_json,tanks_json,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").bind('ifr-deletion-fixture','ro-1001','DEL-IFR-001','2026-12-01','{}','[]',receiptAuthor.id,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z').run();
      const receiptPreview=await preview('/users/'+receiptAuthor.id);expect(receiptPreview.eligible).toBe(false);expect(receiptPreview.blockers).toContain('Independent fuel receipt history');
      expect((await req('/users/'+receiptAuthor.id,'DELETE',confirmation(receiptPreview))).status).toBe(409);
      const archiveActor=await makeUser('DEL-ARCHIVE-ACTOR');
      await local.prepare("INSERT INTO admin_operation_archives(id,outlet_id,business_date,kind,record_id,action,before_json,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind('archive-deletion-fixture','ro-1001','2026-12-01','RECEIPT','fixture-receipt','ARCHIVE','{}','Verified correction test',archiveActor.id,'2026-12-01T00:00:00Z').run();
      const archivePreview=await preview('/users/'+archiveActor.id);
      expect(archivePreview.eligible).toBe(false);expect(archivePreview.blockers).toContain('Admin correction archive history');
      expect((await req('/users/'+archiveActor.id,'DELETE',confirmation(archivePreview))).status).toBe(409);
      const design=await req('/hr/designations','POST',{code:'DEL-FIXTURE',name:'Deletion Fixture',skillCategory:'SKILLED'});
      expect(design.status).toBe(201);
      const createStaff=async(code:string)=>{
        const res=await req('/outlets/ro-1001/hr/staff','POST',{employeeCode:code,fullName:'Fixture '+code,designationId:design.data.data.id,aadhaarLast4:'1234',emergencyContactName:'Private Contact',emergencyContactPhone:'1234567890',joiningDate:'2026-12-01'});
        expect(res.status,JSON.stringify(res.data)).toBe(201);
        return res.data.data.id;
      };
      const free=await createStaff('DEL-EMP-FREE');
      const linked=await createStaff('DEL-EMP-LINKED');
      const rollback=await createStaff('DEL-EMP-ROLLBACK');
      const url='/outlets/ro-1001/hr/staff/';
      await expect(local.prepare('DELETE FROM hr_staff WHERE id=?').bind(free).run()).rejects.toThrow('HR_STAFF_DELETE_FORBIDDEN');
      const p=await preview(url+free);
      expect(p.eligible).toBe(true);
      expect((await req('/outlets/ro-1002/hr/staff/'+free+'/deletion-check')).status).toBe(404);
      expect((await req(url+free+'/deletion-check','GET',undefined,mgrLogin.cookie)).status).toBe(403);
      expect((await req(url+free,'DELETE',confirmation(p),mgrLogin.cookie)).status).toBe(403);
      expect((await req(url+free,'DELETE',{...confirmation(p),confirmationCode:'different'})).status).toBe(400);
      expect((await req(url+free,'DELETE',{...confirmation(p),expectedUpdatedAt:'stale'})).status).toBe(409);
      const roster=await req('/outlets/ro-1001/hr/roster','POST',{staffId:linked,rosterDate:'2026-12-08',shiftTemplateId:'st-ro1-1'});
      expect(roster.status,JSON.stringify(roster.data)).toBe(201);
      expect((await req('/hr/roster/'+roster.data.data.id,'PUT',{status:'CANCELLED'})).status).toBe(200);
      const l=await preview(url+linked);expect(l.eligible).toBe(false);expect(l.blockers).toContain('Shift roster');
      expect((await req(url+linked,'DELETE',confirmation(l))).status).toBe(409);
      expect((await req(url+free,'DELETE',confirmation(p))).status).toBe(200);
      expect((await all('SELECT id FROM hr_staff WHERE id=?',free))).toHaveLength(0);
      expect(await all('SELECT staff_id FROM hr_staff_admin_deletion_permits')).toHaveLength(0);
      expect((await all('SELECT id FROM hr_staff WHERE id=?',linked))).toHaveLength(1);
      const logs=await all("SELECT * FROM audit_logs WHERE entity_id=? AND action='HR_STAFF_DELETE'",free);
      expect(logs).toHaveLength(1);expect(logs[0].user_id).toBe('user-admin');
      expect(JSON.parse(logs[0].new_value_json).reason).toBe('Unused duplicate fixture');
      expect(logs[0].old_value_json).not.toContain('Private Contact');
      expect((await req(url+free,'DELETE',confirmation(p))).status).toBe(404);
      await local.exec("CREATE TRIGGER rollback_delete_fixture BEFORE DELETE ON hr_staff WHEN OLD.employee_code='DEL-EMP-ROLLBACK' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
      expect((await req(url+rollback,'DELETE',confirmation(await preview(url+rollback)))).status).toBe(500);
      expect(await all('SELECT id FROM hr_staff WHERE id=?',rollback)).toHaveLength(1);
      expect(await all("SELECT id FROM audit_logs WHERE entity_id=? AND action='HR_STAFF_DELETE'",rollback)).toHaveLength(0);
      const u='/users/';
      const up=await preview(u+unused.id);expect(up.eligible,JSON.stringify(up)).toBe(true);
      expect((await req(u+unused.id+'/deletion-check','GET',undefined,mgrLogin.cookie)).status).toBe(403);
      expect((await req(u+unused.id,'DELETE',confirmation(up),mgrLogin.cookie)).status).toBe(403);
      expect((await preview(u+'user-admin')).eligible).toBe(false);
      const mp=await preview(u+manager.id);expect(mp.eligible).toBe(false);expect(mp.blockers).toContain('Audit history');
      expect((await req(u+manager.id,'DELETE',confirmation(mp))).status).toBe(409);
      expect((await req(u+unused.id,'DELETE',confirmation(up))).status).toBe(200);
      expect(await all('SELECT id FROM users WHERE id=?',unused.id)).toHaveLength(0);
      expect(await all('SELECT user_id FROM user_roles WHERE user_id=?',unused.id)).toHaveLength(0);
      expect(await all('SELECT user_id FROM user_scope_assignments WHERE user_id=?',unused.id)).toHaveLength(0);
      expect(await all("SELECT id FROM audit_logs WHERE entity_id=? AND action='USER_DELETE'",unused.id)).toHaveLength(1);
      expect(await all('SELECT id FROM users WHERE id=?',manager.id)).toHaveLength(1);
    } finally {local.close();for(const suffix of ['','-wal','-shm'])try{fs.unlinkSync(file+suffix)}catch{}}
  }, 30000);
});

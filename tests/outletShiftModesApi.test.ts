import { describe, it, expect } from 'vitest';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { users } from '../src/db/schema';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import app from '../src/worker/app';

describe('Persistent outlet mode and consolidated notification API', () => {
  it('rejects anonymous writes, persists and audits a valid update, and rejects invalid bulk changes atomically', async () => {
    const local = createLocalD1Database(':memory:');
    try {
      const db = getDb(local);
      await seedDatabase(db);
      const password = crypto.randomUUID() + 'Aa!9';
      const email = crypto.randomUUID() + '@example.invalid';
      await db.update(users).set({ email, passwordHash: bcrypt.hashSync(password, 4) }).where(eq(users.id, 'user-admin'));
      let token = '';
      const call = async (path: string, method = 'GET', body?: unknown) => {
        const res = await app.request('/api/v1' + path, {
          method, headers: { Authorization: 'Bearer ' + token, Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body)
        }, { DB: local });
        return { status: res.status, json: await res.json() as any };
      };
      expect((await call('/outlet-shift-modes')).status).toBe(401);
      const login = await call('/auth/login', 'POST', { email, password });
      expect(login.status).toBe(200);
      token = login.json.data.token;
      expect((await call('/outlet-shift-modes')).json.data.settings).toEqual({});
      const t = '2026-12-01T00:00:00.000Z';
      const insert = (id:string, outlet:string, template:string, date:string, status='CLOSED') => local.prepare(`INSERT INTO operational_shifts(id,outlet_id,shift_template_id,business_date,started_at,closed_at,status,opened_by_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'user-admin',?,?)`).bind(id,outlet,template,date,t,status==='CLOSED'?t:null,status,t,t).run();
      await insert('old-general','ro-1001','st-ro1-gen','2026-12-01');
      await insert('old-multi-general','ro-1001','st-ro1-gen','2026-12-02');
      await insert('old-multi-morning','ro-1001','st-ro1-1','2026-12-02');
      await insert('old-other-outlet','ro-1002','st-ro1-gen','2026-12-01');
      const original = await local.prepare("SELECT * FROM operational_shifts WHERE id='old-general'").first();
      const saved = await call('/outlets/ro-1001/shift-mode', 'PUT', { mode: 'EASY_24H', fullDayTemplateId: null });
      expect(saved.status, JSON.stringify(saved.json)).toBe(200);
      const templateId = saved.json.data.fullDayTemplateId;
      expect(templateId).toBeTruthy();
      expect(saved.json.data.historicalFullDayCount).toBe(1);
      expect(await local.prepare("SELECT * FROM operational_shifts WHERE id='old-general'").first()).toEqual(original);
      expect((await local.prepare('SELECT shift_id,source FROM outlet_24h_shift_records ORDER BY shift_id').all()).results).toEqual([{shift_id:'old-general',source:'LEGACY_GENERAL'}]);
      const historical = await call('/shifts/old-general');
      expect(historical.status).toBe(200);
      expect(historical.json.data.fullDayRecordSource).toBe('LEGACY_GENERAL');
      expect(historical.json.data.shiftTemplateName).toContain('24-hour record');
      const open = (date:string, template:string)=>call('/outlets/ro-1001/shifts/open','POST',{businessDate:date,shiftTemplateId:template});
      expect((await open('2026-12-01','st-ro1-1')).json.error.code).toBe('FULL_DAY_ALREADY_RECORDED');
      expect((await open('2026-12-03','st-ro1-1')).json.error.code).toBe('FULL_DAY_TEMPLATE_REQUIRED');
      await expect(insert('blocked','ro-1001','st-ro1-1','2026-12-03','OPEN')).rejects.toThrow('FULL_DAY_TEMPLATE_REQUIRED');
      await insert('new-full-day','ro-1001',templateId,'2026-12-03','OPEN');
      expect(await local.prepare("SELECT source FROM outlet_24h_shift_records WHERE shift_id='new-full-day'").first('source')).toBe('FULL_DAY');
      // This synthetic shift has no operational evidence; close the fixture row so subsequent
      // API assertions exercise day protection, not the existing one-active-shift guard.
      await local.prepare("UPDATE operational_shifts SET status='CLOSED',closed_at=?,closed_by_user_id='user-admin' WHERE id='new-full-day'").bind(t).run();
      expect((await call('/outlet-shift-modes')).json.data.settings['ro-1001'].mode).toBe('EASY_24H');
      expect((await call('/outlet-shift-modes/bulk', 'PUT', { mode: 'ADVANCE_SHIFTS', outletIds: ['ro-1001', 'not-an-outlet'] })).status).toBe(403);
      expect((await call('/outlet-shift-modes')).json.data.settings['ro-1001'].mode).toBe('EASY_24H');
      expect(await local.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'OUTLET_SHIFT_MODE'").first('n')).toBe(1);
      const status = await call('/outlets/ro-1001/notification-status?businessDate=2026-10-15');
      expect(status.status, JSON.stringify(status.json)).toBe(200);
      expect(status.json.data.errors).toEqual([]);
      expect(status.json.data.summary.outletId).toBe('ro-1001');
      expect(status.json.data.equipment.activeTicketCount).toBeGreaterThanOrEqual(0);
      const off = await call('/outlets/ro-1001/shift-mode','PUT',{mode:'ADVANCE_SHIFTS'});
      expect(off.status).toBe(200);
      expect(off.json.data.fullDayTemplateId).toBe(templateId);
      expect((await open('2026-12-01','st-ro1-1')).json.error.code).toBe('FULL_DAY_ALREADY_RECORDED');
      expect((await open('2026-12-04',templateId)).json.error.code).toBe('SHIFT_WISE_TEMPLATE_REQUIRED');
      await expect(insert('blocked-off','ro-1001',templateId,'2026-12-04','OPEN')).rejects.toThrow('SHIFT_WISE_TEMPLATE_REQUIRED');
      expect((await local.prepare('SELECT COUNT(*) AS n FROM outlet_24h_shift_records').first('n'))).toBe(2);
      expect((await call('/outlet-shift-modes')).json.data.settings['ro-1002']).toBeUndefined();
      expect((await call('/outlets/ro-1002/shifts/open','POST',{businessDate:'2026-12-04',shiftTemplateId:templateId})).json.error.code).toBe('SHIFT_WISE_TEMPLATE_REQUIRED');
      await expect(insert('blocked-other','ro-1002',templateId,'2026-12-04','OPEN')).rejects.toThrow('SHIFT_WISE_TEMPLATE_REQUIRED');
    } finally {
      local.close();
    }
  });
});

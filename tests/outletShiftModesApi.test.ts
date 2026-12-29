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
      const saved = await call('/outlets/ro-1001/shift-mode', 'PUT', { mode: 'EASY_24H', fullDayTemplateId: null });
      expect(saved.status, JSON.stringify(saved.json)).toBe(200);
      expect((await call('/outlet-shift-modes')).json.data.settings['ro-1001'].mode).toBe('EASY_24H');
      expect((await call('/outlet-shift-modes/bulk', 'PUT', { mode: 'ADVANCE_SHIFTS', outletIds: ['ro-1001', 'not-an-outlet'] })).status).toBe(403);
      expect((await call('/outlet-shift-modes')).json.data.settings['ro-1001'].mode).toBe('EASY_24H');
      expect(await local.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'OUTLET_SHIFT_MODE'").first('n')).toBe(1);
      const status = await call('/outlets/ro-1001/notification-status?businessDate=2026-10-15');
      expect(status.status, JSON.stringify(status.json)).toBe(200);
      expect(status.json.data.errors).toEqual([]);
      expect(status.json.data.summary.outletId).toBe('ro-1001');
      expect(status.json.data.equipment.activeTicketCount).toBeGreaterThanOrEqual(0);
    } finally {
      local.close();
    }
  });
});

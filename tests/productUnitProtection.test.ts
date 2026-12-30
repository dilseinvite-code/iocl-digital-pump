import { describe, it, expect } from 'vitest';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { users } from '../src/db/schema';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import app from '../src/worker/app';

describe('Product unit history protection', () => {
  it('rejects unit changes on linked products atomically, allows normal edits and unused product corrections', async () => {
    const local = createLocalD1Database(':memory:');
    try {
      const db = getDb(local);
      await seedDatabase(db);
      const password = crypto.randomUUID() + 'Aa!9';
      const email = crypto.randomUUID() + '@example.invalid';
      await db.update(users).set({email, passwordHash:bcrypt.hashSync(password,4)}).where(eq(users.id,'user-admin'));
      let token = '';
      const call = async (path:string,method='GET',body?:unknown) => {
        const res = await app.request('/api/v1'+path,{
          method,headers:{Authorization:'Bearer '+token,Origin:'http://localhost:3000','Content-Type':'application/json'},
          body:body===undefined?undefined:JSON.stringify(body),
        },{DB:local});
        return {status:res.status,json:await res.json() as any};
      };
      const login=await call('/auth/login','POST',{email,password});
      expect(login.status).toBe(200);
      token=login.json.data.token;
      const before=await local.prepare("SELECT * FROM products WHERE id='prod-ms'").first();
      const conflict=await call('/products/prod-ms','PUT',{unit:'KG',name:'Should not overwrite'});
      expect(conflict.status,JSON.stringify(conflict.json)).toBe(409);
      expect(conflict.json.error.code).toBe('PRODUCT_UNIT_IN_USE');
      expect(await local.prepare("SELECT * FROM products WHERE id='prod-ms'").first()).toEqual(before);
      expect((await call('/products/prod-ms','PUT',{name:'Motor Spirit Test',unit:'LITRE'})).status).toBe(200);
      const created=await call('/products','POST',{code:'UNUSEDTEST',name:'Unused Test Fuel',unit:'LITRE',category:'TEST'});
      expect(created.status,JSON.stringify(created.json)).toBe(201);
      const changed=await call('/products/'+created.json.data.id,'PUT',{unit:'KG'});
      expect(changed.status,JSON.stringify(changed.json)).toBe(200);
      expect(changed.json.data.unit).toBe('KG');
    } finally { local.close(); }
  });
});

import {it,expect} from 'vitest';
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {createLocalD1Database} from '../src/db/localD1';
import {seedDatabase} from '../src/db/seed';
import {getDb} from '../src/db';

// Rehearse 0051 against a populated 0050 database, not a fresh 0051 schema.
it('0051 adds only an empty receipt marker and index without changing any existing data or schema',async()=>{
  const path='./.sqlite/rehearsal-0051-'+randomUUID()+'.db';
  const d1=createLocalD1Database(path,{throughMigration:'additive/0050_deferred_shift_receipts.sql'});
  const all=async(sql:string)=>(await d1.prepare(sql).all<Record<string,unknown>>()).results;
  const normalize=(s:string)=>s.replace(/--[^\n]*/g,'').replace(/\bIF\s+NOT\s+EXISTS\s+/gi,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
  const snapshot=async(tables:string[])=>{
    const entries=[];
    for(const name of tables){
      const rows=await all('SELECT * FROM "'+name.replace(/"/g,'""')+'"');
      entries.push([name,createHash('sha256').update(JSON.stringify(rows.map(r=>JSON.stringify(r)).sort())).digest('hex'),rows.length]);
    }
    return entries;
  };
  try{
    await seedDatabase(getDb(d1));
    const outlet=(await all('SELECT id FROM retail_outlets ORDER BY id LIMIT 1'))[0].id;
    const template=(await all('SELECT id FROM global_shift_templates ORDER BY id LIMIT 1'))[0].id;
    const actor=(await all('SELECT id FROM users ORDER BY id LIMIT 1'))[0].id;
    const now='2026-12-01T10:00:00.000Z';
    await d1.prepare("INSERT INTO operational_shifts(id,outlet_id,shift_template_id,business_date,started_at,closed_at,status,opened_by_user_id,closed_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?, 'CLOSED',?,?,?,?)")
      .bind('migration-fixture-shift',outlet,template,'2026-12-01',now,now,actor,actor,now,now).run();
    await d1.prepare("INSERT INTO deferred_shift_finance(operational_shift_id,outlet_id,operational_closed_at,operational_closed_by_user_id,finance_status) VALUES(?,?,?,?,'PENDING')")
      .bind('migration-fixture-shift',outlet,now,actor).run();
    const beforeSchema=await all("SELECT type,name,sql FROM sqlite_master ORDER BY type,name");
    const tables=beforeSchema.filter(r=>r.type==='table'&&!String(r.name).startsWith('sqlite_')).map(r=>String(r.name));
    expect(tables).not.toContain('historical_receipt_corrections');
    const before=await snapshot(tables);
    const migration=fs.readFileSync('migrations/additive/0051_historical_receipt_corrections.sql','utf8');
    expect(createHash('sha256').update(migration).digest('hex')).toBe('a578a53749ec77e9fc53618cbe63d6307cf234cda7d285256db9da9e5493dd5a');
    const expected=migration.replace(/--[^\n]*/g,'').split(';').map(normalize).filter(Boolean);
    // Execute only the approved SQL, twice to prove safe idempotent retry.
    await d1.exec(migration);
    await d1.exec(migration);
    const afterSchema=await all("SELECT type,name,sql FROM sqlite_master ORDER BY type,name");
    expect(afterSchema.filter(r=>beforeSchema.some(b=>b.name===r.name&&b.type===r.type))).toEqual(beforeSchema);
    const added=afterSchema.filter(r=>!beforeSchema.some(b=>b.name===r.name&&b.type===r.type));
    expect(added.map(r=>r.name).sort()).toEqual(['historical_receipt_corrections','idx_historical_receipt_active','idx_historical_receipt_outlet','sqlite_autoindex_historical_receipt_corrections_1'].sort());
    expect(added.filter(r=>r.sql!==null).map(r=>normalize(String(r.sql))).sort()).toEqual(expected.sort());
    expect(await snapshot(tables)).toEqual(before);
    expect(await all('SELECT COUNT(*) AS n FROM historical_receipt_corrections')).toEqual([{n:0}]);
    expect(await all('PRAGMA foreign_key_check(historical_receipt_corrections)')).toEqual([]);
  } finally {
    d1.close();
    for(const suffix of ['', '-wal','-shm'])try{fs.unlinkSync(path+suffix);}catch{}
  }
});

import { describe, expect, it, vi } from 'vitest';
import { getOpenBspConfig, sendOpenBsp, templatePayload, OPENBSP_URL } from '../src/worker/services/openBspService';
import { readFileSync } from 'node:fs';
const env = {
  OPENBSP_ENABLED:'true', OPENBSP_PUBLISHABLE_KEY:'public-test', OPENBSP_API_KEY:'secret-test',
  OPENBSP_ORGANIZATION_ID:'00000000-0000-4000-8000-000000000001', OPENBSP_PHONE_NUMBER_ID:'1234567890',
  OPENBSP_TEMPLATE_NAME:'outlet_reminder', OPENBSP_TEMPLATE_LANGUAGE:'en_US',
  OPENBSP_RECIPIENTS:JSON.stringify({'394535':{phone:'919999999999',optedIn:true}}),
};
const brief = {reportDate:'2027-01-02',businessDate:'2027-01-01',compliance:2,operations:3};
describe('OpenBSP pilot safety',()=>{
  it('fails closed without feature flag, consent, pilot outlet or valid cap',()=>{
    for (const e of [{...env,OPENBSP_ENABLED:undefined},{...env,OPENBSP_API_KEY:''},{...env,OPENBSP_RECIPIENTS:'{}'},{...env,OPENBSP_RECIPIENTS:'{"394535":{"phone":"919999999999","optedIn":false}}'},{...env,OPENBSP_MONTHLY_LIMIT:'61'}]) {
      expect(getOpenBspConfig(e,'394535')).toBeNull();
    }
    expect(getOpenBspConfig(env,'not-pilot')).toBeNull();
    expect(getOpenBspConfig(env,'369465')).toBeNull();
    expect(getOpenBspConfig(env,'394535')?.monthlyLimit).toBe(30);
  });
  it('uses fixed hosted endpoint, approved template and minimal controlled parameters',async()=>{
    const cfg=getOpenBspConfig(env,'394535')!;
    const payload=templatePayload(cfg,'394535',brief);
    expect(payload.content.data.parameters.map(p=>p.text)).toEqual(['394535','2027-01-02','2','2027-01-01','3']);
    const id='00000000-0000-4000-8000-000000000002';
    const fetcher=vi.fn(async()=>new Response(JSON.stringify([{id}]),{status:201}));
    expect(await sendOpenBsp(cfg,'394535',brief,fetcher as any)).toEqual({state:'ACCEPTED',providerId:id});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(OPENBSP_URL+'?select=id',expect.objectContaining({redirect:'error',headers:expect.objectContaining({'api-key':'secret-test',apikey:'public-test'}),body:JSON.stringify(payload)}));
  });
  it('never retries a failed or ambiguous provider submission',async()=>{
    const cfg=getOpenBspConfig(env,'394535')!;
    for (const fetcher of [vi.fn(async()=>{throw new Error('timeout');}),vi.fn(async()=>new Response('',{status:503})),vi.fn(async()=>new Response('[]',{status:200}))]) {
      expect(await sendOpenBsp(cfg,'394535',brief,fetcher as any)).toEqual({state:'UNKNOWN',providerId:null});
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });
  it('additive ledger rejects duplicates and respects monthly attempt ceiling',async()=>{
    const Database = process.versions.bun ? (await import('bun:sqlite' as string)).Database : (await import('node:sqlite')).DatabaseSync;
    const db = new Database(':memory:');
    try {
      const sql=readFileSync('migrations/additive/0063_openbsp_pilot.sql','utf8');
      db.exec(sql); db.exec(sql);
      const stmt=db.prepare(`INSERT OR IGNORE INTO openbsp_alert_attempts (id,outlet_id,report_date,month,actor_id,created_at,state,compliance_count,operations_count)
      SELECT ?,?,?,?,'actor','now','RESERVED',2,3 WHERE (SELECT COUNT(*) FROM openbsp_alert_attempts WHERE month=?) < ?`);
      expect(Number(stmt.run('1','a','2027-01-02','2027-01','2027-01',1).changes)).toBe(1);
      expect(Number(stmt.run('2','a','2027-01-02','2027-01','2027-01',9).changes)).toBe(0);
      expect(Number(stmt.run('3','b','2027-01-02','2027-01','2027-01',1).changes)).toBe(0);
      expect(Number(stmt.run('4','b','2027-02-02','2027-02','2027-02',1).changes)).toBe(1);
    } finally { db.close(); }
  });
});

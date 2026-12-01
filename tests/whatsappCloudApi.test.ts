import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { whatsappConfiguration, whatsappStatus, verifyWhatsAppConnection, runWhatsAppSandboxTest } from '../src/worker/services/whatsappCloudApi.ts';
import type { WhatsAppBindings } from '../src/worker/services/whatsappCloudApi.ts';

// Deterministic fixtures only; never contact Meta or the production database.
const sandbox: WhatsAppBindings = {
  WHATSAPP_MODE: 'sandbox', WHATSAPP_GRAPH_API_VERSION: 'v27.0',
  WHATSAPP_ACCESS_TOKEN: 'fixture-token', WHATSAPP_TEST_PHONE_NUMBER_ID: '123456789',
  WHATSAPP_TEST_RECIPIENT: '+919999999999', WHATSAPP_ENABLE_TEST_SEND: 'true',
  WHATSAPP_TEST_RUN_ID: 'sandbox-test-run-123456'
};
const accepted = () => Response.json({ messages: [{ id: 'wamid.fixture123' }] });
type RecordRow = {status: string; started_at: string; finished_at: string | null; actor_id: string; provider_message_id?: string | null};
function fakeD1(fail: 'none'|'reserve'|'finish'|'read' = 'none') {
  const rows = new Map<string, RecordRow>();
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            async first() {
              if(fail === 'read') throw Error('missing table');
              const r = rows.get(args[0]);
              return r ? { status: r.status, started_at: r.started_at, finished_at: r.finished_at } : null;
            },
            async run() {
              if(sql.startsWith('INSERT')) {
                if(fail === 'reserve') throw Error('missing table');
                if(rows.has(args[0])) return { success:true, meta:{changes:0} };
                rows.set(args[0],{ status:'RESERVED', actor_id:args[1], started_at:args[2], finished_at:null });
              } else {
                if(fail === 'finish') throw Error('finish failed');
                const r=rows.get(args[3]);
                if(!r || r.status!=='RESERVED') return {success:true,meta:{changes:0}};
                Object.assign(r,{status:args[0],provider_message_id:args[1],finished_at:args[2]});
              }
              return {success:true,meta:{changes:1}};
            }
          };
        }
      };
    }
  } as unknown as D1Database;
  return { db, rows };
}

describe('WhatsApp Cloud API sandbox', () => {
  it('fails closed unless sandbox is selected and validates configuration', async () => {
    const {db}=fakeD1();
    let sent=0;
    const mock = (async()=>{sent++;return accepted()}) as typeof fetch;
    for(const env of [{}, {...sandbox,WHATSAPP_MODE:'production'}, {...sandbox,WHATSAPP_ENABLE_TEST_SEND:'false'}, {...sandbox,WHATSAPP_TEST_RUN_ID:'bad'}, {...sandbox,WHATSAPP_GRAPH_API_VERSION:'https://other.example'}, {...sandbox,WHATSAPP_TEST_PHONE_NUMBER_ID:'../abc'}, {...sandbox,WHATSAPP_TEST_RECIPIENT:'not a number'}]) {
      expect(await runWhatsAppSandboxTest(env,db,'admin',mock)).toBe('DISABLED');
    }
    expect(sent).toBe(0);
    expect(whatsappConfiguration({}).mode).toBe('disabled');
  });
  it('status contains only masked recipient and configuration labels, never a credential',async()=>{
    const {db}=fakeD1();
    const status=await whatsappStatus(sandbox,db);
    expect(status.configured).toBe(true);
    expect(status.ledgerReady).toBe(true);
    expect(status.maskedRecipient).toBe('••••9999');
    expect(JSON.stringify(status)).not.toContain('fixture-token');
    expect(JSON.stringify(status)).not.toContain('123456789');
    expect(JSON.stringify(status)).not.toContain('919999999999');
    expect(JSON.stringify(status)).not.toContain(sandbox.WHATSAPP_TEST_RUN_ID!);
    expect((await whatsappStatus(sandbox,fakeD1('read').db)).ledgerReady).toBe(false);
  });
  it('verification is read-only and only trusts a matching Meta phone ID', async()=>{
    let n=0;
    const good=(async(url: string, init: RequestInit)=>{n++;expect(url).toBe('https://graph.facebook.com/v27.0/123456789?fields=id');expect(init.method).toBe('GET');expect(init.redirect).toBe('error');return Response.json({id:'123456789'})}) as typeof fetch;
    expect(await verifyWhatsAppConnection(sandbox,good)).toBe(true);
    expect(await verifyWhatsAppConnection({...sandbox,WHATSAPP_MODE:'disabled'},good)).toBe(false);
    expect(n).toBe(1);
    expect(await verifyWhatsAppConnection(sandbox,(async()=>Response.json({id:'other'})) as typeof fetch)).toBe(false);
    expect(await verifyWhatsAppConnection(sandbox,(async()=>{throw Error('network')}) as typeof fetch)).toBe(false);
  });
  it('posts a fixed Meta hello_world template once, even for concurrent different admins', async()=>{
    const {db,rows}=fakeD1();
    let calls=0;
    const mock=(async(url:string, init:RequestInit)=>{
      calls++;expect(url).toBe('https://graph.facebook.com/v27.0/123456789/messages');
      expect(init.method).toBe('POST');expect(init.redirect).toBe('error');
      expect((init.headers as Record<string,string>).Authorization).toBe('Bearer fixture-token');
      expect(JSON.parse(String(init.body))).toEqual({messaging_product:'whatsapp',to:'919999999999',type:'template',template:{name:'hello_world',language:{code:'en_US'}}});
      return accepted();
    }) as typeof fetch;
    const outcomes=await Promise.all([runWhatsAppSandboxTest(sandbox,db,'admin-a',mock),runWhatsAppSandboxTest(sandbox,db,'admin-b',mock)]);
    expect(outcomes.sort()).toEqual(['ACCEPTED','ALREADY_ATTEMPTED']);
    expect(calls).toBe(1);
    expect(rows.get(sandbox.WHATSAPP_TEST_RUN_ID!)?.status).toBe('ACCEPTED');
    expect((await whatsappStatus(sandbox,db)).testRun?.status).toBe('ACCEPTED');
    expect(JSON.stringify([...rows])).not.toContain('fixture-token');
    expect(JSON.stringify([...rows])).not.toContain('919999999999');
  });
  it('no send when the durable reservation cannot be persisted',async()=>{
    const {db}=fakeD1('reserve');
    let calls=0;
    expect(await runWhatsAppSandboxTest(sandbox,db,'admin',(async()=>{calls++;return accepted()}) as typeof fetch)).toBe('UNAVAILABLE');
    expect(calls).toBe(0);
  });
  it('explicit rejection still consumes the test run',async()=>{
    const {db}=fakeD1();
    let calls=0;
    const mock=(async()=>{calls++;return Response.json({error:{code:190,message:'private details'}},{status:401})}) as typeof fetch;
    expect(await runWhatsAppSandboxTest(sandbox,db,'admin',mock)).toBe('REJECTED');
    expect(await runWhatsAppSandboxTest(sandbox,db,'admin',mock)).toBe('ALREADY_ATTEMPTED');
    expect(calls).toBe(1);
  });
  it('network uncertainty, invalid success response, and 5xx never auto-retry',async()=>{
    for(const mock of [(async()=>{throw Error('timeout')}),(async()=>Response.json({messages:[{}]})),(async()=>new Response('failure',{status:503}))]){
      const {db}=fakeD1();
      expect(await runWhatsAppSandboxTest(sandbox,db,'admin',mock as typeof fetch)).toBe('UNKNOWN');
      expect(await runWhatsAppSandboxTest(sandbox,db,'admin',mock as typeof fetch)).toBe('ALREADY_ATTEMPTED');
    }
  });
  it('records a reservation even if the terminal result cannot be saved',async()=>{
    const {db}=fakeD1('finish');
    expect(await runWhatsAppSandboxTest(sandbox,db,'admin',accepted as any)).toBe('UNKNOWN');
    expect((await whatsappStatus(sandbox,db)).testRun?.status).toBe('RESERVED');
    expect(await runWhatsAppSandboxTest(sandbox,db,'admin',accepted as any)).toBe('ALREADY_ATTEMPTED');
  });
  it('migration creates a unique per-run key and stores no recipient or credentials',()=>{
    const sql=readFileSync('migrations/additive/0046_whatsapp_sandbox_tests.sql','utf8');
    expect(sql).toContain('run_id TEXT PRIMARY KEY');
    expect(sql).not.toContain('recipient_number');
    expect(sql).not.toContain('access_token');
  });
});

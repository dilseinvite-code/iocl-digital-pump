import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import app from '../src/worker/app';
import { createLocalD1Database } from '../src/db/localD1';
import { seedDatabase } from '../src/db/seed';
import { getDb } from '../src/db';

describe('WhatsApp admin sandbox route boundary', () => {
  let file:string, database:ReturnType<typeof createLocalD1Database>, env:any;
  const request = async (path:string, method='GET', token='', payload?:object) => {
    const r=await app.fetch(new Request('http://localhost/api/v1'+path,{
      method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      ...(payload?{body:JSON.stringify(payload)}:{})
    }),env);
    return {status:r.status,body:await r.json() as any};
  };
  const login=async(email:string,mobile=false)=>{
    const r=await request('/auth/login','POST','',{email,password:'Password@123',...(mobile?{client:'mobile-report-v1'}:{})});
    expect(r.status).toBe(200);
    return r.body.data.token as string;
  };
  beforeEach(async()=>{
    file='./.sqlite/test_whatsapp_'+crypto.randomUUID()+'.db';
    database=createLocalD1Database(file);
    await seedDatabase(getDb(database as any));
    env={DB:database,DOCUMENTS_BUCKET:{},ENVIRONMENT:'development'};
  });
  afterEach(()=>{database?.close();for(const s of ['','-wal','-shm'])try{fs.unlinkSync(file+s)}catch{}});
  it('requires auth, denies scoped users and mobile sessions, even if admin',async()=>{
    const admin=await login('admin@iocl.in'),csp=await login('csp.parkstreet@iocl.in'),mobile=await login('admin@iocl.in',true);
    for(const [method,path] of [['GET','/whatsapp/status'],['GET','/whatsapp/verify'],['POST','/whatsapp/test']]){
      const body=method==='POST'?{confirmation:'SEND TEST'}:undefined;
      expect((await request(path,method,'',body)).status).toBe(401);
      expect((await request(path,method,csp,body)).status).toBe(403);
      expect((await request(path,method,mobile,body)).body.error.code).toBe('MOBILE_READ_ONLY');
    }
    expect((await request('/whatsapp/status','GET',admin)).body.data.mode).toBe('disabled');
    expect((await request('/whatsapp/verify','GET',admin)).body.data.verified).toBe(false);
    expect((await request('/whatsapp/test','POST',admin,{confirmation:'SEND TEST'})).body.data.status).toBe('DISABLED');
    expect((await request('/whatsapp/test','POST',admin,{confirmation:'SEND TEST',recipient:'123'})).status).toBe(400);
    expect((await request('/whatsapp/test','POST',admin,{confirmation:'no'})).status).toBe(400);
    expect((await database.prepare('SELECT count(*) AS n FROM whatsapp_sandbox_tests').first<any>())?.n).toBe(0);
  });
  it('uses a real local D1 fence for a mocked one-time test and never exposes credentials',async()=>{
    const admin=await login('admin@iocl.in');
    Object.assign(env,{
      WHATSAPP_MODE:'sandbox',WHATSAPP_GRAPH_API_VERSION:'v27.0',WHATSAPP_ACCESS_TOKEN:'fixture-token',
      WHATSAPP_TEST_PHONE_NUMBER_ID:'123456789',WHATSAPP_TEST_RECIPIENT:'919999999999',
      WHATSAPP_ENABLE_TEST_SEND:'true',WHATSAPP_TEST_RUN_ID:'local-route-test-123456'
    });
    const original=globalThis.fetch;
    let sends=0;
    globalThis.fetch=(async(url:string,init:RequestInit)=>{
      if(url==='https://graph.facebook.com/v27.0/123456789?fields=id' && init.method==='GET')return Response.json({id:'123456789'});
      if(url==='https://graph.facebook.com/v27.0/123456789/messages' && init.method==='POST'){
        sends++;
        expect(JSON.parse(String(init.body))).toEqual({messaging_product:'whatsapp',to:'919999999999',type:'template',template:{name:'hello_world',language:{code:'en_US'}}});
        return Response.json({messages:[{id:'wamid.fixture'}]});
      }
      throw Error('Unexpected network request');
    }) as typeof fetch;
    try {
      const initial=await request('/whatsapp/status','GET',admin);
      expect(initial.body.data.ledgerReady).toBe(true);
      expect(JSON.stringify(initial.body)).not.toContain('fixture-token');
      expect(JSON.stringify(initial.body)).not.toContain('919999999999');
      expect((await request('/whatsapp/verify','GET',admin)).body.data.verified).toBe(true);
      expect((await request('/whatsapp/test','POST',admin,{confirmation:'SEND TEST',template:'wrong'})).status).toBe(400);
      const outcomes=await Promise.all([request('/whatsapp/test','POST',admin,{confirmation:'SEND TEST'}),request('/whatsapp/test','POST',admin,{confirmation:'SEND TEST'})]);
      expect(outcomes.map(x=>x.body.data.status).sort()).toEqual(['ACCEPTED','ALREADY_ATTEMPTED']);
      expect(sends).toBe(1);
      expect((await request('/whatsapp/status','GET',admin)).body.data.testRun.status).toBe('ACCEPTED');
      expect((await database.prepare('SELECT count(*) AS n FROM whatsapp_sandbox_tests').first<any>())?.n).toBe(1);
    } finally {globalThis.fetch=original;}
  });
});

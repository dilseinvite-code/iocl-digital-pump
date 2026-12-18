import {readFileSync} from 'node:fs';
import { describe,it,expect,vi,afterEach,beforeEach } from 'vitest';
import {apiFetch,clearApiCache,setAuthToken} from '../src/frontend/services/api';
import {keepUnsavedReadingDraft,buildInitialNozzleDraftsMap} from '../src/frontend/pages/DailyOperationsPage';
import type {DailyOperationsShiftWorkspace} from '../src/shared/types';

const response=(id:string)=>new Response(JSON.stringify({success:true,data:{id},error:null}),{headers:{'Content-Type':'application/json'}});
const originalFetch=globalThis.fetch;
describe('Workspace retrieval stability',()=>{
  it('scopes rendered summaries and guards background refresh generations',()=>{
    const source=readFileSync('src/frontend/pages/DailyOperationsPage.tsx','utf8');
    expect(source).toContain('dailySummary?.outletId===selectedOutletId && dailySummary.businessDate===businessDate');
    expect(source).toContain('request===summaryRequests.current && bootstrapRequest===requests.current');
    expect(source).toContain('if(current()) setBackgroundRefreshing(false)');
  });
  beforeEach(()=>{clearApiCache();setAuthToken(null);});
  afterEach(()=>{globalThis.fetch=originalFetch;clearApiCache();setAuthToken(null);});
  it('bounds stalled reads and permits a fresh retry',async()=>{
    globalThis.fetch=vi.fn().mockImplementation((_url,init:RequestInit)=>new Promise((_resolve,reject)=>{
      const stop=()=>reject(new Error('aborted'));
      if(init.signal?.aborted)stop();else init.signal?.addEventListener('abort',stop,{once:true});
    }));
    const result=await apiFetch('/api/v1/outlets/x/nfr/spaces',{timeoutMs:20});
    expect(result.error?.code).toBe('REQUEST_TIMEOUT');
    globalThis.fetch=vi.fn().mockImplementation(async()=>response('retrieved'));
    expect((await apiFetch<{id:string}>('/api/v1/outlets/x/nfr/spaces')).data?.id).toBe('retrieved');
  });
  it('does not cache operational reads and keeps caller cancellation independent',async()=>{
    const mock=vi.fn().mockImplementation(async()=>response('fresh'));
    globalThis.fetch=mock;
    const path='/api/v1/outlets/x/product-prices';
    await apiFetch(path);await apiFetch(path);
    expect(mock).toHaveBeenCalledTimes(2);
    const controller=new AbortController();
    globalThis.fetch=vi.fn().mockImplementation((_url,init:RequestInit)=>new Promise((resolve,reject)=>{
      if(init.signal?.aborted){reject(new Error('aborted'));return;}
      init.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
      setTimeout(()=>resolve(response('fresh')),25);
    }));
    const first=apiFetch(path,{signal:controller.signal});
    const second=apiFetch(path);
    controller.abort();
    expect((await first).error?.code).toBe('REQUEST_CANCELLED');
    expect((await second).success).toBe(true);
  });
  it('cannot repopulate reference cache with a pre-mutation response',async()=>{
    let release:(value:Response)=>void=()=>{};
    const old=new Promise<Response>(resolve=>{release=resolve;});
    let calls=0;
    globalThis.fetch=vi.fn().mockImplementation(async(_url,init:RequestInit)=>{
      if(init.method==='POST')return response('saved');
      calls++;return calls===1?old:response('new');
    });
    const first=apiFetch('/api/v1/outlets');
    await apiFetch('/api/v1/outlets',{method:'POST',body:'{}'});
    const fresh=await apiFetch<{id:string}>('/api/v1/outlets');
    expect(fresh.data?.id).toBe('new');
    release(response('old'));await first;
    expect((await apiFetch<{id:string}>('/api/v1/outlets')).data?.id).toBe('new');
    expect(calls).toBe(2);
  });
  it('coalesces opted-in fresh reads without retaining operational data',async()=>{
    const mock=vi.fn().mockImplementation(async()=>response('fresh'));
    globalThis.fetch=mock;
    const path='/api/v1/outlets/x/fuel/daily-summary?businessDate=2026-12-01';
    const opts={cache:'no-store' as const,dedupeFreshRead:true};
    await Promise.all([apiFetch(path,opts),apiFetch(path,opts)]);
    expect(mock).toHaveBeenCalledTimes(1);
    await apiFetch(path,opts);
    expect(mock).toHaveBeenCalledTimes(2);
    await Promise.all([apiFetch(path,{cache:'no-store'}),apiFetch(path,{cache:'no-store'})]);
    expect(mock).toHaveBeenCalledTimes(4);
  });
  it('retains reference reads but refreshes after a write',async()=>{
    const mock=vi.fn().mockImplementation(async()=>response('ok'));
    globalThis.fetch=mock;
    await apiFetch('/api/v1/products');await apiFetch('/api/v1/products');
    expect(mock).toHaveBeenCalledTimes(1);
    await apiFetch('/api/v1/products',{method:'POST',body:'{}'});
    await apiFetch('/api/v1/products');expect(mock).toHaveBeenCalledTimes(3);
  });
  it('discards results from an earlier authenticated session',async()=>{
    let release:(value:Response)=>void=()=>{};
    globalThis.fetch=vi.fn().mockImplementation(()=>new Promise<Response>(resolve=>{release=resolve;}));
    setAuthToken('fixture-A');
    const old=apiFetch('/api/v1/outlets');
    setAuthToken('fixture-B');release(response('old-user'));
    expect((await old).error?.code).toBe('REQUEST_SUPERSEDED');
  });
  it('preserves dirty/error/saving input only while the shift remains editable',()=>{
    const saved={saveStatus:'SAVED' as const,openingDipMm:'1000'};
    for(const status of ['DIRTY','ERROR','SAVING'] as const){
      const local={saveStatus:status,openingDipMm:'1234'};
      type Draft={saveStatus:'SAVED'|'DIRTY'|'ERROR'|'SAVING';openingDipMm:string};
      expect(keepUnsavedReadingDraft<Draft>(saved,local,true)).toEqual(local);
      expect(keepUnsavedReadingDraft<Draft>(saved,local,false)).toEqual(saved);
    }
    const nozzle={nozzleId:'n1',suggestedOpeningTotalizer:'10.000',reading:null,unavailability:null};
    const ws={shift:{id:'s1',status:'OPEN'},nozzles:[nozzle]} as unknown as DailyOperationsShiftWorkspace;
    const first=buildInitialNozzleDraftsMap([ws]);
    const edited={...first['s1:n1'],saveStatus:'DIRTY' as const,closingTotalizer:'20.000'};
    expect(buildInitialNozzleDraftsMap([ws],{'s1:n1':edited})['s1:n1']).toEqual(edited);
    const closed={...ws,shift:{...ws.shift,status:'CLOSED' as const}};
    expect(buildInitialNozzleDraftsMap([closed],{'s1:n1':edited})['s1:n1'].saveStatus).not.toBe('DIRTY');
  });
});

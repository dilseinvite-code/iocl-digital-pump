import { describe, expect, it } from 'vitest';
import type { ApiResponse, DailyFuelSummary } from '../src/shared/types';
import { retrieveDsrDays } from '../src/frontend/utils/retrieveDsrDays';
import { resolveDsrShiftNames } from '../src/frontend/utils/dsrReportMetadata';
import { wrapD1WithTiming } from '../src/worker/middleware/timing';

const outlet='ro-1';
const dates=Array.from({length:31},(_,i)=>'2026-10-'+String(i+1).padStart(2,'0'));
const day=(date:string,outletId=outlet)=>({outletId,businessDate:date} as DailyFuelSummary);
const ok=<T>(data:T):ApiResponse<T>=>({success:true,data,error:null});
const failure=<T>(code:string,message=code):ApiResponse<T>=>({success:false,data:null,error:{code,message}});

describe('Phase 5 DSR batch retrieval',()=>{
  it('retrieves 31 dates with 10 batch calls and one single date in order',async()=>{
    const calls:string[][]=[], singles:string[]=[], progress:number[]=[];
    const result=await retrieveDsrDays(outlet,dates,async batch=>{calls.push(batch);return ok(batch.map(d=>day(d)));},
      async date=>{singles.push(date);return ok(day(date));},()=>true,n=>progress.push(n));
    expect(result?.map(d=>d.businessDate)).toEqual(dates);
    expect(calls).toHaveLength(10);
    expect(singles).toEqual([dates[30]]);
    expect(progress[progress.length-1]).toBe(31);
  });
  it('adapts to a smaller batch after resource guard rejects larger batch',async()=>{
    const sizes:number[]=[];
    const result=await retrieveDsrDays(outlet,dates.slice(0,5),async batch=>{sizes.push(batch.length);return batch.length>2?
      failure<DailyFuelSummary[]>('DSR_BATCH_LIMIT'):ok(batch.map(d=>day(d)));},
      async date=>ok(day(date)),()=>true,()=>{});
    expect(sizes).toEqual([3,2,2]);
    expect(result?.map(d=>d.businessDate)).toEqual(dates.slice(0,5));
  });
  it('falls back once on an old Worker, then retrieves all dates using the legacy endpoint',async()=>{
    let batches=0,singles=0;
    const result=await retrieveDsrDays(outlet,dates,async()=>{batches++;return failure<DailyFuelSummary[]>('NOT_FOUND','Endpoint /api/v1/outlets/ro-1/fuel/daily-summaries not found.');},
      async date=>{singles++;return ok(day(date));},()=>true,()=>{});
    expect(batches).toBe(1);expect(singles).toBe(31);expect(result?.map(d=>d.businessDate)).toEqual(dates);
  });
  it('never falls back on forbidden or mismatched data',async()=>{
    const single=async()=>{throw new Error('Must not fallback');};
    await expect(retrieveDsrDays(outlet,dates,async()=>failure<DailyFuelSummary[]>('FORBIDDEN'),single,()=>true,()=>{})).rejects.toThrow('FORBIDDEN');
    await expect(retrieveDsrDays(outlet,dates,async batch=>ok(batch.map(d=>day(d,'wrong-outlet'))),single,()=>true,()=>{})).rejects.toThrow('Unexpected outlet/date');
    await expect(retrieveDsrDays(outlet,dates,async batch=>ok(batch.slice(1).map(d=>day(d))),single,()=>true,()=>{})).rejects.toThrow('Unexpected outlet/date');
  });
  it('does not expose a superseded result or start further requests',async()=>{
    let current=true,calls=0;
    const result=await retrieveDsrDays(outlet,dates,async batch=>{calls++;current=false;return ok(batch.map(d=>day(d)));},async()=>{throw Error('Must not fetch');},()=>current,()=>{throw Error('Must not report progress');});
    expect(calls).toBe(1);expect(result).toBeNull();
  });
  it('Phase 7 overlaps at most three requests and keeps dates ordered even when completion is out of order',async()=>{
    let active=0,peak=0;
    const progress:number[]=[];
    const fetch=async (requested:string[])=>{
      active++;peak=Math.max(peak,active);
      try{await new Promise(resolve=>setTimeout(resolve,requested[0]===dates[3]?15:2));return ok(requested.map(d=>day(d)));}
      finally{active--;}
    };
    const result=await retrieveDsrDays(outlet,dates,fetch,async d=>{const r=await fetch([d]);return ok(r.data![0]);},()=>true,n=>progress.push(n));
    expect(peak).toBe(3);
    expect(result?.map(d=>d.businessDate)).toEqual(dates);
    expect(progress[progress.length-1]).toBe(31);
    expect(progress.every((n,i)=>i===0||n>progress[i-1])).toBe(true);
  });
  it('Phase 7 bounds fallback concurrency, validates responses, and never returns partial data',async()=>{
    let active=0,peak=0,attempts=0;
    const result=await retrieveDsrDays(outlet,dates,
      async requested=>{attempts++;return requested[0]===dates[0]?ok(requested.map(d=>day(d))):failure<DailyFuelSummary[]>('DSR_BATCH_LIMIT');},
      async date=>{active++;peak=Math.max(peak,active);try{await new Promise(resolve=>setTimeout(resolve,1));return ok(day(date));}finally{active--;}},
      ()=>true,()=>{});
    expect(attempts).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(3);
    expect(result?.map(d=>d.businessDate)).toEqual(dates);
    await expect(retrieveDsrDays(outlet,dates,async requested=>requested[0]===dates[0]?ok(requested.map(d=>day(d))):failure<DailyFuelSummary[]>('FORBIDDEN'),
      async()=>{throw Error('Must not fetch forbidden data');},()=>true,()=>{})).rejects.toThrow('FORBIDDEN');
  });
  it('Phase 7 uses exact scoped shift template labels without a second metadata request',async()=>{
    const first={...day(dates[0]),shifts:[{id:'s1',businessDate:dates[0],shiftTemplateId:'t1',shiftTemplateName:'General Shift'}]} as DailyFuelSummary;
    let calls=0;
    const names=await resolveDsrShiftNames([first],outlet,async()=>{calls++;return [];},async()=>{calls++;return null;});
    expect(names.get('s1')).toBe('General Shift');
    expect(calls).toBe(0);
    const legacy={...first,shifts:first.shifts.map(s=>({...s,shiftTemplateName:undefined}))};
    const fallback=await resolveDsrShiftNames([legacy],outlet,async()=>{calls++;return [];},async()=>null);
    expect(fallback.size).toBe(0);expect(calls).toBe(1);
  });
  it('counts D1 batches once and stops before executing excess queries',async()=>{
    let executed=0, count=0;
    const raw={prepare(){return {bind(){return this;},async all(){executed++;return {results:[]};}};},
      async batch(statements:any[]){return Promise.all(statements.map(stmt=>stmt.all()));}} as unknown as D1Database;
    const timed=wrapD1WithTiming(raw,()=>{});
    const guard=wrapD1WithTiming(timed,()=>{},()=>{if(count>=2)throw Error('budget');count++;});
    await guard.batch([guard.prepare('SELECT 1'),guard.prepare('SELECT 2')]);
    await guard.prepare('SELECT 3').all();
    expect(count).toBe(2);expect(executed).toBe(3);
    await expect(guard.prepare('SELECT 4').all()).rejects.toThrow('budget');
    expect(executed).toBe(3);
  });
});

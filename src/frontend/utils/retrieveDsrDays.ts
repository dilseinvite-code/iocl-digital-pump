import type { ApiResponse, DailyFuelSummary } from '../../shared/types';
import { DSR_BATCH_DAYS } from '../../shared/dsrBatch';

type BatchFetch = (dates: string[]) => Promise<ApiResponse<DailyFuelSummary[]>>;
type DayFetch = (date: string) => Promise<ApiResponse<DailyFuelSummary>>;

function exactDay(day: DailyFuelSummary | undefined | null, outletId: string, date: string): day is DailyFuelSummary {
  return !!day && day.outletId === outletId && day.businessDate === date;
}
function retrySmaller(error: ApiResponse<unknown>['error']): boolean {
  if (!error) return false;
  // Only fallback on an unavailable endpoint/deployment or resource failure.
  // Never retry a permission, auth, validation or unexpected successful response.
  return error.code==='DSR_BATCH_LIMIT'||error.code==='INTERNAL_SERVER_ERROR'||
    error.code==='REQUEST_TIMEOUT'||error.code==='NETWORK_ERROR'||
    (error.code==='NOT_FOUND'&&error.message.startsWith('Endpoint '))||
    (error.code==='HTTP_ERROR'&&/^Backend returned HTTP (404|5\d\d)\b/.test(error.message));
}

// One probe establishes endpoint compatibility before additional requests.
// Subsequent groups can overlap, but neither normal reads nor fallbacks can
// issue more than three simultaneous report requests.
const CONCURRENCY=3;
export async function retrieveDsrDays(
  outletId: string, dates: readonly string[], batchFetch: BatchFetch, dayFetch: DayFetch,
  current: () => boolean, progress: (count: number) => void,
): Promise<DailyFuelSummary[] | null> {
  const ordered:DailyFuelSummary[]=new Array(dates.length);
  let completed=0,next=0,size=DSR_BATCH_DAYS,stopped=false,failed=false,failure:unknown;
  const active=()=>!stopped&&current();
  function save(offset:number,values:DailyFuelSummary[]) {
    if(!active())return;
    values.forEach((value,index)=>{ordered[offset+index]=value;});
    completed+=values.length;
    progress(completed);
  }
  async function fetchDay(date:string):Promise<DailyFuelSummary> {
    const res=await dayFetch(date);
    if(!res.success||!res.data)throw new Error(date+': '+(res.error?.message||'Could not retrieve DSR.'));
    if(!exactDay(res.data,outletId,date))throw new Error('Unexpected outlet/date in DSR response.');
    return res.data;
  }
  async function fetchBatch(requested:string[]):Promise<ApiResponse<DailyFuelSummary[]>> {
    const res=await batchFetch(requested);
    if(res.success&&(!Array.isArray(res.data)||res.data.length!==requested.length||
        res.data.some((day,index)=>!exactDay(day,outletId,requested[index]))))throw new Error('Unexpected outlet/date in DSR batch response.');
    if(!res.success&&!retrySmaller(res.error))throw new Error(res.error?.message||'Could not retrieve DSR.');
    return res;
  }
  // Probe once, remembering a smaller successful size or switching the entire
  // report to single-day requests on an old/unavailable Worker.
  while(active()&&next<dates.length&&size>1&&dates.length-next>1) {
    const requested=dates.slice(next,next+size);
    const res=await fetchBatch(requested);
    if(!active())return null;
    if(res.success) {
      save(next,res.data!);next+=requested.length;break;
    }
    size=res.error?.code==='DSR_BATCH_LIMIT'?Math.max(1,requested.length-1):1;
  }
  // Each worker owns a disjoint range. Recursive fallback is sequential inside
  // that worker, so dense batches do not multiply parallelism or reorder days.
  async function fetchGroup(offset:number,requested:string[]):Promise<void> {
    if(!active())return;
    if(requested.length===1) {
      const value=await fetchDay(requested[0]);save(offset,[value]);return;
    }
    const res=await fetchBatch(requested);
    if(!active())return;
    if(res.success){save(offset,res.data!);return;}
    const smaller=res.error?.code==='DSR_BATCH_LIMIT'?requested.length-1:1;
    // Adapt future unscheduled groups as well; already in-flight groups are bounded.
    size=Math.min(size,smaller);
    for(let i=0;i<requested.length&&active();i+=smaller)await fetchGroup(offset+i,requested.slice(i,i+smaller));
  }
  async function work() {
    while(active()&&next<dates.length) {
      const offset=next,requested=dates.slice(offset,offset+size);
      next+=requested.length;
      try { await fetchGroup(offset,requested); }
      catch(error){if(!failed){failed=true;failure=error;}stopped=true;return;}
    }
  }
  await Promise.all(Array.from({length:Math.min(CONCURRENCY,dates.length-next)},()=>work()));
  if(!current())return null;
  if(failed)throw failure;
  if(completed!==dates.length)throw new Error('DSR retrieval incomplete.');
  return ordered;
}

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

/** Retrieve fresh ordered summaries. A response is used only when every requested
 * date and outlet match. Fall back to the existing API if a bounded batch fails.
 * No partial report is returned on failure or supersession. */
export async function retrieveDsrDays(
  outletId: string, dates: readonly string[], batchFetch: BatchFetch, dayFetch: DayFetch,
  current: () => boolean, progress: (count: number) => void,
): Promise<DailyFuelSummary[] | null> {
  const result: DailyFuelSummary[]=[];
  let size=DSR_BATCH_DAYS;
  while(result.length<dates.length) {
    if(!current())return null;
    const requested=dates.slice(result.length,result.length+size);
    if(size>1&&requested.length>1) {
      const res=await batchFetch(requested);
      if(!current())return null;
      if(res.success) {
        const values=res.data;
        if(!Array.isArray(values)||values.length!==requested.length||values.some((day,i)=>!exactDay(day,outletId,requested[i]))) {
          throw new Error('Unexpected outlet/date in DSR batch response.');
        }
        result.push(...values);
        progress(result.length);
        continue;
      }
      if(!retrySmaller(res.error))throw new Error(res.error?.message||'Could not retrieve DSR.');
      // Do not keep hitting an unavailable route; lower the size for this report.
      size=res.error?.code==='DSR_BATCH_LIMIT'?Math.max(1,requested.length-1):1;
      continue;
    }
    // Keep the original bounded concurrent single-date behavior when the
    // new Worker route is unavailable or a dense outlet exceeds its budget.
    const singleDates=dates.slice(result.length,result.length+(size===1?DSR_BATCH_DAYS:1));
    const values=await Promise.all(singleDates.map(async date=>{
      const res=await dayFetch(date);
      if(!res.success||!res.data)throw new Error(date+': '+(res.error?.message||'Could not retrieve DSR.'));
      if(!exactDay(res.data,outletId,date))throw new Error('Unexpected outlet/date in DSR response.');
      return res.data;
    }));
    if(!current())return null;
    result.push(...values);
    progress(result.length);
  }
  return current()?result:null;
}

import { ApiResponse } from '../../shared/types';
import { getApiBaseUrl } from './apiBase';

let authToken: string | null = null;
let sessionGeneration=0;
let cacheGeneration=0;

export function setAuthToken(token: string | null) {
  if(authToken!==token){sessionGeneration++;clearApiCache();authToken=token;}
}

export function getAuthToken(): string | null {
  return authToken;
}

const API_BASE_URL = getApiBaseUrl();

// Tracks logical POST submission keys so retries of a failed/in-flight request reuse the same Idempotency-Key,
// while new logical operations after completion receive a fresh UUID.
const pendingIdempotencyKeys = new Map<string, string>();

// In-flight GET request deduplication map to prevent redundant concurrent fetches
const inFlightGetRequests = new Map<string, Promise<ApiResponse<any>>>();

// Client-side query cache for master/reference data
interface CacheEntry<T> {
  data: ApiResponse<T>;
  timestamp: number;
}
const requestQueryCache = new Map<string, CacheEntry<any>>();
const MAX_REFERENCE_CACHE_ENTRIES = 128;
function referenceTtl(endpoint:string):number {
  // Access-bearing outlet lists retain the existing short TTL.
  return endpoint.split('?')[0]==='/api/v1/outlets'?30_000:120_000;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).substring(2, 12)}`;
}

// Cookie-only authentication can change even if the bearer token is null.
export function resetApiSession():void{sessionGeneration++;clearApiCache();}

export function clearPendingIdempotencyKeys(): void {
  pendingIdempotencyKeys.clear();
}

export function clearApiCache(): void {
  invalidateReadCache();
  pendingIdempotencyKeys.clear();
}

// Only explicitly listed reference data can use the short-lived client cache.
function isCacheableEndpoint(endpoint:string):boolean{
  const path=endpoint.split('?')[0];
  return path==='/api/v1/outlets'||path==='/api/v1/products'||
    path==='/api/v1/shift-templates'||path==='/api/v1/hr/designations'||
    /^\/api\/v1\/hierarchy\/(states|divisions|sales-areas)$/.test(path);
}
function invalidateReadCache():void{
  cacheGeneration++;
  requestQueryCache.clear();
  inFlightGetRequests.clear();
}

export interface ApiRequestOptions extends RequestInit {
  /** Optional override for read requests only. Writes retain existing semantics. */
  timeoutMs?:number;
  /** Share simultaneous fresh reads, never retain their results. */
  dedupeFreshRead?:boolean;
}

function getBodySignature(body: BodyInit | null | undefined): string {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const parts: string[] = [];
    body.forEach((value, key) => {
      if (typeof value === 'string') {
        parts.push(`${key}:${value}`);
      } else if (value && typeof value === 'object' && 'name' in value && 'size' in value) {
        const f = value as File;
        parts.push(`${key}:${f.name}:${f.size}:${f.type || ''}`);
      }
    });
    parts.sort();
    return parts.join('|');
  }
  return String(body);
}

export async function apiFetch<T = unknown>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<ApiResponse<T>> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const method = (options.method || 'GET').toUpperCase();
  const {timeoutMs,dedupeFreshRead,...fetchOptions}=options;
  const read=method==='GET'||method==='HEAD';
  const startedSession=sessionGeneration,startedCache=cacheGeneration;

  const callerHeaders: Record<string, string> = {
    ...((options.headers as Record<string, string>) || {}),
  };

  const skipCache =
    callerHeaders['x-skip-cache'] === 'true' ||
    callerHeaders['X-Skip-Cache'] === 'true' ||
    options.cache === 'no-store' ||
    options.cache === 'no-cache';

  delete callerHeaders['x-skip-cache'];
  delete callerHeaders['X-Skip-Cache'];

  const dedupeKey = `${method}:${endpoint}:${authToken || 'anonymous'}:${skipCache?'fresh':'default'}`;
  // A caller-owned signal or custom request options cannot share another caller's request.
  const shareable=method==='GET'&&(!skipCache||(dedupeFreshRead===true&&options.cache==='no-store'))&&!options.signal&&timeoutMs===undefined&&Object.keys(fetchOptions).every(k=>k==='method'||k==='headers'||(k==='cache'&&dedupeFreshRead===true))&&Object.keys(callerHeaders).length===0;

  // Check TTL query cache for GET requests on master data
  if (shareable && !skipCache && isCacheableEndpoint(endpoint)) {
    const cached = requestQueryCache.get(dedupeKey);
    if (cached && Date.now() - cached.timestamp < referenceTtl(endpoint)) {
      return cached.data as ApiResponse<T>;
    }
  }

  // Deduplicate in-flight concurrent GET requests
  if (shareable) {
    const inFlight = inFlightGetRequests.get(dedupeKey);
    if (inFlight) {
      return inFlight as Promise<ApiResponse<T>>;
    }
  }

  const fetchPromise = (async (): Promise<ApiResponse<T>> => {
    // A bodyless GET/HEAD has no JSON body. Do not force a cross-origin preflight
    // merely because of Content-Type. Explicit caller headers still take precedence.
    const defaultHeaders: Record<string, string> = isFormData || ((method === 'GET' || method === 'HEAD') && options.body == null)
      ? {}
      : { 'Content-Type': 'application/json' };

    if (authToken) {
      defaultHeaders['Authorization'] = `Bearer ${authToken}`;
    }

    let logicalSignature: string | null = null;
    const isAuthSessionEndpoint =
      endpoint.includes('/auth/login') || endpoint.includes('/auth/logout') || endpoint.includes('/auth/demo-login');

    if (method === 'POST' && !isAuthSessionEndpoint) {
      const existingHeaderKey =
        callerHeaders['Idempotency-Key'] || callerHeaders['idempotency-key'];
      logicalSignature = `${method}:${endpoint}:${getBodySignature(options.body)}`;

      if (existingHeaderKey) {
        callerHeaders['Idempotency-Key'] = existingHeaderKey;
      } else {
        let key = pendingIdempotencyKeys.get(logicalSignature);
        if (!key) {
          key = generateIdempotencyKey();
          pendingIdempotencyKeys.set(logicalSignature, key);
        }
        callerHeaders['Idempotency-Key'] = key;
      }
    }

    const config: RequestInit = {
      ...fetchOptions,
      credentials: 'include',
      headers: {
        ...defaultHeaders,
        ...callerHeaders,
      },
    };

    const requestUrl = endpoint.startsWith('http')
      ? endpoint
      : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

    const controller=read?new AbortController():null;
    let timedOut=false;
    const abortFromCaller=()=>controller?.abort();
    if(controller){
      if(options.signal?.aborted)controller.abort();
      else options.signal?.addEventListener('abort',abortFromCaller,{once:true});
      config.signal=controller.signal;
      if(!isCacheableEndpoint(endpoint))config.cache='no-store';
    }
    const limit=timeoutMs??(endpoint.includes('/reports/')?120000:45000);
    const timer=controller?setTimeout(()=>{timedOut=true;controller.abort();},limit):undefined;
    const staleSession=():ApiResponse<T>=>({success:false,data:null,error:{code:'REQUEST_SUPERSEDED',message:'Session changed. Please refresh.'}});
    try {
      const res = await fetch(requestUrl, config);
      if(startedSession!==sessionGeneration)return staleSession();
      const contentType = res.headers.get('content-type') || '';

      // Clear logical key once the server has definitively processed the request (2xx or 4xx),
      // but retain it on 5xx so a user retry reuses the same Idempotency-Key.
      if (logicalSignature && res.status < 500) {
        pendingIdempotencyKeys.delete(logicalSignature);
      }

      // Invalidate relevant query cache entries upon successful state mutation
      if (!read && res.status < 400) {
        invalidateReadCache();
      }

      if (contentType.includes('application/json')) {
        const json = (await res.json()) as ApiResponse<T>;
        if(startedSession!==sessionGeneration)return staleSession();
        if (
          !json.success &&
          json.error?.code === 'OUTLET_ARCHIVED' &&
          !endpoint.includes('/auth/login') &&
          typeof window !== 'undefined'
        ) {
          window.dispatchEvent(new CustomEvent('iocl:outlet-archived', { detail: { ...json.error, endpoint } }));
        }

        if (json.success && shareable && !skipCache && startedCache===cacheGeneration && isCacheableEndpoint(endpoint)) {
          if(requestQueryCache.size>=MAX_REFERENCE_CACHE_ENTRIES){const oldest=requestQueryCache.keys().next().value;if(oldest!==undefined)requestQueryCache.delete(oldest);}
          requestQueryCache.set(dedupeKey, {
            data: json,
            timestamp: Date.now(),
          });
        }

        return json;
      }

      return {
        success: false,
        data: null,
        error: {
          code: 'HTTP_ERROR',
          message: `Backend returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
        },
      };
    } catch (err: any) {
      // Keep pendingIdempotencyKeys entry on network failure so immediate retry reuses the same key
      return {
        success: false,
        data: null,
        error: {
          code: timedOut?'REQUEST_TIMEOUT':controller?.signal.aborted?'REQUEST_CANCELLED':'NETWORK_ERROR',
          message: timedOut?'Data retrieval timed out. Please retry.':controller?.signal.aborted?'Request cancelled.':err.message || 'Failed to connect to backend server',
        },
      };
    } finally {
      if(timer!==undefined)clearTimeout(timer);
      options.signal?.removeEventListener('abort',abortFromCaller);
      if(shareable&&startedCache===cacheGeneration)inFlightGetRequests.delete(dedupeKey);
    }
  })();

  if (shareable) {
    inFlightGetRequests.set(dedupeKey, fetchPromise);
  }

  return fetchPromise;
}

export interface BlobFetchResult {
  success: boolean;
  blob: Blob | null;
  filename: string | null;
  error: {
    code: string;
    message: string;
  } | null;
}

export async function apiFetchBlob(
  endpoint: string,
  options: RequestInit = {}
): Promise<BlobFetchResult> {
  const defaultHeaders: Record<string, string> = {};

  if (authToken) {
    defaultHeaders['Authorization'] = `Bearer ${authToken}`;
  }

  const config: RequestInit = {
    ...options,
    credentials: 'include',
    headers: {
      ...defaultHeaders,
      ...((options.headers as Record<string, string>) || {}),
    },
  };

  const requestUrl = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  try {
    const res = await fetch(requestUrl, config);
    const contentType = res.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const json = (await res.json()) as ApiResponse<unknown>;
      return {
        success: false,
        blob: null,
        filename: null,
        error: {
          code: json.error?.code || 'FETCH_ERROR',
          message: json.error?.message || 'Failed to fetch file',
        },
      };
    }

    if (!res.ok) {
      return {
        success: false,
        blob: null,
        filename: null,
        error: {
          code: 'HTTP_ERROR',
          message: `Backend returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
        },
      };
    }

    const blob = await res.blob();
    let filename: string | null = null;
    const disposition = res.headers.get('content-disposition');
    if (disposition) {
      const match = disposition.match(/filename="?([^";]+)"?/i);
      if (match && match[1]) {
        filename = match[1].trim();
      }
    }

    return {
      success: true,
      blob,
      filename,
      error: null,
    };
  } catch (err: any) {
    return {
      success: false,
      blob: null,
      filename: null,
      error: {
        code: 'NETWORK_ERROR',
        message: err.message || 'Failed to connect to backend server',
      },
    };
  }
}

export async function fetchDailyOperationsBootstrap(outletId: string, businessDate: string) {
  const res = await apiFetch<import('../../shared/types').DailyOperationsBootstrapResponse>(
    `/api/v1/outlets/${outletId}/daily-operations?businessDate=${encodeURIComponent(businessDate)}`,
    { cache: 'no-store', dedupeFreshRead: true }
  );
  if (res.success && res.data) {
    const seenWorkspaces = new Set<string>();
    const shifts = (res.data.shifts || []).filter((ws) => {
      const id = ws?.shift?.id;
      if (!id || seenWorkspaces.has(id)) return false;
      seenWorkspaces.add(id);
      return true;
    });
    const seenSummaryShifts = new Set<string>();
    const summaryShifts = (res.data.dailySummary?.shifts || []).filter((s) => {
      const id = s?.id;
      if (!id || seenSummaryShifts.has(id)) return false;
      seenSummaryShifts.add(id);
      return true;
    });
    return {
      ...res,
      data: {
        ...res.data,
        shifts,
        dailySummary: {
          ...res.data.dailySummary,
          shifts: summaryShifts,
        },
      },
    };
  }
  return res;
}

export async function fetchDailyFuelSummary(outletId: string, businessDate: string) {
  return apiFetch<import('../../shared/types').DailyFuelSummary>(
    `/api/v1/outlets/${outletId}/fuel/daily-summary?businessDate=${encodeURIComponent(businessDate)}`,
    { cache: 'no-store', dedupeFreshRead: true }
  );
}

export async function saveMeterReadingsBatch(
  shiftId: string,
  readings: Array<{
    nozzleId: string;
    openingTotalizer: string;
    closingTotalizer: string;
    testingQuantity?: string;
    varianceReason?: string | null;
  }>
) {
  return apiFetch<{
    shiftId: string;
    count: number;
    readings: import('../../shared/types').NozzleMeterReading[];
    results: Array<{
      nozzleId: string;
      action: 'CREATED' | 'UPDATED';
      reading: import('../../shared/types').NozzleMeterReading;
    }>;
  }>(`/api/v1/shifts/${shiftId}/readings/batch`, {
    method: 'POST',
    body: JSON.stringify({ readings }),
  });
}

export async function saveTankReadingsBatch(
  shiftId: string,
  readings: Array<{
    tankId: string;
    readingType: 'OPENING' | 'CLOSING' | 'PRE_RECEIPT' | 'POST_RECEIPT' | 'ADHOC';
    source?: 'MANUAL' | 'ATG';
    productDipMm: string;
    waterDipMm?: string;
    notes?: string | null;
  }>
) {
  return apiFetch<{
    shiftId: string;
    count: number;
    readings: import('../../shared/types').TankStockReading[];
    results: Array<{
      tankId: string;
      readingType: string;
      action: 'CREATED' | 'UPDATED';
      reading: import('../../shared/types').TankStockReading;
    }>;
  }>(`/api/v1/shifts/${shiftId}/tank-readings/batch`, {
    method: 'POST',
    body: JSON.stringify({ readings }),
  });
}

import { Context, Next } from 'hono';

export interface RequestTimings {
  authDur: number;
  dbDur: number;
  handlerDur: number;
  totalDur: number;
}

/**
 * Transparently wraps a D1Database instance to record execution timings
 * without modifying any queries or exposing internal SQL.
 */
export function wrapD1WithTiming(d1: D1Database, onQuery: (durMs: number) => void, beforeQuery?: () => void): D1Database {
  if (!d1 || ((d1 as any).__timed && !beforeQuery)) return d1;
  // Always unwrap statements before passing them to the underlying D1 batch.
  // This records one D1 invocation per batch, including in local emulation.
  // The optional budget wrapper still counts its own invocations separately.
  const originals = new WeakMap<object, any>();

  function wrapStmt(stmt: any): any {
    if (!stmt) return stmt;
    const stmtWrapped: any = Object.create(stmt);
    originals.set(stmtWrapped, stmt);

    stmtWrapped.bind = (...args: any[]) => {
      const bound = stmt.bind(...args);
      return wrapStmt(bound);
    };

    if (typeof stmt.first === 'function') {
      stmtWrapped.first = async (...args: any[]) => {
        beforeQuery?.();
        const start = performance.now();
        try {
          return await stmt.first(...args);
        } finally {
          onQuery(performance.now() - start);
        }
      };
    }

    if (typeof stmt.all === 'function') {
      stmtWrapped.all = async (...args: any[]) => {
        beforeQuery?.();
        const start = performance.now();
        try {
          return await stmt.all(...args);
        } finally {
          onQuery(performance.now() - start);
        }
      };
    }

    if (typeof stmt.run === 'function') {
      stmtWrapped.run = async (...args: any[]) => {
        beforeQuery?.();
        const start = performance.now();
        try {
          return await stmt.run(...args);
        } finally {
          onQuery(performance.now() - start);
        }
      };
    }

    if (typeof stmt.raw === 'function') {
      stmtWrapped.raw = async (...args: any[]) => {
        beforeQuery?.();
        const start = performance.now();
        try {
          return await stmt.raw(...args);
        } finally {
          onQuery(performance.now() - start);
        }
      };
    }

    return stmtWrapped;
  }

  const wrapped: any = Object.create(d1);
  (wrapped as any).__timed = true;

  wrapped.prepare = (sql: string) => {
    const stmt = d1.prepare(sql);
    return wrapStmt(stmt);
  };

  if (typeof d1.batch === 'function') {
    wrapped.batch = async (statements: any[]) => {
      beforeQuery?.();
      const start = performance.now();
      try {
        return await d1.batch(statements.map(stmt=>originals.get(stmt) ?? stmt));
      } finally {
        onQuery(performance.now() - start);
      }
    };
  }

  if (typeof d1.exec === 'function') {
    wrapped.exec = async (sql: string) => {
      beforeQuery?.();
      const start = performance.now();
      try {
        return await d1.exec(sql);
      } finally {
        onQuery(performance.now() - start);
      }
    };
  }

  return wrapped;
}

// Keep telemetry bounded and identifier-free. Never include outlet IDs, shift
// IDs, query strings, request/response bodies, tokens or SQL in timing logs.
export function performanceRouteGroup(path: string): string {
  if (path === '/api/health') return 'health';
  if (/^\/api\/v1\/outlets\/[^/]+\/fuel\/daily-summaries$/.test(path)) return 'dsr_batch';
  if (/^\/api\/v1\/outlets\/[^/]+\/fuel\/daily-summary$/.test(path)) return 'dsr_day';
  if (/^\/api\/v1\/outlets\/[^/]+\/daily-operations$/.test(path)) return 'daily_operations';
  if (/^\/api\/v1\/auth(?:\/|$)/.test(path)) return 'auth';
  if (/^\/api\/v1\/outlets(?:\/|$)/.test(path)) return 'outlets';
  if (/^\/api\/v1\/shifts(?:\/|$)/.test(path)) return 'shifts';
  if (/^\/api\/v1\/reports(?:\/|$)/.test(path)) return 'reports';
  return path.startsWith('/api/') ? 'other_api' : 'other';
}

/**
 * Performance instrumentation middleware:
 * - Instruments D1 database queries to measure db duration
 * - Measures auth duration and handler duration
 * - Emits standard Server-Timing headers
 * - Records D1 invocation count independently of cumulative DB duration
 * - Logs slow requests and server errors using redacted route groups
 */
export async function timingMiddleware(c: Context<any>, next: Next) {
  const reqStart = performance.now();
  let dbDurationMs = 0;
  let dbRequests = 0;
  let authDurationMs = 0;

  if (c.env?.DB) {
    // Binding objects may be reused across requests (notably local QA).
    // Do not replace the caller's DB binding or retain another request's callback.
    c.env = { ...c.env, DB: wrapD1WithTiming(c.env.DB, (dur) => {
      dbDurationMs += dur;
      dbRequests++;
    }) };
  }

  c.set('recordAuthDuration', (dur: number) => {
    authDurationMs += dur;
  });
  c.set('recordDbDuration', (dur: number) => {
    dbDurationMs += dur;
  });

  await next();

  const totalDur = performance.now() - reqStart;
  const recordedAuth = (c.get('authDurationMs') as number) || authDurationMs;
  const recordedDb = (c.get('dbDurationMs') as number) || dbDurationMs;
  const handlerDur = Math.max(0, totalDur - recordedAuth);

  const formatDur = (ms: number) => Math.max(0, ms).toFixed(1);
  const serverTiming = `auth;dur=${formatDur(recordedAuth)}, db;dur=${formatDur(recordedDb)}, handler;dur=${formatDur(handlerDur)}, total;dur=${formatDur(totalDur)}, dbq;desc="${dbRequests}"`;

  c.header('Server-Timing', serverTiming);

  const status = c.res.status;
  if (totalDur > 1000 || status >= 500) {
    const method = ['GET','POST','PUT','PATCH','DELETE','OPTIONS','HEAD'].includes(c.req.method) ? c.req.method : 'OTHER';
    const route = performanceRouteGroup(c.req.path);
    const durationMs = Math.round(totalDur);
    // A batch resource-limit response is expected to trigger the safe client fallback.
    const event = status >= 500 ? 'REQUEST_ERROR' : 'SLOW_REQUEST';
    console.warn(`[${event}] method=${method} route=${route} status=${status} durationMs=${durationMs}ms`, {
      method, route, status, durationMs, authMs:Math.round(recordedAuth),
      dbMs:Math.round(recordedDb), dbRequests,
    });
  }
}

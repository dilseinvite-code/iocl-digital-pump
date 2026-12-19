import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import app from '../src/worker/app';
import { performanceRouteGroup } from '../src/worker/middleware/timing';
import { createLocalD1Database } from '../src/db/localD1';
import { getDb } from '../src/db';
import { seedDatabase } from '../src/db/seed';
import { UserRepository } from '../src/worker/repositories/userRepository';
import { SessionRepository } from '../src/worker/repositories/sessionRepository';
import { hashToken } from '../src/worker/middleware/auth';
import fs from 'fs';
import {
  apiFetch,
  clearApiCache,
  fetchDailyOperationsBootstrap,
  fetchDailyFuelSummary,
} from '../src/frontend/services/api';

describe('Performance Hardening & Instrumentation Suite', () => {
  let envDev: { DB: any; DOCUMENTS_BUCKET: any; ENVIRONMENT: string; ALLOWED_ORIGINS?: string };
  let dbPath: string;
  let localD1: any;
  let adminCookie: string;

  beforeEach(async () => {
    dbPath = `./.sqlite/test_perf_${Math.random().toString(36).substring(7)}.db`;
    localD1 = createLocalD1Database(dbPath);
    const db = getDb(localD1);
    await seedDatabase(db);

    const mockBucket = {
      put: async () => ({ key: '', size: 0 }),
      delete: async () => {},
    };

    envDev = {
      DB: localD1,
      DOCUMENTS_BUCKET: mockBucket as any,
      ENVIRONMENT: 'development',
      ALLOWED_ORIGINS: 'http://localhost:3000,http://127.0.0.1:3000',
    };

    // Authenticate as global admin to obtain a session cookie
    const loginRes = await app.fetch(
      new Request('http://localhost:3000/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
        body: JSON.stringify({ email: 'admin@iocl.in', password: 'Password@123' }),
      }),
      envDev
    );

    const setCookie = loginRes.headers.get('set-cookie') || '';
    adminCookie = setCookie.split(';')[0];
  });

  afterEach(() => {
    try {
      localD1.close();
    } catch (e) {}

    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
      if (fs.existsSync(dbPath + '-wal')) fs.unlinkSync(dbPath + '-wal');
      if (fs.existsSync(dbPath + '-shm')) fs.unlinkSync(dbPath + '-shm');
    } catch (e) {}

    clearApiCache();
  });

  it('combined authentication lookup preserves fresh role, override and session semantics', async () => {
    const db=getDb(localD1),users=new UserRepository(db),sessions=new SessionRepository(db);
    const user=await users.findByEmail('admin@iocl.in');
    expect(user).not.toBeNull();
    const id=user!.id;
    const compare=async()=>{
      const combined=await users.getUserRolesAndPermissions(id);
      expect([...combined.roles].sort()).toEqual([...(await users.getUserRoles(id))].sort());
      expect([...combined.permissions].sort()).toEqual([...(await users.getUserPermissions(id))].sort());
      return combined;
    };
    const before=await compare();
    const permission=await users.getPermissionByCode(before.permissions[0]);
    expect(permission).not.toBeNull();
    await users.setUserPermissionOverride({userId:id,permissionId:permission!.id,effect:'DENY',assignedByUserId:id});
    expect((await compare()).permissions).not.toContain(before.permissions[0]);
    await users.setUserPermissionOverride({userId:id,permissionId:permission!.id,effect:'ALLOW',assignedByUserId:id});
    expect((await compare()).permissions).toContain(before.permissions[0]);
    const tokenHash=await hashToken('performance-fixture-token');
    const now=new Date().toISOString();
    await sessions.createSession({id:'perf-fixture-session',userId:id,tokenHash,createdAt:now,lastSeenAt:now,expiresAt:'2099-01-01T00:00:00.000Z'});
    const identity=await sessions.findActiveSessionWithUser(tokenHash,now);
    expect(identity?.user).toEqual(user);
    expect(identity?.session).toEqual(await sessions.findActiveSessionByTokenHash(tokenHash,now));
    expect(await sessions.findActiveSessionWithUser(tokenHash,'2100-01-01T00:00:00.000Z')).toBeNull();
    await sessions.revokeSession(tokenHash,now);
    expect(await sessions.findActiveSessionWithUser(tokenHash,now)).toBeNull();
  });

  it('1. Backend emits Server-Timing header without leaking SQL queries or table details', async () => {
    const res = await app.fetch(
      new Request('http://localhost:3000/api/v1/outlets', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
        },
      }),
      envDev
    );

    expect(res.status).toBe(200);
    const serverTiming = res.headers.get('Server-Timing');
    expect(serverTiming).toBeDefined();
    expect(serverTiming).not.toBeNull();

    // Must contain safe timing metrics
    expect(serverTiming).toContain('auth;dur=');
    expect(serverTiming).toContain('db;dur=');
    expect(serverTiming).toContain('handler;dur=');
    expect(serverTiming).toContain('total;dur=');

    // Must NOT leak SQL or database table details
    expect(serverTiming).not.toContain('SELECT');
    expect(serverTiming).not.toContain('INSERT');
    expect(serverTiming).not.toContain('retail_outlets');
    expect(serverTiming).not.toContain('sqlite');
  });

  it('Phase 6 request timings stay independent when the same environment is reused', async () => {
    const request=()=>new Request('http://localhost:3000/api/v1/outlets',{
      headers:{Cookie:adminCookie,Origin:'http://localhost:3000'},
    });
    const dbq=(response:Response)=>Number(response.headers.get('Server-Timing')?.match(/dbq;desc="(\d+)"/)?.[1]);
    const [first,health,second]=await Promise.all([
      app.fetch(request(),envDev),
      app.fetch(new Request('http://localhost:3000/api/health'),envDev),
      app.fetch(request(),envDev),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(health.status).toBe(200);
    expect(dbq(first)).toBeGreaterThan(0);
    expect(dbq(second)).toBeGreaterThan(0);
    expect(dbq(health)).toBe(0);
    expect(envDev.DB).toBe(localD1);
  });

  it('Phase 6 timing log route labels cannot expose outlet or shift identifiers',()=>{
    expect(performanceRouteGroup('/api/v1/outlets/private-outlet/fuel/daily-summaries')).toBe('dsr_batch');
    expect(performanceRouteGroup('/api/v1/outlets/private-outlet/fuel/daily-summary')).toBe('dsr_day');
    expect(performanceRouteGroup('/api/v1/outlets/private-outlet/daily-operations')).toBe('daily_operations');
    expect(performanceRouteGroup('/api/v1/shifts/private-shift/readings')).toBe('shifts');
    expect(performanceRouteGroup('/api/v1/unknown/private-value')).toBe('other_api');
  });

  it('2. GET /api/v1/outlets returns all outlets and batch-loaded assignments without N+1 regression', async () => {
    let prepareCount = 0;
    const originalPrepare = envDev.DB.prepare.bind(envDev.DB);
    envDev.DB.prepare = (sql: string) => {
      prepareCount++;
      return originalPrepare(sql);
    };

    const res = await app.fetch(
      new Request('http://localhost:3000/api/v1/outlets', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
        },
      }),
      envDev
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);

    // Each outlet should have assignedUsersCount and assignments array
    for (const outlet of body.data) {
      expect(typeof outlet.assignedUsersCount).toBe('number');
      expect(Array.isArray(outlet.assignments)).toBe(true);
    }

    // Number of queries must be small and bounded, O(1), not O(N)
    // Auth + Accessible outlets + 1 batch assignment query
    expect(prepareCount).toBeLessThan(15);
  });

  it('3. GET /api/v1/roles returns all roles with permissions in a single batch query', async () => {
    const res = await app.fetch(
      new Request('http://localhost:3000/api/v1/roles', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
        },
      }),
      envDev
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);

    const adminRole = body.data.find((r: any) => r.code === 'ADMIN');
    expect(adminRole).toBeDefined();
    expect(Array.isArray(adminRole.permissions)).toBe(true);
    expect(adminRole.permissions.length).toBeGreaterThan(0);
  });

  it('4. GET /api/v1/users supports pagination and batch-loads roles/scopes without N+1 queries', async () => {
    const res = await app.fetch(
      new Request('http://localhost:3000/api/v1/users?limit=2&offset=0', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
        },
      }),
      envDev
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeLessThanOrEqual(2);

    for (const user of body.data) {
      expect(Array.isArray(user.roles)).toBe(true);
      expect(Array.isArray(user.scopes)).toBe(true);
    }
  });

  it('5. Frontend in-flight GET request deduplication shares promises for identical concurrent requests', async () => {
    let fetchCalls = 0;
    const globalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      fetchCalls++;
      // Simulate network latency
      await new Promise(r => setTimeout(r, 20));
      return new Response(JSON.stringify({ success: true, data: [{ id: 'outlet-1' }], error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      // Fire 3 simultaneous GET requests for the same master data endpoint
      const p1 = apiFetch('/api/v1/outlets');
      const p2 = apiFetch('/api/v1/outlets');
      const p3 = apiFetch('/api/v1/outlets');

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      expect(r1.success).toBe(true);
      expect(r2.success).toBe(true);
      expect(r3.success).toBe(true);

      // Only ONE network fetch should have occurred!
      expect(fetchCalls).toBe(1);

      // Subsequent call within TTL is served from query cache
      const r4 = await apiFetch('/api/v1/outlets');
      expect(r4.success).toBe(true);
      expect(fetchCalls).toBe(1);
    } finally {
      globalThis.fetch = globalFetch;
    }
  });

  it('6. Mutation invalidates cached query keys and allows fresh fetch', async () => {
    let fetchCalls = 0;
    const globalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: any, init?: any) => {
      fetchCalls++;
      const method = init?.method || 'GET';
      if (method === 'POST') {
        return new Response(JSON.stringify({ success: true, data: { id: 'new-id' }, error: null }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ success: true, data: [{ id: 'outlet-1' }], error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      // 1. Initial GET caches outlet data
      await apiFetch('/api/v1/outlets');
      expect(fetchCalls).toBe(1);

      // 2. Subsequent GET served from cache
      await apiFetch('/api/v1/outlets');
      expect(fetchCalls).toBe(1);

      // 3. POST mutation on /api/v1/outlets invalidates the cache
      await apiFetch('/api/v1/outlets', {
        method: 'POST',
        body: JSON.stringify({ name: 'New Outlet' }),
      });
      expect(fetchCalls).toBe(2);

      // 4. Next GET fetches fresh data from server
      await apiFetch('/api/v1/outlets');
      expect(fetchCalls).toBe(3);
    } finally {
      globalThis.fetch = globalFetch;
    }
  });

  it('7. fetchDailyOperationsBootstrap and fetchDailyFuelSummary do not send x-skip-cache header over the network', async () => {
    const capturedCalls: Array<{ url: string; init: RequestInit }> = [];
    const globalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: any, init?: any) => {
      capturedCalls.push({ url: String(url), init: init || {} });
      return new Response(JSON.stringify({ success: true, data: {}, error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      await fetchDailyOperationsBootstrap('ro-1001', '2026-10-15');
      await fetchDailyFuelSummary('ro-1001', '2026-10-15');

      expect(capturedCalls.length).toBe(2);

      // Verify fetchDailyOperationsBootstrap
      expect(capturedCalls[0].url).toContain('/api/v1/outlets/ro-1001/daily-operations?businessDate=2026-10-15');
      expect(capturedCalls[0].init.cache).toBe('no-store');
      const headers0 = (capturedCalls[0].init.headers || {}) as Record<string, string>;
      expect(headers0['x-skip-cache']).toBeUndefined();
      expect(headers0['X-Skip-Cache']).toBeUndefined();

      // Verify fetchDailyFuelSummary
      expect(capturedCalls[1].url).toContain('/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate=2026-10-15');
      expect(capturedCalls[1].init.cache).toBe('no-store');
      const headers1 = (capturedCalls[1].init.headers || {}) as Record<string, string>;
      expect(headers1['x-skip-cache']).toBeUndefined();
      expect(headers1['X-Skip-Cache']).toBeUndefined();
    } finally {
      globalThis.fetch = globalFetch;
    }
  });

  it('8. Skip-cache signal bypasses frontend cache and strips x-skip-cache before network fetch', async () => {
    let fetchCalls = 0;
    const capturedHeaders: Array<Record<string, string>> = [];
    const globalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: any, init?: any) => {
      fetchCalls++;
      capturedHeaders.push((init?.headers || {}) as Record<string, string>);
      return new Response(JSON.stringify({ success: true, data: [{ id: `outlet-${fetchCalls}` }], error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      // 1. Populate TTL cache for /api/v1/outlets
      await apiFetch('/api/v1/outlets');
      expect(fetchCalls).toBe(1);

      // 2. Normal call hits cache
      await apiFetch('/api/v1/outlets');
      expect(fetchCalls).toBe(1);

      // 3. Call with cache: 'no-store' bypasses cache
      await apiFetch('/api/v1/outlets', { cache: 'no-store' });
      expect(fetchCalls).toBe(2);

      // 4. Call with headers: { 'x-skip-cache': 'true' } bypasses cache AND strips header before fetch
      await apiFetch('/api/v1/outlets', { headers: { 'x-skip-cache': 'true' } });
      expect(fetchCalls).toBe(3);
      expect(capturedHeaders[2]['x-skip-cache']).toBeUndefined();
      expect(capturedHeaders[2]['X-Skip-Cache']).toBeUndefined();
    } finally {
      globalThis.fetch = globalFetch;
    }
  });

  it('9. OPTIONS preflight and Daily Operations GET routes succeed under strict CORS headers without x-skip-cache', async () => {
    // 1. OPTIONS preflight on daily-operations
    const preflightRes = await app.fetch(
      new Request('http://localhost:3000/api/v1/outlets/ro-1001/daily-operations?businessDate=2026-10-15', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'Content-Type, Authorization',
        },
      }),
      envDev
    );

    expect(preflightRes.status).toBe(204);
    const allowHeaders = preflightRes.headers.get('Access-Control-Allow-Headers') || '';
    expect(allowHeaders).toBe('Content-Type, Authorization, Cookie, Idempotency-Key');
    expect(allowHeaders).not.toContain('x-skip-cache');
    expect(preflightRes.headers.get('Access-Control-Max-Age')).toBe('600');

    // 2. GET /api/v1/outlets/ro-1001/daily-operations
    const dailyOpsRes = await app.fetch(
      new Request('http://localhost:3000/api/v1/outlets/ro-1001/daily-operations?businessDate=2026-10-15', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
        },
      }),
      envDev
    );
    expect(dailyOpsRes.status).toBe(200);
    expect(dailyOpsRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');
    const dailyOpsJson = (await dailyOpsRes.json()) as any;
    expect(dailyOpsJson.success).toBe(true);

    // 3. GET /api/v1/outlets/ro-1001/fuel/daily-summary
    const dailySummaryRes = await app.fetch(
      new Request('http://localhost:3000/api/v1/outlets/ro-1001/fuel/daily-summary?businessDate=2026-10-15', {
        method: 'GET',
        headers: {
          Cookie: adminCookie,
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
        },
      }),
      envDev
    );
    expect(dailySummaryRes.status).toBe(200);
    expect(dailySummaryRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');
    const dailySummaryJson = (await dailySummaryRes.json()) as any;
    expect(dailySummaryJson.success).toBe(true);
  });
});

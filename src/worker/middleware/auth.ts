import { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import { COOKIE_NAME, requiredSubordinateScope, hasDivisionalPersonnelRole } from '../../shared/constants';
import { getDb } from '../../db';
import { SessionRepository } from '../repositories/sessionRepository';
import { UserRepository } from '../repositories/userRepository';
import { ScopeRepository } from '../repositories/scopeRepository';
import { OutletRepository } from '../repositories/outletRepository';
import { UserContext, ScopeLevel } from '../../shared/types';
import { IdempotencyService } from '../services/idempotencyService';

export const MOBILE_REPORT_TOKEN_PREFIX = 'mobile-report-v1-';

/** The prefix is part of the hashed token, so removing it invalidates the session.
 * Fail closed: mobile credentials can only enter the explicitly listed report routes. */
export function isMobileReportRequestAllowed(method: string, path: string): boolean {
  if (method === 'POST') return path === '/api/v1/auth/logout';
  if (method !== 'GET') return false;
  return path === '/api/v1/auth/me' || path === '/api/v1/mobile/outlets' ||
    /^\/api\/v1\/mobile\/outlets\/[^/]+\/(dsr|monthly-operations|payroll|coco-documentation|stock-reconciliation|financial-reconciliation|regional-summary)$/.test(path);
}

export async function hashToken(token: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(token);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

import type { WhatsAppBindings } from '../services/whatsappCloudApi';

export interface EnvBindings extends WhatsAppBindings {
  DB: D1Database;
  DOCUMENTS_BUCKET: R2Bucket;
  ALLOWED_ORIGINS?: string;
  ENVIRONMENT?: string;
}

export type AppContext = Context<{
  Bindings: EnvBindings;
  Variables: {
    user: UserContext;
    sessionToken: string;
    authDurationMs?: number;
    dbDurationMs?: number;
    recordAuthDuration?: (dur: number) => void;
    recordDbDuration?: (dur: number) => void;
    _idempotencyChecked?: boolean;
  };
}>;

export async function requireAuth(c: AppContext, next: Next) {
  const authStart = performance.now();
  const finishAuth = () => {
    const authDur = performance.now() - authStart;
    const current = (c.get('authDurationMs') as number | undefined) || 0;
    c.set('authDurationMs', current + authDur);
    const rec = c.get('recordAuthDuration');
    if (typeof rec === 'function') rec(authDur);
  };

  if (c.get('user')) {
    finishAuth();
    return IdempotencyService.handleAuthenticatedMutation(c, next);
  }
  const authHeader = c.req.header('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
  const sessionToken = getCookie(c, COOKIE_NAME) || bearerToken;
  if (!sessionToken) {
    finishAuth();
    return c.json({
      success: false,
      data: null,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required. Please sign in.' }
    }, 401);
  }

  if (sessionToken.startsWith(MOBILE_REPORT_TOKEN_PREFIX) && !isMobileReportRequestAllowed(c.req.method, c.req.path)) {
    finishAuth();
    return c.json({ success: false, data: null, error: { code: 'MOBILE_READ_ONLY', message: 'Mobile sessions are restricted to report retrieval.' } }, 403);
  }

  const db = getDb(c.env.DB);
  const sessionRepo = new SessionRepository(db);
  const userRepo = new UserRepository(db);
  const scopeRepo = new ScopeRepository(db);
  const outletRepo = new OutletRepository(db);

  const tokenHash = await hashToken(sessionToken);
  const nowIso = new Date().toISOString();

  const session = await sessionRepo.findActiveSessionByTokenHash(tokenHash, nowIso);
  if (!session) {
    finishAuth();
    return c.json({
      success: false,
      data: null,
      error: { code: 'UNAUTHORIZED', message: 'Invalid or expired session.' }
    }, 401);
  }

  const user = await userRepo.findById(session.userId);
  if (!user || user.status !== 'ACTIVE') {
    finishAuth();
    return c.json({
      success: false,
      data: null,
      error: { code: 'UNAUTHORIZED', message: 'User account is inactive or disabled.' }
    }, 401);
  }

  // Parallelize roles, permissions, scopes, and active outlet assignments in a single concurrent batch
  const [roles, permissions, rawScopes, rawOutletAssignments] = await Promise.all([
    userRepo.getUserRoles(user.id),
    userRepo.getUserPermissions(user.id),
    scopeRepo.getUserScopes(user.id),
    outletRepo.getUserOutletAssignments(user.id),
  ]);

  // Manager roles use revocable explicit outlet scopes only, not standalone
  // personnel assignments or accidental broader geographic scopes.
  const requiredScope = requiredSubordinateScope(roles);
  const divisionPersonnel = hasDivisionalPersonnelRole(roles);
  const scopes = requiredScope ? rawScopes.filter(s => s.scopeLevel === requiredScope && (requiredScope === 'OUTLET' ? s.outletId : s.divisionId)) : rawScopes;
  const activeOutletAssignments = requiredScope ? [] : rawOutletAssignments;
  const isLogoutEndpoint = c.req.path.endsWith('/auth/logout');
  if (!isLogoutEndpoint && divisionPersonnel && roles.length !== 1) {
    await sessionRepo.revokeSession(tokenHash, nowIso);
    finishAuth();
    return c.json({ success: false, data: null, error: { code: 'INVALID_DIVISIONAL_ROLE', message: 'Divisional personnel require exactly one divisional role. Contact the administrator.' } }, 403);
  }
  if (
    !isLogoutEndpoint &&
    scopes.length === 0 &&
    activeOutletAssignments.length === 0
  ) {
    // Only query archived scopes/assignments when active assignments are completely empty
    const [allScopes, allOutletAssignments] = await Promise.all([
      scopeRepo.getUserScopes(user.id, { includeArchived: true }),
      outletRepo.getUserOutletAssignments(user.id, { includeArchived: true }),
    ]);

    if (requiredScope || allScopes.length > 0 || allOutletAssignments.length > 0) {
      await sessionRepo.revokeSession(tokenHash, nowIso);
      finishAuth();
      return c.json({
        success: false,
        data: null,
        error: {
          code: divisionPersonnel ? 'DIVISION_SCOPE_REQUIRED' : 'OUTLET_ARCHIVED',
          message: divisionPersonnel ? 'Your assigned divisional office access is unavailable. Please contact the administrator.' : 'Your assigned retail outlet is currently archived/inactive. Please contact the administrator.'
        }
      }, 403);
    }
  }

  // Session write optimization: throttle last_seen_at write to D1 (only if >15 mins old)
  const lastSeenMs = new Date(session.lastSeenAt).getTime();
  const nowMs = new Date(nowIso).getTime();
  if (nowMs - lastSeenMs > 15 * 60 * 1000) {
    c.executionCtx?.waitUntil(sessionRepo.updateLastSeen(session.id, nowIso));
  }

  // Global scope requires an explicit GLOBAL scope assignment record!
  const isGlobalScope = scopes.some(s => s.scopeLevel === 'GLOBAL');
  const isGlobalAdmin = roles.includes('ADMIN') && isGlobalScope;

  let primaryScope: ScopeLevel = 'OUTLET';
  if (isGlobalScope) {
    primaryScope = 'GLOBAL';
  } else if (scopes.some(s => s.scopeLevel === 'STATE')) {
    primaryScope = 'STATE';
  } else if (scopes.some(s => s.scopeLevel === 'DIVISION')) {
    primaryScope = 'DIVISION';
  } else if (scopes.some(s => s.scopeLevel === 'SALES_AREA')) {
    primaryScope = 'SALES_AREA';
  }

  // STRICT REQUIREMENT #2: Do not infer broad access from IDs stored in narrower scope records!
  // Collect target IDs ONLY from records corresponding to that specific scope level.
  const accessibleStateIds = scopes
    .filter(s => s.scopeLevel === 'STATE' && s.stateId)
    .map(s => s.stateId as string);

  const accessibleDivisionIds = scopes
    .filter(s => s.scopeLevel === 'DIVISION' && s.divisionId)
    .map(s => s.divisionId as string);

  const accessibleSalesAreaIds = scopes
    .filter(s => s.scopeLevel === 'SALES_AREA' && s.salesAreaId)
    .map(s => s.salesAreaId as string);

  const accessibleOutletIds = Array.from(
    new Set([
      ...scopes
        .filter(s => s.scopeLevel === 'OUTLET' && s.outletId)
        .map(s => s.outletId as string),
      ...activeOutletAssignments.map(a => a.outletId),
    ])
  );

  const userContext: UserContext = {
    user,
    roles,
    permissions,
    scopes,
    primaryScope,
    isGlobalScope,
    accessibleStateIds,
    accessibleDivisionIds,
    accessibleSalesAreaIds,
    accessibleOutletIds,
    isGlobalAdmin,
  };

  c.set('user', userContext);
  c.set('sessionToken', sessionToken);

  finishAuth();
  return IdempotencyService.handleAuthenticatedMutation(c, next);
}




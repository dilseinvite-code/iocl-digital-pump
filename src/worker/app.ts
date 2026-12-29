import { Hono } from 'hono';
import { EnvBindings, MOBILE_REPORT_TOKEN_PREFIX, isMobileReportRequestAllowed } from './middleware/auth';
import { mobileReportRoutes } from './routes/mobileReports';
import { mapDatabaseUniqueError } from './services/duplicateErrorMapper';

import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import roleRoutes from './routes/roles';
import hierarchyRoutes from './routes/hierarchy';
import outletRoutes from './routes/outlets';
import outletShiftModeRoutes from './routes/outletShiftModes';
import notificationStatusRoutes from './routes/notificationStatus';
import { dealerMasterRoutes } from './routes/dealerMasterRoutes';
import {dealerMasterStage4Routes} from './routes/dealerMasterStage4Routes';
import {dealerMasterDraftRoutes} from './routes/dealerMasterDraftRoutes';
import {dealerMasterPendingRoutes} from './routes/dealerMasterPendingRoutes';
import scopeRoutes from './routes/scopes';
import auditLogRoutes from './routes/auditLogs';
import documentRoutes from './routes/documents';
import { cocoDocumentationMasterRoutes } from './routes/cocoDocumentationMasterRoutes';
import productRoutes from './routes/products';
import pumpOperationsRoutes from './routes/pumpOperations';
import quickTankRegistrationRoutes from './routes/quickTankRegistration';
import shiftRoutes from './routes/shifts';
import tankCalibrationRoutes from './routes/tankCalibration';
import tankStockRoutes from './routes/tankStock';
import fuelReceiptRoutes from './routes/fuelReceipts';
import independentFuelReceiptRoutes from './routes/independentFuelReceipts';
import qualityToleranceRoutes from './routes/qualityTolerances';
import stockReconciliationRoutes from './routes/stockReconciliation';
import financialRoutes from './routes/financialRoutes';
import { cngRoutes } from './routes/cngRoutes';
import { lubeRoutes } from './routes/lubeRoutes';
import { equipmentRoutes } from './routes/equipmentRoutes';
import { utilityRoutes } from './routes/utilityRoutes';
import { municipalTaxRoutes } from './routes/municipalTaxRoutes';
import { nfrRoutes } from './routes/nfrRoutes';
import { payrollRoutes } from './routes/payrollRoutes';
import { hrRoutes } from './routes/hrRoutes';
import { forecourtRoutes } from './routes/forecourtRoutes';
import { publicFuelRoutes } from './routes/publicFuelRoutes';
import { uniformRoutes } from './routes/uniformRoutes';
import { orgRoutes } from './routes/orgRoutes';
import { dgOperationsRoutes } from './routes/dgOperationsRoutes';
import { reportRoutes } from './routes/reportRoutes';
import adminOperationArchiveRoutes from './routes/adminOperationArchives';
import dailyOpsResetRoutes from './routes/dailyOpsResetRoutes';
import whatsappRoutes from './routes/whatsappRoutes';

export const app = new Hono<{ Bindings: EnvBindings }>();

/**
 * Derives the exact approved origins from configuration and runtime environment.
 * Rejects arbitrary wildcards or shared platform subdomains (*.workers.dev, *.run.app).
 * Localhost is only permitted when running in development environment.
 */
export function getAllowedOrigins(env?: Partial<EnvBindings>): string[] {
  const configured = env?.ALLOWED_ORIGINS
    ? env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  const currentEnv = env?.ENVIRONMENT || (typeof process !== 'undefined' ? process.env.ENVIRONMENT : undefined) || 'development';
  const isDev = currentEnv === 'development';

  const devOrigins = isDev ? [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost',
  ] : [];

  return Array.from(new Set([...configured, ...devOrigins]));
}

/**
 * Checks whether an incoming request Origin is permitted.
 * Safe same-origin: if Origin matches request URL origin, it is permitted.
 * Otherwise, it must exist in the explicitly configured allowedOrigins list.
 */
export function isOriginAllowed(origin: string | undefined, reqUrl: string, env?: Partial<EnvBindings>): boolean {
  if (!origin) return true;

  let requestOrigin = '';
  try {
    requestOrigin = new URL(reqUrl).origin;
  } catch (e) {
    // ignore malformed URLs
  }

  // Exact same-origin is safe and permitted
  if (requestOrigin && origin === requestOrigin) {
    return true;
  }

  const allowedOrigins = getAllowedOrigins(env);
  return allowedOrigins.includes(origin);
}

import { timingMiddleware } from './middleware/timing';

// Request performance timing and Server-Timing instrumentation
app.use('*', timingMiddleware);

// Strict CORS and State-Changing Origin Validation Middleware
app.use('*', async (c, next) => {
  const origin = c.req.header('origin');
  const allowed = isOriginAllowed(origin, c.req.url, c.env);

  // For state-changing methods (POST, PUT, PATCH, DELETE), validate origin against exact approved list or same-origin
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    if (origin && !allowed) {
      return c.json({
        success: false,
        data: null,
        error: {
          code: 'FORBIDDEN_ORIGIN',
          message: `Cross-Origin request blocked. Origin '${origin}' is not authorized.`,
        },
      }, 403);
    }
  }

  // Preflight OPTIONS handler
  if (c.req.method === 'OPTIONS') {
    if (origin && allowed) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Cookie, Idempotency-Key');
      // Cache only the browser's preflight permission check, never API data.
      c.header('Access-Control-Max-Age', '600');
      c.header('Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
      c.header('Access-Control-Expose-Headers', 'Server-Timing');
      return c.body(null, 204);
    }
    return c.body(null, 403);
  }

  await next();

  // Attach CORS headers to responses for authorized origins
  if (origin && allowed) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Expose-Headers', 'Server-Timing');
  }
});

// Health check endpoint
app.get('/api/health', (c) => {
  return c.json({
    status: 'HEALTHY',
    service: 'IOCL Digital Outlet Manager Worker API',
    timestamp: new Date().toISOString(),
  });
});

// Restrict mobile bearer tokens before any route, including future endpoints.
app.use('/api/v1/*', async (c, next) => {
  const token = c.req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (token?.startsWith(MOBILE_REPORT_TOKEN_PREFIX) && !isMobileReportRequestAllowed(c.req.method, c.req.path)) {
    return c.json({ success: false, data: null, error: { code: 'MOBILE_READ_ONLY', message: 'Mobile sessions are restricted to report retrieval.' } }, 403);
  }
  await next();
});

// Mount narrowly scoped public GET and protected publication routes before legacy wildcard authentication.
app.route('/api/v1', publicFuelRoutes);
// Mount /api/v1 routes
app.route('/api/v1/mobile', mobileReportRoutes);
app.route('/api/v1/auth', authRoutes);
app.route('/api/v1/users', userRoutes);
app.route('/api/v1/roles', roleRoutes);
app.route('/api/v1/hierarchy', hierarchyRoutes);
app.route('/api/v1', outletShiftModeRoutes);
app.route('/api/v1', notificationStatusRoutes);
app.route('/api/v1/outlets', reportRoutes);
app.route('/api/v1/outlets', outletRoutes);
app.route('/api/v1/outlets', dealerMasterRoutes);
app.route('/api/v1/outlets', dealerMasterStage4Routes);
app.route('/api/v1/outlets', dealerMasterDraftRoutes);
app.route('/api/v1/outlets', dealerMasterPendingRoutes);
app.route('/api/v1/scopes', scopeRoutes);
app.route('/api/v1/audit-logs', auditLogRoutes);
app.route('/api/v1/whatsapp', whatsappRoutes);
app.route('/api/v1/documents', documentRoutes);
app.route('/api/v1/documents', cocoDocumentationMasterRoutes);
app.route('/api/v1/products', productRoutes);
app.route('/api/v1', pumpOperationsRoutes);
app.route('/api/v1', quickTankRegistrationRoutes);
app.route('/api/v1', shiftRoutes);
app.route('/api/v1', tankCalibrationRoutes);
app.route('/api/v1', tankStockRoutes);
app.route('/api/v1', independentFuelReceiptRoutes);
app.route('/api/v1', fuelReceiptRoutes);
app.route('/api/v1', qualityToleranceRoutes);
app.route('/api/v1', stockReconciliationRoutes);
app.route('/api/v1', financialRoutes);
app.route('/api/v1', cngRoutes);
app.route('/api/v1', lubeRoutes);
app.route('/api/v1', equipmentRoutes);
app.route('/api/v1', utilityRoutes);
app.route('/api/v1', municipalTaxRoutes);
app.route('/api/v1', nfrRoutes);
app.route('/api/v1', hrRoutes);
app.route('/api/v1', forecourtRoutes);
app.route('/api/v1', payrollRoutes);
app.route('/api/v1', uniformRoutes);
app.route('/api/v1/org', orgRoutes);
app.route('/api/v1', dgOperationsRoutes);
app.route('/api/v1', reportRoutes);
app.route('/api/v1', dailyOpsResetRoutes);
app.route('/api/v1', adminOperationArchiveRoutes);

// Global Error Handler - Maps unique constraint violations to 409; generic external response for 500
app.onError((err, c) => {
  const mappedUnique = mapDatabaseUniqueError(err);
  if (mappedUnique) {
    return c.json({
      success: false,
      data: null,
      error: {
        code: mappedUnique.code,
        message: mappedUnique.message,
      },
    }, 409);
  }

  const errorDetails = {
    name: err instanceof Error ? err.name : 'UnknownError',
    message: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
    cause:
      err instanceof Error && 'cause' in err
        ? String((err as any).cause)
        : undefined,
  };

  console.error(
    '[Worker Server Error]',
    JSON.stringify(errorDetails)
  );

  return c.json({
    success: false,
    data: null,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred. Please contact system administrator.',
    },
  }, 500);
});

// Global 404 Handler
app.notFound((c) => {
  return c.json({
    success: false,
    data: null,
    error: {
      code: 'NOT_FOUND',
      message: `Endpoint ${c.req.path} not found.`,
    },
  }, 404);
});

export default app;


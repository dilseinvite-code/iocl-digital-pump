import fs from 'fs';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { ExecutionContext } from '@cloudflare/workers-types';
import app from './src/worker/app';
import { createLocalD1Database } from './src/db/localD1';
import { getDb } from './src/db';
import { seedDatabase } from './src/db/seed';

// Load optional local .env (gitignored) without overriding explicit shell/host env vars.
const localEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(localEnvPath)) {
  for (const rawLine of fs.readFileSync(localEnvPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}
const SKIPPED_REQUEST_HEADERS = new Set([
  'host',
  'origin',
  'referer',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'accept-encoding',
  'content-length',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-for',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
]);

const SKIPPED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'set-cookie',
]);

function isAllowedBrowserOrigin(origin: string | undefined, host: string, configuredOrigins: string[]): boolean {
  if (!origin) return true;
  if (configuredOrigins.includes(origin)) return true;
  try {
    const reqOriginHost = new URL(origin).host;
    const currentHost = host.split(':')[0];
    return (
      reqOriginHost === host ||
      reqOriginHost.split(':')[0] === currentHost ||
      reqOriginHost.endsWith('.run.app') ||
      reqOriginHost.endsWith('.google.com') ||
      reqOriginHost.endsWith('.googleusercontent.com') ||
      reqOriginHost.endsWith('.goog') ||
      reqOriginHost.endsWith('.web.app') ||
      reqOriginHost.endsWith('.firebaseapp.com') ||
      reqOriginHost.split(':')[0] === 'localhost' ||
      reqOriginHost.split(':')[0] === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function rewriteSetCookie(cookie: string, isHttps: boolean): string {
  const parts = cookie.split(';').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return cookie;

  const filtered = parts.filter((part, idx) => {
    if (idx === 0) return true;
    const lower = part.toLowerCase();
    return (
      !lower.startsWith('domain=') &&
      !lower.startsWith('samesite=') &&
      lower !== 'secure'
    );
  });

  if (isHttps) {
    filtered.push('Secure');
    filtered.push('SameSite=None');
  } else {
    filtered.push('SameSite=Lax');
  }

  return filtered.join('; ');
}

function getUpstreamBaseUrl(): string {
  const raw = (process.env.CLOUDFLARE_API_URL || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Set CLOUDFLARE_API_URL explicitly for remote API mode.');
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('CLOUDFLARE_API_URL must use http or https protocol');
  }
  if (parsed.hostname.endsWith('.workers.dev') && process.env.ALLOW_REMOTE_WORKER_API !== 'true') throw new Error('Set ALLOW_REMOTE_WORKER_API=true to opt into a remote Worker.');
  return parsed.origin;
}

async function startServer() {
  const server = express();
  const port = 3000;
  const useLocalDb = process.env.USE_LOCAL_DB !== 'false';
  const upstreamBaseUrl = useLocalDb ? '' : getUpstreamBaseUrl();

  // Support reverse-proxy HTTPS preview (Google AI Studio / Cloud Run)
  server.set('trust proxy', true);

  let localDb: ReturnType<typeof createLocalD1Database> | null = null;
  let dbReadyPromise: Promise<void> | null = null;

  if (useLocalDb) {
    dbReadyPromise = (async () => {
      localDb = createLocalD1Database();
      try {
        await seedDatabase(getDb(localDb));
      } catch (err) {
        console.error('Initial DB seeding notice:', err);
      }
    })();
  }

  const localR2 = {
    storage: new Map<string, { buffer: any; metadata: any }>(),
    async put(key: string, value: any, options?: any) {
      this.storage.set(key, { buffer: value, metadata: options });
      return { key, size: value?.byteLength || 0 };
    },
    async get(key: string) {
      const item = this.storage.get(key);
      if (!item) return null;
      return {
        body: item.buffer,
        arrayBuffer: async () => item.buffer,
        ...item.metadata,
      };
    },
    async delete(key: string) {
      this.storage.delete(key);
    },
  };

  const mockContext = {
    waitUntil: (promise: Promise<any>) => {
      promise.catch(console.error);
    },
    passThroughOnException: () => {},
  } as ExecutionContext;

  // Route API requests either to the live Cloudflare Worker API (default) or local D1/SQLite
  server.use(async (req, res, next) => {
    if (!req.url.startsWith('/api')) {
      return next();
    }

    const protocol = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
    const isHttps = protocol === 'https';
    const configuredOrigins = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const originHeader = req.headers.origin;

    if (!useLocalDb) {
      try {
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !isAllowedBrowserOrigin(originHeader, host, configuredOrigins)) {
          return res.status(403).json({
            success: false,
            data: null,
            error: {
              code: 'FORBIDDEN_ORIGIN',
              message: `Cross-Origin request blocked. Origin '${originHeader}' is not authorized.`,
            },
          });
        }

        if (req.method === 'OPTIONS') {
          if (originHeader && isAllowedBrowserOrigin(originHeader, host, configuredOrigins)) {
            res.setHeader('Access-Control-Allow-Origin', originHeader);
            res.setHeader('Access-Control-Allow-Credentials', 'true');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Cookie, Idempotency-Key');
            res.setHeader('Access-Control-Max-Age', '600');
            return res.status(204).end();
          }
          return res.status(403).end();
        }

        const targetUrl = `${upstreamBaseUrl}${req.originalUrl || req.url}`;
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (SKIPPED_REQUEST_HEADERS.has(key.toLowerCase())) continue;
          if (Array.isArray(value)) {
            for (const v of value) headers.append(key, v);
          } else if (value) {
            headers.append(key, value);
          }
        }

        let body: Uint8Array | undefined = undefined;
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const chunks: Uint8Array[] = [];
          for await (const chunk of req) {
            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
          }
          body = Buffer.concat(chunks);
        }

        const upstreamRes = await fetch(targetUrl, {
          method: req.method,
          headers,
          body: body && body.length > 0 ? (body as unknown as BodyInit) : undefined,
          redirect: 'manual',
        });

        res.status(upstreamRes.status);

        if (typeof upstreamRes.headers.getSetCookie === 'function') {
          const cookies = upstreamRes.headers.getSetCookie();
          if (cookies && cookies.length > 0) {
            res.setHeader('set-cookie', cookies.map((c) => rewriteSetCookie(c, isHttps)));
          }
        }

        upstreamRes.headers.forEach((value, key) => {
          if (!SKIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) {
            res.setHeader(key, value);
          }
        });

        if (originHeader && isAllowedBrowserOrigin(originHeader, host, configuredOrigins)) {
          res.setHeader('Access-Control-Allow-Origin', originHeader);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
        }

        const arrayBuffer = await upstreamRes.arrayBuffer();
        res.end(Buffer.from(arrayBuffer));
        return;
      } catch (err: any) {
        console.error('Cloudflare API proxy error:', err);
        return res.status(502).json({
          success: false,
          data: null,
          error: {
            code: 'UPSTREAM_UNREACHABLE',
            message: 'Could not reach the Cloudflare Worker API. Please try again.',
          },
        });
      }
    }

    try {
      await dbReadyPromise;
      const fullUrl = `${protocol}://${host}${req.originalUrl || req.url}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        } else if (value) {
          headers.append(key, value);
        }
      }

      let body: Uint8Array | undefined = undefined;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks: Uint8Array[] = [];
        for await (const chunk of req) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        body = Buffer.concat(chunks);
      }

      const webReq = new Request(fullUrl, {
        method: req.method,
        headers,
        body: body && body.length > 0 ? (body as unknown as BodyInit) : undefined,
      });

      const currentOrigin = `${protocol}://${host}`;
      const originsSet = new Set([
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost',
        currentOrigin,
        ...configuredOrigins,
      ]);

      if (originHeader && isAllowedBrowserOrigin(originHeader, host, configuredOrigins)) {
        originsSet.add(originHeader);
      }

      const webRes = await app.fetch(webReq, {
        DB: localDb!,
        DOCUMENTS_BUCKET: localR2 as any,
        ENVIRONMENT: process.env.ENVIRONMENT || 'development',
        ALLOWED_ORIGINS: Array.from(originsSet).join(','),
      }, mockContext);

      res.status(webRes.status);

      if (typeof webRes.headers.getSetCookie === 'function') {
        const cookies = webRes.headers.getSetCookie();
        if (cookies && cookies.length > 0) {
          res.setHeader('set-cookie', cookies);
        }
      }

      webRes.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie') {
          res.setHeader(key, value);
        }
      });

      const arrayBuffer = await webRes.arrayBuffer();
      res.end(Buffer.from(arrayBuffer));
      return;
    } catch (err) {
      console.error('API Error:', err);
      return next(err);
    }
  });

  // Mount Vite dev server middlewares for frontend SPA
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  server.use(vite.middlewares);

  server.listen(port, '0.0.0.0', () => {
    console.log(`🚀 IOCL Digital Outlet Manager server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start dev server:', err);
});

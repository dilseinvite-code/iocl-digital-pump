import { Hono } from 'hono';
import type { Next } from 'hono';
import { requireAuth, type AppContext, type EnvBindings } from '../middleware/auth';
import { whatsappStatus, verifyWhatsAppConnection, runWhatsAppSandboxTest } from '../services/whatsappCloudApi';

const whatsappRoutes = new Hono<{ Bindings: EnvBindings }>();
whatsappRoutes.use('*', requireAuth as any);
whatsappRoutes.use('*', (async (c: AppContext, next: Next) => {
  c.header('Cache-Control', 'no-store');
  if (!c.var.user?.isGlobalAdmin) return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'Global administrator access required.' } }, 403);
  await next();
}) as any);

whatsappRoutes.get('/status', async (c: AppContext) => c.json({
  success: true, data: await whatsappStatus(c.env, c.env.DB), error: null
}));

whatsappRoutes.get('/verify', async (c: AppContext) => {
  const verified = await verifyWhatsAppConnection(c.env);
  // No raw provider response, token, phone ID or recipient is returned.
  return c.json({ success: true, data: { verified }, error: null });
});

whatsappRoutes.post('/test', async (c: AppContext) => {
  const payload = await c.req.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length !== 1 || payload.confirmation !== 'SEND TEST') {
    return c.json({ success: false, data: null, error: { code: 'CONFIRMATION_REQUIRED', message: 'Confirm the sandbox test explicitly. No custom message or recipient is accepted.' } }, 400);
  }
  const status = await runWhatsAppSandboxTest(c.env, c.env.DB, c.var.user.user.id);
  return c.json({ success: true, data: { status }, error: null });
});
export default whatsappRoutes;

import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../../db';
import { PERMISSIONS, type PermissionCode } from '../../shared/constants';
import { DEFAULT_SHIFT_READING_MODE, isFullDay24hTemplate, type OutletShiftModeSetting } from '../../shared/shiftReadingMode';
import { requireAuth, type AppContext, type EnvBindings } from '../middleware/auth';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';

const routes = new Hono<{ Bindings: EnvBindings }>();
const input = z.object({
  mode: z.enum(['EASY_24H', 'ADVANCE_SHIFTS']),
  fullDayTemplateId: z.string().trim().min(1).max(160).nullable().optional(),
});
const bulkInput = input.extend({ outletIds: z.array(z.string().trim().min(1).max(160)).min(1).max(500) });
const can = (c: AppContext, ...permissions: PermissionCode[]) =>
  c.var.user.roles.includes('ADMIN') || permissions.some(p => c.var.user.permissions.includes(p));
const denied = (c: AppContext) => c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over requested outlet or operation' } }, 403);
const selectSettings = 'SELECT outlet_id AS outletId, mode, full_day_template_id AS fullDayTemplateId, updated_at AS updatedAt, updated_by AS updatedBy FROM outlet_shift_modes';

routes.get('/outlet-shift-modes', requireAuth as any, async (c: AppContext) => {
  if (!can(c, PERMISSIONS.SHIFTS_READ, PERMISSIONS.OUTLETS_READ, PERMISSIONS.OUTLETS_UPDATE, PERMISSIONS.SHIFT_TEMPLATES_WRITE)) return denied(c);
  const outlets = await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)));
  const db = c.env.DB;
  const rows = await db.prepare(selectSettings + ' WHERE outlet_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(outlets.map(o => o.id))).all<OutletShiftModeSetting>();
  c.header('Cache-Control', 'private, no-store');
  return c.json({ success: true, data: { settings: Object.fromEntries(rows.results.map(r => [r.outletId, r])), defaultMode: DEFAULT_SHIFT_READING_MODE }, error: null });
});

async function save(c: AppContext, ids: string[], payload: z.infer<typeof input>, single: boolean) {
  if (!can(c, PERMISSIONS.OUTLETS_UPDATE)) return denied(c);
  const unique = [...new Set(ids)];
  const allowed = new Set((await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)))).map(o => o.id));
  if (unique.some(id => !allowed.has(id))) return denied(c);
  const db = c.env.DB;
  let template = payload.fullDayTemplateId ?? null;
  if (template) {
    const t = await db.prepare('SELECT code, name, start_time AS startTime, end_time AS endTime FROM global_shift_templates WHERE id = ? AND status = ?')
      .bind(template, 'ACTIVE').first<{code: string; name: string; startTime: string; endTime: string}>();
    if (!t || !isFullDay24hTemplate(t)) return c.json({ success: false, data: null, error: { code: 'INVALID_TEMPLATE', message: 'Select an active full-day template.' } }, 400);
  }
  const jsonIds = JSON.stringify(unique);
  const previous = await db.prepare(selectSettings + ' WHERE outlet_id IN (SELECT value FROM json_each(?))').bind(jsonIds).all<OutletShiftModeSetting>();
  const now = new Date().toISOString();
  const actor = c.var.user.user.id;
  const retained = new Map(previous.results.map(r => [r.outletId, r.fullDayTemplateId]));
  const next = unique.map(outletId => ({ outletId, mode: payload.mode, fullDayTemplateId: payload.fullDayTemplateId === undefined ? retained.get(outletId) ?? null : template, updatedAt: now, updatedBy: actor }));
  // D1 batches are transactional; an audit failure cannot leave settings partially updated.
  await db.batch([
    db.prepare(`INSERT INTO outlet_shift_modes(outlet_id, mode, full_day_template_id, updated_at, updated_by)
      SELECT json_extract(value,'$.outletId'), json_extract(value,'$.mode'), json_extract(value,'$.fullDayTemplateId'), ?, ?
      FROM json_each(?) WHERE 1
      ON CONFLICT(outlet_id) DO UPDATE SET mode=excluded.mode, full_day_template_id=excluded.full_day_template_id, updated_at=excluded.updated_at, updated_by=excluded.updated_by`).bind(now, actor, JSON.stringify(next)),
    db.prepare('INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), actor, 'UPDATE', 'OUTLET_SHIFT_MODE', single ? unique[0] : 'BULK', JSON.stringify(previous.results), JSON.stringify(next), now)
  ]);
  return c.json({ success: true, data: single ? next[0] : Object.fromEntries(next.map(r => [r.outletId, r])), error: null });
}
routes.put('/outlets/:id/shift-mode', requireAuth as any, async (c: AppContext) => {
  const parsed = input.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid shift mode' } }, 400);
  return save(c, [c.req.param('id')!], parsed.data, true);
});
routes.put('/outlet-shift-modes/bulk', requireAuth as any, async (c: AppContext) => {
  const parsed = bulkInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid bulk shift mode' } }, 400);
  return save(c, parsed.data.outletIds, parsed.data, false);
});
export default routes;

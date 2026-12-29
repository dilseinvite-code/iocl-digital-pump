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
  if (!can(c, PERMISSIONS.SHIFTS_READ, PERMISSIONS.OUTLETS_READ, PERMISSIONS.OUTLETS_UPDATE, PERMISSIONS.OUTLETS_SHIFT_MODE_MANAGE, PERMISSIONS.SHIFT_TEMPLATES_WRITE)) return denied(c);
  const outlets = await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)));
  const db = c.env.DB;
  const rows = await db.prepare(selectSettings.replace(' FROM outlet_shift_modes', ", (SELECT COUNT(*) FROM outlet_24h_shift_records h JOIN operational_shifts s ON s.id=h.shift_id WHERE s.outlet_id=outlet_shift_modes.outlet_id AND h.source='LEGACY_GENERAL') AS historicalFullDayCount FROM outlet_shift_modes") + ' WHERE outlet_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(outlets.map(o => o.id))).all<OutletShiftModeSetting>();
  c.header('Cache-Control', 'private, no-store');
  return c.json({ success: true, data: { settings: Object.fromEntries(rows.results.map(r => [r.outletId, r])), defaultMode: DEFAULT_SHIFT_READING_MODE }, error: null });
});

async function save(c: AppContext, ids: string[], payload: z.infer<typeof input>, single: boolean) {
  if (!can(c, PERMISSIONS.OUTLETS_SHIFT_MODE_MANAGE)) return denied(c);
  const unique = [...new Set(ids)];
  const allowed = new Set((await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)))).filter(o => o.status === 'ACTIVE').map(o => o.id));
  if (unique.some(id => !allowed.has(id))) return denied(c);
  const db = c.env.DB;
  const jsonIds = JSON.stringify(unique);
  const previous = await db.prepare(selectSettings + ' WHERE outlet_id IN (SELECT value FROM json_each(?))').bind(jsonIds).all<OutletShiftModeSetting>();
  const now = new Date().toISOString();
  const actor = c.var.user.user.id;
  const retained = new Map(previous.results.map(r => [r.outletId, r.fullDayTemplateId]));
  const templates = (await db.prepare("SELECT id, code, name, start_time AS startTime, end_time AS endTime FROM global_shift_templates WHERE status='ACTIVE' ORDER BY sequence,id").all<{id:string;code:string;name:string;startTime:string;endTime:string}>()).results.filter(isFullDay24hTemplate);
  const validIds = new Set(templates.map(t => t.id));
  if (payload.fullDayTemplateId && !validIds.has(payload.fullDayTemplateId)) {
    return c.json({ success: false, data: null, error: { code: 'INVALID_TEMPLATE', message: 'Select an active full-day template.' } }, 400);
  }
  // One-click activation may provision the canonical full-day template, without
  // changing shared General Shift templates or the historical shift dates/times.
  const defaultId = templates[0]?.id || 'system-full-day-24h-0000';
  const next = unique.map(outletId => ({
    outletId, mode: payload.mode,
    fullDayTemplateId: payload.mode === 'EASY_24H' ?
      (payload.fullDayTemplateId || (validIds.has(retained.get(outletId) || '') ? retained.get(outletId)! : defaultId)) : (retained.get(outletId) ?? null),
    updatedAt: now, updatedBy: actor
  }));
  const statements: D1PreparedStatement[] = [];
  if (payload.mode === 'EASY_24H' && templates.length === 0) {
    // Dedicated mode permission may create only this fixed, safe template.
    const collision = await db.prepare("SELECT id FROM global_shift_templates WHERE id=? OR code=?").bind(defaultId,'SYSTEM_FULL_DAY_24H_0000').first();
    if (collision) return c.json({success:false,data:null,error:{code:'INVALID_TEMPLATE',message:'The standard 24-hour template is inactive or invalid. Ask an administrator to create an active full-day template.'}},409);
    statements.push(db.prepare("INSERT OR IGNORE INTO global_shift_templates(id,code,name,start_time,end_time,sequence,status,created_by,created_at,updated_at) VALUES (?,?,?,'00:00','00:00',1,'ACTIVE',?,?,?)").bind(defaultId,'SYSTEM_FULL_DAY_24H_0000','Full Day (24-Hour)',actor,now,now));
  }
  statements.push(db.prepare(`INSERT INTO outlet_shift_modes(outlet_id, mode, full_day_template_id, updated_at, updated_by)
      SELECT json_extract(value,'$.outletId'), json_extract(value,'$.mode'), json_extract(value,'$.fullDayTemplateId'), ?, ?
      FROM json_each(?) WHERE 1
      ON CONFLICT(outlet_id) DO UPDATE SET mode=excluded.mode, full_day_template_id=excluded.full_day_template_id, updated_at=excluded.updated_at, updated_by=excluded.updated_by`).bind(now, actor, JSON.stringify(next)));
  if (payload.mode === 'EASY_24H') {
    // A sole General Shift is reclassified by reference only. Never infer the
    // duration of other named shifts or merge dates that contain multiple shifts.
    statements.push(db.prepare(`INSERT OR IGNORE INTO outlet_24h_shift_records(shift_id,source,classified_at)
      SELECT s.id, CASE WHEN upper(trim(t.code)) IN ('GENERAL','GENERAL_SHIFT') OR lower(trim(t.name))='general shift' THEN 'LEGACY_GENERAL' ELSE 'FULL_DAY' END,? FROM operational_shifts s
      JOIN global_shift_templates t ON t.id=s.shift_template_id
      WHERE s.outlet_id IN (SELECT value FROM json_each(?))
        AND (upper(trim(t.code)) IN ('GENERAL','GENERAL_SHIFT') OR lower(trim(t.name))='general shift' OR t.start_time=t.end_time)
        AND NOT EXISTS (SELECT 1 FROM operational_shifts other
          WHERE other.outlet_id=s.outlet_id AND other.business_date=s.business_date AND other.id<>s.id)`).bind(now,jsonIds));
  }
  statements.push(db.prepare('INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(crypto.randomUUID(), actor, 'UPDATE', 'OUTLET_SHIFT_MODE', single ? unique[0] : 'BULK', JSON.stringify(previous.results), JSON.stringify({settings:next,policy:'SOLE_GENERAL_SHIFT_CLASSIFICATION_ONLY'}), now));
  // Settings, historical classification, optional template and audit commit together.
  await db.batch(statements);
  const classified = await db.prepare(`SELECT s.outlet_id AS outletId, COUNT(*) AS n FROM outlet_24h_shift_records h JOIN operational_shifts s ON s.id=h.shift_id
    WHERE h.source='LEGACY_GENERAL' AND s.outlet_id IN (SELECT value FROM json_each(?)) GROUP BY s.outlet_id`).bind(jsonIds).all<{outletId:string;n:number}>();
  const counts = new Map(classified.results.map(r=>[r.outletId,r.n]));
  const result = next.map(r=>({...r,historicalFullDayCount:counts.get(r.outletId)||0}));
  return c.json({ success: true, data: single ? result[0] : Object.fromEntries(result.map(r => [r.outletId, r])), error: null });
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

import { Hono } from 'hono';
import { getDb } from '../../db';
import { PERMISSIONS } from '../../shared/constants';
import { DailyOperationsQuerySchema } from '../../shared/validators';
import { requireAuth, type AppContext, type EnvBindings } from '../middleware/auth';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';
import { EquipmentService } from '../services/equipmentService';
import { FuelDailyOperationsService } from '../services/fuelDailyOperationsService';

const routes = new Hono<{ Bindings: EnvBindings }>();
routes.get('/outlets/:outletId/notification-status', requireAuth as any, async (c: AppContext) => {
  const user = c.var.user;
  const admin = user.roles.includes('ADMIN');
  const shifts = admin || user.permissions.includes(PERMISSIONS.SHIFTS_READ);
  const equipment = admin || user.permissions.includes(PERMISSIONS.EQUIPMENT_READ);
  const id = c.req.param('outletId')!;
  const db = getDb(c.env.DB);
  const repo = new OutletRepository(db);
  if ((!shifts && !equipment) || !await ScopeService.canAccessOutlet(user, id, repo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }
  const date = DailyOperationsQuerySchema.safeParse({ businessDate: c.req.query('businessDate') });
  if (!date.success) return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Valid business date required' } }, 400);
  const [daily, health] = await Promise.allSettled([
    shifts ? FuelDailyOperationsService.getDailySummary(db, id, date.data.businessDate, undefined, undefined, undefined, true) : Promise.resolve(null),
    equipment ? new EquipmentService(db).getHealthSummary(id) : Promise.resolve(null),
  ]);
  const errors: string[] = [];
  if (daily.status === 'rejected') errors.push('Unable to load shift summary');
  if (health.status === 'rejected') errors.push('Unable to load equipment status');
  c.header('Cache-Control', 'private, no-store');
  return c.json({ success: true, data: {
    summary: daily.status === 'fulfilled' ? daily.value : null,
    equipment: health.status === 'fulfilled' ? health.value : null,
    errors
  }, error: null });
});
export default routes;

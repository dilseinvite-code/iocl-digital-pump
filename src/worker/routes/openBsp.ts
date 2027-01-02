import { Hono } from 'hono';
import { getDb } from '../../db';
import { requireAuth, type AppContext, type EnvBindings } from '../middleware/auth';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';
import { CocoComplianceService } from '../services/cocoComplianceService';
import { FuelDailyOperationsService } from '../services/fuelDailyOperationsService';
import { previousBusinessDate, todayInIST } from '../../shared/whatsappAlertPreview';
import { buildPilotBrief, getOpenBspConfig, sendOpenBsp, type PilotBrief } from '../services/openBspService';

const routes = new Hono<{ Bindings: EnvBindings }>();
const path = '/outlets/:outletId/whatsapp-pilot';
const error = (c: AppContext, message: string, status: 400 | 403 | 409 | 503) => c.json({ success:false, data:null, error:{ code:'WHATSAPP_PILOT', message } }, status);
async function context(c: AppContext) {
  const user = c.var.user;
  if (!user.isGlobalAdmin || !user.isGlobalScope || !user.roles.includes('ADMIN')) return null;
  const id = c.req.param('outletId')!;
  const db = getDb(c.env.DB);
  const repo = new OutletRepository(db);
  if (!await ScopeService.canAccessOutlet(user, id, repo)) return null;
  const outlet = await repo.findById(id);
  if (!outlet || outlet.status !== 'ACTIVE' || OutletRepository.isOutletArchived(outlet)) return null;
  return { outlet, db, config: getOpenBspConfig(c.env, outlet.roCode), reportDate: todayInIST() };
}
type PilotContext = NonNullable<Awaited<ReturnType<typeof context>>>;
async function brief(x: PilotContext) {
  const register = await new CocoComplianceService(x.db).getOutletComplianceRegister({ outletId: x.outlet.id, reportDate: x.reportDate });
  if (register.outlet.id !== x.outlet.id || register.reportDate !== x.reportDate) throw new Error('Invalid register');
  const summary = await FuelDailyOperationsService.getDailySummary(x.db, x.outlet.id, previousBusinessDate(x.reportDate), undefined, undefined, undefined, true);
  return buildPilotBrief(x.outlet.id, x.reportDate, register.items, summary);
}
routes.get(path, requireAuth as any, async (c: AppContext) => {
  c.header('Cache-Control', 'private, no-store');
  const x = await context(c);
  if (!x) return error(c, 'Global administrator and active outlet required.', 403);
  if (!x.config) return c.json({ success:true, data:{ enabled:false }, error:null });
  try {
    const attempt = await c.env.DB.prepare('SELECT state FROM openbsp_alert_attempts WHERE outlet_id=? AND report_date=?').bind(x.outlet.id,x.reportDate).first<{state:string}>();
    const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM openbsp_alert_attempts WHERE month=?').bind(x.reportDate.slice(0,7)).first<{n:number}>();
    const canSend = !attempt && Number(used?.n ?? x.config.monthlyLimit) < x.config.monthlyLimit;
    return c.json({ success:true, data:{ enabled:true, recipient:'••••'+x.config.phone.slice(-4), state:attempt?.state ?? null, used:used?.n, limit:x.config.monthlyLimit, canSend, brief:canSend ? await brief(x) : null }, error:null });
  } catch { return error(c, 'Pilot ledger or current records unavailable; sending disabled.', 503); }
});
routes.post(path, requireAuth as any, async (c: AppContext) => {
  c.header('Cache-Control','private, no-store');
  const x = await context(c);
  if (!x) return error(c, 'Global administrator and active outlet required.', 403);
  if (!x.config) return error(c, 'WhatsApp pilot is disabled or not configured.', 409);
  const config = x.config;
  let expected: PilotBrief;
  try { expected = await c.req.json(); } catch { return error(c,'Confirm the current preview.',400); }
  let current: PilotBrief;
  try { current = await brief(x); } catch { return error(c,'Current source records unavailable; no message sent.',503); }
  if (!expected || expected.reportDate !== current.reportDate || expected.businessDate !== current.businessDate ||
      expected.compliance !== current.compliance || expected.operations !== current.operations || current.compliance+current.operations===0)
    return error(c,'Preview changed or no recorded action items. Refresh before sending.',409);
  const id = crypto.randomUUID();
  try {
    // D1 single atomic statement enforces both daily uniqueness and monthly global attempt ceiling.
    const reservation = await c.env.DB.prepare(`INSERT OR IGNORE INTO openbsp_alert_attempts
      (id,outlet_id,report_date,month,actor_id,created_at,state,compliance_count,operations_count)
      SELECT ?,?,?,?,?,?,'RESERVED',?,? WHERE
      (SELECT COUNT(*) FROM openbsp_alert_attempts WHERE month=?) < ?`)
      .bind(id,x.outlet.id,x.reportDate,x.reportDate.slice(0,7),c.var.user.user.id,new Date().toISOString(),current.compliance,current.operations,x.reportDate.slice(0,7),config.monthlyLimit).run();
    if (reservation.meta.changes !== 1) return error(c,'Daily message already attempted or monthly limit reached.',409);
  } catch { return error(c,'Unable to reserve send; no message sent.',503); }
  const result = await sendOpenBsp(config,x.outlet.roCode,current);
  try {
    await c.env.DB.prepare('UPDATE openbsp_alert_attempts SET state=?,provider_id=? WHERE id=? AND state=\'RESERVED\'')
      .bind(result.state,result.providerId,id).run();
  } catch { return error(c,'Send outcome uncertain. Do not retry; review in OpenBSP.',503); }
  return c.json({ success:true, data:{ state:result.state }, error:null });
});
export default routes;

import { Hono } from 'hono';
import { getDb } from '../../db';
import { PERMISSIONS } from '../../shared/constants';
import { AppContext, EnvBindings, MOBILE_REPORT_TOKEN_PREFIX, requireAuth } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import { OutletRepository } from '../repositories/outletRepository';
import { PumpRepository } from '../repositories/pumpRepository';
import { ScopeService } from '../services/scopeService';
import { FuelDailyOperationsService } from '../services/fuelDailyOperationsService';
import { MonthlyOperationsReportService } from '../services/monthlyOperationsReportService';

export const mobileReportRoutes = new Hono<{ Bindings: EnvBindings }>();
mobileReportRoutes.use('*', requireAuth as any);
mobileReportRoutes.use('*', async (c: AppContext, next) => {
  c.header('Cache-Control', 'no-store');
  if (!c.var.sessionToken?.startsWith(MOBILE_REPORT_TOKEN_PREFIX)) {
    return c.json({success:false,data:null,error:{code:'MOBILE_SESSION_REQUIRED',message:'Sign in with the report companion.'}},403);
  }
  await next();
});

const read = requirePermission(PERMISSIONS.REPORTS_READ) as any;
const generate = requirePermission(PERMISSIONS.REPORTS_GENERATE) as any;
const outletRead = requirePermission(PERMISSIONS.OUTLETS_READ) as any;
const shiftsRead = requirePermission(PERMISSIONS.SHIFTS_READ) as any;
const fail = (c:AppContext, status:400|403|404, message:string) => c.json({success:false,data:null,error:{code:status===403?'FORBIDDEN':'INVALID_REQUEST',message}},status);
const today = () => new Date(Date.now()+19800000).toISOString().slice(0,10);
export function isValidMobileDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) &&
    new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
}

mobileReportRoutes.get('/outlets', outletRead, read, async (c:AppContext) => {
  const outlets = await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)));
  const has = (permission:string) => c.var.user.roles.includes('ADMIN') || c.var.user.permissions.includes(permission as any);
  return c.json({success:true,data:{
    user:{name:c.var.user.user.name,roles:c.var.user.roles},
    capabilities:{dsr:has(PERMISSIONS.REPORTS_GENERATE)&&has(PERMISSIONS.SHIFTS_READ),monthlyOperations:has(PERMISSIONS.REPORTS_GENERATE)},
    outlets:outlets.filter(o=>!OutletRepository.isOutletArchived(o)).map(o=>({id:o.id,name:o.name,roCode:o.roCode,stateName:o.stateName,divisionName:o.divisionName,salesAreaName:o.salesAreaName}))
  },error:null});
});

async function scopedOutlet(c:AppContext) {
  const db=getDb(c.env.DB), repo=new OutletRepository(db), id=c.req.param('outletId')||'';
  const outlet=await repo.findById(id);
  if(!outlet||OutletRepository.isOutletArchived(outlet)||!await ScopeService.canAccessOutlet(c.var.user,outlet.id,repo))return null;
  return {db,outlet};
}

mobileReportRoutes.get('/outlets/:outletId/dsr', outletRead, read, generate, shiftsRead, async(c:AppContext)=>{
  const date=c.req.query('businessDate')||'';
  if(!isValidMobileDate(date)||date>today())return fail(c,400,'Select a valid business date, not in the future.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your assigned hierarchy.');
  const summary=await FuelDailyOperationsService.getDailySummary(scope.db,scope.outlet.id,date);
  // Names are optional display metadata; verify each exact shift before returning it.
  const names:Record<string,string>=Object.create(null);
  const pumpRepo=new PumpRepository(scope.db);
  for(const shift of summary.shifts) {
    try {
      const row=await pumpRepo.findOperationalShiftById(shift.id);
      if(row?.outletId===scope.outlet.id&&row.businessDate===date&&row.shiftTemplateId===shift.shiftTemplateId&&row.shiftTemplateName&&row.shiftTemplateName.toLowerCase()!=='unknown')names[shift.id]=row.shiftTemplateName;
    } catch { /* existing DSR report explicitly labels unavailable shift metadata */ }
  }
  return c.json({success:true,data:{summary,shiftNames:names},error:null});
});

async function monthly(c:AppContext) {
  const month=c.req.query('month')||'';
  if(!isValidMobileDate(month+'-01')||month>today().slice(0,7))return fail(c,400,'Select a valid reporting month.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your assigned hierarchy.');
  const cutoff=month===today().slice(0,7)?today():undefined;
  const report=await MonthlyOperationsReportService.generateReport(scope.db,scope.outlet.id,month,cutoff?'SELECTED_DATE':'MONTH_END',cutoff);
  return c.json({success:true,data:report,error:null});
}
mobileReportRoutes.get('/outlets/:outletId/monthly-operations',outletRead,read,generate,(c:AppContext)=>monthly(c));

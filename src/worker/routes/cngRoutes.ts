import { Hono, type Next } from 'hono';
import { getDb } from '../../db';
import { CngRepository } from '../repositories/cngRepository';
import { PumpRepository } from '../repositories/pumpRepository';
import { AuditRepository } from '../repositories/auditRepository';
import { OutletRepository } from '../repositories/outletRepository';
import { CngService } from '../services/cngService';
import { ScopeService } from '../services/scopeService';
import { requireAuth, AppContext, EnvBindings } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import { CngShiftLogSchema, CngPressureReadingSchema } from '../../shared/validators';
import { PERMISSIONS } from '../../shared/constants';
import { canConfigureCngMeters } from '../../shared/cngWorkstream';

export const cngRoutes = new Hono<{ Bindings: EnvBindings }>();

cngRoutes.use('*', requireAuth as any);

async function verifyOutletAuthority(c: AppContext, outletId: string, outletRepo: OutletRepository): Promise<boolean> {
  const userCtx = c.var.user;
  if (!userCtx) return false;
  return ScopeService.canAccessOutlet(userCtx, outletId, outletRepo);
}

function getServices(c: AppContext) {
  const db = getDb(c.env.DB);
  const cngRepo = new CngRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);
  const outletRepo = new OutletRepository(db);
  const cngService = new CngService(cngRepo, pumpRepo, auditRepo);
  return { cngService, pumpRepo, outletRepo };
}

// GET /shifts/:shiftId/cng-log
cngRoutes.get('/shifts/:shiftId/cng-log', requirePermission(PERMISSIONS.CNG_OPERATIONS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId')!;
  const { cngService, pumpRepo, outletRepo } = getServices(c);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const log = await cngService.getShiftLog(shiftId);
  return c.json({ success: true, data: log, error: null });
});

// PUT /shifts/:shiftId/cng-log
cngRoutes.put('/shifts/:shiftId/cng-log', requirePermission(PERMISSIONS.CNG_OPERATIONS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId')!;
  const { cngService, pumpRepo, outletRepo } = getServices(c);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = CngShiftLogSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload', details: parseResult.error.flatten() } }, 400);
  }

  const res = await cngService.upsertShiftLog(shiftId, c.var.user!.user.id, parseResult.data);
  if (!res.success) {
    const status = (res.error === 'SHIFT_CLOSED' || res.error === 'CNG_NOT_AVAILABLE_AT_OUTLET') ? 409 : 400;
    return c.json({ success: false, data: null, error: { code: res.error!, message: 'Upsert failed' } }, status);
  }

  return c.json({ success: true, data: res.log, error: null });
});

// GET /shifts/:shiftId/cng-pressure-readings
cngRoutes.get('/shifts/:shiftId/cng-pressure-readings', requirePermission(PERMISSIONS.CNG_OPERATIONS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId')!;
  const { cngService, pumpRepo, outletRepo } = getServices(c);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const list = await cngService.listPressureReadings(shiftId);
  return c.json({ success: true, data: list, error: null });
});

// POST /shifts/:shiftId/cng-pressure-readings
cngRoutes.post('/shifts/:shiftId/cng-pressure-readings', requirePermission(PERMISSIONS.CNG_OPERATIONS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId')!;
  const { cngService, pumpRepo, outletRepo } = getServices(c);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = CngPressureReadingSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload', details: parseResult.error.flatten() } }, 400);
  }

  const res = await cngService.createPressureReading(shiftId, c.var.user!.user.id, parseResult.data);
  if (!res.success) {
    const status = (res.error === 'SHIFT_CLOSED' || res.error === 'CNG_NOT_AVAILABLE_AT_OUTLET') ? 409 : 400;
    return c.json({ success: false, data: null, error: { code: res.error!, message: 'Create failed' } }, status);
  }

  return c.json({ success: true, data: res.reading, error: null }, 201);
});

// PUT /cng-pressure-readings/:id
cngRoutes.put('/cng-pressure-readings/:id', requirePermission(PERMISSIONS.CNG_OPERATIONS_WRITE) as any, async (c: AppContext) => {
  const id = c.req.param('id')!;
  const { cngService, outletRepo } = getServices(c);
  const db = getDb(c.env.DB);
  const cngRepo = new CngRepository(db);

  const reading = await cngRepo.findPressureReadingById(id);
  if (!reading) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Reading not found' } }, 404);

  if (!await verifyOutletAuthority(c, reading.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = CngPressureReadingSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid payload', details: parseResult.error.flatten() } }, 400);
  }

  const res = await cngService.updatePressureReading(id, c.var.user!.user.id, parseResult.data);
  if (!res.success) {
    const status = (res.error === 'SHIFT_CLOSED' || res.error === 'CNG_NOT_AVAILABLE_AT_OUTLET') ? 409 : (res.error === 'NOT_FOUND' ? 404 : 400);
    return c.json({ success: false, data: null, error: { code: res.error!, message: 'Update failed' } }, status);
  }

  return c.json({ success: true, data: res.reading, error: null });
});

// DELETE /cng-pressure-readings/:id
cngRoutes.delete('/cng-pressure-readings/:id', requirePermission(PERMISSIONS.CNG_OPERATIONS_WRITE) as any, async (c: AppContext) => {
  const id = c.req.param('id')!;
  const { cngService, outletRepo } = getServices(c);
  const db = getDb(c.env.DB);
  const cngRepo = new CngRepository(db);

  const reading = await cngRepo.findPressureReadingById(id);
  if (!reading) return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Reading not found' } }, 404);

  if (!await verifyOutletAuthority(c, reading.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const res = await cngService.deletePressureReading(id, c.var.user!.user.id);
  if (!res.success) {
    const status = (res.error === 'SHIFT_CLOSED' || res.error === 'CNG_NOT_AVAILABLE_AT_OUTLET') ? 409 : (res.error === 'NOT_FOUND' ? 404 : 400);
    return c.json({ success: false, data: null, error: { code: res.error!, message: 'Delete failed' } }, status);
  }

  return c.json({ success: true, data: null, error: null });
});

// GET /outlets/:outletId/cng/daily-summary?businessDate=YYYY-MM-DD
cngRoutes.get('/outlets/:outletId/cng/daily-summary', requirePermission(PERMISSIONS.CNG_OPERATIONS_READ) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId')!;
  const businessDate = c.req.query('businessDate')!;
  if (!businessDate || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'businessDate in YYYY-MM-DD format is required' } }, 400);
  }

  const { cngService, outletRepo } = getServices(c);

  if (!await verifyOutletAuthority(c, outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const summary = await cngService.getDailySummary(outletId, businessDate);
  return c.json({ success: true, data: summary, error: null });
});

// New workstream endpoints: same outlet/shift authority, no historical reopening.
// Configuration delegation is deliberately isolated from liquid nozzle master routes.
async function requireCngConfigurationWrite(c:AppContext,next:Next) {
  if(!canConfigureCngMeters(c.var.user))return c.json({success:false,error:{code:'FORBIDDEN',message:'CNG configuration permission is required.'}},403);
  await next();
}
import { cngWorkstreamsAvailable, getCngConfiguration, saveCngConfiguration, cngConfigInput, cngEvidenceInput, attachCngWorkstream, reconfigureCngWorkstream, readCngWorkstream, saveCngWorkstream, CngWorkstreamError } from '../services/cngWorkstreamService';
function cngError(c:AppContext,e:unknown){
  return c.json({success:false,error:{code:'CNG_WORKSTREAM_REVIEW',message:e instanceof CngWorkstreamError?e.message:'CNG change could not be confirmed. Refresh saved records before retrying.'}},409);
}
cngRoutes.get('/outlets/:outletId/cng/configuration',requirePermission(PERMISSIONS.CNG_OPERATIONS_READ) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),outletId=c.req.param('outletId')!;
  if(!await verifyOutletAuthority(c,outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const applicable=await new CngRepository(db).isCngAvailableAtOutlet(outletId);
  return c.json({success:true,data:{available:await cngWorkstreamsAvailable(db),applicable,configuration:applicable?await getCngConfiguration(db,outletId):null},error:null});
});
cngRoutes.put('/outlets/:outletId/cng/configuration',requireCngConfigurationWrite as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),outletId=c.req.param('outletId')!;
  if(!await verifyOutletAuthority(c,outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const input=cngConfigInput.safeParse(await c.req.json().catch(()=>({})));
  if(!input.success)return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Select the supply mode and enter unique physical meter identifiers and labels.',details:input.error.flatten()}},400);
  try{return c.json({success:true,data:await saveCngConfiguration(db,outletId,c.var.user!.user.id,input.data),error:null});}catch(e){return cngError(c,e);}
});
cngRoutes.get('/shifts/:shiftId/cng-workstream',requirePermission(PERMISSIONS.CNG_OPERATIONS_READ) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),shift=await new PumpRepository(db).findOperationalShiftById(c.req.param('shiftId')!);
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  try{return c.json({success:true,data:await readCngWorkstream(db,shift),error:null});}catch(e){return cngError(c,e);}
});
cngRoutes.post('/shifts/:shiftId/cng-workstream/attach',requireCngConfigurationWrite as any,requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),shift=await new PumpRepository(db).findOperationalShiftById(c.req.param('shiftId')!);
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const body=await c.req.json().catch(()=>({}));
  if(body.confirm!==true||body.outletId!==shift.outletId||body.businessDate!==shift.businessDate)return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Confirm the exact outlet and date before attaching configuration.'}},400);
  try{await attachCngWorkstream(db,shift,c.var.user!.user.id);return c.json({success:true,data:await readCngWorkstream(db,shift),error:null});}catch(e){return cngError(c,e);}
});
cngRoutes.post('/shifts/:shiftId/cng-workstream/reconfigure',requireCngConfigurationWrite as any,requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),shift=await new PumpRepository(db).findOperationalShiftById(c.req.param('shiftId')!);
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const body=await c.req.json().catch(()=>({}));
  if(body.confirm!==true||body.outletId!==shift.outletId||body.businessDate!==shift.businessDate||!Number.isSafeInteger(body.revision)||body.revision<0||typeof body.configurationUpdatedAt!=='string')return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Confirm the exact outlet, shift date, revision and saved configuration before updating.'}},400);
  try{return c.json({success:true,data:await reconfigureCngWorkstream(db,shift,c.var.user!.user.id,body.revision,body.configurationUpdatedAt),error:null});}catch(e){return cngError(c,e);}
});
cngRoutes.put('/shifts/:shiftId/cng-workstream',requirePermission(PERMISSIONS.CNG_OPERATIONS_WRITE) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),shift=await new PumpRepository(db).findOperationalShiftById(c.req.param('shiftId')!);
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const input=cngEvidenceInput.safeParse(await c.req.json().catch(()=>({})));
  if(!input.success)return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Use valid KG readings with up to three decimals and complete the required fields.',details:input.error.flatten()}},400);
  if(input.data.finalize&&!c.var.user!.roles.includes('ADMIN')&&!c.var.user!.permissions.includes(PERMISSIONS.SHIFTS_CLOSE))return c.json({success:false,error:{code:'FORBIDDEN',message:'Shift closure permission is required to finalize CNG.'}},403);
  try{return c.json({success:true,data:await saveCngWorkstream(db,shift,c.var.user!.user.id,input.data),error:null});}catch(e){return cngError(c,e);}
});

// A separate, Global Administrator-only correction workflow. Ordinary CRUD locks remain intact.
import { cngAdminCorrection } from '../services/cngAdminCorrections';
cngRoutes.get('/shifts/:shiftId/cng-admin-correction', (c:AppContext)=>cngAdminCorrection(c,false));
cngRoutes.post('/shifts/:shiftId/cng-admin-correction', (c:AppContext)=>cngAdminCorrection(c,true));

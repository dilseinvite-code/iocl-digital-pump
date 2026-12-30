import { isFullDay24hTemplate } from '../../shared/shiftReadingMode';
import { liquidCorrectionInput, deriveLiquidCorrection, applyLiquidCorrection, LiquidCorrectionError } from '../services/historicalLiquidCorrections';
import { cngWorkstreamStatusByShift,cngPendingShiftIds,includeCngClosure } from '../services/cngWorkstreamService';
import { sql } from 'drizzle-orm';
import { historicalReceiptAvailable,historicalReceiptStates,historicalOverallClosure } from '../services/historicalReceiptAccess';
import { authorizeHistoricalReceipt,previewHistoricalReceipt,approveHistoricalReceipt,HistoricalReceiptError } from '../services/historicalReceiptCorrections';
import { financialShiftStatus, independentShiftClosure } from '../../shared/dsrWorkflowStatus';
import type { OperationalShift } from '../../shared/types';
import { INDEPENDENT_RECEIPT_CUTOVER } from '../../shared/independentFuelReceipt';
import { deferredReceiptsAvailable, deferredReceiptStates, overallDeferredClosure, pendingReceiptShiftIds } from '../services/deferredReceiptAccess';
import { finalizeDeferredReceipts } from '../services/deferredShiftReceipts';
import { Hono } from 'hono';
import { getDb } from '../../db';
import { PumpRepository } from '../repositories/pumpRepository';
import { OutletRepository } from '../repositories/outletRepository';
import { AuditRepository } from '../repositories/auditRepository';
import { ScopeService } from '../services/scopeService';
import { requireAuth, AppContext, EnvBindings } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import {
  OpenShiftSchema,
  MeterReadingSchema,
  BatchMeterReadingSchema,
  NozzleUnavailabilitySchema,
  DailyOperationsQuerySchema,
} from '../../shared/validators';
import { PERMISSIONS } from '../../shared/constants';
import { parseMilliunits, formatMilliunits } from '../../shared/precision';
import { FinancialRepository } from '../repositories/financialRepository';
import { CngRepository } from '../repositories/cngRepository';
import { LubeRepository } from '../repositories/lubeRepository';
import { FinancialService } from '../services/financialService';
import { ShiftCloseService } from '../services/shiftCloseService';
import { AtomicShiftCloseFinalizer } from '../services/atomicShiftCloseFinalizer';
import { AtomicAdminEmptyShiftCloser } from '../services/atomicAdminEmptyShiftCloser';
import { ShiftCloseAttemptJournal } from '../services/shiftCloseAttemptJournal';
import { DeferredShiftFinanceService, deferredFinanceStates } from '../services/deferredShiftFinance';
import { FuelDailyOperationsService } from '../services/fuelDailyOperationsService';
import { DSR_BATCH_DAYS } from '../../shared/dsrBatch';
import { wrapD1WithTiming } from '../middleware/timing';

export const shifts = new Hono<{ Bindings: EnvBindings }>();

shifts.use('*', requireAuth as any);

// Scope authority helper
async function verifyOutletAuthority(c: AppContext, outletId: string, outletRepo: OutletRepository): Promise<boolean> {
  const userCtx = c.var.user;
  if (!userCtx) return false;
  return ScopeService.canAccessOutlet(userCtx, outletId, outletRepo);
}

async function decorateReceiptShifts(db:ReturnType<typeof getDb>,list:OperationalShift[]){
  const ids=list.map(s=>s.id);
  const [finance,receipts,history,available,cng]=await Promise.all([deferredFinanceStates(db,ids),deferredReceiptStates(db,ids),historicalReceiptStates(db,ids),historicalReceiptAvailable(db),cngWorkstreamStatusByShift(db,ids)]);
  const evidence=new Set<string>();
  const independentAvailable=(await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'`)).length===1;
  const historyIds=[...new Set([...history.keys(),...list.filter(s=>independentAvailable&&s.businessDate>=INDEPENDENT_RECEIPT_CUTOVER).map(s=>s.id)])];
  for(let i=0;i<historyIds.length;i+=80){
    const rows=await db.all<{id:string}>(sql`SELECT operational_shift_id AS id FROM shift_financial_reconciliations WHERE operational_shift_id IN (${sql.join(historyIds.slice(i,i+80).map(id=>sql`${id}`),sql`,`)})`);
    for(const row of rows)evidence.add(row.id);
  }
  return list.map(shift=>{
    const h=history.get(shift.id),r=receipts.get(shift.id),f=finance.get(shift.id);
    const independentReceiptWorkflow=independentAvailable&&shift.businessDate>=INDEPENDENT_RECEIPT_CUTOVER;
    return {...shift,independentReceiptWorkflow,deferredFinancialStatus:f,deferredReceiptStatus:r,historicalReceiptCorrection:h,historicalReceiptCorrectionAvailable:available,
      cngOperations:cng.get(shift.id),overallClosureStatus:includeCngClosure(independentReceiptWorkflow?independentShiftClosure(shift.status,financialShiftStatus(shift.status,evidence.has(shift.id),f)):h&&r!=='PENDING'?historicalOverallClosure(h.status,financialShiftStatus(shift.status,evidence.has(shift.id),f)):overallDeferredClosure(r,f),cng.get(shift.id),shift.status)};
  });
}

// ==========================================
// 1. OPERATIONAL SHIFTS MANAGEMENT
// ==========================================

// GET /api/v1/outlets/:outletId/shifts - List shifts for outlet
shifts.get('/outlets/:outletId/shifts', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId');
  if (!outletId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'outletId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  if (!await verifyOutletAuthority(c, outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const list = await pumpRepo.listOperationalShiftsByOutlet(outletId);
  // Workbench links can refer to a historical shift outside the recent list.
  // Verify outlet scope before including that exact shift.
  const includeShiftId = c.req.query('includeShiftId');
  if (includeShiftId && !list.some(shift => shift.id === includeShiftId)) {
    const historical = await pumpRepo.findOperationalShiftById(includeShiftId);
    if (historical?.outletId === outletId) list.push(historical);
  }
  // Keep older pending receipt work accessible after it falls outside recent shifts.
  const pendingIds=[...new Set([...await pendingReceiptShiftIds(db,outletId),...await cngPendingShiftIds(db,outletId)])];
  const known=new Set(list.map(s=>s.id));
  for(const id of pendingIds.filter(id=>!known.has(id))){
    const shift=await pumpRepo.findOperationalShiftById(id);
    if(shift?.outletId===outletId)list.push(shift);
  }
  const date=c.req.query('businessDate');
  if(date){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
      return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Select a valid business date.'}},400);
    for(const entry of await pumpRepo.listOperationalShiftsByOutletAndDate(outletId,date))
      if(!list.some(s=>s.id===entry.id))list.push(entry);
  }
  const uniqueList = Array.from(new Map(list.map(s => [s.id, s])).values());
  return c.json({success:true,data:await decorateReceiptShifts(db,uniqueList),error:null});
});

// POST /api/v1/outlets/:outletId/shifts/open - Open a new operational shift
shifts.post('/outlets/:outletId/shifts/open', requirePermission(PERMISSIONS.SHIFTS_OPEN) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId');
  if (!outletId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'outletId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  if (!await verifyOutletAuthority(c, outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  // Phase 2B: Enforce at most ONE active operational shift (OPEN or CLOSING) for an outlet
  const activeShift = await pumpRepo.findActiveOperationalShift(outletId);
  if (activeShift) {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'OPEN_SHIFT_EXISTS',
        message: `An active operational shift is already ${activeShift.status} for this outlet (Shift ID: ${activeShift.id}, Date: ${activeShift.businessDate}). Close the prior shift before opening a new one.`,
      },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = OpenShiftSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid shift payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const { shiftTemplateId, businessDate, notes } = parseResult.data;

  // Validate shift template exists
  const template = await pumpRepo.findShiftTemplateById(shiftTemplateId);
  if (!template || (template.outletId && template.outletId !== outletId)) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'INVALID_TEMPLATE', message: 'Shift template does not exist or belongs to another outlet' },
    }, 400);
  }

  if (template.status !== 'ACTIVE') {
    return c.json({
      success: false,
      data: null,
      error: { code: 'INACTIVE_TEMPLATE', message: 'Shift template is inactive' },
    }, 400);
  }

  // Preflight for clear feedback; the database trigger is the atomic authority.
  const dayPolicy = await c.env.DB.prepare(`SELECT
    (SELECT mode FROM outlet_shift_modes WHERE outlet_id=?) AS mode,
    (SELECT full_day_template_id FROM outlet_shift_modes WHERE outlet_id=?) AS templateId,
    EXISTS(SELECT 1 FROM operational_shifts s WHERE s.outlet_id=? AND s.business_date=?) AS hasShift,
    EXISTS(SELECT 1 FROM operational_shifts s JOIN outlet_24h_shift_records h ON h.shift_id=s.id
      WHERE s.outlet_id=? AND s.business_date=?) AS fullDayRecorded`).bind(outletId,outletId,outletId,businessDate,outletId,businessDate).first<{mode:string|null;templateId:string|null;hasShift:number;fullDayRecorded:number}>();
  if (dayPolicy?.fullDayRecorded || (dayPolicy?.mode === 'EASY_24H' && dayPolicy.hasShift)) {
    return c.json({success:false,data:null,error:{code:'FULL_DAY_ALREADY_RECORDED',message:'A daily record already exists for this business date. Open its saved readings instead.'}},409);
  }
  if (dayPolicy?.mode === 'EASY_24H' && (dayPolicy.templateId !== shiftTemplateId || !isFullDay24hTemplate(template))) {
    return c.json({success:false,data:null,error:{code:'FULL_DAY_TEMPLATE_REQUIRED',message:'Easy Mode requires the configured 24-hour template. Ask your administrator to change mode or select an active full-day template.'}},409);
  }

  if (dayPolicy?.mode !== 'EASY_24H' && isFullDay24hTemplate(template)) {
    return c.json({success:false,data:null,error:{code:'SHIFT_WISE_TEMPLATE_REQUIRED',message:'Advance Mode requires a shift-wise template. Ask your administrator to enable Easy Mode for full-day readings.'}},409);
  }

  // Unique protection: Prevent duplicate operational shifts for the same outlet + shift template + business date
  const existingShift = await pumpRepo.findExistingShift(outletId, shiftTemplateId, businessDate);
  if (existingShift) {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'CONFLICT',
        message: `An operational shift already exists for this outlet, template (${template.name}), and business date (${businessDate})`,
      },
    }, 409);
  }

  const nowIso = new Date().toISOString();
  const shiftId = `ops-${crypto.randomUUID()}`;

  // Open shift and capture snapshot atomically
  const openRes = await pumpRepo.openOperationalShiftWithSnapshot({
    id: shiftId,
    outletId,
    shiftTemplateId,
    businessDate,
    startedAt: nowIso,
    openedByUserId: c.var.user!.user.id,
    notes: notes || null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  if (!openRes.success || !openRes.shift) {
    return c.json({
      success: false,
      data: null,
      error: {
        code: openRes.error || 'NO_OPERATIONAL_NOZZLES',
        message: openRes.message || 'Cannot open operational shift: No active nozzles with valid active dependencies exist for this outlet.',
        ...(openRes.unpricedProducts ? { unpricedProducts: openRes.unpricedProducts } : {}),
      },
    }, 409);
  }

  const { shift: opened, snapshotsCount } = openRes;

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'SHIFT_OPEN',
    entityType: 'OPERATIONAL_SHIFT',
    entityId: opened.id,
    newValue: { ...opened, snapshotsCount } as unknown as Record<string, unknown>,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: (await decorateReceiptShifts(db,[opened]))[0], error: null }, 201);
});

// GET /api/v1/shifts/:shiftId - Get operational shift details
shifts.get('/shifts/:shiftId', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  return c.json({success:true,data:(await decorateReceiptShifts(db,[shift]))[0],error:null});
});

// Two-stage closure: preserve operational locks and continuity while deferring collections.
shifts.post('/shifts/:shiftId/close-operations', requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any, async (c: AppContext) => {
  const db = getDb(c.env.DB);
  const pump = new PumpRepository(db);
  const shift = await pump.findOperationalShiftById(c.req.param('shiftId') || '');
  if (!shift) return c.json({ success: false, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);
  if (!await verifyOutletAuthority(c, shift.outletId, new OutletRepository(db)))
    return c.json({ success: false, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  const body = await c.req.json().catch(() => ({}));
  if (body.confirm !== true)
    return c.json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Confirm that operational entries are final and finance will be completed later.' } }, 400);
  const repo = new FinancialRepository(db);
  const financial = new FinancialService(repo, pump, new CngRepository(db), new LubeRepository(db));
  const service = new DeferredShiftFinanceService(db, c.env.DB, pump, repo, financial);
  const independentAvailable=shift.businessDate>=INDEPENDENT_RECEIPT_CUTOVER&&
    !!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'").first()&&await deferredReceiptsAvailable(db);
  const error = await service.closeOperations(shift, c.var.user!.user.id, c.req.header('cf-connecting-ip'), c.req.header('user-agent'),body.deferReceipts === true||independentAvailable);
  if (error) return c.json({ success: false, error }, 409);
  const closed = await pump.findOperationalShiftById(shift.id);
  return c.json({ success: true, data: closed?(await decorateReceiptShifts(db,[closed]))[0]:null, error: null });
});

// Separate global-admin correction: never reopens the shift or grants normal reading writes.
for(const action of ['preview','apply'] as const){
  shifts.post('/shifts/:shiftId/historical-liquid-correction/'+action,requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,async(c:AppContext)=>{
    if(!c.var.user?.roles.includes('ADMIN')||!c.var.user.isGlobalScope)
      return c.json({success:false,error:{code:'FORBIDDEN',message:'Global administrator authorization is required.'}},403);
    const db=getDb(c.env.DB),pump=new PumpRepository(db),shift=await pump.findOperationalShiftById(c.req.param('shiftId')||'');
    if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
    if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
    const parsed=liquidCorrectionInput.safeParse(await c.req.json().catch(()=>({})));
    if(!parsed.success||(action==='apply'&&!parsed.data.reviewToken))return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Provide valid changed liquid readings, outlet, date, reason and reviewed preview before applying.'}},400);
    try{
      const data=action==='preview'?(await deriveLiquidCorrection(db,c.env.DB,shift,parsed.data)).preview:
        await applyLiquidCorrection(db,c.env.DB,shift,parsed.data,{id:c.var.user.user.id,ip:c.req.header('cf-connecting-ip'),agent:c.req.header('user-agent')});
      return c.json({success:true,data,error:null});
    }catch(e){
      return c.json({success:false,error:{code:'HISTORICAL_LIQUID_CORRECTION_REVIEW',message:e instanceof LiquidCorrectionError?e.message:'Historical correction is unavailable or the evidence could not be verified. Refresh and review before retrying.'}},409);
    }
  });
}

// Historical corrections do not change the operational shift or financial records.
function correctionError(c:AppContext,e:unknown){
  if(e instanceof HistoricalReceiptError)return c.json({success:false,error:{code:'HISTORICAL_CORRECTION_REVIEW',message:e.message}},409);
  return c.json({success:false,error:{code:'HISTORICAL_CORRECTION_REVIEW',message:'Correction could not be confirmed. Refresh saved status and contact an administrator before retrying.'}},409);
}
shifts.post('/shifts/:shiftId/authorize-historical-receipts',requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,async(c:AppContext)=>{
  if(!c.var.user?.roles.includes('ADMIN')||!c.var.user.isGlobalScope)
    return c.json({success:false,error:{code:'FORBIDDEN',message:'Global administrator authorization is required.'}},403);
  const db=getDb(c.env.DB),pump=new PumpRepository(db),shift=await pump.findOperationalShiftById(c.req.param('shiftId')||'');
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const body=await c.req.json().catch(()=>({}));
  if(body.confirm!==true||body.outletId!==shift.outletId||body.businessDate!==shift.businessDate||typeof body.reason!=='string'||body.reason.trim().length<10||body.reason.trim().length>500)
    return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Confirm exact outlet and business date, with a 10–500 character correction reason.'}},400);
  try{return c.json({success:true,data:await authorizeHistoricalReceipt(db,c.env.DB,pump,shift,{id:c.var.user.user.id,ip:c.req.header('cf-connecting-ip'),agent:c.req.header('user-agent')},body.reason.trim()),error:null},201);}
  catch(e){return correctionError(c,e);}
});
shifts.get('/shifts/:shiftId/historical-receipts/impact',requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),pump=new PumpRepository(db),shift=await pump.findOperationalShiftById(c.req.param('shiftId')||'');
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  try{return c.json({success:true,data:await previewHistoricalReceipt(db,pump,shift),error:null});}catch(e){return correctionError(c,e);}
});
shifts.post('/shifts/:shiftId/historical-receipts/approve',requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any,async(c:AppContext)=>{
  const db=getDb(c.env.DB),pump=new PumpRepository(db),shift=await pump.findOperationalShiftById(c.req.param('shiftId')||'');
  if(!shift)return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found.'}},404);
  if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet.'}},403);
  const body=await c.req.json().catch(()=>({}));
  if(body.confirm!==true||typeof body.reviewToken!=='string'||!/^[a-f0-9]{64}$/.test(body.reviewToken))
    return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Review the revised stock and later-date continuity before approving.'}},400);
  try{return c.json({success:true,data:await approveHistoricalReceipt(db,c.env.DB,pump,shift,{id:c.var.user!.user.id,ip:c.req.header('cf-connecting-ip'),agent:c.req.header('user-agent')},body.reviewToken),error:null});}
  catch(e){return correctionError(c,e);}
});

// Approve explicitly deferred receipt work, including explicit no-delivery confirmation.
shifts.post('/shifts/:shiftId/finalize-receipts',
  requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,
  requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any,
  requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any,
  async (c:AppContext)=>{
    const db=getDb(c.env.DB),pump=new PumpRepository(db);
    const shift=await pump.findOperationalShiftById(c.req.param('shiftId')||'');
    if(!shift) return c.json({success:false,error:{code:'NOT_FOUND',message:'Shift not found'}},404);
    if(!await verifyOutletAuthority(c,shift.outletId,new OutletRepository(db)))
      return c.json({success:false,error:{code:'FORBIDDEN',message:'No authority over this outlet'}},403);
    const body=await c.req.json().catch(()=>({}));
    if(body.confirm!==true) return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Confirm that all deliveries have been recorded and verified, or that no delivery occurred.'}},400);
    if((await historicalReceiptStates(db,[shift.id])).get(shift.id)?.status==='PENDING')return c.json({success:false,error:{code:'HISTORICAL_CORRECTION_REVIEW',message:'Review historical stock impact before approving.'}},409);
    // Never finalize a zero/legacy-only shift ledger while the independent register
    // owns date-level allocations. Daily DSR handles these without guessing shift attribution.
    if(shift.businessDate>=INDEPENDENT_RECEIPT_CUTOVER&&(await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'`)).length){
      const relevant=await db.all(sql`SELECT id FROM independent_fuel_receipts i WHERE i.outlet_id=${shift.outletId} AND (i.arrival_date=${shift.businessDate} OR ${shift.businessDate} BETWEEN i.arrival_date AND substr(json_extract(i.payload_json,'$.endAt'),1,10) OR EXISTS(SELECT 1 FROM json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=${shift.businessDate})) LIMIT 1`);
      if(relevant.length)return c.json({success:false,error:{code:'INDEPENDENT_DAILY_STOCK_REQUIRED',message:'Independent receipt evidence exists for this business date. Review Daily Sales Reports for date-level stock calculation; do not finalize a separate shift receipt ledger.'}},409);
    }
    const error=await finalizeDeferredReceipts(db,c.env.DB,pump,shift,c.var.user!.user.id,c.req.header('cf-connecting-ip'),c.req.header('user-agent'));
    if(error) return c.json({success:false,error},409);
    const financeState=(await deferredFinanceStates(db,[shift.id])).get(shift.id);
    return c.json({success:true,data:(await decorateReceiptShifts(db,[shift]))[0],error:null});
  });

// Finance finalization never puts a historically closed shift back into CLOSING.
shifts.post('/shifts/:shiftId/finalize-finance',
  requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any,
  requirePermission(PERMISSIONS.COLLECTIONS_WRITE) as any,
  requirePermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ) as any,
  async (c: AppContext) => {
    const db = getDb(c.env.DB);
    const pump = new PumpRepository(db);
    const shift = await pump.findOperationalShiftById(c.req.param('shiftId') || '');
    if (!shift) return c.json({ success: false, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);
    if (!await verifyOutletAuthority(c, shift.outletId, new OutletRepository(db)))
      return c.json({ success: false, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
    const body = await c.req.json().catch(() => ({}));
    if (body.confirm !== true || (body.varianceReason != null && (typeof body.varianceReason !== 'string' || body.varianceReason.length > 500)))
      return c.json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Confirm reviewed real collections and supply a valid variance reason if required.' } }, 400);
    const repo = new FinancialRepository(db);
    const financial = new FinancialService(repo, pump, new CngRepository(db), new LubeRepository(db));
    const service = new DeferredShiftFinanceService(db, c.env.DB, pump, repo, financial);
    const error = await service.finalizeFinance(shift, c.var.user!.user.id, body.varianceReason, c.req.header('cf-connecting-ip'), c.req.header('user-agent'));
    if (error) return c.json({ success: false, error }, 409);
    const receiptState=(await deferredReceiptStates(db,[shift.id])).get(shift.id);
    return c.json({ success: true, data: (await decorateReceiptShifts(db,[shift]))[0], error: null });
  });

// POST /api/v1/shifts/:shiftId/close - Transactionally close operational shift with centralized orchestration
shifts.post('/shifts/:shiftId/close', requirePermission(PERMISSIONS.SHIFTS_CLOSE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  if (shift.status === 'CLOSED' || shift.status === 'LOCKED') {
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: `Operational shift is already ${shift.status}` },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const varianceReason = body.varianceReason;

  const financialRepo = new FinancialRepository(db);
  const cngRepo = new CngRepository(db);
  const lubeRepo = new LubeRepository(db);
  const financialService = new FinancialService(financialRepo, pumpRepo, cngRepo, lubeRepo);
  // Stage 01P is an opt-in development/staging candidate. Its SQL schema
  // is deliberately outside the frozen production migration sequence.
  // Without explicit approval + schema installation, use Stage 01O behavior.
  const journalEnabled = (c.env as unknown as Record<string, unknown>)
    .STAGE01P_ENABLE_DURABLE_JOURNAL === 'true';
  const shiftCloseService = new ShiftCloseService(
    pumpRepo, financialRepo, financialService,
    new AtomicShiftCloseFinalizer(c.env.DB),
    journalEnabled ? new ShiftCloseAttemptJournal(c.env.DB) : undefined,
  );

  const closeRes = await shiftCloseService.closeShift(
    shiftId,
    c.var.user!.user.id,
    varianceReason,
    c.req.header('cf-connecting-ip'),
    c.req.header('user-agent')
  );

  if (!closeRes.success) {
    const errCode = closeRes.error || 'CLOSE_FAILED';
    let statusCode = 400;
    if (errCode === 'SHIFT_CLOSED_OR_CLOSING') statusCode = 409;
    if (errCode === 'SHIFT_CLOSE_REVIEW_REQUIRED' || errCode === 'SHIFT_CLOSE_COMMIT_UNCERTAIN') statusCode = 409;
    if (errCode === 'VARIANCE_REASON_REQUIRED') statusCode = 400;
    if (errCode === 'PRICE_SNAPSHOT_MISSING') statusCode = 400;
    if (errCode === 'FINANCIAL_AMOUNT_OVERFLOW') statusCode = 400;
    if (errCode === 'INCOMPLETE_CNG_DATA') statusCode = 409;
    if (errCode === 'CNG_PRICE_SNAPSHOT_UNAVAILABLE') statusCode = 409;
    if (errCode === 'CNG_PRICE_SNAPSHOT_AMBIGUOUS') statusCode = 409;

    return c.json({
      success: false,
      data: null,
      error: { code: errCode, message: closeRes.message || 'Failed to close shift', details: closeRes.details || null }
    }, statusCode as any);
  }

  return c.json({ success: true, data: closeRes.shift, error: null });
});

// POST /api/v1/shifts/:shiftId/close-empty - Exceptional, audited ADMIN-only close.
// The normal /close endpoint and financial/stock reconciliation are untouched.
shifts.post('/shifts/:shiftId/close-empty', async (c: AppContext) => {
  const userCtx = c.var.user;
  if (!userCtx?.roles.includes('ADMIN') || !userCtx.isGlobalScope) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'Global administrator access is required' } }, 403);
  }

  const shiftId = c.req.param('shiftId');
  if (!shiftId) {
    return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);
  }
  const body = await c.req.json().catch(() => ({}));
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 10 || reason.length > 500 || body.confirm !== true) {
    return c.json({
      success: false, data: null,
      error: { code: 'VALIDATION_ERROR', message: 'A reason (10-500 characters) and explicit confirmation are required' }
    }, 400);
  }

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);
  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Shift not found' } }, 404);
  }
  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }
  if (shift.status !== 'OPEN') {
    return c.json({ success: false, data: null, error: { code: 'SHIFT_NOT_OPEN', message: 'Only OPEN shifts may be closed' } }, 409);
  }

  // Stage 01U: close status and mandatory admin audit now commit together.
  // A failed audit must roll back CLOSED; a lost response is held for review.
  let closedSuccessfully: boolean;
  try {
    closedSuccessfully = await new AtomicAdminEmptyShiftCloser(c.env.DB).close({
      shiftId, outletId: shift.outletId, businessDate: shift.businessDate,
      actorId: userCtx.user.id, reason,
      ipAddress: c.req.header('cf-connecting-ip'),
      userAgent: c.req.header('user-agent'),
    });
  } catch {
    return c.json({
      success: false, data: null,
      error: {
        code: 'SHIFT_CLOSE_COMMIT_UNCERTAIN',
        message: 'Administrative shift-close outcome requires independent verification. Do not retry automatically.',
      },
    }, 409);
  }
  if (!closedSuccessfully) {
    return c.json({
      success: false, data: null,
      error: {
        code: 'SHIFT_NOT_EMPTY_OR_CHANGED',
        message: 'Shift has operational or financial records, or is no longer OPEN. Use standard close.',
      },
    }, 409);
  }

  const confirmed = await pumpRepo.findOperationalShiftById(shiftId);
  if (!confirmed || confirmed.status !== 'CLOSED') {
    return c.json({
      success: false, data: null,
      error: {
        code: 'SHIFT_CLOSE_COMMIT_UNCERTAIN',
        message: 'Administrative close was not readable after commit. Obtain authorized review.',
      },
    }, 409);
  }
  return c.json({ success: true, data: confirmed, error: null });
});

// GET /api/v1/shifts/:shiftId/entry-grid - Shift entry workspace helper
shifts.get('/shifts/:shiftId/entry-grid', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  const grid = await pumpRepo.getShiftEntryGrid(shiftId);
  return c.json({ success: true, data: grid, error: null });
});

// ==========================================
// 2. NOZZLE METER READINGS (EXACT 3-DECIMAL SCALED INTEGER PRECISION)
// ==========================================

// GET /api/v1/shifts/:shiftId/readings - List readings for shift
shifts.get('/shifts/:shiftId/readings', requirePermission(PERMISSIONS.METER_READINGS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  const readings = await pumpRepo.listReadingsForShift(shiftId);
  return c.json({ success: true, data: readings, error: null });
});

// POST /api/v1/shifts/:shiftId/readings - Record or update meter reading
shifts.post('/shifts/:shiftId/readings', requirePermission(PERMISSIONS.METER_READINGS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  // Stage 01R-2: Only OPEN shifts accept source mutations; CLOSING is frozen for recovery review.
  if (shift.status !== 'OPEN') {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'SHIFT_CLOSED',
        message: `Operational shift is ${shift.status}. Modifying meter readings on a closed or locked shift is prohibited.`,
      },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = MeterReadingSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid reading payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const { nozzleId, openingTotalizer, closingTotalizer, testingQuantity, varianceReason } = parseResult.data;

  // Validate nozzle exists in the snapshot for this shift
  const snapshot = await pumpRepo.findShiftNozzleSnapshot(shiftId, nozzleId);
  if (!snapshot) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'INVALID_NOZZLE', message: 'Nozzle was not part of the active snapshot for this operational shift' },
    }, 400);
  }

  // Exact 3-decimal integer milliunits arithmetic
  let openingMilli: number;
  let closingMilli: number;
  let testingMilli: number;

  try {
    openingMilli = parseMilliunits(openingTotalizer);
    closingMilli = parseMilliunits(closingTotalizer);
    testingMilli = parseMilliunits(testingQuantity || '0.000');
  } catch (err: any) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: err.message },
    }, 400);
  }

  if (closingMilli < openingMilli) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Closing totalizer must be greater than or equal to opening totalizer' },
    }, 400);
  }

  const grossMilli = closingMilli - openingMilli;
  if (testingMilli > grossMilli) {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'VALIDATION_ERROR',
        message: `Testing quantity (${formatMilliunits(testingMilli)}) cannot exceed gross sales quantity (${formatMilliunits(grossMilli)})`,
      },
    }, 400);
  }

  const netMilli = grossMilli - testingMilli;

  // Continuity check:
  // Find the most recent CLOSED previous shift reading for this nozzle.
  const latestPrev = await pumpRepo.getLatestClosedReadingForNozzle(nozzleId);
  let hasOpeningVariance = false;
  let openingVarianceMilliunits = 0;
  let finalVarianceReason: string | null = null;

  if (latestPrev && latestPrev.closingTotalizerMilliunits !== undefined) {
    const prevClosingMilli = latestPrev.closingTotalizerMilliunits;
    if (openingMilli !== prevClosingMilli) {
      if (!varianceReason || varianceReason.trim().length === 0) {
        return c.json({
          success: false,
          data: null,
          error: {
            code: 'VARIANCE_REASON_REQUIRED',
            message: `Opening totalizer (${formatMilliunits(openingMilli)}) differs from previous shift closing totalizer (${formatMilliunits(prevClosingMilli)}). A variance_reason is required.`,
            details: {
              enteredOpening: formatMilliunits(openingMilli),
              previousClosing: formatMilliunits(prevClosingMilli),
              varianceQuantity: formatMilliunits(openingMilli - prevClosingMilli),
            },
          },
        }, 400);
      }

      hasOpeningVariance = true;
      openingVarianceMilliunits = openingMilli - prevClosingMilli;
      finalVarianceReason = varianceReason.trim();
    }
  }

  const nowIso = new Date().toISOString();
  const existingReading = await pumpRepo.findReadingByShiftAndNozzle(shiftId, nozzleId);

  let resultReading;
  if (existingReading) {
    const res = await pumpRepo.updateReading(shiftId, nozzleId, {
      openingMilliunits: openingMilli,
      closingMilliunits: closingMilli,
      testingMilliunits: testingMilli,
      grossMilliunits: grossMilli,
      netMilliunits: netMilli,
      hasOpeningVariance,
      openingVarianceMilliunits,
      varianceReason: finalVarianceReason,
      updatedAt: nowIso,
    });
    if (res.shiftClosed) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying meter readings on a closed shift is prohibited.' },
      }, 409);
    }
    resultReading = res.reading;
  } else {
    const res = await pumpRepo.createReading({
      id: `nmr-${crypto.randomUUID()}`,
      operationalShiftId: shiftId,
      outletId: shift.outletId,
      nozzleId,
      openingMilliunits: openingMilli,
      closingMilliunits: closingMilli,
      testingMilliunits: testingMilli,
      grossMilliunits: grossMilli,
      netMilliunits: netMilli,
      recordedByUserId: c.var.user!.user.id,
      hasOpeningVariance,
      openingVarianceMilliunits,
      varianceReason: finalVarianceReason,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    if (res.shiftClosed) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying meter readings on a closed shift is prohibited.' },
      }, 409);
    }
    resultReading = res.reading;
  }

  // Remove any unavailability record for this nozzle
  await pumpRepo.removeUnavailability(shiftId, nozzleId);

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: existingReading ? 'METER_READING_UPDATE' : 'METER_READING_RECORD',
    entityType: 'NOZZLE_METER_READING',
    entityId: resultReading!.id,
    newValue: resultReading as unknown as Record<string, unknown>,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: resultReading, error: null }, existingReading ? 200 : 201);
});

// ==========================================
// 3. NOZZLE UNAVAILABILITY RECORDS
// ==========================================

// GET /api/v1/shifts/:shiftId/nozzle-unavailability
shifts.get('/shifts/:shiftId/nozzle-unavailability', requirePermission(PERMISSIONS.METER_READINGS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  const list = await pumpRepo.listUnavailabilityForShift(shiftId);
  return c.json({ success: true, data: list, error: null });
});

// POST /api/v1/shifts/:shiftId/nozzle-unavailability
shifts.post('/shifts/:shiftId/nozzle-unavailability', requirePermission(PERMISSIONS.METER_READINGS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  // Stage 01R-2: Only OPEN shifts accept source mutations; CLOSING is frozen for recovery review.
  if (shift.status !== 'OPEN') {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'SHIFT_CLOSED',
        message: `Operational shift is ${shift.status}. Modifying nozzle unavailability on a closed or locked shift is prohibited.`,
      },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = NozzleUnavailabilitySchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const { nozzleId, reason } = parseResult.data;

  // Validate nozzle exists in snapshot for this shift
  const snap = await pumpRepo.findShiftNozzleSnapshot(shiftId, nozzleId);
  if (!snap) {
    return c.json({ success: false, data: null, error: { code: 'INVALID_NOZZLE', message: 'Nozzle was not found in shift snapshot' } }, 400);
  }

  const nowIso = new Date().toISOString();
  const res = await pumpRepo.recordUnavailability({
    id: `nur-${crypto.randomUUID()}`,
    operationalShiftId: shiftId,
    nozzleId,
    reason,
    recordedBy: c.var.user!.user.id,
    createdAt: nowIso,
  });

  if (res.shiftClosed) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying nozzle unavailability on a closed shift is prohibited.' },
    }, 409);
  }

  const created = res.record!;

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'NOZZLE_UNAVAILABILITY_RECORD',
    entityType: 'NOZZLE_UNAVAILABILITY',
    entityId: created.id,
    newValue: created as unknown as Record<string, unknown>,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: created, error: null }, 201);
});

// DELETE /api/v1/shifts/:shiftId/nozzle-unavailability/:nozzleId
shifts.delete('/shifts/:shiftId/nozzle-unavailability/:nozzleId', requirePermission(PERMISSIONS.METER_READINGS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  const nozzleId = c.req.param('nozzleId');
  if (!shiftId || !nozzleId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId and nozzleId are required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  if (shift.status !== 'OPEN') {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'SHIFT_CLOSED',
        message: `Operational shift is ${shift.status}. Modifying nozzle unavailability on a closed or locked shift is prohibited.`,
      },
    }, 409);
  }

  const res = await pumpRepo.removeUnavailability(shiftId, nozzleId);
  if (res.shiftClosed) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying nozzle unavailability on a closed shift is prohibited.' },
    }, 409);
  }

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'NOZZLE_UNAVAILABILITY_DELETE',
    entityType: 'NOZZLE_UNAVAILABILITY',
    entityId: `${shiftId}:${nozzleId}`,
    oldValue: null,
    newValue: null,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: new Date().toISOString(),
  });

  return c.json({ success: true, data: { message: 'Unavailability record removed' }, error: null });
});

// ==========================================
// 4. AUTHORITATIVE SALES SUMMARY
// ==========================================

// GET /api/v1/shifts/:shiftId/sales-summary - Authoritative backend generated shift summary
shifts.get('/shifts/:shiftId/sales-summary', requirePermission(PERMISSIONS.METER_READINGS_READ) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  const summary = await pumpRepo.getSalesSummary(shiftId);
  return c.json({ success: true, data: summary, error: null });
});

// ==========================================
// 5. PHASE 3: BATCH METER READINGS & DAILY OPERATIONS / DSR
// ==========================================

// POST /api/v1/shifts/:shiftId/readings/batch - Atomic/idempotent batch nozzle meter readings
shifts.post('/shifts/:shiftId/readings/batch', requirePermission(PERMISSIONS.METER_READINGS_WRITE) as any, async (c: AppContext) => {
  const shiftId = c.req.param('shiftId');
  if (!shiftId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'shiftId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const shift = await pumpRepo.findOperationalShiftById(shiftId);
  if (!shift) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Operational shift not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, shift.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this shift outlet' } }, 403);
  }

  if (shift.status !== 'OPEN') {
    return c.json({
      success: false,
      data: null,
      error: {
        code: 'SHIFT_CLOSED',
        message: `Operational shift is ${shift.status}. Modifying meter readings on a closed or locked shift is prohibited.`,
      },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = BatchMeterReadingSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid batch reading payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const snapshots = await pumpRepo.listShiftNozzleSnapshots(shiftId);
  const snapshotMap = new Map(snapshots.map((s) => [s.nozzleId, s]));

  interface PreparedReadingRow {
    nozzleId: string;
    openingMilli: number;
    closingMilli: number;
    testingMilli: number;
    grossMilli: number;
    netMilli: number;
    hasOpeningVariance: boolean;
    openingVarianceMilliunits: number;
    finalVarianceReason: string | null;
  }

  const preparedRows: PreparedReadingRow[] = [];

  // Phase 1: Validate every row before persisting anything (no partial corruption)
  for (let i = 0; i < parseResult.data.readings.length; i++) {
    const item = parseResult.data.readings[i];
    const snap = snapshotMap.get(item.nozzleId);
    if (!snap) {
      return c.json({
        success: false,
        data: null,
        error: {
          code: 'INVALID_NOZZLE',
          message: `Nozzle ${item.nozzleId} at index ${i} was not part of the active snapshot for this operational shift`,
          details: { index: i, nozzleId: item.nozzleId },
        },
      }, 400);
    }

    let openingMilli: number;
    let closingMilli: number;
    let testingMilli: number;
    try {
      openingMilli = parseMilliunits(item.openingTotalizer);
      closingMilli = parseMilliunits(item.closingTotalizer);
      testingMilli = parseMilliunits(item.testingQuantity || '0.000');
    } catch (err: any) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'VALIDATION_ERROR', message: err.message, details: { index: i, nozzleId: item.nozzleId } },
      }, 400);
    }

    if (closingMilli < openingMilli) {
      return c.json({
        success: false,
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Closing totalizer must be greater than or equal to opening totalizer for nozzle ${snap.nozzleNumber}`,
          details: { index: i, nozzleId: item.nozzleId },
        },
      }, 400);
    }

    const grossMilli = closingMilli - openingMilli;
    if (testingMilli > grossMilli) {
      return c.json({
        success: false,
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Testing quantity (${formatMilliunits(testingMilli)}) cannot exceed gross sales quantity (${formatMilliunits(grossMilli)}) for nozzle ${snap.nozzleNumber}`,
          details: { index: i, nozzleId: item.nozzleId },
        },
      }, 400);
    }

    const netMilli = grossMilli - testingMilli;
    const latestPrev = await pumpRepo.getLatestClosedReadingForNozzle(item.nozzleId);
    let hasOpeningVariance = false;
    let openingVarianceMilliunits = 0;
    let finalVarianceReason: string | null = null;

    if (latestPrev && latestPrev.closingTotalizerMilliunits !== undefined) {
      const prevClosingMilli = latestPrev.closingTotalizerMilliunits;
      if (openingMilli !== prevClosingMilli) {
        if (!item.varianceReason || item.varianceReason.trim().length === 0) {
          return c.json({
            success: false,
            data: null,
            error: {
              code: 'VARIANCE_REASON_REQUIRED',
              message: `Opening totalizer (${formatMilliunits(openingMilli)}) differs from previous shift closing totalizer (${formatMilliunits(prevClosingMilli)}) for DU ${snap.dispenserNumber} / Nozzle ${snap.nozzleNumber}. A varianceReason is required.`,
              details: {
                index: i,
                nozzleId: item.nozzleId,
                enteredOpening: formatMilliunits(openingMilli),
                previousClosing: formatMilliunits(prevClosingMilli),
                varianceQuantity: formatMilliunits(openingMilli - prevClosingMilli),
              },
            },
          }, 400);
        }
        hasOpeningVariance = true;
        openingVarianceMilliunits = openingMilli - prevClosingMilli;
        finalVarianceReason = item.varianceReason.trim();
      }
    }

    preparedRows.push({
      nozzleId: item.nozzleId,
      openingMilli,
      closingMilli,
      testingMilli,
      grossMilli,
      netMilli,
      hasOpeningVariance,
      openingVarianceMilliunits,
      finalVarianceReason,
    });
  }

  // Phase 2: Persist all validated rows idempotently
  const nowIso = new Date().toISOString();
  const savedReadings = [];
  const results = [];

  for (const row of preparedRows) {
    const existingReading = await pumpRepo.findReadingByShiftAndNozzle(shiftId, row.nozzleId);
    let resultReading;
    let action: 'CREATED' | 'UPDATED' = 'CREATED';

    if (existingReading) {
      action = 'UPDATED';
      const res = await pumpRepo.updateReading(shiftId, row.nozzleId, {
        openingMilliunits: row.openingMilli,
        closingMilliunits: row.closingMilli,
        testingMilliunits: row.testingMilli,
        grossMilliunits: row.grossMilli,
        netMilliunits: row.netMilli,
        hasOpeningVariance: row.hasOpeningVariance,
        openingVarianceMilliunits: row.openingVarianceMilliunits,
        varianceReason: row.finalVarianceReason,
        updatedAt: nowIso,
      });
      if (res.shiftClosed) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying meter readings on a closed shift is prohibited.' },
        }, 409);
      }
      resultReading = res.reading!;
    } else {
      const res = await pumpRepo.createReading({
        id: `nmr-${crypto.randomUUID()}`,
        operationalShiftId: shiftId,
        outletId: shift.outletId,
        nozzleId: row.nozzleId,
        openingMilliunits: row.openingMilli,
        closingMilliunits: row.closingMilli,
        testingMilliunits: row.testingMilli,
        grossMilliunits: row.grossMilli,
        netMilliunits: row.netMilli,
        recordedByUserId: c.var.user!.user.id,
        hasOpeningVariance: row.hasOpeningVariance,
        openingVarianceMilliunits: row.openingVarianceMilliunits,
        varianceReason: row.finalVarianceReason,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      if (res.shiftClosed) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying meter readings on a closed shift is prohibited.' },
        }, 409);
      }
      resultReading = res.reading!;
    }

    await pumpRepo.removeUnavailability(shiftId, row.nozzleId);
    savedReadings.push(resultReading);
    results.push({
      nozzleId: row.nozzleId,
      action,
      reading: resultReading,
    });
  }

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'METER_READING_BATCH_SAVE',
    entityType: 'OPERATIONAL_SHIFT',
    entityId: shiftId,
    newValue: { count: savedReadings.length, nozzleIds: preparedRows.map((r) => r.nozzleId) },
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({
    success: true,
    data: {
      shiftId,
      count: savedReadings.length,
      readings: savedReadings,
      results,
    },
    error: null,
  }, 200);
});

// GET /api/v1/outlets/:outletId/fuel/daily-summary?businessDate=YYYY-MM-DD
shifts.get('/outlets/:outletId/fuel/daily-summary', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId');
  if (!outletId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'outletId is required' } }, 400);

  const businessDate = c.req.query('businessDate');
  const queryValidation = DailyOperationsQuerySchema.safeParse({ businessDate });
  if (!queryValidation.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Valid businessDate (YYYY-MM-DD) is required', details: queryValidation.error.flatten() },
    }, 400);
  }

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);

  const outlet = await outletRepo.findById(outletId);
  if (!outlet) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Outlet not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const summary = await FuelDailyOperationsService.getDailySummary(db, outletId, queryValidation.data.businessDate);
  return c.json({ success: true, data: summary, error: null });
});

// GET /api/v1/outlets/:outletId/fuel/daily-summaries?dates=YYYY-MM-DD,YYYY-MM-DD
shifts.get('/outlets/:outletId/fuel/daily-summaries', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId');
  if (!outletId) return c.json({ success:false,data:null,error:{code:'BAD_REQUEST',message:'outletId is required'} },400);
  const rawDates = c.req.query('dates') ?? '';
  // Reject oversized input before splitting; require a unique ordered list of real dates.
  const dates = rawDates.length <= DSR_BATCH_DAYS * 11 ? rawDates.split(',') : [];
  if (!dates.length || dates.length > DSR_BATCH_DAYS || new Set(dates).size !== dates.length ||
      dates.some(date=>!DailyOperationsQuerySchema.safeParse({businessDate:date}).success)) {
    return c.json({success:false,data:null,error:{code:'VALIDATION_ERROR',message:'Select 1 to '+DSR_BATCH_DAYS+' unique valid business dates.'}},400);
  }

  const outletRepo = new OutletRepository(getDb(c.env.DB));
  if (!await outletRepo.findById(outletId)) return c.json({success:false,data:null,error:{code:'NOT_FOUND',message:'Outlet not found'}},404);
  if (!await verifyOutletAuthority(c,outletId,outletRepo)) return c.json({success:false,data:null,error:{code:'FORBIDDEN',message:'No authority over this outlet'}},403);
  c.header('Cache-Control','private, no-store');

  // Free-tier D1 allows 50 queries per invocation. Keep a conservative reserve
  // for authentication/scope checks and any session bookkeeping. If reached,
  // reject the WHOLE batch even if a day helper caught a database exception.
  // The browser can retry these dates individually using the existing endpoint.
  let count=0, exhausted=false;
  const db=getDb(wrapD1WithTiming(c.env.DB,()=>{},()=>{
    if(count>=35){exhausted=true;throw new Error('DSR_BATCH_LIMIT');}
    count++;
  }));
  const limit=()=>c.json({success:false,data:null,error:{code:'DSR_BATCH_LIMIT',message:'Use a smaller DSR date batch.'}},503);
  try {
    const summaries=await FuelDailyOperationsService.getDailySummaries(db,outletId,dates);
    if(exhausted)return limit();
    return c.json({success:true,data:summaries,error:null});
  } catch(error) {
    if(exhausted)return limit();
    throw error;
  }
});

// GET /api/v1/outlets/:outletId/daily-operations?businessDate=YYYY-MM-DD
shifts.get('/outlets/:outletId/daily-operations', requirePermission(PERMISSIONS.SHIFTS_READ) as any, async (c: AppContext) => {
  const outletId = c.req.param('outletId');
  if (!outletId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'outletId is required' } }, 400);

  const businessDate = c.req.query('businessDate');
  const queryValidation = DailyOperationsQuerySchema.safeParse({ businessDate });
  if (!queryValidation.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Valid businessDate (YYYY-MM-DD) is required', details: queryValidation.error.flatten() },
    }, 400);
  }

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);

  const outlet = await outletRepo.findById(outletId);
  if (!outlet) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Outlet not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this outlet' } }, 403);
  }

  const bootstrap = await FuelDailyOperationsService.getDailyOperationsBootstrap(db, outletId, queryValidation.data.businessDate);
  return c.json({ success: true, data: bootstrap, error: null });
});

export default shifts;

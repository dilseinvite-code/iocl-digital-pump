import { originalIndependentId } from '../../shared/independentFuelReceipt';
import { crossShiftDipMarker, validCrossShiftTime, validCrossShiftReason } from '../../shared/crossShiftReceiptEvidence';
import { receiptEntryAllowed, physicalTimeInReceivingShift } from '../services/deferredReceiptAccess';
import { Hono } from 'hono';
import { eq, and, ne } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { getDb } from '../../db';
import { PumpRepository } from '../repositories/pumpRepository';
import { OutletRepository } from '../repositories/outletRepository';
import { AuditRepository } from '../repositories/auditRepository';
import { ScopeService } from '../services/scopeService';
import { QualityToleranceService } from '../services/qualityToleranceService';
import { mapDatabaseUniqueError } from '../services/duplicateErrorMapper';
import { requireAuth, AppContext, EnvBindings } from '../middleware/auth';
import { requirePermission } from '../middleware/permission';
import {
  FuelReceiptCreateSchema,
  FuelReceiptStatusUpdateSchema,
  FuelReceiptLineUpdateSchema,
} from '../../shared/validators';
import { PERMISSIONS } from '../../shared/constants';
import { parseMilliunits, formatMilliunits } from '../../shared/precision';
import { QualityStatus, FuelReceiptStatus } from '../../shared/types';

async function continuedIndependently(c:AppContext,receiptId:string){
  if(!await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'").first())return false;
  return !!await c.env.DB.prepare("SELECT id FROM independent_fuel_receipts WHERE id=?").bind(originalIndependentId(receiptId)).first();
}

export const fuelReceipts = new Hono<{ Bindings: EnvBindings }>();

fuelReceipts.use('*', requireAuth as any);

async function verifyOutletAuthority(c: AppContext, outletId: string, outletRepo: OutletRepository): Promise<boolean> {
  const userCtx = c.var.user;
  if (!userCtx) return false;
  return ScopeService.canAccessOutlet(userCtx, outletId, outletRepo);
}

// GET /api/v1/shifts/:shiftId/fuel-receipts - List fuel receipts for shift
fuelReceipts.get('/shifts/:shiftId/fuel-receipts', requirePermission(PERMISSIONS.FUEL_RECEIPTS_READ) as any, async (c: AppContext) => {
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

  const list = await pumpRepo.listFuelReceiptsByShift(shiftId);
  return c.json({ success: true, data: list, error: null });
});

// POST /api/v1/shifts/:shiftId/fuel-receipts - Create new fuel receipt with tanker lines
fuelReceipts.post('/shifts/:shiftId/fuel-receipts', requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any, async (c: AppContext) => {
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

  if (!await receiptEntryAllowed(db,shift)) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: `Operational shift is ${shift.status}. Recording fuel receipts on a closed shift is prohibited.` },
    }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const parseResult = FuelReceiptCreateSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid fuel receipt payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const { ttNumber, invoiceNumber, invoiceDate, arrivalAt, sealVerified, sealExceptionReason, lines } = parseResult.data;

  if(shift.status==='CLOSED'){
    const template=await pumpRepo.findShiftTemplateById(shift.shiftTemplateId);
    if(!template||!physicalTimeInReceivingShift(shift.businessDate,template.startTime,template.endTime,arrivalAt))
      return c.json({success:false,error:{code:'VALIDATION_ERROR',message:'Actual tanker arrival must fall within the receiving shift.'}},400);
  }
  // Validate that no duplicate tank IDs appear in the same receipt payload
  const seenLineTankIds = new Set<string>();
  for (const line of lines) {
    if (seenLineTankIds.has(line.tankId)) {
      return c.json({
        success: false,
        data: null,
        error: {
          code: 'DUPLICATE_RECEIPT_TANK_LINE',
          message: 'A decantation line for this tank already exists on this fuel receipt.',
        },
      }, 409);
    }
    seenLineTankIds.add(line.tankId);
  }

  // Validate that each receiving tank belongs to this outlet and snapshot
  const shiftTanks = await pumpRepo.listShiftTankSnapshots(shiftId);
  const nowIso = new Date().toISOString();
  const receiptId = `fr-${crypto.randomUUID()}`;

  const preparedLines = [];

  for (const line of lines) {
    const matchedTank = shiftTanks.find(t => t.tankId === line.tankId);
    if (!matchedTank) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INVALID_TANK', message: `Tank ID ${line.tankId} is not part of this active operational shift snapshot` },
      }, 400);
    }
    if (matchedTank.productId !== line.productId) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'PRODUCT_MISMATCH', message: `Tank product does not match receipt line product for Tank #${matchedTank.tankNumber}` },
      }, 400);
    }

    const invQtyMilli = parseMilliunits(line.invoiceQuantity);
    const densityMilli = line.density ? parseMilliunits(line.density) : null;
    const tempMilli = line.temperature ? parseMilliunits(line.temperature) : null;
    const invDensityMilli = line.invoiceDensity ? parseMilliunits(line.invoiceDensity) : null;

    let qualityStatus: QualityStatus = 'NOT_EVALUATED';
    let densityVarianceMilli: number | null = null;
    let appliedToleranceSettingId: string | null = null;
    let appliedDensityToleranceMilliunits: number | null = null;

    if (densityMilli != null && invDensityMilli != null) {
      const qRes = await QualityToleranceService.evaluateDensityQuality(
        db,
        shift.outletId,
        line.productId,
        densityMilli,
        invDensityMilli
      );
      qualityStatus = qRes.qualityStatus;
      densityVarianceMilli = qRes.densityVarianceMilliunits;
      appliedToleranceSettingId = qRes.appliedToleranceSettingId;
      appliedDensityToleranceMilliunits = qRes.appliedToleranceMilliunits;
    }

    preparedLines.push({
      id: `frtl-${crypto.randomUUID()}`,
      fuelReceiptId: receiptId,
      tankId: line.tankId,
      productId: line.productId,
      invoiceQuantityMilliunits: invQtyMilli,
      densityMilliunits: densityMilli,
      temperatureMilliunits: tempMilli,
      invoiceDensityMilliunits: invDensityMilli,
      densityVarianceMilliunits: densityVarianceMilli,
      qualityStatus,
      appliedToleranceSettingId,
      appliedDensityToleranceMilliunits,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  let result: Awaited<ReturnType<typeof pumpRepo.createFuelReceiptConditional>>;
  try {
    result = await pumpRepo.createFuelReceiptConditional(
      {
        id: receiptId,
        outletId: shift.outletId,
        operationalShiftId: shiftId,
        ttNumber,
        invoiceNumber,
        invoiceDate,
        arrivalAt,
        sealVerified: sealVerified ?? true,
        sealExceptionReason: sealExceptionReason || null,
        recordedByUserId: c.var.user!.user.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      preparedLines
    );
  } catch (err: any) {
    console.error(
      '[FUEL_RECEIPT_CREATE_ROUTE_ERROR]',
      JSON.stringify({
        outletId: shift.outletId,
        operationalShiftId: shiftId,
        receiptId,
        errorName: err instanceof Error ? err.name : 'UnknownError',
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    );

    const mappedDuplicate = mapDatabaseUniqueError(err);
    if (mappedDuplicate) {
      return c.json(
        {
          success: false,
          data: null,
          error: { code: mappedDuplicate.code, message: mappedDuplicate.message },
        },
        409
      );
    }

    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: 'RECEIPT_CREATE_FAILED',
          message: 'Failed to record fuel receipt due to a database error while the shift is OPEN. Please try again.',
        },
      },
      500
    );
  }

  if (!result.success || !result.receipt) {
    if (result.shiftNotFound) {
      return c.json(
        {
          success: false,
          data: null,
          error: { code: 'NOT_FOUND', message: result.errorMessage || 'Operational shift not found' },
        },
        404
      );
    }

    if (result.shiftClosed) {
      const closedStatus = result.shiftStatus || 'CLOSED';
      return c.json(
        {
          success: false,
          data: null,
          error: {
            code: 'SHIFT_CLOSED',
            message:
              result.errorMessage ||
              `Operational shift is ${closedStatus}. Recording fuel receipts on a closed shift is prohibited.`,
          },
        },
        409
      );
    }

    if (result.duplicate) {
      return c.json(
        {
          success: false,
          data: null,
          error: {
            code: result.errorCode || 'DUPLICATE_FUEL_RECEIPT_INVOICE',
            message: result.errorMessage || 'A fuel receipt with this invoice number already exists for this outlet.',
          },
        },
        409
      );
    }

    const errCode = result.errorCode || result.error || 'RECEIPT_CREATE_FAILED';
    const statusCode = errCode === 'VALIDATION_ERROR' ? 400 : 500;
    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: errCode,
          message:
            result.errorMessage ||
            'Failed to record fuel receipt while the operational shift is OPEN. Please verify the receipt details and try again.',
        },
      },
      statusCode
    );
  }

  const created = result.receipt;

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'FUEL_RECEIPT_CREATE',
    entityType: 'FUEL_RECEIPT',
    entityId: created.id,
    newValue: created as unknown as Record<string, unknown>,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: created, error: null }, 201);
});

// GET /api/v1/fuel-receipts/:id - Get receipt by ID
fuelReceipts.get('/fuel-receipts/:id', requirePermission(PERMISSIONS.FUEL_RECEIPTS_READ) as any, async (c: AppContext) => {
  const id = c.req.param('id');
  if (!id) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'id is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);

  const receipt = await pumpRepo.findFuelReceiptById(id);
  if (!receipt) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Fuel receipt not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, receipt.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this receipt outlet' } }, 403);
  }

  return c.json({ success: true, data: receipt, error: null });
});

// Edit pending receipts in place; never overwrite linked physical evidence.
fuelReceipts.patch('/fuel-receipts/:id/details', requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any, async (c: AppContext) => {
  const fail=(status:400|403|404|409|500,code:string,message:string)=>c.json({success:false,data:null,error:{code,message}},status);
  const id=c.req.param('id')!;
  const db=getDb(c.env.DB),pumpRepo=new PumpRepository(db),outletRepo=new OutletRepository(db);
  const old=await pumpRepo.findFuelReceiptById(id);
  if(!old)return fail(404,'NOT_FOUND','Fuel receipt not found.');
  if(!await verifyOutletAuthority(c,old.outletId,outletRepo))return fail(403,'FORBIDDEN','No authority over this outlet.');
  if(await continuedIndependently(c,id))return fail(409,'INDEPENDENT_CONTINUATION','Continue this original invoice in the independent register.');
  const shift=await pumpRepo.findOperationalShiftById(old.operationalShiftId);
  if(!shift||!await receiptEntryAllowed(db,shift))return fail(409,'SHIFT_CLOSED','Receipt workstream is not open or pending.');
  const body=await c.req.json().catch(()=>null);
  const parsed=FuelReceiptCreateSchema.safeParse(body);
  if(!parsed.success||typeof body?.reason!=='string'||body.reason.trim().length<5||body.reason.trim().length>500||typeof body.expectedUpdatedAt!=='string'||!Array.isArray(body.expectedLines))return fail(400,'VALIDATION_ERROR','Check receipt fields and correction reason (5–500 characters).');
  const input=parsed.data,oldLines=old.lines||[];
  const evidence=oldLines.some(l=>!!l.preDecantReadingId);
  if(!['ARRIVED','VERIFIED'].includes(old.status)||old.decantationStartedAt||old.decantationCompletedAt||oldLines.some(l=>l.postDecantReadingId||l.measuredReceivedQuantityMilliunits!=null))return fail(409,'RECEIPT_EDIT_LOCKED','Unloading evidence or final status exists. Authorized review is required.');
  if(old.updatedAt!==body.expectedUpdatedAt||JSON.stringify(oldLines.map(l=>[l.id,l.updatedAt]).sort())!==JSON.stringify(body.expectedLines.slice().sort()))return fail(409,'STALE_RECORD','Receipt changed. Close and reopen Edit Receipt.');
  if(!input.ttNumber||!input.invoiceNumber||!Number.isFinite(Date.parse(input.arrivalAt))||Date.parse(input.arrivalAt)>Date.now()||new Set(input.lines.map(l=>l.tankId)).size!==input.lines.length)return fail(400,'VALIDATION_ERROR','Check tanker, invoice, arrival and unique receiving tanks.');
  if(!Number.isFinite(Date.parse(input.invoiceDate+'T00:00:00Z'))||new Date(input.invoiceDate+'T00:00:00Z').toISOString().slice(0,10)!==input.invoiceDate)return fail(400,'VALIDATION_ERROR','Enter a valid invoice date.');
  const template=await pumpRepo.findShiftTemplateById(shift.shiftTemplateId);
  if(!template||!physicalTimeInReceivingShift(shift.businessDate,template.startTime,template.endTime,input.arrivalAt))return fail(400,'ARRIVAL_OUTSIDE_SHIFT','Actual tanker arrival must be within the receiving shift.');
  if(evidence&&(Date.parse(input.arrivalAt)!==Date.parse(old.arrivalAt)||input.sealVerified!==old.sealVerified||(input.sealExceptionReason||'')!==(old.sealExceptionReason||'')||input.lines.length!==oldLines.length||input.lines.some(l=>!oldLines.some(o=>o.tankId===l.tankId&&o.productId===l.productId))))return fail(409,'PHYSICAL_EVIDENCE_LOCKED','PRE dip exists. Correct tanker/invoice and quantities only; arrival, seal, tank mapping and saved dips remain unchanged.');
  const snapshots=await pumpRepo.listShiftTankSnapshots(shift.id);
  const next=[];
  const now=new Date().toISOString(),auditId='aud-'+crypto.randomUUID();
  for(const line of input.lines){
    const tank=snapshots.find(s=>s.tankId===line.tankId&&s.productId===line.productId&&s.productUnit==='LITRE');
    const quantity=parseMilliunits(line.invoiceQuantity);
    if(!tank||!Number.isSafeInteger(quantity)||quantity<=0)return fail(400,'INVALID_TANK','Choose valid receiving tanks and positive quantities.');
    const prev=oldLines.find(l=>l.tankId===line.tankId);
    const density=line.density?parseMilliunits(line.density):null,invDensity=line.invoiceDensity?parseMilliunits(line.invoiceDensity):null,temp=line.temperature?parseMilliunits(line.temperature):null;
    if(evidence&&(!prev||density!==(prev.densityMilliunits??null)||invDensity!==(prev.invoiceDensityMilliunits??null)||temp!==(prev.temperatureMilliunits??null)))return fail(409,'PHYSICAL_EVIDENCE_LOCKED','Use existing quality and dip correction controls when PRE readings exist.');
    const q=!evidence&&density!==null&&invDensity!==null?await QualityToleranceService.evaluateDensityQuality(db,old.outletId,line.productId,density,invDensity):null;
    next.push({id:evidence?prev!.id:'frtl-'+crypto.randomUUID(),tankId:line.tankId,productId:line.productId,quantity,density,invDensity,temp,quality:q?.qualityStatus||'NOT_EVALUATED',variance:q?.densityVarianceMilliunits??null,toleranceId:q?.appliedToleranceSettingId??null,tolerance:q?.appliedToleranceMilliunits??null});
  }
  // An audit gate, checked inside the atomic D1 batch, prevents stale edits.
  const raw=c.env.DB;
  const hasTable=async(name:string)=>!!await raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(name).first();
  const normal=await hasTable('deferred_shift_receipts')?"EXISTS(SELECT 1 FROM deferred_shift_receipts d WHERE d.operational_shift_id=os.id AND d.outlet_id=os.outlet_id AND d.receipt_status='PENDING')":"0";
  const historical=await hasTable('historical_receipt_corrections')?"EXISTS(SELECT 1 FROM historical_receipt_corrections h WHERE h.operational_shift_id=os.id AND h.outlet_id=os.outlet_id AND h.status='PENDING')":"0";
  const guard="fr.id=? AND fr.outlet_id=? AND fr.operational_shift_id=? AND fr.updated_at=? AND fr.status=? AND fr.decantation_started_at IS NULL AND fr.decantation_completed_at IS NULL AND EXISTS(SELECT 1 FROM operational_shifts os WHERE os.id=fr.operational_shift_id AND os.outlet_id=fr.outlet_id AND (os.status='OPEN' OR (os.status='CLOSED' AND ("+normal+" OR "+historical+")))) AND (SELECT COUNT(*) FROM fuel_receipt_tank_lines l WHERE l.fuel_receipt_id=fr.id)=? AND NOT EXISTS(SELECT 1 FROM fuel_receipt_tank_lines l WHERE l.fuel_receipt_id=fr.id AND (l.post_decant_reading_id IS NOT NULL OR l.measured_received_quantity_milliunits IS NOT NULL OR NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$[0]')=l.id AND json_extract(j.value,'$[1]')=l.updated_at AND json_extract(j.value,'$[2]') IS l.pre_decant_reading_id)))";
  const independentGuard=await hasTable('independent_fuel_receipts')?" AND NOT EXISTS(SELECT 1 FROM independent_fuel_receipts i WHERE i.id='ifr-legacy-'||fr.id)":"";
  const versions=JSON.stringify(oldLines.map(l=>[l.id,l.updatedAt,l.preDecantReadingId??null]));
  const stmt=(sql:string,...args:any[])=>raw.prepare(sql).bind(...args);
  const gate="EXISTS(SELECT 1 FROM audit_logs WHERE id=?)";
  const batch:D1PreparedStatement[]=[
    stmt("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) SELECT ?,?,'FUEL_RECEIPT_EDIT','FUEL_RECEIPT',fr.id,?,?,?,?,? FROM fuel_receipts fr WHERE "+guard+independentGuard+" RETURNING id",auditId,c.var.user!.user.id,JSON.stringify(old),JSON.stringify({reason:body.reason.trim(),...input,preservedPreReadings:evidence,status:evidence?old.status:'ARRIVED'}),c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,id,old.outletId,shift.id,old.updatedAt,old.status,oldLines.length,versions),
    stmt("UPDATE fuel_receipts SET tt_number=?,invoice_number=?,invoice_date=?,arrival_at=?,seal_verified=?,seal_exception_reason=?,status=?,updated_at=? WHERE id=? AND "+gate+" RETURNING id",input.ttNumber,input.invoiceNumber,input.invoiceDate,evidence?old.arrivalAt:new Date(input.arrivalAt).toISOString(),input.sealVerified?1:0,input.sealVerified?null:input.sealExceptionReason||null,evidence?old.status:'ARRIVED',now,id,auditId)
  ];
  if(evidence){
    for(const l of next)batch.push(stmt("UPDATE fuel_receipt_tank_lines SET invoice_quantity_milliunits=?,updated_at=? WHERE id=? AND fuel_receipt_id=? AND "+gate,l.quantity,now,l.id,id,auditId));
  }else{
    batch.push(stmt("DELETE FROM fuel_receipt_tank_lines WHERE fuel_receipt_id=? AND "+gate,id,auditId));
    for(const l of next)batch.push(stmt("INSERT INTO fuel_receipt_tank_lines(id,fuel_receipt_id,tank_id,product_id,invoice_quantity_milliunits,density_milliunits,invoice_density_milliunits,temperature_milliunits,quality_status,density_variance_milliunits,applied_tolerance_setting_id,applied_density_tolerance_milliunits,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE "+gate,l.id,id,l.tankId,l.productId,l.quantity,l.density,l.invDensity,l.temp,l.quality,l.variance,l.toleranceId,l.tolerance,now,now,auditId));
  }
  try{
    const result=await raw.batch(batch);
    if(result[0].results.length!==1||result[1].results.length!==1)return fail(409,'STALE_RECORD','Receipt or shift changed. Refresh and retry.');
    const saved=await pumpRepo.findFuelReceiptById(id);
    if(!saved)return fail(500,'EDIT_UNVERIFIED','Save could not be verified. Refresh before retrying.');
    return c.json({success:true,data:saved,error:null});
  }catch{
    return fail(409,'RECEIPT_EDIT_CONFLICT','Correction not confirmed. Check duplicate invoice number or changed records and refresh.');
  }
});

// PATCH /api/v1/fuel-receipts/:id/status - Update receipt status & decantation timestamps
fuelReceipts.patch('/fuel-receipts/:id/status', requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any, async (c: AppContext) => {
  const id = c.req.param('id');
  if (!id) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'id is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const receipt = await pumpRepo.findFuelReceiptById(id);
  if (!receipt) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Fuel receipt not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, receipt.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this receipt outlet' } }, 403);
  }

  if(await continuedIndependently(c,id))return c.json({success:false,data:null,error:{code:'INDEPENDENT_CONTINUATION',message:'Continue this original invoice in the independent register.'}},409);
  const body = await c.req.json().catch(() => ({}));
  const parseResult = FuelReceiptStatusUpdateSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid status payload', details: parseResult.error.flatten() },
    }, 400);
  }

  const { status, decantationStartedAt, decantationCompletedAt, sealVerified, sealExceptionReason, cancellationReason } = parseResult.data;

  const receivingShift=await pumpRepo.findOperationalShiftById(receipt.operationalShiftId);
  if(!await receiptEntryAllowed(db,receivingShift)) return c.json({success:false,data:null,error:{code:'SHIFT_CLOSED',message:'Receipt workstream is not open or pending.'}},409);
  if (receivingShift?.status==='CLOSED' && ['COMPLETED','CANCELLED'].includes(status) &&
      !c.var.user!.roles.includes('ADMIN') && !c.var.user!.permissions.includes(PERMISSIONS.SHIFTS_CLOSE))
    return c.json({success:false,data:null,error:{code:'FORBIDDEN',message:'Outlet manager approval is required.'}},403);
  // Validation before status update: check state machine transitions
  if (receipt.status === 'COMPLETED' || receipt.status === 'CANCELLED') {
    return c.json({
      success: false,
      data: null,
      error: { code: 'RECEIPT_FINALIZED', message: `Fuel receipt is ${receipt.status} and cannot be modified.` },
    }, 409);
  }

  const allowedTransitions: Record<string, string[]> = {
    ARRIVED: ['VERIFIED', 'CANCELLED'],
    VERIFIED: ['DECANTED', 'CANCELLED'],
    DECANTED: ['COMPLETED', 'CANCELLED'],
  };

  if (status && !allowedTransitions[receipt.status]?.includes(status)) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'INVALID_STATUS_TRANSITION', message: `Cannot transition fuel receipt status from ${receipt.status} to ${status}` },
    }, 409);
  }

  const nowIso = new Date().toISOString();
  let decStart = decantationStartedAt || receipt.decantationStartedAt;
  let decComp = decantationCompletedAt || receipt.decantationCompletedAt;

  // Never finalize a receipt with cross-shift evidence using the legacy single-shift stock posting.
  const crossEvidence=await c.env.DB.prepare("SELECT 1 AS found FROM fuel_receipt_tank_lines l JOIN tank_stock_readings tr ON tr.operational_shift_id=? AND tr.tank_id=l.tank_id WHERE l.fuel_receipt_id=? AND instr(tr.notes,'[CROSS_SHIFT_RECEIPT:'||l.id||']')=1 LIMIT 1").bind(receipt.operationalShiftId,id).first();
  if(crossEvidence&&(status==='COMPLETED'||status==='CANCELLED'))return c.json({success:false,data:null,error:{code:'CROSS_SHIFT_STOCK_REVIEW_REQUIRED',message:'Cross-shift evidence is saved. Shift-wise received quantities must be reviewed and allocated before final completion; no stock has been posted.'}},409);
  if(receivingShift?.status==='CLOSED') {
    // Check the saved timestamps as well as candidate inputs. A later correction
    // must not erase the fact that unloading crossed the receiving shift.
    const savedTemplate=await pumpRepo.findShiftTemplateById(receivingShift.shiftTemplateId);
    const savedCross=[receipt.decantationStartedAt,receipt.decantationCompletedAt].some(time=>time&&(!savedTemplate||!physicalTimeInReceivingShift(receivingShift.businessDate,savedTemplate.startTime,savedTemplate.endTime,time)));
    if(savedCross&&(status==='COMPLETED'||status==='CANCELLED'))return c.json({success:false,data:null,error:{code:'CROSS_SHIFT_STOCK_REVIEW_REQUIRED',message:'Saved unloading times cross the receiving shift. Shift-wise allocation review is required before final completion.'}},409);
    if(status==='CANCELLED' && (receipt.status==='DECANTED'||receipt.lines?.some(l=>l.postDecantReadingId)))
      return c.json({success:false,data:null,error:{code:'DECANTED_RECEIPT_CANNOT_CANCEL',message:'Physical delivery evidence exists; obtain authorized review rather than removing it from stock.'}},409);
    if(status==='DECANTED'||status==='COMPLETED'){
      const template=await pumpRepo.findShiftTemplateById(receivingShift.shiftTemplateId);
      const actual= status==='DECANTED'?decStart:decComp;
      if(!template||!actual)return c.json({success:false,data:null,error:{code:'ACTUAL_DECANTATION_TIME_REQUIRED',message:'Enter actual unloading date and time.'}},400);
      const within=(time:string)=>physicalTimeInReceivingShift(receivingShift.businessDate,template.startTime,template.endTime,time);
      const crosses=!within(actual)||(!!decComp&&!within(decComp));
      if(crosses){
        if(status==='COMPLETED')return c.json({success:false,data:null,error:{code:'CROSS_SHIFT_STOCK_REVIEW_REQUIRED',message:'Cross-shift unloading requires shift-wise stock allocation before final completion.'}},409);
        if(!validCrossShiftReason(body.crossShiftReason)||!decStart||!decComp||!validCrossShiftTime(receipt.arrivalAt,decStart)||!validCrossShiftTime(receipt.arrivalAt,decComp)||Date.parse(decComp)<Date.parse(decStart))
          return c.json({success:false,data:null,error:{code:'ACTUAL_DECANTATION_TIME_REQUIRED',message:'For cross-shift unloading evidence, provide actual start, end and reason. Times must be chronological and not in the future.'}},400);
      }
      if(decStart) decStart=new Date(decStart).toISOString();
      if(decComp) decComp=new Date(decComp).toISOString();
      if(status==='COMPLETED'&&(!decStart||!physicalTimeInReceivingShift(receivingShift.businessDate,template.startTime,template.endTime,decStart)))
        return c.json({success:false,data:null,error:{code:'DECANTATION_OUTSIDE_RECEIVING_SHIFT',message:'The physical decantation crosses or falls outside the receiving shift. Authorized review is required.'}},409);
    }
  }
  if (status === 'DECANTED' && !decStart) {
    decStart = nowIso;
  }
  if (status === 'COMPLETED') {
    if (!decComp) decComp = nowIso;
    if (decStart && decComp && decComp < decStart) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INVALID_DECANTATION_TIMESTAMPS', message: 'decantationCompletedAt must be on or after decantationStartedAt' },
      }, 400);
    }

    // Recheck all lines server-side before COMPLETION
    if (!receipt.lines || receipt.lines.length === 0) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INCOMPLETE_LINE_DECANTATION', message: 'Cannot complete fuel receipt without tanker lines.' },
      }, 400);
    }

    for (const line of receipt.lines) {
      if (!line.preDecantReadingId || !line.postDecantReadingId) {
        return c.json({
          success: false,
          data: null,
          error: {
            code: 'INCOMPLETE_LINE_DECANTATION',
            message: `Cannot complete fuel receipt: Line for Tank #${line.tankNumber} is missing PRE or POST decantation reading.`,
          },
        }, 400);
      }

      const pre = await pumpRepo.findTankReadingById(line.preDecantReadingId);
      const post = await pumpRepo.findTankReadingById(line.postDecantReadingId);

      if (!pre || pre.readingType !== 'PRE_RECEIPT' || pre.operationalShiftId !== receipt.operationalShiftId || pre.tankId !== line.tankId || pre.productId !== line.productId) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'INVALID_DECANTATION_READING', message: `PRE reading linked to line for Tank #${line.tankNumber} is invalid or mismatched.` },
        }, 400);
      }

      if (!post || post.readingType !== 'POST_RECEIPT' || post.operationalShiftId !== receipt.operationalShiftId || post.tankId !== line.tankId || post.productId !== line.productId) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'INVALID_DECANTATION_READING', message: `POST reading linked to line for Tank #${line.tankNumber} is invalid or mismatched.` },
        }, 400);
      }

      if(receivingShift?.status==='CLOSED'){
        const template=await pumpRepo.findShiftTemplateById(receivingShift.shiftTemplateId);
        if(!template||![pre.recordedAt,post.recordedAt].every(time=>physicalTimeInReceivingShift(receivingShift.businessDate,template.startTime,template.endTime,time)))return c.json({success:false,data:null,error:{code:'CROSS_SHIFT_STOCK_REVIEW_REQUIRED',message:'Physical dip timestamps cross shifts. Review shift-wise stock before completion.'}},409);
      }
      if (post.recordedAt <= pre.recordedAt) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'INVALID_DECANTATION_TIMESTAMPS', message: `POST reading timestamp must be strictly after PRE reading timestamp.` },
        }, 400);
      }

      const measured = post.netProductVolumeMilliunits - pre.netProductVolumeMilliunits;
      if (measured < 0) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'INVALID_DECANTATION_VOLUME', message: `Measured received quantity cannot be negative.` },
        }, 400);
      }

      // Evaluate density quality at receipt event date
      const qRes = await QualityToleranceService.evaluateDensityQuality(
        db,
        receipt.outletId,
        line.productId,
        line.densityMilliunits,
        line.invoiceDensityMilliunits,
        receipt.invoiceDate || receipt.arrivalAt
      );

      await pumpRepo.updateFuelReceiptLineConditional(line.id, receipt.operationalShiftId, {
        measuredReceivedQuantityMilliunits: measured,
        receiptVarianceMilliunits: measured - line.invoiceQuantityMilliunits,
        qualityStatus: qRes.qualityStatus,
        appliedToleranceSettingId: qRes.appliedToleranceSettingId,
        appliedDensityToleranceMilliunits: qRes.appliedToleranceMilliunits,
        updatedAt: nowIso,
      });
    }
  }

  const effectiveSealExceptionReason =
    sealExceptionReason !== undefined
      ? sealExceptionReason
      : status === 'CANCELLED' && cancellationReason
      ? `CANCELLED: ${cancellationReason}`
      : undefined;

  const res = await pumpRepo.updateFuelReceiptStatusConditional(id, receipt.operationalShiftId, {
    status: status as FuelReceiptStatus,
    decantationStartedAt: decStart,
    decantationCompletedAt: decComp,
    sealVerified,
    sealExceptionReason: effectiveSealExceptionReason,
    updatedAt: nowIso,
  }, receipt.status);

  if (!res.success || !res.receipt) {
    if (res.finalized) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'RECEIPT_FINALIZED', message: 'Fuel receipt is finalized and cannot be modified.' },
      }, 409);
    }
    if (res.error === 'RECEIPT_STATE_CHANGED') {
      return c.json({
        success: false,
        data: res.receipt,
        error: { code: 'RECEIPT_STATE_CHANGED', message: `Fuel receipt state has changed (current status: ${res.receipt?.status || 'UNKNOWN'}).` },
      }, 409);
    }
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying fuel receipts on a closed shift is prohibited.' },
    }, 409);
  }

  const updated = res.receipt;

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'FUEL_RECEIPT_STATUS_UPDATE',
    entityType: 'FUEL_RECEIPT',
    entityId: id,
    oldValue: { status: receipt.status },
    newValue: {
      status: updated.status,
      decantationStartedAt: updated.decantationStartedAt,
      decantationCompletedAt: updated.decantationCompletedAt,
      ...(validCrossShiftReason(body.crossShiftReason)?{crossShiftReason:body.crossShiftReason.trim()}:{}),
      ...(status === 'CANCELLED'
        ? { cancellationReason: cancellationReason || sealExceptionReason || null }
        : {}),
    },
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: updated, error: null });
});

// PATCH /api/v1/fuel-receipt-lines/:lineId - Update decantation readings & quality parameters
fuelReceipts.patch('/fuel-receipt-lines/:lineId', requirePermission(PERMISSIONS.FUEL_RECEIPTS_WRITE) as any, async (c: AppContext) => {
  const lineId = c.req.param('lineId');
  if (!lineId) return c.json({ success: false, data: null, error: { code: 'BAD_REQUEST', message: 'lineId is required' } }, 400);

  const db = getDb(c.env.DB);
  const outletRepo = new OutletRepository(db);
  const pumpRepo = new PumpRepository(db);
  const auditRepo = new AuditRepository(db);

  const body = await c.req.json().catch(() => ({}));
  const parseResult = FuelReceiptLineUpdateSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      success: false,
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid line update payload', details: parseResult.error.flatten() },
    }, 400);
  }

  // Find line and parent receipt
  const [existingLine] = await db
    .select()
    .from(schema.fuelReceiptTankLines)
    .where(eq(schema.fuelReceiptTankLines.id, lineId));

  if (!existingLine) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Receipt line not found' } }, 404);
  }

  const receipt = await pumpRepo.findFuelReceiptById(existingLine.fuelReceiptId);
  if (!receipt) {
    return c.json({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Fuel receipt not found' } }, 404);
  }

  if (!await verifyOutletAuthority(c, receipt.outletId, outletRepo)) {
    return c.json({ success: false, data: null, error: { code: 'FORBIDDEN', message: 'No authority over this receipt outlet' } }, 403);
  }

  if (receipt.status === 'COMPLETED' || receipt.status === 'CANCELLED') {
    return c.json({
      success: false,
      data: null,
      error: { code: 'RECEIPT_FINALIZED', message: `Fuel receipt is ${receipt.status} and cannot be modified.` },
    }, 409);
  }

  if(await continuedIndependently(c,receipt.id))return c.json({success:false,data:null,error:{code:'INDEPENDENT_CONTINUATION',message:'Continue this original invoice in the independent register.'}},409);
  const { preDecantReadingId, postDecantReadingId, density, temperature, invoiceDensity } = parseResult.data;

  let measuredReceivedMilli: number | null = existingLine.measuredReceivedQuantityMilliunits;
  let receiptVarianceMilli: number | null = existingLine.receiptVarianceMilliunits;

  const targetPreId = preDecantReadingId !== undefined ? preDecantReadingId : existingLine.preDecantReadingId;
  const targetPostId = postDecantReadingId !== undefined ? postDecantReadingId : existingLine.postDecantReadingId;

  if (targetPreId) {
    const preReading = await pumpRepo.findTankReadingById(targetPreId);
    if (!preReading || preReading.readingType !== 'PRE_RECEIPT' || preReading.operationalShiftId !== receipt.operationalShiftId || preReading.tankId !== existingLine.tankId || preReading.productId !== existingLine.productId) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INVALID_DECANTATION_READING', message: 'PRE reading must be a PRE_RECEIPT reading for the same shift, tank, and product.' },
      }, 400);
    }

    if(preReading.notes?.startsWith('[CROSS_SHIFT_RECEIPT:')&&!preReading.notes.startsWith(crossShiftDipMarker(lineId)))return c.json({success:false,data:null,error:{code:'INVALID_DECANTATION_READING',message:'Cross-shift evidence belongs to another receipt line.'}},400);
    const [existingUsage] = await db
      .select()
      .from(schema.fuelReceiptTankLines)
      .where(
        and(
          eq(schema.fuelReceiptTankLines.preDecantReadingId, targetPreId),
          ne(schema.fuelReceiptTankLines.id, lineId)
        )
      );
    if (existingUsage) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'RECEIPT_READING_ALREADY_LINKED', message: 'PRE_RECEIPT reading is already linked to another receipt line.' },
      }, 409);
    }
  }

  if (targetPostId) {
    const postReading = await pumpRepo.findTankReadingById(targetPostId);
    if (!postReading || postReading.readingType !== 'POST_RECEIPT' || postReading.operationalShiftId !== receipt.operationalShiftId || postReading.tankId !== existingLine.tankId || postReading.productId !== existingLine.productId) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INVALID_DECANTATION_READING', message: 'POST reading must be a POST_RECEIPT reading for the same shift, tank, and product.' },
      }, 400);
    }

    if(postReading.notes?.startsWith('[CROSS_SHIFT_RECEIPT:')&&!postReading.notes.startsWith(crossShiftDipMarker(lineId)))return c.json({success:false,data:null,error:{code:'INVALID_DECANTATION_READING',message:'Cross-shift evidence belongs to another receipt line.'}},400);
    const [existingUsage] = await db
      .select()
      .from(schema.fuelReceiptTankLines)
      .where(
        and(
          eq(schema.fuelReceiptTankLines.postDecantReadingId, targetPostId),
          ne(schema.fuelReceiptTankLines.id, lineId)
        )
      );
    if (existingUsage) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'RECEIPT_READING_ALREADY_LINKED', message: 'POST_RECEIPT reading is already linked to another receipt line.' },
      }, 409);
    }
  }

  if (targetPreId && targetPostId) {
    const preReading = (await pumpRepo.findTankReadingById(targetPreId))!;
    const postReading = (await pumpRepo.findTankReadingById(targetPostId))!;

    if (postReading.recordedAt <= preReading.recordedAt) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'INVALID_DECANTATION_TIMESTAMPS', message: 'POST reading timestamp must be strictly after PRE reading timestamp.' },
      }, 400);
    }

    // Net dip movement spanning shifts is not independently measured delivery:
    // sales or other movements may occur between dips. Preserve raw evidence only.
    const spansShift=[preReading,postReading].some(reading=>reading.notes?.startsWith(crossShiftDipMarker(lineId)));
    if(!spansShift){
      measuredReceivedMilli = postReading.netProductVolumeMilliunits - preReading.netProductVolumeMilliunits;
      if (measuredReceivedMilli < 0) {
        return c.json({
          success: false,
          data: null,
          error: { code: 'INVALID_DECANTATION_VOLUME', message: 'Measured decantation volume cannot be negative.' },
        }, 400);
      }
      receiptVarianceMilli = measuredReceivedMilli - existingLine.invoiceQuantityMilliunits;
    }
  }

  let densityMilli = density !== undefined ? (density ? parseMilliunits(density) : null) : existingLine.densityMilliunits;
  let tempMilli = temperature !== undefined ? (temperature ? parseMilliunits(temperature) : null) : existingLine.temperatureMilliunits;
  let invDensityMilli = invoiceDensity !== undefined ? (invoiceDensity ? parseMilliunits(invoiceDensity) : null) : existingLine.invoiceDensityMilliunits;

  let qualityStatus: QualityStatus = existingLine.qualityStatus as QualityStatus;
  let densityVarianceMilli: number | null = existingLine.densityVarianceMilliunits;
  let appliedSettingId: string | null = existingLine.appliedToleranceSettingId || null;
  let appliedToleranceMilli: number | null = existingLine.appliedDensityToleranceMilliunits || null;

  if (densityMilli != null && invDensityMilli != null) {
    const qRes = await QualityToleranceService.evaluateDensityQuality(
      db,
      receipt.outletId,
      existingLine.productId,
      densityMilli,
      invDensityMilli,
      receipt.invoiceDate || receipt.arrivalAt
    );
    qualityStatus = qRes.qualityStatus;
    densityVarianceMilli = qRes.densityVarianceMilliunits;
    appliedSettingId = qRes.appliedToleranceSettingId;
    appliedToleranceMilli = qRes.appliedToleranceMilliunits;
  }

  const nowIso = new Date().toISOString();
  const res = await pumpRepo.updateFuelReceiptLineConditional(lineId, receipt.operationalShiftId, {
    preDecantReadingId: targetPreId,
    postDecantReadingId: targetPostId,
    measuredReceivedQuantityMilliunits: measuredReceivedMilli,
    receiptVarianceMilliunits: receiptVarianceMilli,
    densityMilliunits: densityMilli,
    temperatureMilliunits: tempMilli,
    invoiceDensityMilliunits: invDensityMilli,
    densityVarianceMilliunits: densityVarianceMilli,
    qualityStatus,
    appliedToleranceSettingId: appliedSettingId,
    appliedDensityToleranceMilliunits: appliedToleranceMilli,
    updatedAt: nowIso,
  });

  if (!res.success || !res.line) {
    if (res.finalized) {
      return c.json({
        success: false,
        data: null,
        error: { code: 'RECEIPT_FINALIZED', message: 'Fuel receipt is finalized and cannot be modified.' },
      }, 409);
    }
    return c.json({
      success: false,
      data: null,
      error: { code: 'SHIFT_CLOSED', message: 'Operational shift is CLOSED. Modifying fuel receipt lines on a closed shift is prohibited.' },
    }, 409);
  }

  const updatedLine = res.line;

  await auditRepo.logAction({
    id: `aud-${crypto.randomUUID()}`,
    userId: c.var.user!.user.id,
    action: 'FUEL_RECEIPT_LINE_UPDATE',
    entityType: 'FUEL_RECEIPT_LINE',
    entityId: lineId,
    oldValue: existingLine as unknown as Record<string, unknown>,
    newValue: updatedLine as unknown as Record<string, unknown>,
    ipAddress: c.req.header('cf-connecting-ip') || null,
    userAgent: c.req.header('user-agent') || null,
    createdAt: nowIso,
  });

  return c.json({ success: true, data: updatedLine, error: null });
});

export default fuelReceipts;

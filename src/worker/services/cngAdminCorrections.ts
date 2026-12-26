import type { AppContext } from '../middleware/auth';
import { getDb } from '../../db';
import { PumpRepository } from '../repositories/pumpRepository';
import { readCngWorkstream } from './cngWorkstreamService';

export async function cngAdminCorrection(c:AppContext,execute:boolean) {
  const fail=(status:400|403|404|409,code:string,message:string)=>c.json({success:false,error:{code,message}},status);
  if(!c.var.user?.isGlobalAdmin)return fail(403,'FORBIDDEN','Global Administrator authority is required.');
  const db=c.env.DB,shift=await new PumpRepository(getDb(db)).findOperationalShiftById(c.req.param('shiftId')!);
  if(!shift)return fail(404,'NOT_FOUND','Shift not found.');
  const enabled=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='cng_admin_corrections'").first();
  if(!enabled)return fail(409,'NOT_ENABLED','CNG correction migration is not enabled.');
  if(!execute){
    const state=await db.prepare(`SELECT w.revision,w.status,
      w.evidence_json IS NOT NULL AS hasEvidence,
      CASE WHEN s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance f WHERE f.operational_shift_id=s.id AND f.finance_status='PENDING')) THEN
      NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations f WHERE f.operational_shift_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM operational_shifts later WHERE later.outlet_id=s.outlet_id AND later.id<>s.id
      AND (later.business_date>s.business_date OR (later.business_date=s.business_date AND later.started_at>=s.started_at))
      AND (EXISTS(SELECT 1 FROM cng_shift_workstreams x WHERE x.operational_shift_id=later.id AND x.evidence_json IS NOT NULL)
      OR EXISTS(SELECT 1 FROM cng_shift_logs l WHERE l.operational_shift_id=later.id))) ELSE 0 END AS eligible
      FROM cng_shift_workstreams w JOIN operational_shifts s ON s.id=w.operational_shift_id WHERE s.id=?`).bind(shift.id).first<{revision:number;status:string;hasEvidence:number;eligible:number}>();
    if(!state)return fail(404,'NOT_FOUND','Configured CNG workstream not found.');
    const history=(await db.prepare('SELECT id,revision,action,reason,created_at AS createdAt,before_status AS beforeStatus,before_sales AS beforeSales FROM cng_admin_corrections WHERE shift_id=? ORDER BY revision DESC LIMIT 50').bind(shift.id).all<{id:string;revision:number;action:string}>()).results;
    const latest=history[0];
    return c.json({success:true,data:{...state,history,restoreId:state.eligible&&latest&&latest.revision+1===state.revision&&['ARCHIVE','REOPEN'].includes(latest.action)?latest.id:null}});
  }
  const body=await c.req.json().catch(()=>null);
  if(!body||body.confirm!==true||body.outletId!==shift.outletId||body.businessDate!==shift.businessDate||
    !Number.isSafeInteger(body.revision)||body.revision<0||!['ARCHIVE','REOPEN','RESTORE'].includes(body.action)||
    typeof body.reason!=='string'||body.reason.trim().length<5||body.reason.trim().length>500||
    (body.action==='RESTORE'?typeof body.sourceId!=='string':body.sourceId!=null))
    return fail(400,'VALIDATION_ERROR','Confirm exact outlet, date, revision and reason (5–500 characters).');
  try {
    const result=await db.prepare(`INSERT INTO cng_admin_corrections(id,shift_id,outlet_id,revision,action,source_id,reason,actor_id,created_at,before_status,before_mode,before_meters,before_evidence,before_sales,before_grid)
    SELECT ?,operational_shift_id,outlet_id,revision,?,?,?,?,?,status,supply_mode,meters_json,evidence_json,net_sales_kg_milliunits,grid_intake_kg_milliunits
    FROM cng_shift_workstreams WHERE operational_shift_id=? AND outlet_id=? AND revision=? RETURNING id`).bind(
      crypto.randomUUID(),body.action,body.sourceId??null,body.reason.trim(),c.var.user.user.id,new Date().toISOString(),shift.id,shift.outletId,body.revision).all();
    if(result.results.length!==1)return fail(409,'STALE_RECORD','Record changed. Refresh before retrying.');
    return c.json({success:true,data:await readCngWorkstream(getDb(db),shift)});
  } catch {
    return fail(409,'CORRECTION_BLOCKED','Correction blocked: finance may be finalized, later CNG evidence exists, or the record changed. Refresh and review.');
  }
}

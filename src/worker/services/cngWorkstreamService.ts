import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDatabase } from '../../db';
import { cngOutletConfigurations, cngShiftWorkstreams } from '../../db/schema';
import type { OperationalShift } from '../../shared/types';
import type { CngConfiguration, CngEvidence, CngMeterConfig, CngShiftWorkstream, CngShiftSummary, CngSupplyMode } from '../../shared/cngWorkstream';
import { parseMilliunits } from '../../shared/precision';
import { calculateRevenuePaise } from '../../shared/financialUtils';

export async function cngWorkstreamsAvailable(db: AppDatabase) {
  return (await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cng_shift_workstreams','cng_outlet_configurations')`)).length===2;
}
export async function getCngConfigRow(db: AppDatabase,outletId:string) {
  if(!await cngWorkstreamsAvailable(db)) return null;
  const [row]=await db.select().from(cngOutletConfigurations).where(eq(cngOutletConfigurations.outletId,outletId));
  return row??null;
}
function decodeConfig(row:{supplyMode:CngSupplyMode;metersJson:string;updatedAt:string}): CngConfiguration {
  return {supplyMode:row.supplyMode,meters:JSON.parse(row.metersJson),updatedAt:row.updatedAt};
}
export async function getCngConfiguration(db:AppDatabase,outletId:string) {
  const row=await getCngConfigRow(db,outletId);
  return row?decodeConfig(row):null;
}
export const cngConfigInput=z.object({
  supplyMode:z.enum(['PIPELINE','CASCADE']),
  meters:z.array(z.object({id:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),label:z.string().trim().min(1).max(80)})).min(1).max(64),
  expectedUpdatedAt:z.string().nullable(),
}).strict().refine(v=>new Set(v.meters.map(m=>m.id.toLowerCase())).size===v.meters.length&&new Set(v.meters.map(m=>m.label.toLowerCase())).size===v.meters.length,'Each physical sales meter must be listed only once.');
const quantity=z.string().trim().max(22).refine(s=>s===''||/^\d+(\.\d{1,3})?$/.test(s),'Use a non-negative KG value with up to three decimals.');
export const cngEvidenceInput=z.object({
  revision:z.number().int().nonnegative(), finalize:z.boolean(),
  evidence:z.object({
    readings:z.array(z.object({meterId:z.string(),openingKg:quantity,closingKg:quantity})).max(64),
    gridIntakeKg:quantity,openingStockKg:quantity,closingStockKg:quantity,
    receipts:z.array(z.object({reference:z.string().trim().max(100),receivedKg:quantity})).max(64),
    notes:z.string().trim().max(500),
  }).strict(),
}).strict();
export class CngWorkstreamError extends Error {}
const reject=(s:string):never=>{throw new CngWorkstreamError(s);};
function kg(s:string) {const n=parseMilliunits(s);if(!Number.isSafeInteger(n)||n<0)reject('KG reading exceeds supported precision.');return n;}
function add(a:number,b:number){const n=a+b;if(!Number.isSafeInteger(n))reject('KG total exceeds supported precision.');return n;}
export function validateCngEvidence(mode:CngSupplyMode,meters:CngMeterConfig[],evidence:CngEvidence,finalize:boolean) {
  if(evidence.readings.length!==meters.length||new Set(evidence.readings.map(r=>r.meterId)).size!==meters.length||meters.some(m=>!evidence.readings.some(r=>r.meterId===m.id)))reject('Enter exactly one reading pair for every snapshotted sales meter.');
  let sales=0;let complete=true;
  for(const row of evidence.readings){
    const opening=row.openingKg===''?null:kg(row.openingKg),closing=row.closingKg===''?null:kg(row.closingKg);
    if(opening===null||closing===null){complete=false;continue;}
    if(closing<opening)reject('Closing meter reading cannot be less than opening. Request authorized review for a meter reset.');
    sales=add(sales,closing-opening);
  }
  if(finalize&&!complete)reject('Complete all configured CNG meter readings before finalizing.');
  const grid=evidence.gridIntakeKg===''?null:kg(evidence.gridIntakeKg);
  if(mode==='PIPELINE'){
    if(evidence.openingStockKg||evidence.closingStockKg||evidence.receipts.length)reject('Pipeline CNG does not use cascade stock or receipts.');
    return {sales:complete?sales:null,grid,variance:null};
  }
  if(grid!==null)reject('Grid intake is not applicable to cascade supply.');
  const opening=evidence.openingStockKg===''?null:kg(evidence.openingStockKg),closing=evidence.closingStockKg===''?null:kg(evidence.closingStockKg);
  let received=0;let receiptsComplete=true;const refs=new Set<string>();
  for(const r of evidence.receipts){
    if(r.reference){const ref=r.reference.toLowerCase();if(refs.has(ref))reject('Duplicate cascade receipt reference.');refs.add(ref);}
    const amount=r.receivedKg===''?null:kg(r.receivedKg);
    if(!r.reference||amount===null||amount===0){receiptsComplete=false;continue;}
    received=add(received,amount);
  }
  if(finalize&&(opening===null||closing===null||!receiptsComplete))reject('Enter verified opening/closing gas stock in KG and complete each cascade receipt, or leave the receipt list empty if none arrived.');
  const variance=opening!==null&&closing!==null&&complete&&receiptsComplete?add(closing,-add(add(opening,received),-sales)):null;
  if(finalize&&variance!==null&&variance!==0&&evidence.notes.trim().length<3)reject('Review the gas stock difference and enter a reason before finalizing.');
  return {sales:complete?sales:null,grid:null,variance};
}

export async function saveCngConfiguration(db:AppDatabase,outletId:string,actor:string,input:z.infer<typeof cngConfigInput>) {
  if(!await cngWorkstreamsAvailable(db))reject('CNG workstreams are not enabled on this database.');
  const rows=await db.all(sql`SELECT p.id FROM outlet_products o JOIN products p ON p.id=o.product_id WHERE o.outlet_id=${outletId} AND o.status='ACTIVE' AND p.status='ACTIVE' AND p.category='CNG' AND p.unit='KG'`);
  if(rows.length!==1)reject('Map exactly one active CNG product in KG before configuring CNG.');
  const now=new Date().toISOString(),json=JSON.stringify(input.meters);
  const result=input.expectedUpdatedAt===null
    ?await db.all(sql`INSERT INTO cng_outlet_configurations(outlet_id,supply_mode,meters_json,updated_by,updated_at) VALUES(${outletId},${input.supplyMode},${json},${actor},${now}) ON CONFLICT(outlet_id) DO NOTHING RETURNING outlet_id`)
    :await db.all(sql`UPDATE cng_outlet_configurations SET supply_mode=${input.supplyMode},meters_json=${json},updated_by=${actor},updated_at=${now} WHERE outlet_id=${outletId} AND updated_at=${input.expectedUpdatedAt} RETURNING outlet_id`);
  if(result.length!==1)reject('Configuration changed. Refresh before saving.');
  return (await getCngConfiguration(db,outletId))!;
}
export async function getCngWorkstreamRow(db:AppDatabase,shiftId:string) {
  if(!await cngWorkstreamsAvailable(db))return null;
  const [row]=await db.select().from(cngShiftWorkstreams).where(eq(cngShiftWorkstreams.operationalShiftId,shiftId));
  return row??null;
}
export async function cngWorkstreamStatusByShift(db:AppDatabase,ids:string[]){
  const result=new Map<string,CngShiftSummary>();
  for(let i=0;i<ids.length;i+=80){
    const list=sql.join(ids.slice(i,i+80).map(id=>sql`${id}`),sql`,`);
    const enabled=await cngWorkstreamsAvailable(db);
    const rows=await db.all<{id:string;mode:CngShiftSummary['supplyMode'];status:'PENDING'|'COMPLETED';sales:number|null;price:number}>(sql`
      SELECT p.operational_shift_id AS id,${enabled?sql`COALESCE(w.supply_mode,'LEGACY_MFM')`:sql`'LEGACY_MFM'`} AS mode,
      ${enabled?sql`COALESCE(w.status,CASE WHEN l.id IS NULL THEN 'PENDING' ELSE 'COMPLETED' END)`:sql`CASE WHEN l.id IS NULL THEN 'PENDING' ELSE 'COMPLETED' END`} AS status,
      ${enabled?sql`CASE WHEN w.operational_shift_id IS NOT NULL THEN CASE WHEN w.status='COMPLETED' THEN w.net_sales_kg_milliunits END ELSE l.net_sales_kg_milliunits END`:sql`l.net_sales_kg_milliunits`} AS sales,
      p.price_paise_per_unit AS price
      FROM operational_shift_product_prices p LEFT JOIN cng_shift_logs l ON l.operational_shift_id=p.operational_shift_id
      ${enabled?sql`LEFT JOIN cng_shift_workstreams w ON w.operational_shift_id=p.operational_shift_id`:sql``}
      WHERE p.operational_shift_id IN (${list}) AND p.product_category='CNG' AND p.unit='KG' AND p.price_paise_per_unit>0`);
    for(const r of rows){
      if(result.has(r.id))reject('Ambiguous CNG price snapshot.');
      result.set(r.id,{status:r.status,supplyMode:r.mode,netSalesKgMilliunits:r.sales,revenuePaise:r.sales===null?null:calculateRevenuePaise(r.sales,r.price)});
    }
  }
  return result;
}
export async function cngPendingShiftIds(db:AppDatabase,outletId:string){
  if(!await cngWorkstreamsAvailable(db))return [];
  return (await db.all<{id:string}>(sql`SELECT operational_shift_id AS id FROM cng_shift_workstreams WHERE outlet_id=${outletId} AND status='PENDING'`)).map(r=>r.id);
}
export async function attachCngWorkstream(db:AppDatabase,shift:OperationalShift,actor:string){
  if(shift.status!=='OPEN')reject('Only an existing open shift can attach the new configuration.');
  const conf=await getCngConfigRow(db,shift.outletId);if(!conf)reject('Configure physical CNG sales meters first.');
  const rows=await db.all(sql`INSERT INTO cng_shift_workstreams(operational_shift_id,outlet_id,supply_mode,meters_json,updated_by,updated_at)
    SELECT s.id,s.outlet_id,${conf!.supplyMode},${conf!.metersJson},${actor},${new Date().toISOString()} FROM operational_shifts s
    WHERE s.id=${shift.id} AND s.status='OPEN' AND s.outlet_id=${shift.outletId}
    AND NOT EXISTS(SELECT 1 FROM cng_shift_logs WHERE operational_shift_id=s.id)
    AND NOT EXISTS(SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=s.id)
    AND EXISTS(SELECT 1 FROM operational_shift_product_prices p WHERE p.operational_shift_id=s.id AND p.product_category='CNG' AND p.unit='KG' AND p.price_paise_per_unit>0)
    AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=s.id)
    RETURNING operational_shift_id`);
  if(rows.length!==1)reject('Shift already has CNG evidence, is closed, or has no CNG price snapshot.');
}
// Explicit correction of an untouched snapshot only; permit deferred-finance CNG work after liquid closure, never discard draft or finalized evidence.
export async function reconfigureCngWorkstream(db:AppDatabase,shift:OperationalShift,actor:string,revision:number,configurationUpdatedAt:string){
  if(shift.status!=='OPEN'&&shift.status!=='CLOSED')reject('Only an open shift or a closed liquid shift with pending finance can update its blank CNG configuration.');
  const conf=await getCngConfigRow(db,shift.outletId);
  if(!conf||conf.updatedAt!==configurationUpdatedAt)reject('Outlet configuration changed. Refresh before applying it.');
  const result=await db.all(sql`UPDATE cng_shift_workstreams SET supply_mode=${conf!.supplyMode},meters_json=${conf!.metersJson},revision=revision+1,updated_by=${actor},updated_at=${new Date().toISOString()}
    WHERE operational_shift_id=${shift.id} AND outlet_id=${shift.outletId} AND status='PENDING' AND revision=${revision}
    AND evidence_json IS NULL AND net_sales_kg_milliunits IS NULL AND grid_intake_kg_milliunits IS NULL
    AND (supply_mode!=${conf!.supplyMode} OR meters_json!=${conf!.metersJson})
    AND EXISTS(SELECT 1 FROM cng_outlet_configurations c WHERE c.outlet_id=${shift.outletId} AND c.updated_at=${configurationUpdatedAt} AND c.supply_mode=${conf!.supplyMode} AND c.meters_json=${conf!.metersJson})
    AND EXISTS(SELECT 1 FROM operational_shifts s WHERE s.id=${shift.id} AND s.outlet_id=${shift.outletId} AND (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance d WHERE d.operational_shift_id=s.id AND d.finance_status='PENDING'))))
    AND NOT EXISTS(SELECT 1 FROM cng_shift_logs WHERE operational_shift_id=${shift.id})
    AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=${shift.id}) RETURNING operational_shift_id`);
  if(result.length!==1)reject('CNG configuration is unchanged, or the shift has saved evidence, finance, or was changed. Refresh; saved evidence is never replaced.');
  return readCngWorkstream(db,shift);
}
export async function readCngWorkstream(db:AppDatabase,shift:OperationalShift):Promise<CngShiftWorkstream|null>{
  const row=await getCngWorkstreamRow(db,shift.id);if(!row)return null;
  const price=await db.all<{price:number}>(sql`SELECT price_paise_per_unit AS price FROM operational_shift_product_prices WHERE operational_shift_id=${shift.id} AND product_category='CNG' AND unit='KG' AND price_paise_per_unit>0`);
  if(price.length!==1)reject('CNG historical price snapshot unavailable or ambiguous.');
  const writable=row.status==='PENDING'&&(await db.all(sql`SELECT id FROM operational_shifts s WHERE s.id=${shift.id} AND (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance f WHERE f.operational_shift_id=s.id AND f.finance_status='PENDING'))) AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=s.id)`)).length===1;
  const suggestedOpenings:Record<string,string>={};
  if(!row.evidenceJson){
    // Use only the immediately preceding shift, not an older reading when a shift is pending.
    const [previous]=await db.all<{evidence:string|null;status:string|null}>(sql`SELECT w.evidence_json AS evidence,w.status FROM operational_shifts s LEFT JOIN cng_shift_workstreams w ON w.operational_shift_id=s.id
      WHERE s.outlet_id=${shift.outletId} AND (s.business_date<${shift.businessDate} OR (s.business_date=${shift.businessDate} AND s.started_at<${shift.startedAt}))
      ORDER BY s.business_date DESC,s.started_at DESC LIMIT 1`);
    if(previous?.status==='COMPLETED'&&previous.evidence){
      const old=JSON.parse(previous.evidence) as CngEvidence;
      for(const m of decodeConfig(row).meters){const match=old.readings.find(r=>r.meterId===m.id);if(match)suggestedOpenings[m.id]=match.closingKg;}
    }
  }
  const config = writable&&!row.evidenceJson&&row.netSalesKgMilliunits===null&&row.gridIntakeKgMilliunits===null ? await getCngConfigRow(db,shift.outletId) : null;
  const replacementConfiguration=config&&(config.supplyMode!==row.supplyMode||config.metersJson!==row.metersJson)?decodeConfig(config):undefined;
  return {...decodeConfig(row),replacementConfiguration,shiftId:shift.id,outletId:row.outletId,status:row.status,revision:row.revision,evidence:row.evidenceJson?JSON.parse(row.evidenceJson):null,
    pricePaisePerUnit:price[0].price,netSalesKgMilliunits:row.netSalesKgMilliunits,writable,suggestedOpenings};
}
export async function saveCngWorkstream(db:AppDatabase,shift:OperationalShift,actor:string,input:z.infer<typeof cngEvidenceInput>){
  const row=await readCngWorkstream(db,shift);
  if(!row?.writable||row.revision!==input.revision)reject('CNG entry is locked or changed. Refresh before saving.');
  const checked=validateCngEvidence(row!.supplyMode,row!.meters,input.evidence,input.finalize);
  if(checked.sales!==null)calculateRevenuePaise(checked.sales,row!.pricePaisePerUnit);
  const result=await db.all(sql`UPDATE cng_shift_workstreams SET evidence_json=${JSON.stringify(input.evidence)},net_sales_kg_milliunits=${checked.sales},
    grid_intake_kg_milliunits=${checked.grid},status=${input.finalize?'COMPLETED':'PENDING'},revision=revision+1,updated_by=${actor},updated_at=${new Date().toISOString()}
    WHERE operational_shift_id=${shift.id} AND outlet_id=${shift.outletId} AND status='PENDING' AND revision=${input.revision}
    AND EXISTS(SELECT 1 FROM operational_shifts s WHERE s.id=${shift.id} AND (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance d WHERE d.operational_shift_id=s.id AND d.finance_status='PENDING'))))
    AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=${shift.id}) RETURNING operational_shift_id`);
  if(result.length!==1)reject('Shift or CNG entry changed. Refresh and verify saved status.');
  return readCngWorkstream(db,shift);
}
export function includeCngClosure<T extends OperationalShift['overallClosureStatus']>(overall:T,cng:CngShiftSummary|undefined,shiftStatus:string):OperationalShift['overallClosureStatus']{
  if(!cng||cng.supplyMode==='LEGACY_MFM'||shiftStatus==='OPEN'||shiftStatus==='CLOSING')return overall;
  if(overall==='REVIEW_REQUIRED')return overall;
  if(cng.status==='PENDING')return 'PENDING';
  return overall;
}

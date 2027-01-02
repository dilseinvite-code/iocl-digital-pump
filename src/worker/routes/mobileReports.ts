import { Hono } from 'hono';
import { and, eq, inArray, gte, lte } from 'drizzle-orm';
import { globalShiftTemplates, operationalShifts, operationalShiftTanks, shiftStockReconciliations, shiftFinancialReconciliations, operationalShiftNozzles, operationalShiftProductPrices } from '../../db/schema';
import { financialDayStatus, financialShiftStatus } from '../../shared/dsrWorkflowStatus';
import type { RetailOutlet, UserContext } from '../../shared/types';
import { isDsrMetricRecorded } from '../../frontend/utils/dailyReadingPresentation';
import { deferredFinanceStates } from '../services/deferredShiftFinance';
import { CocoSectionWiseReportService } from '../services/cocoSectionWiseReportService';
import { mobilePayrollReport } from './payrollRoutes';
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
const documentsRead = requirePermission(PERMISSIONS.DOCUMENTS_READ) as any;
const stockRead = requirePermission(PERMISSIONS.STOCK_RECONCILIATION_READ) as any;
const financeRead = requirePermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ) as any;
const fail = (c:AppContext, status:400|403|404, message:string) => c.json({success:false,data:null,error:{code:status===403?'FORBIDDEN':'INVALID_REQUEST',message}},status);
const today = () => new Date(Date.now()+19800000).toISOString().slice(0,10);
export function isValidMobileDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) &&
    new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
}

/** A hierarchy group is offered only when the actor has an authoritative
 * state/division scope (never infer full-region permissions from outlet IDs). */
export function mobileHierarchyGroups(user: UserContext, outlets: RetailOutlet[]) {
  const groups=new Map<string,{key:string;level:'STATE'|'DIVISION';id:string;name:string;outletIds:string[]}>();
  for(const outlet of outlets){
    const stateAllowed=user.isGlobalScope||user.accessibleStateIds.includes(outlet.stateId);
    const divisionAllowed=stateAllowed||user.accessibleDivisionIds.includes(outlet.divisionId);
    const add=(level:'STATE'|'DIVISION',id:string,name:string)=>{
      if(!id)return;const key=level+':'+id;
      if(!groups.has(key))groups.set(key,{key,level,id,name,outletIds:[]});
      groups.get(key)!.outletIds.push(outlet.id);
    };
    if(stateAllowed)add('STATE',outlet.stateId,outlet.stateName||outlet.stateId);
    if(divisionAllowed)add('DIVISION',outlet.divisionId,outlet.divisionName||outlet.divisionId);
  }
  return [...groups.values()].sort((a,b)=>a.level.localeCompare(b.level)||a.name.localeCompare(b.name));
}

mobileReportRoutes.get('/outlets', outletRead, read, async (c:AppContext) => {
  const outlets = await ScopeService.getAccessibleOutlets(c.var.user, new OutletRepository(getDb(c.env.DB)));
  const has = (permission:string) => c.var.user.roles.includes('ADMIN') || c.var.user.permissions.includes(permission as any);
  const active=outlets.filter(o=>!OutletRepository.isOutletArchived(o));
  const groups=mobileHierarchyGroups(c.var.user,active.filter(o=>o.status==='ACTIVE'));
  const canExport=has(PERMISSIONS.REPORTS_GENERATE);
  return c.json({success:true,data:{
    user:{name:c.var.user.user.name,roles:c.var.user.roles},
    capabilities:{
      dsr:canExport&&has(PERMISSIONS.SHIFTS_READ),monthlyOperations:canExport,
      payroll:canExport&&((c.var.user.permissions as string[]).includes('payroll.read')||c.var.user.isGlobalAdmin),
      cocoDocumentation:canExport&&has(PERMISSIONS.DOCUMENTS_READ),
      stockReconciliation:canExport&&has(PERMISSIONS.STOCK_RECONCILIATION_READ),
      financialReconciliation:canExport&&has(PERMISSIONS.FINANCIAL_RECONCILIATION_READ),
      consolidated:canExport&&groups.length>0,
    },
    groups,
    outlets:active.map(o=>({id:o.id,name:o.name,roCode:o.roCode,stateId:o.stateId,divisionId:o.divisionId,stateName:o.stateName,divisionName:o.divisionName,salesAreaName:o.salesAreaName,outletType:o.outletType,status:o.status}))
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
  const report=await MonthlyOperationsReportService.generateReport(scope.db,scope.outlet.id,month,cutoff?'SELECTED_DATE':'MONTH_END',cutoff,c.var.user.roles.includes('ADMIN')||c.var.user.permissions.includes(PERMISSIONS.FINANCIAL_RECONCILIATION_READ));
  return c.json({success:true,data:report,error:null});
}
mobileReportRoutes.get('/outlets/:outletId/monthly-operations',outletRead,read,generate,(c:AppContext)=>monthly(c));

mobileReportRoutes.get('/outlets/:outletId/payroll',outletRead,read,generate,mobilePayrollReport as any);

mobileReportRoutes.get('/outlets/:outletId/coco-documentation',outletRead,read,generate,documentsRead,async(c:AppContext)=>{
  const date=c.req.query('reportDate')||'';
  if(!isValidMobileDate(date)||date>today())return fail(c,400,'Select a valid report date.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your hierarchy.');
  if(scope.outlet.outletType!=='COCO'||scope.outlet.status!=='ACTIVE')return fail(c,400,'This report is available for active COCO outlets.');
  const report=await new CocoSectionWiseReportService(scope.db).getReport({
    outletId:scope.outlet.id,reportDate:date,actorUserId:c.var.user.user.id,includeDealerDraftSource:false,
  });
  return c.json({success:true,data:report,error:null});
});

async function reportShifts(scope:NonNullable<Awaited<ReturnType<typeof scopedOutlet>>>,date:string) {
  return scope.db.select({id:operationalShifts.id,name:globalShiftTemplates.name,status:operationalShifts.status,
      date:operationalShifts.businessDate,startedAt:operationalShifts.startedAt})
    .from(operationalShifts).leftJoin(globalShiftTemplates,eq(globalShiftTemplates.id,operationalShifts.shiftTemplateId))
    .where(and(eq(operationalShifts.outletId,scope.outlet.id),eq(operationalShifts.businessDate,date)))
    .orderBy(operationalShifts.startedAt);
}

mobileReportRoutes.get('/outlets/:outletId/stock-reconciliation',outletRead,read,generate,stockRead,async(c:AppContext)=>{
  const date=c.req.query('businessDate')||'';
  if(!isValidMobileDate(date)||date>today())return fail(c,400,'Select a valid business date.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your hierarchy.');
  const shifts=await reportShifts(scope,date), repo=new PumpRepository(scope.db);
  const result=[];
  for(const shift of shifts){
    const [saved,expected]=await Promise.all([
      repo.listShiftStockReconciliations(shift.id),
      scope.db.select({tankId:operationalShiftTanks.tankId,number:operationalShiftTanks.tankNumber,name:operationalShiftTanks.tankName,code:operationalShiftTanks.productCode,unit:operationalShiftTanks.productUnit})
        .from(operationalShiftTanks).where(and(eq(operationalShiftTanks.operationalShiftId,shift.id),eq(operationalShiftTanks.outletId,scope.outlet.id))),
    ]);
    const tanks=expected.map(t=>{
      const r=saved.find(x=>x.tankId===t.tankId&&x.outletId===scope.outlet.id);
      return {tankNumber:t.number,tankName:t.name,productCode:t.code,unit:t.unit,
        recordStatus:r?'SAVED':'NOT_RECORDED',opening:r?.openingStockMilliunits??null,receipt:r?.receiptQuantityMilliunits??null,
        sales:r?.salesQuantityMilliunits??null,bookClose:r?.theoreticalClosingStockMilliunits??null,
        physical:r?.physicalClosingStockMilliunits??null,variance:r?.varianceMilliunits??null,
        varianceStatus:r?.varianceStatus??null,calculatedAt:r?.calculatedAt??null};
    });
    const savedCount=tanks.filter(t=>t.recordStatus==='SAVED').length;
    // Legacy saved records lacking a historical tank snapshot are still visible,
    // but are not counted toward the expected-snapshot completion figure.
    for(const r of saved.filter(x=>x.outletId===scope.outlet.id&&!expected.some(t=>t.tankId===x.tankId))){
      tanks.push({tankNumber:r.tankNumber??0,tankName:r.tankName||'Snapshot unavailable',productCode:r.productCode||'Unknown',unit:'Unknown',
        recordStatus:'SAVED_WITHOUT_SNAPSHOT',opening:r.openingStockMilliunits,receipt:r.receiptQuantityMilliunits,
        sales:r.salesQuantityMilliunits,bookClose:r.theoreticalClosingStockMilliunits,physical:r.physicalClosingStockMilliunits,
        variance:r.varianceMilliunits,varianceStatus:r.varianceStatus,calculatedAt:r.calculatedAt});
    }
    result.push({shiftId:shift.id,name:shift.name||'Name unavailable',shiftStatus:shift.status,tanks,savedCount,expectedCount:expected.length});
  }
  return c.json({success:true,data:{outletId:scope.outlet.id,businessDate:date,shifts:result},error:null});
});

mobileReportRoutes.get('/outlets/:outletId/financial-reconciliation',outletRead,read,generate,financeRead,async(c:AppContext)=>{
  const date=c.req.query('businessDate')||'';
  if(!isValidMobileDate(date)||date>today())return fail(c,400,'Select a valid business date.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your hierarchy.');
  const shifts=await reportShifts(scope,date);
  const ids=shifts.map(s=>s.id);
  const saved=ids.length?await scope.db.select().from(shiftFinancialReconciliations)
    .where(and(eq(shiftFinancialReconciliations.outletId,scope.outlet.id),inArray(shiftFinancialReconciliations.operationalShiftId,ids))):[];
  const deferred=await deferredFinanceStates(scope.db,ids).catch(()=>null);
  const rows=shifts.map(shift=>{
    const r=saved.find(x=>x.operationalShiftId===shift.id);
    return {shiftId:shift.id,name:shift.name||'Name unavailable',shiftStatus:shift.status,
      financialStatus:financialShiftStatus(shift.status,deferred===null?null:!!r,deferred?.get(shift.id)),
      recordStatus:r?'SAVED':'NOT_RECORDED',
      fuelRevenuePaise:r?.fuelSalesRevenuePaise??null,cngRevenuePaise:r?.cngSalesRevenuePaise??null,lubeRevenuePaise:r?.lubeSalesRevenuePaise??null,
      salesPaise:r?.authoritativeSalesRevenuePaise??null,cashPaise:r?.cashCollectionPaise??null,posPaise:r?.posCollectionPaise??null,
      upiPaise:r?.upiCollectionPaise??null,fleetPaise:r?.fleetCardCollectionPaise??null,creditPaise:r?.creditSalesPaise??null,
      bankDropPaise:r?.directBankDropPaise??null,collectionPaise:r?.totalCollectionsPaise??null,variancePaise:r?.salesCollectionVariancePaise??null,
      varianceStatus:r?.varianceStatus??null,varianceReason:r?.varianceReason??null,calculatedAt:r?.calculatedAt??null};
  });
  return c.json({success:true,data:{outletId:scope.outlet.id,businessDate:date,status:financialDayStatus(rows.map(s=>s.financialStatus)),shifts:rows},error:null});
});

/** Compact per-outlet snapshot for state/division report. Use the canonical monthly
 * register and count only recorded liquid-product net sales. Unknown/non-liquid
 * units stay excluded rather than being summed with litres. */
mobileReportRoutes.get('/outlets/:outletId/regional-summary',outletRead,read,generate,async(c:AppContext)=>{
  const month=c.req.query('month')||'';
  if(!isValidMobileDate(month+'-01')||month>today().slice(0,7))return fail(c,400,'Select a valid month.');
  const scope=await scopedOutlet(c);
  if(!scope)return fail(c,403,'Outlet is unavailable or outside your hierarchy.');
  const cutoff=month===today().slice(0,7)?today():undefined;
  const report=await MonthlyOperationsReportService.generateReport(scope.db,scope.outlet.id,month,cutoff?'SELECTED_DATE':'MONTH_END',cutoff);
  // Confirm units from historical shift snapshots, not mutable product master data.
  const end=report.cutoffDate||month+'-31';
  const historicalFilter=and(eq(operationalShifts.outletId,scope.outlet.id),gte(operationalShifts.businessDate,month+'-01'),lte(operationalShifts.businessDate,end));
  const [nozzleUnits,tankUnits,priceUnits]=await Promise.all([
    scope.db.selectDistinct({id:operationalShiftNozzles.productId,unit:operationalShiftNozzles.productUnit}).from(operationalShiftNozzles)
      .innerJoin(operationalShifts,eq(operationalShiftNozzles.operationalShiftId,operationalShifts.id))
      .where(and(historicalFilter,eq(operationalShiftNozzles.outletId,scope.outlet.id))),
    scope.db.selectDistinct({id:operationalShiftTanks.productId,unit:operationalShiftTanks.productUnit}).from(operationalShiftTanks)
      .innerJoin(operationalShifts,eq(operationalShiftTanks.operationalShiftId,operationalShifts.id))
      .where(and(historicalFilter,eq(operationalShiftTanks.outletId,scope.outlet.id))),
    scope.db.selectDistinct({id:operationalShiftProductPrices.productId,unit:operationalShiftProductPrices.unit}).from(operationalShiftProductPrices)
      .innerJoin(operationalShifts,eq(operationalShiftProductPrices.operationalShiftId,operationalShifts.id))
      .where(and(historicalFilter,eq(operationalShiftProductPrices.outletId,scope.outlet.id))),
  ]);
  const unitByProduct=new Map<string,Set<string>>();
  for(const r of [...nozzleUnits,...tankUnits,...priceUnits]){
    if(!unitByProduct.has(r.id))unitByProduct.set(r.id,new Set());
    if(r.unit)unitByProduct.get(r.id)!.add(r.unit);
  }
  const productRows=report.productSections.map(p=>{
    const units=unitByProduct.get(p.productId),unit=units?.size===1?[...units][0]:null;
    let sum:number|null=0,recordedDays=0;
    for(const r of p.rows){
      if(unit!=='LITRE'||!isDsrMetricRecorded(r,'net')||typeof r.netSalesL!=='number'||!Number.isFinite(r.netSalesL))continue;
      const n=Math.round(r.netSalesL*1000);
      if(!Number.isSafeInteger(n))continue;
      recordedDays++;
      sum=sum!==null&&Number.isSafeInteger(sum+n)?sum+n:null;
    }
    return {productId:p.productId,productCode:p.productCode,unit,recordedNetMilliunits:recordedDays?sum:null,recordedDays,totalDays:p.rows.length,
      completeDays:p.rows.filter(r=>r.status==='COMPLETE').length,partialDays:p.rows.filter(r=>r.status==='PARTIAL').length,
      noEntryDays:p.rows.filter(r=>r.status==='NO_ENTRY').length};
  });
  return c.json({success:true,data:{outletId:scope.outlet.id,month,cutoffDate:report.cutoffDate,latestDataDate:report.latestDataDate,
    closedShifts:report.fuelSummary.totalShiftsCount,dgLogs:report.dgSummary.totalLogs,products:productRows},error:null});
});

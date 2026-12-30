import { shiftRecordDisplayName } from '../../shared/shiftReadingMode';
import { cngWorkstreamStatusByShift, includeCngClosure } from './cngWorkstreamService';
import { checkedMoneyAdd } from '../../shared/financialUtils';
import { historicalReceiptStates,historicalOverallClosure } from './historicalReceiptAccess';
import { deferredReceiptsAvailable, deferredReceiptStates, overallDeferredClosure } from './deferredReceiptAccess';
import { eq, and, inArray, asc, sql } from 'drizzle-orm';
import { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '../../db/schema';
import {
  operationalShifts,
  operationalShiftNozzles,
  operationalShiftTanks,
  operationalShiftProductPrices,
  nozzleMeterReadings,
  nozzleUnavailabilityRecords,
  tankStockReadings,
  tankCalibrationPoints,
  fuelReceipts,
  fuelReceiptTankLines,
  shiftStockReconciliations,
  shiftFinancialReconciliations,
  retailOutlets,
} from '../../db/schema';
import {
  DailyFuelSummary,
  DailyOperationsBootstrapResponse,
  DailyOperationsStatus,
  DailyDispenserSummary,
  DailyProductSummary,
  DailyShiftSummaryItem,
  DailyTankReadingDetail,
  DailyNozzleReadingDetail,
  DayEntryStatus,
  DailyOperationsTankEntryRow,
  DailyOperationsNozzleEntryRow,
  DailyOperationsShiftWorkspace,
} from '../../shared/types';
import { formatMilliunits, parseMilliunits } from '../../shared/precision';
import { PumpRepository } from '../repositories/pumpRepository';
import { deferredFinanceAvailable, deferredFinanceStates } from './deferredShiftFinance';
import { INDEPENDENT_RECEIPT_CUTOVER } from '../../shared/independentFuelReceipt';
import {calculateReviewedDayStock,type ReviewedDayAllocation} from './reviewedDailyStock';
import { financialDayStatus, financialShiftStatus, operationalDsrStatus, independentShiftClosure } from '../../shared/dsrWorkflowStatus';

// Request-local only: share identical reads across a bootstrap and its daily summary.
// Never cache stock, permissions, or calibration across requests.
function memoizeRead<T>(load:(id:string)=>Promise<T>):(id:string)=>Promise<T>{
  const pending=new Map<string,Promise<T>>();
  return (id:string)=>{
    const existing=pending.get(id);
    if(existing)return existing;
    const promise=load(id);
    pending.set(id,promise);
    return promise;
  };
}

type DailySummaryAvailability = {
  independentTable: Promise<boolean>;
  deferredReceipts: Promise<boolean>;
  deferredFinance: Promise<boolean>;
};
function dailySummaryAvailability(db: DrizzleD1Database<typeof schema>): DailySummaryAvailability {
  return {
    independentTable: db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'`).then(rows=>rows.length===1),
    deferredReceipts: deferredReceiptsAvailable(db).catch(()=>false),
    deferredFinance: deferredFinanceAvailable(db).catch(()=>false),
  };
}

type IncomingEvidence=NonNullable<DailyFuelSummary['independentIncoming']>&{allocations?:ReviewedDayAllocation[];unresolved?:boolean;related?:boolean;dateCorrections?:string[]};
async function independentIncomingForDate(db:DrizzleD1Database<typeof schema>,outletId:string,businessDate:string,tableAvailable:Promise<boolean>):Promise<IncomingEvidence|undefined>{
  try{
    if(!(await tableAvailable))return undefined;
    const [rows,blocked,related,corrections]=await Promise.all([db.all<{id:string;tankId:string;productId:string;productName:string;qty:string;basis:string|null;revision:number}>(sql`
      SELECT i.id,i.revision,json_extract(l.value,'$.tankId') AS tankId,json_extract(t.value,'$.productId') AS productId,json_extract(t.value,'$.productName') AS productName,json_extract(a.value,'$.qty') AS qty,json_extract(l.value,'$.quantityBasis') AS basis
      FROM independent_fuel_receipts i,json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a LEFT JOIN json_each(i.tanks_json) t ON json_extract(t.value,'$.id')=json_extract(l.value,'$.tankId')
      WHERE i.outlet_id=${outletId} AND i.status='REVIEWED' AND json_extract(a.value,'$.date')=${businessDate}
      AND NOT EXISTS(SELECT 1 FROM fuel_receipts r WHERE r.outlet_id=i.outlet_id AND r.status='COMPLETED' AND (i.id='ifr-legacy-'||r.id OR lower(trim(r.invoice_number))=lower(trim(i.invoice_number))))`),
      db.all<{count:number}>(sql`SELECT COUNT(*) AS count FROM independent_fuel_receipts i WHERE i.outlet_id=${outletId} AND ((i.status='DRAFT' AND (i.arrival_date=${businessDate} OR ${businessDate} BETWEEN i.arrival_date AND substr(json_extract(i.payload_json,'$.endAt'),1,10) OR EXISTS(SELECT 1 FROM json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=${businessDate}))) OR (i.status='REVIEWED' AND EXISTS(SELECT 1 FROM json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=${businessDate}) AND EXISTS(SELECT 1 FROM fuel_receipts r WHERE r.outlet_id=i.outlet_id AND r.status!='CANCELLED' AND (i.id='ifr-legacy-'||r.id OR lower(trim(r.invoice_number))=lower(trim(i.invoice_number))))))`),
      db.all<{count:number}>(sql`SELECT COUNT(*) AS count FROM independent_fuel_receipts i WHERE i.outlet_id=${outletId} AND (i.arrival_date=${businessDate} OR ${businessDate} BETWEEN i.arrival_date AND substr(json_extract(i.payload_json,'$.endAt'),1,10) OR EXISTS(SELECT 1 FROM json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a WHERE json_extract(a.value,'$.date')=${businessDate}))`),
      db.all<{id:string;draft:number}>(sql`SELECT a.id,CASE WHEN i.status='DRAFT' THEN 1 ELSE 0 END AS draft FROM audit_logs a
        LEFT JOIN independent_fuel_receipts i ON i.id=json_extract(a.new_value_json,'$.receiptId') AND i.outlet_id=${outletId}
        WHERE a.entity_type='DAILY_STOCK' AND a.entity_id=${outletId+':'+businessDate} AND a.action='DAILY_RECEIPT_DATE_CHANGED' ORDER BY a.id`)]);
    const by=new Map<string,{productId:string;productName:string;quantityMilliunits:number;invoiceBasisMilliunits:number}>();
    const seenAllocations=new Set<string>();
    for(const row of rows){const key=JSON.stringify([row.id,row.tankId]);if(seenAllocations.has(key)||!row.tankId||(row.basis!==null&&row.basis!=='INVOICE'&&row.basis!=='MEASURED'))throw Error('Invalid or duplicate allocation');seenAllocations.add(key);const qty=parseMilliunits(row.qty);if(!row.productId||!Number.isSafeInteger(qty)||qty<=0)throw Error('Invalid receipt quantity');const total=(by.get(row.productId)?.quantityMilliunits||0)+qty;if(!Number.isSafeInteger(total))throw Error('Quantity overflow');by.set(row.productId,{productId:row.productId,productName:row.productName,quantityMilliunits:total,invoiceBasisMilliunits:(by.get(row.productId)?.invoiceBasisMilliunits||0)+(row.basis==='INVOICE'?qty:0)});}
    return {status:'AVAILABLE',byProduct:[...by.values()].sort((a,b)=>a.productId.localeCompare(b.productId)),reviewedReceiptCount:new Set(rows.map(r=>r.id)).size,allocations:rows.map(r=>({id:r.id,tankId:r.tankId,productId:r.productId,quantityMilliunits:parseMilliunits(r.qty),invoiceBasis:r.basis==='INVOICE',revision:r.revision})),unresolved:Number(blocked[0]?.count||0)>0||corrections.some(r=>r.draft===1),related:Number(related[0]?.count||0)>0,dateCorrections:corrections.map(r=>r.id)};
  }catch{return {status:'UNAVAILABLE',byProduct:[],reviewedReceiptCount:0};}
}

// Read only the shift IDs selected by the authorized outlet/date query.
async function loadDailyCoreReads(db:DrizzleD1Database<typeof schema>,shiftIds:string[],batchCoreReads=true) {
    const coreReads = [
      db
        .select()
        .from(operationalShiftProductPrices)
        .where(inArray(operationalShiftProductPrices.operationalShiftId, shiftIds)),
      db
        .select()
        .from(operationalShiftNozzles)
        .where(inArray(operationalShiftNozzles.operationalShiftId, shiftIds)),
      db
        .select()
        .from(nozzleMeterReadings)
        .where(inArray(nozzleMeterReadings.operationalShiftId, shiftIds)),
      db
        .select()
        .from(nozzleUnavailabilityRecords)
        .where(inArray(nozzleUnavailabilityRecords.operationalShiftId, shiftIds)),
      db
        .select()
        .from(operationalShiftTanks)
        .where(inArray(operationalShiftTanks.operationalShiftId, shiftIds)),
      db
        .select()
        .from(tankStockReadings)
        .where(inArray(tankStockReadings.operationalShiftId, shiftIds)),
      db
        .select()
        .from(shiftStockReconciliations)
        .where(inArray(shiftStockReconciliations.operationalShiftId, shiftIds)),
      db
        .select()
        .from(fuelReceipts)
        .where(inArray(fuelReceipts.operationalShiftId, shiftIds)),
      db
        .select({
          line: fuelReceiptTankLines,
          receipt: fuelReceipts,
        })
        .from(fuelReceiptTankLines)
        .innerJoin(fuelReceipts, eq(fuelReceiptTankLines.fuelReceiptId, fuelReceipts.id))
        .where(inArray(fuelReceipts.operationalShiftId, shiftIds)),
    ] as const;
    const [
      productPrices, nozzleSnapshots, nozzleReadings, nozzleUnavailabilities, tankSnapshots,
      tankReadingsList, stockReconciliations, receiptsList, receiptLinesList,
    ] = batchCoreReads ? await db.batch([...coreReads]) : await Promise.all(coreReads);
  return {productPrices,nozzleSnapshots,nozzleReadings,nozzleUnavailabilities,tankSnapshots,
    tankReadingsList,stockReconciliations,receiptsList,receiptLinesList};
}
type DailyCoreReads=Awaited<ReturnType<typeof loadDailyCoreReads>>;
function dailyCoreForShifts(core:DailyCoreReads,shiftIds:string[]):DailyCoreReads {
  const ids=new Set(shiftIds);
  const match=(row:{operationalShiftId:string})=>ids.has(row.operationalShiftId);
  return {
    productPrices:core.productPrices.filter(match),nozzleSnapshots:core.nozzleSnapshots.filter(match),
    nozzleReadings:core.nozzleReadings.filter(match),nozzleUnavailabilities:core.nozzleUnavailabilities.filter(match),
    tankSnapshots:core.tankSnapshots.filter(match),tankReadingsList:core.tankReadingsList.filter(match),
    stockReconciliations:core.stockReconciliations.filter(match),receiptsList:core.receiptsList.filter(match),
    receiptLinesList:core.receiptLinesList.filter(row=>match(row.receipt)),
  };
}

async function loadDailyShiftRows(db:DrizzleD1Database<typeof schema>,outletId:string,dates:readonly string[]) {
  const rows=await db.selectDistinct({
    shift:operationalShifts,globalName:schema.globalShiftTemplates.name,localName:schema.shiftTemplates.name,fullDayRecordSource:schema.outlet24hShiftRecords.source,
  }).from(operationalShifts)
    .leftJoin(schema.globalShiftTemplates,eq(operationalShifts.shiftTemplateId,schema.globalShiftTemplates.id))
    .leftJoin(schema.shiftTemplates,eq(operationalShifts.shiftTemplateId,schema.shiftTemplates.id))
    .leftJoin(schema.outlet24hShiftRecords,eq(operationalShifts.id,schema.outlet24hShiftRecords.shiftId))
    .where(and(eq(operationalShifts.outletId,outletId),inArray(operationalShifts.businessDate,[...dates])))
    .orderBy(asc(operationalShifts.startedAt),asc(operationalShifts.id));
  return rows.map(row=>({...row.shift,shiftTemplateName:shiftRecordDisplayName(row.globalName||row.localName||undefined,row.fullDayRecordSource)}));
}
type DailyShiftRows=Awaited<ReturnType<typeof loadDailyShiftRows>>;
async function loadDailyEvidence(db:DrizzleD1Database<typeof schema>,outletId:string,shiftIds:string[]) {
  // The nullable results preserve the existing explicit unknown/review semantics.
  const [financialEvidence,receiptStates,historicalStates,deferredStates]=await Promise.all([
    db.select({shiftId:shiftFinancialReconciliations.operationalShiftId})
      .from(shiftFinancialReconciliations)
      .where(and(eq(shiftFinancialReconciliations.outletId,outletId),inArray(shiftFinancialReconciliations.operationalShiftId,shiftIds)))
      .then(rows=>new Set(rows.map(row=>row.shiftId)),()=>null),
    deferredReceiptStates(db,shiftIds).catch(()=>null),
    historicalReceiptStates(db,shiftIds).catch(()=>null),
    deferredFinanceStates(db,shiftIds).catch(()=>null),
  ]);
  return {financialEvidence,receiptStates,historicalStates,deferredStates};
}
type DailyEvidence=Awaited<ReturnType<typeof loadDailyEvidence>>;
// A DSR needs only the calibration point count, not thousands of point rows.
// Use the indexed, read-only fast path for chart-backed tanks. The existing
// repository path remains the authority for missing charts or legacy unlinked
// points (including its original migration/reset protections).
async function loadDsrCalibrationCounts(
  db:DrizzleD1Database<typeof schema>,tankIds:string[],
  fallback:(tankId:string)=>ReturnType<PumpRepository['listCalibrationPoints']>,
):Promise<Map<string,number>> {
  const counts=new Map<string,number>();
  for(let i=0;i<tankIds.length;i+=80) {
    const ids=tankIds.slice(i,i+80);
    const rows=await db.all<{tankId:string;hasLegacy:number;hasChart:number;pointCount:number}>(sql`
      SELECT t.id AS tankId,
        EXISTS(SELECT 1 FROM tank_calibration_points p WHERE p.tank_id=t.id AND p.chart_id IS NULL) AS hasLegacy,
        EXISTS(SELECT 1 FROM tank_calibration_charts c WHERE c.tank_id=t.id) AS hasChart,
        (SELECT COUNT(*) FROM tank_calibration_points p
           JOIN tank_calibration_charts c ON c.id=p.chart_id
           WHERE p.tank_id=t.id AND c.tank_id=t.id AND c.status='ACTIVE') AS pointCount
      FROM tanks t WHERE t.id IN (${sql.join(ids.map(id=>sql`${id}`),sql`,`)})`);
    for(const row of rows)if(!row.hasLegacy&&row.hasChart)counts.set(row.tankId,Number(row.pointCount));
    // Legacy/unlinked/missing chart semantics must not be guessed.
    const remaining=ids.filter(id=>!counts.has(id));
    for(const [id,count] of await Promise.all(remaining.map(async id=>[id,(await fallback(id)).length] as const)))counts.set(id,count);
  }
  return counts;
}
type RangeReadSet = {
  shifts:DailyShiftRows;
  core:DailyCoreReads;
  evidence:DailyEvidence;
  calibrationCounts:Map<string,number>;
  incoming:Map<string,Promise<IncomingEvidence|undefined>>;
  cng:Awaited<ReturnType<typeof cngWorkstreamStatusByShift>>;
};

export interface ProductDailyComputationInput {
  businessDate: string;
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  dayShifts: Array<{
    id: string;
    businessDate: string;
    startedAt: string;
    status: string;
    shiftNumber?: number | null;
  }>;
  productPrices: Array<{
    operationalShiftId: string;
    productId: string;
    pricePaisePerUnit: number;
  }>;
  nozzleSnapshots: Array<{
    operationalShiftId: string;
    nozzleId: string;
    dispenserId: string;
    dispenserNumber: number;
    dispenserName: string;
    nozzleNumber: number;
    productId: string;
    productCode: string;
    productName: string;
    tankId: string;
    tankNumber: number;
  }>;
  nozzleReadings: Array<{
    operationalShiftId: string;
    nozzleId: string;
    openingTotalizerMilliunits: number;
    closingTotalizerMilliunits: number;
    testingQuantityMilliunits: number;
    grossSalesQuantityMilliunits: number;
    netSalesQuantityMilliunits: number;
  }>;
  nozzleUnavailabilities?: Array<{
    operationalShiftId: string;
    nozzleId: string;
    reason: string;
  }>;
  tankSnapshots: Array<{
    operationalShiftId: string;
    tankId: string;
    tankNumber: number;
    tankName: string;
    productId: string;
    productCode: string;
    productName: string;
  }>;
  tankReadingsList: Array<{
    operationalShiftId: string;
    tankId: string;
    productId: string;
    readingType: string;
    productDipMmMilliunits: number;
    waterDipMmMilliunits: number;
    netProductVolumeMilliunits: number;
  }>;
  stockReconciliations: Array<{
    operationalShiftId: string;
    tankId: string;
    productId: string;
    openingStockMilliunits: number;
    receiptQuantityMilliunits: number;
    salesQuantityMilliunits: number;
    theoreticalClosingStockMilliunits: number;
    physicalClosingStockMilliunits: number;
    varianceMilliunits: number;
  }>;
  completedReceiptLines?: Array<{
    operationalShiftId: string;
    tankId: string;
    productId: string;
    invoiceQuantityMilliunits: number;
    measuredReceivedQuantityMilliunits: number | null;
  }>;
  allowLiveTankFallback?: boolean;
}

export class FuelDailyOperationsService {
  /**
   * Shared authoritative daily product calculation used by both:
   * - Daily Fuel Summary / DSR (`GET /api/v1/outlets/:outletId/fuel/daily-summary`)
   * - Monthly Operations Report (`GET /api/v1/outlets/:outletId/reports/monthly-operations`)
   */
  static computeProductDailySummary(input: ProductDailyComputationInput): DailyProductSummary {
    const {
      productId,
      productCode,
      productName,
      unit,
      dayShifts,
      productPrices,
      nozzleSnapshots,
      nozzleReadings,
      nozzleUnavailabilities = [],
      tankSnapshots,
      tankReadingsList,
      stockReconciliations,
      completedReceiptLines = [],
      allowLiveTankFallback = false,
    } = input;

    const applicableProductShifts = dayShifts.filter((shift) => {
      const shiftId = shift.id;
      return (
        productPrices.some((p) => p.operationalShiftId === shiftId && p.productId === productId) ||
        nozzleSnapshots.some((n) => n.operationalShiftId === shiftId && n.productId === productId) ||
        tankSnapshots.some((t) => t.operationalShiftId === shiftId && t.productId === productId) ||
        stockReconciliations.some((r) => r.operationalShiftId === shiftId && r.productId === productId) ||
        tankReadingsList.some((tr) => tr.operationalShiftId === shiftId && tr.productId === productId)
      );
    });

    const earliestApplicableShift =
      applicableProductShifts.length > 0 ? applicableProductShifts[0] : null;
    const latestApplicableShift =
      applicableProductShifts.length > 0
        ? applicableProductShifts[applicableProductShifts.length - 1]
        : null;

    const earliestShiftId = earliestApplicableShift?.id ?? null;
    const latestShiftId = latestApplicableShift?.id ?? null;

    let grossSalesQuantityMilliunits = 0;
    let netSalesQuantityMilliunits = 0;
    let testingQuantityMilliunits = 0;

    for (const shift of applicableProductShifts) {
      const nozzles = nozzleSnapshots.filter(
        (n) => n.operationalShiftId === shift.id && n.productId === productId
      );
      for (const nozzle of nozzles) {
        const reading = nozzleReadings.find(
          (r) => r.operationalShiftId === shift.id && r.nozzleId === nozzle.nozzleId
        );
        if (reading) {
          grossSalesQuantityMilliunits += reading.grossSalesQuantityMilliunits || 0;
          netSalesQuantityMilliunits += reading.netSalesQuantityMilliunits || 0;
          testingQuantityMilliunits += reading.testingQuantityMilliunits || 0;
        }
      }
    }

    const reconciliations = stockReconciliations.filter(
      (r) =>
        applicableProductShifts.some((s) => s.id === r.operationalShiftId) &&
        r.productId === productId
    );

    const openingRecon = reconciliations.filter(
      (r) => earliestShiftId !== null && r.operationalShiftId === earliestShiftId
    );
    const closingRecon = reconciliations.filter(
      (r) => latestShiftId !== null && r.operationalShiftId === latestShiftId
    );

    // Opening stock from earliest applicable shift
    let opening = 0;
    let hasOpening = false;
    if (openingRecon.length > 0) {
      opening = openingRecon.reduce((sum, r) => sum + r.openingStockMilliunits, 0);
      hasOpening = true;
    } else if (allowLiveTankFallback && earliestShiftId !== null) {
      const earliestTanks = tankSnapshots.filter(
        (t) => t.operationalShiftId === earliestShiftId && t.productId === productId
      );
      const openingReadings = tankReadingsList.filter(
        (r) =>
          r.operationalShiftId === earliestShiftId &&
          r.productId === productId &&
          r.readingType === 'OPENING'
      );
      if (
        openingReadings.length > 0 &&
        (earliestTanks.length === 0 ||
          earliestTanks.every((t) => openingReadings.some((r) => r.tankId === t.tankId)))
      ) {
        opening = openingReadings.reduce(
          (sum, r) => sum + (r.netProductVolumeMilliunits || 0),
          0
        );
        hasOpening = true;
      }
    }

    // Receipts summed across all applicable shifts on this day (never double-counted)
    let receipts = 0;
    for (const shift of applicableProductShifts) {
      const shiftRecons = reconciliations.filter((r) => r.operationalShiftId === shift.id);
      if (shiftRecons.length > 0) {
        receipts += shiftRecons.reduce((sum, r) => sum + r.receiptQuantityMilliunits, 0);
      } else if (allowLiveTankFallback) {
        const shiftLines = completedReceiptLines.filter(
          (l) => l.operationalShiftId === shift.id && l.productId === productId
        );
        receipts += shiftLines.reduce(
          (sum, l) =>
            sum + (l.measuredReceivedQuantityMilliunits ?? l.invoiceQuantityMilliunits ?? 0),
          0
        );
      }
    }

    // Closing stock from latest applicable shift
    let closing = 0;
    let theoreticalClosing = 0;
    let variance = 0;
    let hasClosing = false;

    if (closingRecon.length > 0) {
      closing = closingRecon.reduce((sum, r) => sum + r.physicalClosingStockMilliunits, 0);
      if (applicableProductShifts.length > 1 && netSalesQuantityMilliunits > 0 && hasOpening) {
        theoreticalClosing = opening + receipts - netSalesQuantityMilliunits;
        variance = closing - theoreticalClosing;
      } else {
        theoreticalClosing = closingRecon.reduce(
          (sum, r) => sum + r.theoreticalClosingStockMilliunits,
          0
        );
        variance = closingRecon.reduce((sum, r) => sum + r.varianceMilliunits, 0);
      }
      hasClosing = true;
    } else if (allowLiveTankFallback && latestShiftId !== null) {
      const latestTanks = tankSnapshots.filter(
        (t) => t.operationalShiftId === latestShiftId && t.productId === productId
      );
      const closingReadings = tankReadingsList.filter(
        (r) =>
          r.operationalShiftId === latestShiftId &&
          r.productId === productId &&
          r.readingType === 'CLOSING'
      );
      if (
        closingReadings.length > 0 &&
        (latestTanks.length === 0 ||
          latestTanks.every((t) => closingReadings.some((r) => r.tankId === t.tankId)))
      ) {
        closing = closingReadings.reduce(
          (sum, r) => sum + (r.netProductVolumeMilliunits || 0),
          0
        );
        hasClosing = true;
        if (hasOpening) {
          theoreticalClosing = opening + receipts - netSalesQuantityMilliunits;
          variance = closing - theoreticalClosing;
        }
      } else if (hasOpening) {
        theoreticalClosing = opening + receipts - netSalesQuantityMilliunits;
      }
    }

    const availableStockMilliunits = opening + receipts;

    const prices = productPrices.filter(
      (p) =>
        applicableProductShifts.some((s) => s.id === p.operationalShiftId) &&
        p.productId === productId
    );
    const uniquePrices = Array.from(new Set(prices.map((p) => p.pricePaisePerUnit)));

    const missingFields: string[] = [];
    if (applicableProductShifts.length > 0) {
      if (uniquePrices.length === 0) {
        missingFields.push('No RSP snapshot');
      }
      if (!hasOpening) {
        missingFields.push('No opening tank reading');
      }
      if (!hasClosing) {
        missingFields.push('No closing tank reading');
      }
      for (const shift of applicableProductShifts) {
        const expectedNozzles = nozzleSnapshots.filter(
          (n) => n.operationalShiftId === shift.id && n.productId === productId
        );
        for (const nozzle of expectedNozzles) {
          const reading = nozzleReadings.find(
            (r) => r.operationalShiftId === shift.id && r.nozzleId === nozzle.nozzleId
          );
          const unavail = nozzleUnavailabilities.find(
            (u) => u.operationalShiftId === shift.id && u.nozzleId === nozzle.nozzleId
          );
          if (!reading && !unavail) {
            const msg = `DU ${nozzle.dispenserNumber} / Nozzle ${nozzle.nozzleNumber} missing meter reading`;
            if (!missingFields.includes(msg)) {
              missingFields.push(msg);
            }
          }
        }
      }
    }

    const dayTankReadings: DailyTankReadingDetail[] = [];
    for (const shift of applicableProductShifts) {
      const shiftReadings = tankReadingsList.filter(
        (r) =>
          r.operationalShiftId === shift.id &&
          r.productId === productId &&
          (r.readingType === 'OPENING' || r.readingType === 'CLOSING')
      );

      shiftReadings.sort((a, b) => {
        const tankA =
          tankSnapshots.find((t) => t.operationalShiftId === shift.id && t.tankId === a.tankId)
            ?.tankNumber ?? 0;
        const tankB =
          tankSnapshots.find((t) => t.operationalShiftId === shift.id && t.tankId === b.tankId)
            ?.tankNumber ?? 0;
        if (tankA !== tankB) return tankA - tankB;
        if (a.readingType !== b.readingType) {
          return a.readingType === 'OPENING' ? -1 : 1;
        }
        return 0;
      });

      for (const r of shiftReadings) {
        const tankSnap = tankSnapshots.find(
          (t) => t.operationalShiftId === shift.id && t.tankId === r.tankId
        );
        dayTankReadings.push({
          tankId: r.tankId,
          tankNumber: String(tankSnap ? tankSnap.tankNumber : 0),
          readingType: r.readingType as 'OPENING' | 'CLOSING',
          productDipMmMilliunits: r.productDipMmMilliunits ?? 0,
          waterDipMmMilliunits: r.waterDipMmMilliunits ?? 0,
          netProductVolumeMilliunits: r.netProductVolumeMilliunits ?? 0,
        });
      }
    }

    const dayNozzleReadings: DailyNozzleReadingDetail[] = [];
    for (const shift of applicableProductShifts) {
      const shiftNozzles = nozzleSnapshots.filter(
        (n) => n.operationalShiftId === shift.id && n.productId === productId
      );

      shiftNozzles.sort((a, b) => {
        const dispA = Number(a.dispenserNumber) || 0;
        const dispB = Number(b.dispenserNumber) || 0;
        if (dispA !== dispB) return dispA - dispB;
        const nozzA = Number(a.nozzleNumber) || 0;
        const nozzB = Number(b.nozzleNumber) || 0;
        return nozzA - nozzB;
      });

      for (const nozzle of shiftNozzles) {
        const reading = nozzleReadings.find(
          (r) => r.operationalShiftId === shift.id && r.nozzleId === nozzle.nozzleId
        );
        dayNozzleReadings.push({
          operationalShiftId: shift.id,
          nozzleId: nozzle.nozzleId,
          dispenserId: nozzle.dispenserId,
          dispenserNumber: String(nozzle.dispenserNumber),
          nozzleNumber: String(nozzle.nozzleNumber),
          openingTotalizerMilliunits: reading ? reading.openingTotalizerMilliunits : null,
          closingTotalizerMilliunits: reading ? reading.closingTotalizerMilliunits : null,
          testingQuantityMilliunits: reading?.testingQuantityMilliunits ?? 0,
          grossSalesQuantityMilliunits: reading?.grossSalesQuantityMilliunits ?? 0,
          netSalesQuantityMilliunits: reading?.netSalesQuantityMilliunits ?? 0,
        });
      }
    }

    const status: DayEntryStatus =
      applicableProductShifts.length === 0
        ? 'NO_ENTRY'
        : missingFields.length > 0
          ? 'PARTIAL'
          : 'COMPLETE';

    return {
      productId,
      productCode,
      productName,
      unit,
      status,
      missingFields,
      shiftsCount: applicableProductShifts.length,
      rspPaise: uniquePrices,
      changedWithinDay: uniquePrices.length > 1,
      openingStockMilliunits: opening,
      closingStockMilliunits: closing,
      receiptsMilliunits: receipts,
      availableStockMilliunits,
      meterSalesMilliunits: netSalesQuantityMilliunits,
      grossSalesMilliunits: grossSalesQuantityMilliunits,
      testingMilliunits: testingQuantityMilliunits,
      netSalesMilliunits: netSalesQuantityMilliunits,
      theoreticalClosingMilliunits: theoreticalClosing,
      physicalClosingMilliunits: closing,
      varianceMilliunits: variance,
      openingStockL: opening / 1000,
      closingStockL: closing / 1000,
      receiptsL: receipts / 1000,
      availableStockL: availableStockMilliunits / 1000,
      meterSalesL: netSalesQuantityMilliunits / 1000,
      grossSalesL: grossSalesQuantityMilliunits / 1000,
      testingL: testingQuantityMilliunits / 1000,
      netSalesL: netSalesQuantityMilliunits / 1000,
      theoreticalClosingL: theoreticalClosing / 1000,
      physicalClosingL: closing / 1000,
      varianceL: variance / 1000,
      tankReadings: dayTankReadings,
      nozzleReadings: dayNozzleReadings,
    };
  }

  /**
   * Computes the authoritative DailyFuelSummary for a given outletId and businessDate.
   */
  static async getDailySummary(
    db: DrizzleD1Database<typeof schema>,
    outletId: string,
    businessDate: string,
    sharedCalibrationPoints?: (tankId:string)=>ReturnType<PumpRepository['listCalibrationPoints']>,
    sharedOutlet?: typeof retailOutlets.$inferSelect,
    sharedAvailability?: DailySummaryAvailability,
    batchCoreReads = false,
    rangeReads?: RangeReadSet
  ): Promise<DailyFuelSummary> {
    const outlet = sharedOutlet ?? (await db
      .select()
      .from(retailOutlets)
      .where(eq(retailOutlets.id, outletId)))[0];
    if (!outlet) {
      throw new Error('Outlet not found');
    }

    let dailyStockReconciliation:DailyFuelSummary['dailyStockReconciliation'];
    const separateStockReviewWarnings:string[]=[];
    const availability=sharedAvailability ?? dailySummaryAvailability(db);
    const independentTableAvailable=availability.independentTable;
    const [independentIncoming, independentReceiptWorkflow, deferredReceiptClosureAvailable, deferredShiftClosureAvailable, shiftsRaw] = await Promise.all([
      rangeReads?.incoming.get(businessDate) ?? independentIncomingForDate(db,outletId,businessDate,independentTableAvailable),
      businessDate>=INDEPENDENT_RECEIPT_CUTOVER
        ? independentTableAvailable
        : Promise.resolve(false),
      availability.deferredReceipts,
      availability.deferredFinance,
      rangeReads ? Promise.resolve(rangeReads.shifts.filter(shift=>shift.businessDate===businessDate)) : loadDailyShiftRows(db,outletId,[businessDate]),
    ]);

    const shifts = [...shiftsRaw].sort((a, b) => {
      const tA = new Date(a.startedAt).getTime();
      const tB = new Date(b.startedAt).getTime();
      if (tA !== tB) return tA - tB;
      return a.id.localeCompare(b.id);
    });

    if (shifts.length === 0) {
      return {
        outletId,
        outletName: outlet.name,
        businessDate,
        independentIncoming,
      independentReceiptWorkflow,
      separateStockReviewWarnings,
        status: 'NOT_STARTED',
        deferredShiftClosureAvailable,
        deferredReceiptClosureAvailable,
        operationalDsrStatus: 'NOT_STARTED',
        financialReconciliationStatus: 'NOT_STARTED',
        dayEntryStatus: 'NO_ENTRY',
        shiftsCount: 0,
        shifts: [],
        tankReadings: [],
        nozzleReadings: [],
        completion: {
          expectedTanks: 0,
          openingTankReadings: 0,
          closingTankReadings: 0,
          expectedNozzles: 0,
          nozzleMeterReadings: 0,
          unavailableNozzles: 0,
          totalReceipts: 0,
          completedReceipts: 0,
          pendingReceipts: 0,
          reconciliationComplete: false,
          uncalibratedTanksCount: 0,
        },
        byDispenser: [],
        byProduct: [],
        totals: {
          openingStockMilliunits: 0,
          receiptsMilliunits: 0,
          availableStockMilliunits: 0,
          grossSalesMilliunits: 0,
          testingMilliunits: 0,
          netSalesMilliunits: 0,
          theoreticalClosingMilliunits: 0,
          physicalClosingMilliunits: 0,
          varianceMilliunits: 0,
          openingStockL: 0,
          receiptsL: 0,
          availableStockL: 0,
          grossSalesL: 0,
          testingL: 0,
          netSalesL: 0,
          theoreticalClosingL: 0,
          physicalClosingL: 0,
          varianceL: 0,
        },
        missingFields: [],
      };
    }

    const shiftIds = shifts.map((s) => s.id);
    const shiftIdSet=new Set(shiftIds);
    const [cngByShift,core,{financialEvidence,receiptStates,historicalStates,deferredStates}]=await Promise.all([
      rangeReads ? Promise.resolve(new Map([...rangeReads.cng].filter(([id])=>shiftIdSet.has(id)))) : cngWorkstreamStatusByShift(db,shiftIds),
      rangeReads ? Promise.resolve(dailyCoreForShifts(rangeReads.core,shiftIds)) : loadDailyCoreReads(db,shiftIds,batchCoreReads),
      rangeReads ? Promise.resolve(rangeReads.evidence) : loadDailyEvidence(db,outletId,shiftIds),
    ]);
    const finishedCng=[...cngByShift.values()].filter(x=>x.status==='COMPLETED');
    const cng= cngByShift.size ? {status:(finishedCng.length===cngByShift.size?'COMPLETED':'PENDING') as 'COMPLETED'|'PENDING',expectedShifts:cngByShift.size,completedShifts:finishedCng.length,netSalesKgMilliunits:checkedMoneyAdd(...finishedCng.map(x=>x.netSalesKgMilliunits??0)),revenuePaise:checkedMoneyAdd(...finishedCng.map(x=>x.revenuePaise??0))}:undefined;
    const {productPrices,nozzleSnapshots,nozzleReadings,nozzleUnavailabilities,tankSnapshots,
      tankReadingsList,stockReconciliations,receiptsList,receiptLinesList}=core;
    const repo = new PumpRepository(db);
    const uniqueTankIds = Array.from(new Set(tankSnapshots.map(t=>t.tankId)));
    const loadCalibrationPoints=sharedCalibrationPoints ?? ((tankId:string)=>repo.listCalibrationPoints(tankId));
    const calibrationCountByTankId = rangeReads?.calibrationCounts ?? (sharedCalibrationPoints
      ? new Map<string,number>(await Promise.all(uniqueTankIds.map(async tid=>[tid,(await sharedCalibrationPoints(tid)).length] as const)))
      : await loadDsrCalibrationCounts(db,uniqueTankIds,loadCalibrationPoints));

    const completedReceiptLines = receiptLinesList
      .filter((r) => r.receipt.status === 'COMPLETED')
      .map((r) => ({
        operationalShiftId: r.receipt.operationalShiftId,
        tankId: r.line.tankId,
        productId: r.line.productId,
        invoiceQuantityMilliunits: r.line.invoiceQuantityMilliunits,
        measuredReceivedQuantityMilliunits: r.line.measuredReceivedQuantityMilliunits,
      }));

    // Discover products across prices, nozzle snapshots, tank snapshots, reconciliations, and tank readings
    const discoveredProducts = new Map<
      string,
      { productId: string; productCode: string; productName: string; unit: string }
    >();

    for (const p of productPrices) {
      if (p.productId && !discoveredProducts.has(p.productId)) {
        discoveredProducts.set(p.productId, {
          productId: p.productId,
          productCode: p.productCode || '',
          productName: p.productName || '',
          unit: p.unit || 'LITRE',
        });
      }
    }
    for (const n of nozzleSnapshots) {
      if (n.productId && !discoveredProducts.has(n.productId)) {
        discoveredProducts.set(n.productId, {
          productId: n.productId,
          productCode: n.productCode || '',
          productName: n.productName || '',
          unit: n.productUnit || 'LITRE',
        });
      }
    }
    for (const t of tankSnapshots) {
      if (t.productId && !discoveredProducts.has(t.productId)) {
        discoveredProducts.set(t.productId, {
          productId: t.productId,
          productCode: t.productCode || '',
          productName: t.productName || '',
          unit: t.productUnit || 'LITRE',
        });
      }
    }
    for (const r of stockReconciliations) {
      if (r.productId && !discoveredProducts.has(r.productId)) {
        discoveredProducts.set(r.productId, {
          productId: r.productId,
          productCode: r.productId,
          productName: r.productId,
          unit: 'LITRE',
        });
      }
    }

    const byProduct: DailyProductSummary[] = [];
    for (const prod of discoveredProducts.values()) {
      // CNG KG has independent sales evidence; liquid dip reconciliation is not applicable.
      if(prod.unit==='KG'&&productPrices.some(p=>p.productId===prod.productId&&p.productCategory==='CNG'))continue;
      const prodSummary = this.computeProductDailySummary({
        businessDate,
        productId: prod.productId,
        productCode: prod.productCode,
        productName: prod.productName,
        unit: prod.unit,
        dayShifts: shifts,
        productPrices,
        nozzleSnapshots,
        nozzleReadings,
        nozzleUnavailabilities,
        tankSnapshots,
        tankReadingsList,
        stockReconciliations,
        completedReceiptLines,
        allowLiveTankFallback: true,
      });
      byProduct.push(prodSummary);
    }

    // Sort products deterministically by productCode
    byProduct.sort((a, b) => a.productCode.localeCompare(b.productCode));

    // Dispenser (DU / MPD) aggregation across all shifts of the day
    const dispenserMap = new Map<
      string,
      {
        dispenserId: string;
        dispenserNumber: number;
        dispenserName: string;
        grossSalesMilliunits: number;
        testingMilliunits: number;
        netSalesMilliunits: number;
        byProductMap: Map<
          string,
          {
            productId: string;
            productCode: string;
            productName: string;
            grossSalesMilliunits: number;
            testingMilliunits: number;
            netSalesMilliunits: number;
          }
        >;
        nozzles: DailyDispenserSummary['nozzles'];
      }
    >();

    // Process shifts in chronological order
    for (let sIdx = 0; sIdx < shifts.length; sIdx++) {
      const shift = shifts[sIdx];
      const shiftNumber = (shift as any).shiftNumber ?? sIdx + 1;
      const shiftNozzles = nozzleSnapshots
        .filter((n) => n.operationalShiftId === shift.id)
        .sort((a, b) => {
          if (a.dispenserNumber !== b.dispenserNumber) return a.dispenserNumber - b.dispenserNumber;
          return a.nozzleNumber - b.nozzleNumber;
        });

      for (const snap of shiftNozzles) {
        let disp = dispenserMap.get(snap.dispenserId);
        if (!disp) {
          disp = {
            dispenserId: snap.dispenserId,
            dispenserNumber: snap.dispenserNumber,
            dispenserName: snap.dispenserName,
            grossSalesMilliunits: 0,
            testingMilliunits: 0,
            netSalesMilliunits: 0,
            byProductMap: new Map(),
            nozzles: [],
          };
          dispenserMap.set(snap.dispenserId, disp);
        }

        const reading = nozzleReadings.find(
          (r) => r.operationalShiftId === shift.id && r.nozzleId === snap.nozzleId
        );
        const unavail = nozzleUnavailabilities.find(
          (u) => u.operationalShiftId === shift.id && u.nozzleId === snap.nozzleId
        );

        const grossMilli = reading?.grossSalesQuantityMilliunits ?? 0;
        const testMilli = reading?.testingQuantityMilliunits ?? 0;
        const netMilli = reading?.netSalesQuantityMilliunits ?? 0;

        disp.grossSalesMilliunits += grossMilli;
        disp.testingMilliunits += testMilli;
        disp.netSalesMilliunits += netMilli;

        let prodSub = disp.byProductMap.get(snap.productId);
        if (!prodSub) {
          prodSub = {
            productId: snap.productId,
            productCode: snap.productCode,
            productName: snap.productName,
            grossSalesMilliunits: 0,
            testingMilliunits: 0,
            netSalesMilliunits: 0,
          };
          disp.byProductMap.set(snap.productId, prodSub);
        }
        prodSub.grossSalesMilliunits += grossMilli;
        prodSub.testingMilliunits += testMilli;
        prodSub.netSalesMilliunits += netMilli;

        disp.nozzles.push({
          operationalShiftId: shift.id,
          shiftNumber,
          nozzleId: snap.nozzleId,
          nozzleNumber: snap.nozzleNumber,
          dispenserId: snap.dispenserId,
          dispenserNumber: snap.dispenserNumber,
          dispenserName: snap.dispenserName,
          productId: snap.productId,
          productCode: snap.productCode,
          productName: snap.productName,
          tankId: snap.tankId,
          tankNumber: snap.tankNumber,
          openingTotalizerMilliunits: reading ? reading.openingTotalizerMilliunits : null,
          closingTotalizerMilliunits: reading ? reading.closingTotalizerMilliunits : null,
          testingQuantityMilliunits: testMilli,
          grossSalesMilliunits: grossMilli,
          netSalesMilliunits: netMilli,
          grossSalesL: grossMilli / 1000,
          testingL: testMilli / 1000,
          netSalesL: netMilli / 1000,
          hasReading: Boolean(reading),
          isUnavailable: Boolean(unavail),
          unavailabilityReason: unavail?.reason || null,
        });
      }
    }

    const byDispenser: DailyDispenserSummary[] = Array.from(dispenserMap.values())
      .sort((a, b) => a.dispenserNumber - b.dispenserNumber)
      .map((d) => ({
        dispenserId: d.dispenserId,
        dispenserNumber: d.dispenserNumber,
        dispenserName: d.dispenserName,
        grossSalesMilliunits: d.grossSalesMilliunits,
        testingMilliunits: d.testingMilliunits,
        netSalesMilliunits: d.netSalesMilliunits,
        grossSalesL: d.grossSalesMilliunits / 1000,
        testingL: d.testingMilliunits / 1000,
        netSalesL: d.netSalesMilliunits / 1000,
        byProduct: Array.from(d.byProductMap.values())
          .sort((a, b) => a.productCode.localeCompare(b.productCode))
          .map((p) => ({
            ...p,
            grossSalesL: p.grossSalesMilliunits / 1000,
            testingL: p.testingMilliunits / 1000,
            netSalesL: p.netSalesMilliunits / 1000,
          })),
        nozzles: d.nozzles,
      }));

    // Completion and shift summaries
    let expectedTanksTotal = 0;
    let openingTankReadingsTotal = 0;
    let closingTankReadingsTotal = 0;
    let expectedNozzlesTotal = 0;
    let nozzleMeterReadingsTotal = 0;
    let unavailableNozzlesTotal = 0;
    let allShiftsReconciled = shifts.length > 0;

    const shiftSummaries: DailyShiftSummaryItem[] = [];
    const globalMissingFields: string[] = [];

    // Check uncalibrated tanks
    const uncalibratedTanks = new Set<string>();
    for (const ts of tankSnapshots) {
      const ptCount = calibrationCountByTankId.get(ts.tankId) || 0;
      if (ptCount < 2) {
        uncalibratedTanks.add(ts.tankId);
        const msg = `Tank #${ts.tankNumber} (${ts.productCode}): TANK CALIBRATION REQUIRED`;
        if (!globalMissingFields.includes(msg)) {
          globalMissingFields.push(msg);
        }
      }
    }

    for (let sIdx = 0; sIdx < shifts.length; sIdx++) {
      const shift = shifts[sIdx];
      const shiftNumber = (shift as any).shiftNumber ?? sIdx + 1;
      const sTanks = tankSnapshots.filter((t) => t.operationalShiftId === shift.id);
      const sNozzles = nozzleSnapshots.filter((n) => n.operationalShiftId === shift.id);
      const sTankReadings = tankReadingsList.filter((r) => r.operationalShiftId === shift.id);
      const sNozzleReadings = nozzleReadings.filter((r) => r.operationalShiftId === shift.id);
      const sUnavails = nozzleUnavailabilityRecords
        ? nozzleUnavailabilities.filter((u) => u.operationalShiftId === shift.id)
        : [];
      const sRecons = stockReconciliations.filter((r) => r.operationalShiftId === shift.id);

      let sOpeningTanks = 0;
      let sClosingTanks = 0;
      for (const t of sTanks) {
        if (sTankReadings.some((r) => r.tankId === t.tankId && r.readingType === 'OPENING')) {
          sOpeningTanks++;
        } else {
          const msg = `Shift #${shiftNumber} Tank #${t.tankNumber} (${t.productCode}) missing opening reading`;
          if (!globalMissingFields.includes(msg)) globalMissingFields.push(msg);
        }
        if (sTankReadings.some((r) => r.tankId === t.tankId && r.readingType === 'CLOSING')) {
          sClosingTanks++;
        } else {
          const msg = `Shift #${shiftNumber} Tank #${t.tankNumber} (${t.productCode}) missing closing reading`;
          if (!globalMissingFields.includes(msg)) globalMissingFields.push(msg);
        }
      }

      let sMeterReadings = 0;
      let sUnavailable = 0;
      let sGrossMilli = 0;
      let sTestMilli = 0;
      let sNetMilli = 0;

      for (const n of sNozzles) {
        const rd = sNozzleReadings.find((r) => r.nozzleId === n.nozzleId);
        const un = sUnavails.find((u) => u.nozzleId === n.nozzleId);
        if (rd) {
          sMeterReadings++;
          sGrossMilli += rd.grossSalesQuantityMilliunits || 0;
          sTestMilli += rd.testingQuantityMilliunits || 0;
          sNetMilli += rd.netSalesQuantityMilliunits || 0;
        } else if (un) {
          sUnavailable++;
        } else {
          const msg = `DU ${n.dispenserNumber} / Nozzle ${n.nozzleNumber} missing meter reading`;
          if (!globalMissingFields.includes(msg)) globalMissingFields.push(msg);
        }
      }

      // A shift's reconciliation is complete when all its snapshot tanks have saved reconciliation rows
      // OR when the shift is CLOSED/LOCKED and has reconciliation records
      const sReconComplete =
        sTanks.length > 0
          ? sTanks.every((t) => sRecons.some((r) => r.tankId === t.tankId))
          : sRecons.length > 0 || shift.status === 'CLOSED' || shift.status === 'LOCKED';

      // An open shift may have edited readings after stock reconciliation was saved.
      // Compare the persisted quantities with the current, already loaded source values
      // using the same measured receipt and net meter sales convention as the repository.
      const reconStale = sReconComplete && shift.status === 'OPEN' && sTanks.some(t => {
        const saved = sRecons.find(r => r.tankId === t.tankId);
        const opening = sTankReadings.find(r => r.tankId === t.tankId && r.readingType === 'OPENING');
        const closing = sTankReadings.find(r => r.tankId === t.tankId && r.readingType === 'CLOSING');
        if (!saved || !opening || !closing) return true;
        const receipts = completedReceiptLines.filter(r => r.operationalShiftId === shift.id && r.tankId === t.tankId)
          .reduce((sum, r) => sum + (r.measuredReceivedQuantityMilliunits ?? 0), 0);
        const sales = sNozzles.filter(n => n.tankId === t.tankId)
          .reduce((sum, n) => sum + (sNozzleReadings.find(r => r.nozzleId === n.nozzleId)?.netSalesQuantityMilliunits ?? 0), 0);
        const book = opening.netProductVolumeMilliunits + receipts - sales;
        const variance = closing.netProductVolumeMilliunits - book;
        return saved.productId !== t.productId ||
          saved.openingStockMilliunits !== opening.netProductVolumeMilliunits ||
          saved.physicalClosingStockMilliunits !== closing.netProductVolumeMilliunits ||
          saved.receiptQuantityMilliunits !== receipts ||
          saved.salesQuantityMilliunits !== sales ||
          saved.theoreticalClosingStockMilliunits !== book ||
          saved.varianceMilliunits !== variance ||
          saved.varianceStatus !== (variance > 0 ? 'GAIN' : variance < 0 ? 'LOSS' : 'BALANCED');
      });
      const receiptState=receiptStates===null&&deferredReceiptClosureAvailable&&shift.status==='CLOSED'?'REVIEW_REQUIRED':receiptStates?.get(shift.id);
      const receiptPending=receiptState === 'PENDING' || receiptState === 'REVIEW_REQUIRED';
      if (!sReconComplete || reconStale || receiptPending) {
        allShiftsReconciled = false;
        const msg = reconStale
          ? `Shift #${shiftNumber} saved stock reconciliation is out of date; review and recompute`
          : `Shift #${shiftNumber} stock reconciliation pending`;
        if (!globalMissingFields.includes(msg)) globalMissingFields.push(msg);
        if(independentReceiptWorkflow)separateStockReviewWarnings.push(msg);
      }

      expectedTanksTotal += sTanks.length;
      openingTankReadingsTotal += sOpeningTanks;
      closingTankReadingsTotal += sClosingTanks;
      expectedNozzlesTotal += sNozzles.length;
      nozzleMeterReadingsTotal += sMeterReadings;
      unavailableNozzlesTotal += sUnavailable;

      const history=historicalStates?.get(shift.id);
      const financeStatus=financialShiftStatus(shift.status,financialEvidence===null||deferredStates===null?null:financialEvidence.has(shift.id),deferredStates?.get(shift.id));
      shiftSummaries.push({
        id: shift.id,
        shiftTemplateId: shift.shiftTemplateId,
        shiftTemplateName: shift.shiftTemplateName,
        shiftNumber,
        businessDate: shift.businessDate,
        status: shift.status as 'OPEN' | 'CLOSED' | 'LOCKED',
        startedAt: shift.startedAt,
        endedAt: shift.closedAt || null,
        expectedTanks: sTanks.length,
        openingTankReadings: sOpeningTanks,
        closingTankReadings: sClosingTanks,
        expectedNozzles: sNozzles.length,
        nozzleMeterReadings: sMeterReadings,
        unavailableNozzles: sUnavailable,
        reconciliationComplete: sReconComplete && !reconStale && !receiptPending,
        independentReceiptWorkflow,
        deferredReceiptStatus:receiptState,
        historicalReceiptCorrection:history,
        cngOperations:cngByShift.get(shift.id),
        overallClosureStatus:includeCngClosure(independentReceiptWorkflow?independentShiftClosure(shift.status,financeStatus):history?historicalOverallClosure(history.status,financeStatus):overallDeferredClosure(receiptState,deferredStates?.get(shift.id)),cngByShift.get(shift.id),shift.status),
        financialReconciliationStatus: financialShiftStatus(shift.status,
          financialEvidence === null || deferredStates === null ? null : financialEvidence.has(shift.id), deferredStates?.get(shift.id)),
        grossSalesMilliunits: sGrossMilli,
        testingMilliunits: sTestMilli,
        netSalesMilliunits: sNetMilli,
      });
    }

    // Receipts completion check
    const activeReceipts = receiptsList.filter((r) => r.status !== 'CANCELLED');
    const completedReceiptsCount = activeReceipts.filter((r) => r.status === 'COMPLETED').length;
    const pendingReceiptsCount = activeReceipts.filter((r) => r.status !== 'COMPLETED').length;

    if (pendingReceiptsCount > 0) {
      for (const pr of activeReceipts.filter((r) => r.status !== 'COMPLETED')) {
        const msg = independentReceiptWorkflow?`Independent receipt / DSR review: TT ${pr.ttNumber} (Inv ${pr.invoiceNumber}) original record ${pr.status}; verify in receipt register`:`Fuel receipt TT ${pr.ttNumber} (Inv ${pr.invoiceNumber}) is incomplete (${pr.status})`;
        if(independentReceiptWorkflow)separateStockReviewWarnings.push(msg);
        if (!globalMissingFields.includes(msg)) {
          globalMissingFields.push(msg);
        }
      }
    }

    if(cng?.status==='PENDING')globalMissingFields.push('CNG operations pending · complete the CNG workstream separately');
    // Merge product-level missing fields
    for (const prod of byProduct) {
      for (const mf of prod.missingFields) {
        if (!globalMissingFields.includes(mf)) {
          globalMissingFields.push(mf);
        }
      }
    }

    // Recalculate the business-date view; original per-shift records stay frozen.
    if(independentReceiptWorkflow){
      const warning=(reason:string,canConfirmNoDelivery=false)=>{dailyStockReconciliation={status:'PENDING',reason,canConfirmNoDelivery};};
      if(independentIncoming?.status!=='AVAILABLE'){
        warning('Independent receipt evidence unavailable; refresh before relying on stock totals.');
      }else{
        const independent=independentIncoming.allocations||[];
        const legacy:ReviewedDayAllocation[]=[];
        const seenInvoices=new Set<string>(),linkedPost=new Set<string>(),linkedPre=new Set<string>();
        let conflict=activeReceipts.some(r=>r.status!=='COMPLETED')||receiptStates===null||shifts.some(s=>receiptStates?.get(s.id)==='REVIEW_REQUIRED');
        for(const r of activeReceipts.filter(r=>r.status==='COMPLETED')){
          const key=r.invoiceNumber.trim().toLowerCase();
          if(!key||seenInvoices.has(key))conflict=true;seenInvoices.add(key);
          const lines=receiptLinesList.filter(x=>x.receipt.id===r.id);
          if(!lines.length)conflict=true;
          for(const {line:l} of lines){
            const pre=tankReadingsList.find(t=>t.id===l.preDecantReadingId),post=tankReadingsList.find(t=>t.id===l.postDecantReadingId);
            const qty=l.measuredReceivedQuantityMilliunits;
            if(!pre||!post||pre.readingType!=='PRE_RECEIPT'||post.readingType!=='POST_RECEIPT'||[pre,post].some(t=>t.operationalShiftId!==r.operationalShiftId||t.tankId!==l.tankId||t.productId!==l.productId)||qty===null||!Number.isSafeInteger(qty)||qty<=0||qty!==post.netProductVolumeMilliunits-pre.netProductVolumeMilliunits||linkedPre.has(pre.id)||linkedPost.has(post.id)){conflict=true;continue;}
            linkedPre.add(pre.id);linkedPost.add(post.id);
            legacy.push({id:r.id,tankId:l.tankId,productId:l.productId,quantityMilliunits:qty,invoiceBasis:false});
          }
        }
        if(stockReconciliations.some(r=>r.receiptQuantityMilliunits!==0&&r.receiptQuantityMilliunits!==completedReceiptLines.filter(l=>l.operationalShiftId===r.operationalShiftId&&l.tankId===r.tankId&&l.productId===r.productId).reduce((sum,l)=>sum+(l.measuredReceivedQuantityMilliunits??0),0)))conflict=true;
        const orphanDips=tankReadingsList.filter(t=>(t.readingType==='POST_RECEIPT'&&!linkedPost.has(t.id))||(t.readingType==='PRE_RECEIPT'&&!linkedPre.has(t.id)));
        // The documented invoice-only cutover period already permits reviewed invoice allocations.
        // Orphaned legacy dip records are not extra receipts. Allow an explicit manager confirmation
        // only when there is no active original invoice, no stale stock posting and all reviewed evidence is valid.
        const earlyDate=businessDate>='2026-12-01'&&businessDate<='2026-12-15';
        const invoiceBasis=independent.some(a=>a.invoiceBasis);
        const correctedZeroDay=!!independentIncoming.dateCorrections?.length&&!independent.length&&!activeReceipts.length;
        // A moved-away delivery requires explicit confirmation of the remaining
        // register, even if the old shift has a frozen zero-receipt reconciliation.
        const orphanReviewEligible=!activeReceipts.length&&!conflict&&!independentIncoming.unresolved&&((earlyDate&&orphanDips.length>0&&independent.length>0)||(correctedZeroDay&&(earlyDate||!orphanDips.length)));
        let reviewKey:string|undefined,reviewConfirmed=false;
        if(orphanReviewEligible){
          const fingerprint=JSON.stringify([shifts,tankSnapshots,tankReadingsList,nozzleSnapshots,nozzleReadings,independent,...(independentIncoming.dateCorrections?.length?[independentIncoming.dateCorrections]:[])].map(list=>list.map(row=>JSON.stringify(row)).sort()));
          reviewKey=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint))),n=>n.toString(16).padStart(2,'0')).join('');
          reviewConfirmed=(await db.all(sql`SELECT id FROM audit_logs WHERE entity_type='DAILY_STOCK' AND entity_id=${outletId+':'+businessDate} AND action='DAILY_INDEPENDENT_RECEIPTS_CONFIRMED' AND json_extract(new_value_json,'$.reviewKey')=${reviewKey} LIMIT 1`)).length===1;
        }
        const baseConflict=conflict;
        if(orphanDips.length&&!reviewConfirmed)conflict=true;
        const allocations=[...legacy,...independent];
        // A no-delivery declaration is explicit manager evidence, bound to the closed shift set.
        const noDeliveryCandidate=!allocations.length&&!activeReceipts.length&&!independentIncoming.related&&!independentIncoming.unresolved&&!conflict;
        const shiftKey=JSON.stringify(shifts.map(s=>[s.id,s.closedAt||null]));
        let confirmed=false;
        const archivedDelivery=noDeliveryCandidate&&allShiftsReconciled&&(await db.all(sql`SELECT id FROM audit_logs a WHERE a.entity_type='RECEIPT' AND a.action='ADMIN_ARCHIVE' AND json_extract(a.old_value_json,'$.outlet_id')=${outletId}
          AND (${businessDate} BETWEEN json_extract(a.old_value_json,'$.arrival_date') AND COALESCE(substr(json_extract(json_extract(a.old_value_json,'$.payload_json'),'$.endAt'),1,10),json_extract(a.old_value_json,'$.arrival_date')) OR EXISTS(SELECT 1 FROM json_each(json_extract(a.old_value_json,'$.payload_json'),'$.lines') l,json_each(l.value,'$.allocations') x WHERE json_extract(x.value,'$.date')=${businessDate})) LIMIT 1`)).length>0;
        if(noDeliveryCandidate&&(!allShiftsReconciled||archivedDelivery)){
          const rows=await db.all(sql`SELECT d.id FROM audit_logs d WHERE d.entity_type='DAILY_STOCK' AND d.entity_id=${outletId+':'+businessDate} AND d.action='DAILY_NO_DELIVERY_CONFIRMED' AND json_extract(d.new_value_json,'$.shiftKey')=${shiftKey}
          AND NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.entity_type='RECEIPT' AND a.action='ADMIN_ARCHIVE' AND a.created_at>=d.created_at AND json_extract(a.old_value_json,'$.outlet_id')=${outletId}
          AND (${businessDate} BETWEEN json_extract(a.old_value_json,'$.arrival_date') AND COALESCE(substr(json_extract(json_extract(a.old_value_json,'$.payload_json'),'$.endAt'),1,10),json_extract(a.old_value_json,'$.arrival_date')) OR EXISTS(SELECT 1 FROM json_each(json_extract(a.old_value_json,'$.payload_json'),'$.lines') l,json_each(l.value,'$.allocations') x WHERE json_extract(x.value,'$.date')=${businessDate}))) LIMIT 1`);
          confirmed=rows.length===1;
        }
        if(independentIncoming.unresolved||conflict||allocations.length||correctedZeroDay||((!allShiftsReconciled||archivedDelivery)&&noDeliveryCandidate)||(!allShiftsReconciled&&independentIncoming.related)){
          const result=calculateReviewedDayStock({shifts,tanks:tankSnapshots,dips:tankReadingsList,nozzles:nozzleSnapshots,meters:nozzleReadings,allocations,products:byProduct,unresolvedReceipts:!!independentIncoming.unresolved,legacyReceiptsPresent:baseConflict||(!orphanReviewEligible&&orphanDips.length>0),calibrationMissing:uncalibratedTanks.size>0,noDeliveryConfirmed:noDeliveryCandidate||(correctedZeroDay&&orphanReviewEligible),acceptReviewedInvoiceBasis:earlyDate});
          // An orphan review is possible only if all other stock evidence passes validation.
          if(result.status==='CALCULATED'&&orphanReviewEligible&&!reviewConfirmed){
            dailyStockReconciliation={status:'PENDING',reason:correctedZeroDay?'Receipt dates changed. Verify the remaining register quantities and close daily stock.':'Review unlinked old receipt dips against the independent register, then confirm daily stock. No old dips will be posted as receipts.',receiptReviewKey:reviewKey};
          } else
          if(result.status==='CALCULATED'&&(allocations.length||confirmed||(correctedZeroDay&&reviewConfirmed))){
            byProduct.splice(0,byProduct.length,...result.products);
            dailyStockReconciliation={status:'CALCULATED',basis:!allocations.length?(correctedZeroDay?'CONFIRMED_INDEPENDENT':'CONFIRMED_NO_DELIVERY'):reviewConfirmed?(invoiceBasis?'CONFIRMED_INDEPENDENT_INVOICE':'CONFIRMED_INDEPENDENT'):invoiceBasis?'REVIEWED_INVOICE':legacy.length?(independent.length?'MIXED_MEASURED':'LEGACY_MEASURED'):'REVIEWED_MEASURED',tanks:result.tanks};
            // Clear only day-level stock warnings; per-shift persisted flags stay unchanged.
            for(const warnings of [globalMissingFields,separateStockReviewWarnings])for(let i=warnings.length-1;i>=0;i--)if(/^Shift #\d+ stock reconciliation pending$/.test(warnings[i]))warnings.splice(i,1);
          }else if(result.status==='CALCULATED')warning('Manager confirmation of no fuel delivery is required.',true);
          else warning(independentIncoming.unresolved?'Independent receipt or duplicate invoice review is pending.':result.reason);
        }
      }
      if(dailyStockReconciliation?.status==='PENDING'&&independentIncoming?.status==='AVAILABLE'&&independentIncoming.byProduct.length&&independentIncoming.byProduct.every(r=>byProduct.some(p=>p.productId===r.productId&&p.unit==='LITRE'&&p.status!=='NO_ENTRY'))&&!activeReceipts.length&&!stockReconciliations.some(r=>r.receiptQuantityMilliunits!==0)){
        // Display known reviewed receipts even when final stock cannot yet be certified.
        // Drafts and unlinked dips are not added. Mark the day provisional, never completed.
        for(const p of byProduct){
          if(p.unit!=='LITRE'||p.status==='NO_ENTRY')continue;
          const incoming=independentIncoming.byProduct.find(r=>r.productId===p.productId)?.quantityMilliunits||0;
          const book=p.openingStockMilliunits+incoming-p.netSalesMilliunits,variance=p.physicalClosingMilliunits-book;
          if(![incoming,book,variance].every(Number.isSafeInteger))continue;
          Object.assign(p,{status:'PARTIAL',receiptsMilliunits:incoming,receiptsL:incoming/1000,availableStockMilliunits:p.openingStockMilliunits+incoming,availableStockL:(p.openingStockMilliunits+incoming)/1000,theoreticalClosingMilliunits:book,theoreticalClosingL:book/1000,varianceMilliunits:variance,varianceL:variance/1000});
        }
        independentIncoming.includedInDailyTotals=true;
      }
      if(dailyStockReconciliation?.status==='PENDING'){
        const message='Daily stock reconciliation: '+dailyStockReconciliation.reason;
        globalMissingFields.push(message);separateStockReviewWarnings.push(message);
      }
    }
    const dailyReconciled=dailyStockReconciliation?.status==='CALCULATED'||(dailyStockReconciliation?.status!=='PENDING'&&allShiftsReconciled);

    // Aggregate day totals across products
    let totalOpeningMilli = 0;
    let totalReceiptsMilli = 0;
    let totalAvailableMilli = 0;
    let totalGrossMilli = 0;
    let totalTestingMilli = 0;
    let totalNetMilli = 0;
    let totalTheoreticalClosingMilli = 0;
    let totalPhysicalClosingMilli = 0;
    let totalVarianceMilli = 0;

    const allTankReadings: DailyTankReadingDetail[] = [];
    const allNozzleReadings: DailyNozzleReadingDetail[] = [];

    for (const prod of byProduct) {
      totalOpeningMilli += prod.openingStockMilliunits;
      totalReceiptsMilli += prod.receiptsMilliunits;
      totalAvailableMilli += prod.availableStockMilliunits;
      totalGrossMilli += prod.grossSalesMilliunits;
      totalTestingMilli += prod.testingMilliunits;
      totalNetMilli += prod.netSalesMilliunits;
      totalTheoreticalClosingMilli += prod.theoreticalClosingMilliunits;
      totalPhysicalClosingMilli += prod.physicalClosingMilliunits;
      totalVarianceMilli += prod.varianceMilliunits;
      allTankReadings.push(...prod.tankReadings);
      allNozzleReadings.push(...prod.nozzleReadings);
    }

    // Determine overall status
    const allNozzlesAccounted =
      expectedNozzlesTotal > 0 &&
      nozzleMeterReadingsTotal + unavailableNozzlesTotal >= expectedNozzlesTotal;
    const allTanksOpened =
      expectedTanksTotal === 0 || openingTankReadingsTotal >= expectedTanksTotal;
    const allTanksClosed =
      expectedTanksTotal === 0 || closingTankReadingsTotal >= expectedTanksTotal;

    let overallStatus: DailyOperationsStatus = 'IN_PROGRESS';
    if (uncalibratedTanks.size > 0) {
      overallStatus = 'BLOCKED';
    } else if (
      allNozzlesAccounted &&
      allTanksOpened &&
      allTanksClosed &&
      pendingReceiptsCount === 0 &&
      dailyReconciled &&
      globalMissingFields.length === 0
    ) {
      overallStatus = 'COMPLETE';
    } else {
      overallStatus = 'IN_PROGRESS';
    }

    const dayEntryStatus: DayEntryStatus =
      overallStatus === 'COMPLETE' ? 'COMPLETE' : 'PARTIAL';

    return {
      outletId,
      outletName: outlet.name,
      businessDate,
      independentIncoming,
      independentReceiptWorkflow,
      dailyStockReconciliation,
      separateStockReviewWarnings,
      status: overallStatus,
      deferredShiftClosureAvailable,
      deferredReceiptClosureAvailable,
      operationalDsrStatus: operationalDsrStatus(overallStatus),
      financialReconciliationStatus: financialDayStatus(shiftSummaries.map(s => s.financialReconciliationStatus ?? 'UNKNOWN')),
      dayEntryStatus,
      shiftsCount: shifts.length,
      shifts: shiftSummaries,
      tankReadings: allTankReadings,
      nozzleReadings: allNozzleReadings,
      completion: {
        expectedTanks: expectedTanksTotal,
        openingTankReadings: openingTankReadingsTotal,
        closingTankReadings: closingTankReadingsTotal,
        expectedNozzles: expectedNozzlesTotal,
        nozzleMeterReadings: nozzleMeterReadingsTotal,
        unavailableNozzles: unavailableNozzlesTotal,
        totalReceipts: activeReceipts.length,
        completedReceipts: completedReceiptsCount,
        pendingReceipts: pendingReceiptsCount,
        reconciliationComplete: dailyReconciled && dailyStockReconciliation?.status!=='PENDING',
        uncalibratedTanksCount: uncalibratedTanks.size,
      },
      byDispenser,
      byProduct,
      cng,
      totals: {
        openingStockMilliunits: totalOpeningMilli,
        receiptsMilliunits: totalReceiptsMilli,
        availableStockMilliunits: totalAvailableMilli,
        grossSalesMilliunits: totalGrossMilli,
        testingMilliunits: totalTestingMilli,
        netSalesMilliunits: totalNetMilli,
        theoreticalClosingMilliunits: totalTheoreticalClosingMilli,
        physicalClosingMilliunits: totalPhysicalClosingMilli,
        varianceMilliunits: totalVarianceMilli,
        openingStockL: totalOpeningMilli / 1000,
        receiptsL: totalReceiptsMilli / 1000,
        availableStockL: totalAvailableMilli / 1000,
        grossSalesL: totalGrossMilli / 1000,
        testingL: totalTestingMilli / 1000,
        netSalesL: totalNetMilli / 1000,
        theoreticalClosingL: totalTheoreticalClosingMilli / 1000,
        physicalClosingL: totalPhysicalClosingMilli / 1000,
        varianceL: totalVarianceMilli / 1000,
      },
      missingFields: globalMissingFields,
    };
  }

  /**
   * Bounded request-local DSR retrieval. Reuse the authoritative day calculation;
   * share the outlet, schema checks and calibration reads only inside this request.
   * Group shift/evidence reads by the requested dates, then reuse only the matching
   * shift rows in each authoritative day calculation. No cross-request cache.
   */
  static async getDailySummaries(
    db: DrizzleD1Database<typeof schema>, outletId: string, dates: readonly string[],
  ): Promise<DailyFuelSummary[]> {
    const [outlet] = await db.select().from(retailOutlets).where(eq(retailOutlets.id,outletId));
    if (!outlet) throw new Error('Outlet not found');
    const availability = dailySummaryAvailability(db);
    const repo = new PumpRepository(db);
    const loadCalibrationPoints=memoizeRead(tankId=>repo.listCalibrationPoints(tankId));
    const shifts=await loadDailyShiftRows(db,outletId,dates);
    const ids=shifts.map(shift=>shift.id);
    // Keep bound-variable counts safely below D1 limits even for unusual data.
    // Let the existing API guard/fallback handle very dense date ranges.
    if(ids.length===0||ids.length>80) {
      const result:DailyFuelSummary[]=[];
      for(const date of dates)result.push(await this.getDailySummary(db,outletId,date,loadCalibrationPoints,outlet,availability,true));
      return result;
    }
    const incoming=new Map(dates.map(date=>[date,independentIncomingForDate(db,outletId,date,availability.independentTable)]));
    const [core,evidence,cng]=await Promise.all([
      loadDailyCoreReads(db,ids,true),
      loadDailyEvidence(db,outletId,ids),
      cngWorkstreamStatusByShift(db,ids),
    ]);
    // Do not let a grouped optional-read failure obscure which day failed.
    // The existing client's legacy fallback will retry dates independently.
    if(evidence.financialEvidence===null||evidence.receiptStates===null||evidence.historicalStates===null||evidence.deferredStates===null)throw new Error('DSR range evidence unavailable');
    const calibrationCounts=await loadDsrCalibrationCounts(db,[...new Set(core.tankSnapshots.map(row=>row.tankId))],loadCalibrationPoints);
    const readSet:RangeReadSet={shifts,core,evidence,cng,calibrationCounts,incoming};
    return Promise.all(dates.map(date=>this.getDailySummary(db,outletId,date,loadCalibrationPoints,outlet,availability,true,readSet)));
  }

  /**
   * Single bootstrap query for the Daily Operations page (`/daily-operations`).
   * Avoids N+1 roundtrips by loading shift templates, shifts, tank grids, nozzle grids,
   * continuity suggestions, receipts, reconciliations, and daily summary in parallel.
   */
  static async getDailyOperationsBootstrap(
    db: DrizzleD1Database<typeof schema>,
    outletId: string,
    businessDate: string
  ): Promise<DailyOperationsBootstrapResponse> {
    const repo = new PumpRepository(db);
    const [outlet] = await db
      .select()
      .from(retailOutlets)
      .where(eq(retailOutlets.id, outletId));
    if (!outlet) {
      throw new Error('Outlet not found');
    }

    const loadCalibrationPoints=memoizeRead(tankId=>repo.listCalibrationPoints(tankId));
    const loadPreviousTankClosing=memoizeRead(tankId=>repo.findLatestClosedTankClosingReading(outletId,tankId));
    const loadPreviousNozzleClosing=memoizeRead(nozzleId=>repo.getLatestClosedReadingForNozzle(nozzleId));
    const [shiftTemplates, shifts, dailySummary] = await Promise.all([
      repo.listShiftTemplatesByOutlet(outletId),
      repo.listOperationalShiftsByOutletAndDate(outletId, businessDate),
      this.getDailySummary(db, outletId, businessDate, loadCalibrationPoints, outlet),
    ]);

    if (shifts.length === 0) {
      return {
        outletId,
        outletName: outlet.name,
        businessDate,
        shiftTemplates,
        shifts: [],
        dailySummary,
      };
    }

    // Build shift workspaces in parallel
    const shiftWorkspaces: DailyOperationsShiftWorkspace[] = await Promise.all(
      shifts.map(async (shift) => {
        const [
          tankSnapshots,
          tankReadings,
          nozzleSnapshots,
          nozzleReadings,
          unavailabilities,
          receipts,
          reconciliations,
        ] = await Promise.all([
          repo.listShiftTankSnapshots(shift.id),
          repo.listShiftTankReadings(shift.id),
          repo.listShiftNozzleSnapshots(shift.id),
          repo.listReadingsForShift(shift.id),
          repo.listUnavailabilityForShift(shift.id),
          repo.listFuelReceiptsByShift(shift.id),
          repo.listShiftStockReconciliations(shift.id),
        ]);

        // Load calibration points and previous closing tank readings in parallel
        const tankRows: DailyOperationsTankEntryRow[] = await Promise.all(
          tankSnapshots.map(async (ts) => {
            const [calPoints, prevTankClosing] = await Promise.all([
              loadCalibrationPoints(ts.tankId),
              loadPreviousTankClosing(ts.tankId),
            ]);
            const hasCalibrationChart = calPoints.length >= 2;
            const openingReading =
              tankReadings.find((r) => r.tankId === ts.tankId && r.readingType === 'OPENING') ||
              null;
            const closingReading =
              tankReadings.find((r) => r.tankId === ts.tankId && r.readingType === 'CLOSING') ||
              null;

            return {
              tankId: ts.tankId,
              tankNumber: ts.tankNumber,
              tankName: ts.tankName,
              productId: ts.productId,
              productCode: ts.productCode,
              productName: ts.productName,
              productUnit: ts.productUnit,
              capacityMilliunits: ts.capacityMilliunits,
              safeFillCapacityMilliunits: ts.safeFillCapacityMilliunits,
              capacityLitres: formatMilliunits(ts.capacityMilliunits),
              safeFillCapacityLitres: formatMilliunits(ts.safeFillCapacityMilliunits),
              hasCalibrationChart,
              calibrationPointCount: calPoints.length,
              calibrationBlocker: hasCalibrationChart ? null : 'TANK CALIBRATION REQUIRED',
              suggestedOpeningDipMm: prevTankClosing ? prevTankClosing.productDipMmStr : null,
              suggestedOpeningVolumeLitres: prevTankClosing
                ? prevTankClosing.netProductVolumeStr
                : null,
              openingReading,
              closingReading,
            };
          })
        );

        // Load previous closed readings for all nozzles in parallel
        const readingByNozzleId = new Map(nozzleReadings.map((r) => [r.nozzleId, r]));
        const unavailByNozzleId = new Map(unavailabilities.map((u) => [u.nozzleId, u]));

        const nozzleRows: DailyOperationsNozzleEntryRow[] = await Promise.all(
          nozzleSnapshots.map(async (ns) => {
            const prevClosed = await loadPreviousNozzleClosing(ns.nozzleId);
            return {
              nozzleId: ns.nozzleId,
              nozzleNumber: ns.nozzleNumber,
              dispenserId: ns.dispenserId,
              dispenserNumber: ns.dispenserNumber,
              dispenserName: ns.dispenserName,
              productId: ns.productId,
              productCode: ns.productCode,
              productName: ns.productName,
              productCategory: ns.productCategory,
              productUnit: ns.productUnit,
              tankId: ns.tankId,
              tankNumber: ns.tankNumber,
              snapshotStatus: ns.snapshotStatus,
              suggestedOpeningTotalizer: (prevClosed ? prevClosed.closingTotalizerStr : '0.000') || '0.000',
              suggestedOpeningTotalizerMilliunits:
                prevClosed?.closingTotalizerMilliunits ?? null,
              previousShiftId: prevClosed?.operationalShiftId ?? null,
              reading: readingByNozzleId.get(ns.nozzleId) || null,
              unavailability: unavailByNozzleId.get(ns.nozzleId) || null,
            };
          })
        );

        return {
          shift:{...shift,independentReceiptWorkflow:dailySummary.independentReceiptWorkflow,cngOperations:dailySummary.shifts.find(s=>s.id===shift.id)?.cngOperations,historicalReceiptCorrection:dailySummary.shifts.find(s=>s.id===shift.id)?.historicalReceiptCorrection,deferredReceiptStatus:dailySummary.shifts.find(s=>s.id===shift.id)?.deferredReceiptStatus,overallClosureStatus:dailySummary.shifts.find(s=>s.id===shift.id)?.overallClosureStatus},
          shiftTemplateName: shift.shiftTemplateName || `Shift #${(shift as any).shiftNumber || 1}`,
          shiftTemplateCode: shift.shiftTemplateCode || 'SHIFT',
          tanks: tankRows,
          nozzles: nozzleRows,
          receipts,
          reconciliations,
        };
      })
    );

    return {
      outletId,
      outletName: outlet.name,
      businessDate,
      shiftTemplates,
      shifts: shiftWorkspaces,
      dailySummary,
    };
  }
}

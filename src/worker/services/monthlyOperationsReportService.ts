import {
  MonthlyOperationsReport,
  CutoffMode,
  DailyDgRow,
  DgRunInterval,
  ProductMonthlyReport,
  DailyTankReadingDetail,
  DailyNozzleReadingDetail,
} from '../../shared/types';
import { eq, and, gte, lte, asc, inArray, desc, or, sql } from 'drizzle-orm';
import {
  retailOutlets,
  dgDailyLogs,
  dgRunIntervals,
  operationalShifts,
  equipmentBreakdownTickets,
  hrAttendanceRecords,
  hrStaff,
  equipmentAssets,
  operationalShiftProductPrices,
  operationalShiftNozzles,
  operationalShiftTanks,
  tankStockReadings,
  shiftStockReconciliations,
  nozzleMeterReadings,
  nozzleUnavailabilityRecords,
  fuelReceipts,
  fuelReceiptTankLines,
} from '../../db/schema';
import { loadReportFinance } from './reportFinanceService';
import type { ReportFinance } from '../../shared/reportFinance';
import { FuelDailyOperationsService } from './fuelDailyOperationsService';

export class MonthlyOperationsReportService {
  static async generateReport(
    db: any,
    outletId: string,
    month: string,
    cutoffMode: 'MONTH_END' | 'SELECTED_DATE' | 'LATEST_DATA' = 'MONTH_END',
    cutoffDate?: string,
    includeFinance = false
  ): Promise<MonthlyOperationsReport> {
    // 1. Verify outlet by id or roCode
    const outletRows = await db
      .select()
      .from(retailOutlets)
      .where(or(eq(retailOutlets.id, outletId), eq(retailOutlets.roCode, outletId)))
      .limit(1);
    if (!outletRows || outletRows.length === 0) {
      throw new Error(`Retail outlet ${outletId} not found`);
    }
    const outlet = outletRows[0];
    const canonicalOutletId = outlet.id;

    // Compute month start
    const startDate = `${month}-01`;
    const [yearStr, monthStr] = month.split('-');
    const year = parseInt(yearStr, 10);
    const m = parseInt(monthStr, 10);
    const lastDayNum = new Date(year, m, 0).getDate();
    
    // Default endDate to end of month for initial latest data lookup
    let endDate = `${month}-${lastDayNum.toString().padStart(2, '0')}`;
    let resolvedCutoffDate: string;

    if (cutoffMode === 'SELECTED_DATE') {
      if (!cutoffDate) throw new Error('cutoffDate required for SELECTED_DATE');
      resolvedCutoffDate = cutoffDate;
    } else if (cutoffMode === 'LATEST_DATA') {
      const latestShift = await db
        .select({ date: operationalShifts.businessDate })
        .from(operationalShifts)
        .where(
          and(
            eq(operationalShifts.outletId, canonicalOutletId),
            gte(operationalShifts.businessDate, startDate),
            lte(operationalShifts.businessDate, endDate)
          )
        )
        .orderBy(desc(operationalShifts.businessDate))
        .limit(1);
      const latestShiftDate = latestShift[0]?.date || null;
      
      const latestDg = await db
        .select({ date: dgDailyLogs.businessDate })
        .from(dgDailyLogs)
        .where(
          and(
            eq(dgDailyLogs.outletId, canonicalOutletId),
            gte(dgDailyLogs.businessDate, startDate),
            lte(dgDailyLogs.businessDate, endDate)
          )
        )
        .orderBy(desc(dgDailyLogs.businessDate))
        .limit(1);
      const latestDgDate = latestDg[0]?.date || null;
      
      const latest = [latestShiftDate, latestDgDate].filter(Boolean).sort().pop();
      if (!latest) {
          return this.getEmptyReport(canonicalOutletId, outlet.name, month, cutoffMode, null);
      }
      resolvedCutoffDate = latest;
    } else { // MONTH_END
      resolvedCutoffDate = `${month}-${lastDayNum.toString().padStart(2, '0')}`;
    }
    
    endDate = resolvedCutoffDate;

    // 2. Fetch DG Daily Logs for month
    const logRows = await db
      .select({
        id: dgDailyLogs.id,
        outletId: dgDailyLogs.outletId,
        equipmentAssetId: dgDailyLogs.equipmentAssetId,
        businessDate: dgDailyLogs.businessDate,
        meterReadingFromMilliunits: dgDailyLogs.meterReadingFromMilliunits,
        meterReadingToMilliunits: dgDailyLogs.meterReadingToMilliunits,
        hsdConsumedMilliunits: dgDailyLogs.hsdConsumedMilliunits,
        hsdRatePaisePerLitre: dgDailyLogs.hsdRatePaisePerLitre,
        amountPaise: dgDailyLogs.amountPaise,
        remarks: dgDailyLogs.remarks,
        status: dgDailyLogs.status,
        equipmentName: equipmentAssets.name,
      })
      .from(dgDailyLogs)
      .leftJoin(equipmentAssets, eq(dgDailyLogs.equipmentAssetId, equipmentAssets.id))
      .where(
        and(
          eq(dgDailyLogs.outletId, canonicalOutletId),
          gte(dgDailyLogs.businessDate, startDate),
          lte(dgDailyLogs.businessDate, endDate)
        )
      )
      .orderBy(asc(dgDailyLogs.businessDate));

    const logIds = logRows.map((r: any) => r.id);
    let allIntervals: any[] = [];
    if (logIds.length > 0) {
      allIntervals = await db
        .select()
        .from(dgRunIntervals)
        .where(inArray(dgRunIntervals.dgDailyLogId, logIds))
        .orderBy(asc(dgRunIntervals.sequenceNo));
    }

    const intervalMap = new Map<string, DgRunInterval[]>();
    for (const iv of allIntervals) {
      const list = intervalMap.get(iv.dgDailyLogId) || [];
      list.push(iv);
      intervalMap.set(iv.dgDailyLogId, list);
    }

    let totalRunningMinutes = 0;
    let totalHsdConsumedMilliunits = 0;
    let totalAmountPaise = 0;

    const logByDate = new Map<string, any>();
    for (const log of logRows) {
      logByDate.set(log.businessDate, log);
      const ivs = intervalMap.get(log.id) || [];
      const logMins = ivs.reduce((sum: number, i: any) => sum + (i.durationMinutes || 0), 0);
      totalRunningMinutes += logMins;
      totalHsdConsumedMilliunits += log.hsdConsumedMilliunits || 0;
      totalAmountPaise += log.amountPaise || 0;
    }

    const totalLogs = logRows.length;
    const totalRunHours = Math.round((totalRunningMinutes / 60) * 100) / 100;
    const averageDailyRunHours = totalLogs > 0 ? Math.round((totalRunHours / totalLogs) * 100) / 100 : 0;
    const totalDieselConsumedLitres = totalHsdConsumedMilliunits / 1000;
    const runH = Math.floor(totalRunningMinutes / 60);
    const runM = totalRunningMinutes % 60;
    const totalRunningHoursStr = `${runH}:${runM.toString().padStart(2, '0')}`;
    const totalHsdConsumedStr = totalDieselConsumedLitres.toFixed(3);
    const totalAmountStr = (totalAmountPaise / 100).toFixed(2);

    // Build daily rows for each calendar day up to cutoff
    const dailyDgRows: DailyDgRow[] = [];
    const cutoffDay = parseInt(endDate.split('-')[2], 10);
    for (let day = 1; day <= cutoffDay; day++) {
      const dateStr = `${month}-${day.toString().padStart(2, '0')}`;
      const log = logByDate.get(dateStr);
      if (log) {
        const ivs = intervalMap.get(log.id) || [];
        const dayMinutes = ivs.reduce((sum: number, i: any) => sum + (i.durationMinutes || 0), 0);
        const dayH = Math.floor(dayMinutes / 60);
        const dayM = dayMinutes % 60;
        dailyDgRows.push({
          businessDate: dateStr,
          status: log.status === 'FINAL' ? 'COMPLETE' : 'PARTIAL',
          equipmentAssetId: log.equipmentAssetId,
          equipmentName: log.equipmentName || null,
          meterReadingFromMilliunits: log.meterReadingFromMilliunits ?? null,
          meterReadingToMilliunits: log.meterReadingToMilliunits ?? null,
          meterReadingFromStr: log.meterReadingFromMilliunits != null ? (log.meterReadingFromMilliunits / 1000).toFixed(3) : null,
          meterReadingToStr: log.meterReadingToMilliunits != null ? (log.meterReadingToMilliunits / 1000).toFixed(3) : null,
          intervals: ivs,
          totalRunningMinutes: dayMinutes,
          totalRunningHoursStr: `${dayH}:${dayM.toString().padStart(2, '0')}`,
          hsdConsumedMilliunits: log.hsdConsumedMilliunits || 0,
          hsdConsumedStr: ((log.hsdConsumedMilliunits || 0) / 1000).toFixed(3),
          hsdRatePaisePerLitre: log.hsdRatePaisePerLitre ?? null,
          hsdRateStr: log.hsdRatePaisePerLitre != null ? (log.hsdRatePaisePerLitre / 100).toFixed(2) : null,
          amountPaise: log.amountPaise ?? null,
          amountStr: log.amountPaise != null ? (log.amountPaise / 100).toFixed(2) : null,
          remarks: log.remarks ?? null,
        });
      } else {
        dailyDgRows.push({
          businessDate: dateStr,
          status: 'NO_ENTRY',
          equipmentAssetId: null,
          equipmentName: null,
          meterReadingFromMilliunits: null,
          meterReadingToMilliunits: null,
          meterReadingFromStr: null,
          meterReadingToStr: null,
          intervals: [],
          totalRunningMinutes: 0,
          totalRunningHoursStr: '0:00',
          hsdConsumedMilliunits: 0,
          hsdConsumedStr: '0.000',
          hsdRatePaisePerLitre: null,
          hsdRateStr: null,
          amountPaise: null,
          amountStr: null,
          remarks: null,
        });
      }
    }

    // 3. Aggregate Product Data
    const shifts = await db.select().from(operationalShifts).where(
        and(
            eq(operationalShifts.outletId, canonicalOutletId),
            gte(operationalShifts.businessDate, startDate),
            lte(operationalShifts.businessDate, endDate)
        )
    );
    const shiftIds = shifts.map((s: any) => s.id);
    const productSections = await this.aggregateProductData(db, canonicalOutletId, shifts, startDate, endDate);
    
    // Report-only finance from saved, completed reconciliations, when authorized.
    let finance: ReportFinance | undefined;
    let financeUnavailable = false;
    if (includeFinance) {
      try { finance = await loadReportFinance(db, canonicalOutletId, startDate, endDate); }
      catch { financeUnavailable = true; }
    }

    // 5. Equipment Breakdown Tickets
    const tickets = await db
      .select()
      .from(equipmentBreakdownTickets)
      .where(
        and(
          eq(equipmentBreakdownTickets.outletId, canonicalOutletId),
          gte(equipmentBreakdownTickets.createdAt, `${startDate}T00:00:00.000Z`)
        )
      );

    let openTickets = 0;
    let resolvedTickets = 0;
    for (const ticket of tickets) {
      if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') {
        resolvedTickets++;
      } else {
        openTickets++;
      }
    }

    // 6. HR Staff & Attendance
    const staffList = await db.select().from(hrStaff).where(eq(hrStaff.outletId, canonicalOutletId));
    const attendanceRecords = await db
      .select()
      .from(hrAttendanceRecords)
      .where(
        and(
          eq(hrAttendanceRecords.outletId, canonicalOutletId),
          gte(hrAttendanceRecords.attendanceDate, startDate),
          lte(hrAttendanceRecords.attendanceDate, endDate)
        )
      );

    let presentDays = 0;
    for (const record of attendanceRecords) {
      if (record.status === 'PRESENT' || record.status === 'LATE') {
        presentDays++;
      }
    }

    const latestDgDataDate =
      logRows.length > 0
        ? logRows[logRows.length - 1].businessDate
        : null;

    const latestShiftDataDate =
      shifts.length > 0
        ? shifts.map((s: any) => s.businessDate).sort().pop() ?? null
        : null;

    const actualLatestDataDate =
      [latestDgDataDate, latestShiftDataDate]
        .filter((date): date is string => Boolean(date))
        .sort()
        .pop() ?? null;

    return {
      outletId: canonicalOutletId,
      outletName: outlet.name,
      month,
      cutoffMode,
      cutoffDate: endDate,
      latestDataDate: actualLatestDataDate,
      productSections,
      dgSection: {
        rows: dailyDgRows,
        totals: {
          totalRunningMinutes,
          totalRunningHoursStr,
          totalHsdConsumedMilliunits,
          totalHsdConsumedStr,
          totalAmountPaise,
          totalAmountStr,
        },
      },
      dgSummary: {
        totalLogs,
        totalRunHours,
        totalDieselConsumedLitres,
        averageDailyRunHours,
        totalGridFailureMinutes: 0,
        totalRunningMinutes,
        totalRunningHoursStr,
      },
      fuelSummary: {
        totalShiftsCount: shifts.filter((s: any) => s.status === 'CLOSED').length,
        totalSalesPaise: finance?.amounts?.salesPaise ?? null,
      },
      finance,
      financeUnavailable,
      breakdownSummary: {
        totalTickets: tickets.length,
        openTickets,
        resolvedTickets,
      },
      hrSummary: {
        totalStaff: staffList.filter((s: any) => s.status === 'ACTIVE').length,
        presentDaysCount: presentDays,
      },
    };
  }

  private static async aggregateProductData(
    db: any,
    outletId: string,
    shifts: any[],
    startDate: string,
    endDate: string
  ): Promise<ProductMonthlyReport[]> {
    const shiftIds = shifts.map(s => s.id);
    if (shiftIds.length === 0) return [];

    // Discover products from historical shifts (UNION of prices, nozzles, and tanks)
    const discoveredProducts = new Map<string, { productId: string; productCode: string; productName: string }>();

    // 1. From operationalShiftProductPrices
    const priceProducts = await db
      .select({
        productId: operationalShiftProductPrices.productId,
        productCode: operationalShiftProductPrices.productCode,
        productName: operationalShiftProductPrices.productName,
      })
      .from(operationalShiftProductPrices)
      .where(inArray(operationalShiftProductPrices.operationalShiftId, shiftIds));

    for (const p of priceProducts) {
      if (p.productId && !discoveredProducts.has(p.productId)) {
        discoveredProducts.set(p.productId, {
          productId: p.productId,
          productCode: p.productCode || "",
          productName: p.productName || "",
        });
      }
    }

    // 2. From operationalShiftNozzles
    const nozzleProducts = await db
      .select({
        productId: operationalShiftNozzles.productId,
        productCode: operationalShiftNozzles.productCode,
        productName: operationalShiftNozzles.productName,
      })
      .from(operationalShiftNozzles)
      .where(inArray(operationalShiftNozzles.operationalShiftId, shiftIds));

    for (const p of nozzleProducts) {
      if (p.productId && !discoveredProducts.has(p.productId)) {
        discoveredProducts.set(p.productId, {
          productId: p.productId,
          productCode: p.productCode || "",
          productName: p.productName || "",
        });
      }
    }

    // 3. From operationalShiftTanks
    const tankProducts = await db
      .select({
        productId: operationalShiftTanks.productId,
        productCode: operationalShiftTanks.productCode,
        productName: operationalShiftTanks.productName,
      })
      .from(operationalShiftTanks)
      .where(inArray(operationalShiftTanks.operationalShiftId, shiftIds));

    for (const p of tankProducts) {
      if (p.productId && !discoveredProducts.has(p.productId)) {
        discoveredProducts.set(p.productId, {
          productId: p.productId,
          productCode: p.productCode || "",
          productName: p.productName || "",
        });
      }
    }

    // Create a map to hold the report structure
    const productMap = new Map<string, ProductMonthlyReport>();

    for (const p of discoveredProducts.values()) {
      productMap.set(p.productId, {
        productId: p.productId,
        productCode: p.productCode,
        productName: p.productName,
        rows: [],
        totals: {
          totalMeterSalesL: 0,
          totalTestingL: 0,
          totalNetSalesL: 0,
          totalReceiptsL: 0,
          totalVarianceL: 0,
        },
      });
    }

    // Sort shifts and group by businessDate
    const shiftsByDate = new Map<string, any[]>();
    for (const shift of shifts) {
      const list = shiftsByDate.get(shift.businessDate) || [];
      list.push(shift);
      list.sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());
      shiftsByDate.set(shift.businessDate, list);
    }
    
    // Fetch all necessary historical data
    const [
      stockReconciliations,
      productPrices,
      nozzleSnapshots,
      nozzleReadings,
      nozzleUnavailabilities,
      tankSnapshots,
      tankReadingsList,
      receiptLinesList,
    ] = await Promise.all([
      db.select().from(shiftStockReconciliations).where(inArray(shiftStockReconciliations.operationalShiftId, shiftIds)),
      db.select().from(operationalShiftProductPrices).where(inArray(operationalShiftProductPrices.operationalShiftId, shiftIds)),
      db.select().from(operationalShiftNozzles).where(inArray(operationalShiftNozzles.operationalShiftId, shiftIds)),
      db.select().from(nozzleMeterReadings).where(inArray(nozzleMeterReadings.operationalShiftId, shiftIds)),
      db.select().from(nozzleUnavailabilityRecords).where(inArray(nozzleUnavailabilityRecords.operationalShiftId, shiftIds)),
      db.select().from(operationalShiftTanks).where(inArray(operationalShiftTanks.operationalShiftId, shiftIds)),
      db.select().from(tankStockReadings).where(inArray(tankStockReadings.operationalShiftId, shiftIds)),
      db
        .select({
          line: fuelReceiptTankLines,
          receipt: fuelReceipts,
        })
        .from(fuelReceiptTankLines)
        .innerJoin(fuelReceipts, eq(fuelReceiptTankLines.fuelReceiptId, fuelReceipts.id))
        .where(inArray(fuelReceipts.operationalShiftId, shiftIds)),
    ]);

    const completedReceiptLines = receiptLinesList
      .filter((r: any) => r.receipt.status === 'COMPLETED')
      .map((r: any) => ({
        operationalShiftId: r.receipt.operationalShiftId,
        tankId: r.line.tankId,
        productId: r.line.productId,
        invoiceQuantityMilliunits: r.line.invoiceQuantityMilliunits,
        measuredReceivedQuantityMilliunits: r.line.measuredReceivedQuantityMilliunits,
      }));

    // Use the exact daily DSR calculation for dates that have reviewed independent
    // allocations. Do not fan out to all dates in months without independent receipts.
    const integratedDays=new Map<string,Awaited<ReturnType<typeof FuelDailyOperationsService.getDailySummary>>>();
    if(endDate>='2026-12-01'&&(await db.all(sql`SELECT name FROM sqlite_master WHERE type='table' AND name='independent_fuel_receipts'`)).length){
      const candidates=await db.all(sql`SELECT DISTINCT json_extract(a.value,'$.date') AS businessDate
        FROM independent_fuel_receipts i,json_each(i.payload_json,'$.lines') l,json_each(l.value,'$.allocations') a
        WHERE i.outlet_id=${outletId} AND i.status='REVIEWED'
        AND json_extract(a.value,'$.date') BETWEEN ${startDate} AND ${endDate}
        AND json_extract(a.value,'$.date')>='2026-12-01'`) as Array<{businessDate:string}>;
      const declarations=await db.all(sql`SELECT DISTINCT json_extract(new_value_json,'$.businessDate') AS businessDate FROM audit_logs WHERE entity_type='DAILY_STOCK' AND action='DAILY_NO_DELIVERY_CONFIRMED' AND json_extract(new_value_json,'$.outletId')=${outletId} AND json_extract(new_value_json,'$.businessDate') BETWEEN ${startDate} AND ${endDate}`) as Array<{businessDate:string}>;
      const legacyDates=receiptLinesList.map((r:any)=>shifts.find(s=>s.id===r.receipt.operationalShiftId)?.businessDate).filter((d:any):d is string=>typeof d==='string'&&d>='2026-12-01');
      const dates=[...new Set([...candidates.map(x=>x.businessDate),...declarations.map(x=>x.businessDate),...legacyDates])].filter(d=>shiftsByDate.has(d)).sort();
      for(let i=0;i<dates.length;i+=2){
        await Promise.all(dates.slice(i,i+2).map(async date=>{
          const summary=await FuelDailyOperationsService.getDailySummary(db,outletId,date);
          if(summary.dailyStockReconciliation?.status==='CALCULATED')integratedDays.set(date,summary);
        }));
      }
    }
    const cumulativeByProduct = new Map<string, number>();
    const startDateObj = new Date(startDate);
    const endDateObj = new Date(endDate);

    for (let d = new Date(startDateObj); d <= endDateObj; d.setDate(d.getDate() + 1)) {
      const dateStr = d.toISOString().split('T')[0];
      const dayShifts = shiftsByDate.get(dateStr) || [];

      for (const [productId, report] of productMap.entries()) {
        const dailySummary = integratedDays.get(dateStr)?.byProduct.find(p=>p.productId===productId) ?? FuelDailyOperationsService.computeProductDailySummary({
          businessDate: dateStr,
          productId,
          productCode: report.productCode,
          productName: report.productName,
          unit: 'LITRE',
          dayShifts,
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

        const previousCumulative = cumulativeByProduct.get(productId) ?? 0;
        const currentCumulative = previousCumulative + dailySummary.netSalesMilliunits;
        cumulativeByProduct.set(productId, currentCumulative);

        report.rows.push({
          businessDate: dateStr,
          status: dailySummary.status,
          missingFields: dailySummary.missingFields,
          shiftsCount: dailySummary.shiftsCount,
          rspPaise: dailySummary.rspPaise,
          changedWithinDay: dailySummary.changedWithinDay,
          tankOpeningStockL: dailySummary.openingStockL,
          tankClosingStockL: dailySummary.closingStockL,
          receiptsL: dailySummary.receiptsL,
          availableStockL: dailySummary.availableStockL,
          meterSalesL: dailySummary.meterSalesL,
          testingL: dailySummary.testingL,
          grossSalesL: dailySummary.grossSalesL,
          netSalesL: dailySummary.netSalesL,
          dailySalesL: dailySummary.netSalesL,
          cumulativeSalesL: currentCumulative / 1000,
          theoreticalClosingL: dailySummary.theoreticalClosingL,
          physicalClosingL: dailySummary.physicalClosingL,
          varianceL: dailySummary.varianceL,
          tankReadings: dailySummary.tankReadings,
          nozzleReadings: dailySummary.nozzleReadings,
        });
      }
    }
    
    for (const report of productMap.values()) {
      let totalMeterSalesL = 0;
      let totalTestingL = 0;
      let totalNetSalesL = 0;
      let totalReceiptsL = 0;
      let totalVarianceL = 0;

      for (const row of report.rows) {
        totalMeterSalesL += row.meterSalesL;
        totalTestingL += row.testingL;
        totalNetSalesL += row.netSalesL;
        totalReceiptsL += row.receiptsL;
      }

      const nonNoEntryRows = report.rows.filter((r: any) => r.status !== "NO_ENTRY");
      if (nonNoEntryRows.length > 0) {
        const latestRow = nonNoEntryRows[nonNoEntryRows.length - 1];
        totalVarianceL = latestRow.varianceL;
      }

      report.totals = {
        totalMeterSalesL,
        totalTestingL,
        totalNetSalesL,
        totalReceiptsL,
        totalVarianceL,
      };
    }

    return Array.from(productMap.values());
  }

  static getEmptyReport(
    outletId: string,
    outletName: string,
    month: string,
    cutoffMode: 'MONTH_END' | 'SELECTED_DATE' | 'LATEST_DATA',
    latestDataDate: string | null
  ): MonthlyOperationsReport {
    return {
      outletId,
      outletName,
      month,
      cutoffMode,
      cutoffDate: '',
      latestDataDate,
      productSections: [],
      dgSection: { rows: [], totals: { totalRunningMinutes: 0, totalRunningHoursStr: '0:00', totalHsdConsumedMilliunits: 0, totalHsdConsumedStr: '0.000', totalAmountPaise: 0, totalAmountStr: '0.00' } },
      dgSummary: { totalLogs: 0, totalRunHours: 0, totalDieselConsumedLitres: 0, averageDailyRunHours: 0, totalGridFailureMinutes: 0, totalRunningMinutes: 0, totalRunningHoursStr: '0:00' },
      fuelSummary: { totalShiftsCount: 0, totalSalesPaise: null },
      breakdownSummary: { totalTickets: 0, openTickets: 0, resolvedTickets: 0 },
      hrSummary: { totalStaff: 0, presentDaysCount: 0 },
    };
  }
}

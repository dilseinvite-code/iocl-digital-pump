import { describe, expect, it } from 'vitest';
import type { DailyFuelSummary } from '../src/shared/types';
import type { CocoComplianceMergedItem } from '../src/shared/cocoComplianceUtils';
import { buildWhatsAppPreview, emptyAlertCounts, formatWhatsAppDraft, todayInIST, previousBusinessDate, isWhatsAppBusinessDate, compliancePriority, complianceDeadlineStats, formatExpandedWhatsAppDraft, formatDueTiming, alertAudience, buildOperationalAlertPreview, emptyOperationsCounts } from '../src/shared/whatsappAlertPreview';

const today = '2026-12-01';
function record(fields: Partial<CocoComplianceMergedItem> = {}): CocoComplianceMergedItem {
  return {
    outletId: 'outlet-a', categoryCode: 'PESO_LICENCE', categoryName: 'Licence',
    complianceStatus: 'VALID', documentValidityStatus: 'VALID', statusYesNo: 'YES',
    validityDueDate: null, paymentStatus: 'NOT_APPLICABLE', hasDiscrepancy: false,
    linkedModuleData: null,
    ...fields,
  } as CocoComplianceMergedItem;
}
const preview = (...items: CocoComplianceMergedItem[]) => buildWhatsAppPreview('outlet-a', items, today);

describe('WhatsApp alert preview', () => {
  it('uses the Indian calendar date across midnight', () => {
    expect(todayInIST(new Date('2026-11-30T19:00:00Z'))).toBe(today);
  });
  it('counts expired and expiring validity using the report date, including today', () => {
    const result = preview(
      record({ documentValidityStatus: 'EXPIRED', validityDueDate: '2026-11-30' }),
      record({ categoryCode: 'FIRE_LICENCE', documentValidityStatus: 'EXPIRING_SOON', validityDueDate: today }),
      record({ categoryCode: 'CONTRACT', documentValidityStatus: 'EXPIRING_SOON', validityDueDate: '2026-12-31' }),
    );
    expect(result.counts).toEqual({ ...emptyAlertCounts(), expired: 1, expiring: 2 });
  });
  it('does not treat paid recurring bills as expired licences', () => {
    expect(preview(record({ categoryCode: 'ELECTRICITY_BILL', documentValidityStatus: 'EXPIRED', validityDueDate: '2026-11-30', paymentStatus: 'PAID' })).counts).toEqual(emptyAlertCounts());
  });
  it('counts overdue recurring payment once, not as a document expiry', () => {
    expect(preview(record({ categoryCode: 'LEASE_RENT', documentValidityStatus: 'EXPIRED', validityDueDate: '2026-11-30', paymentStatus: 'OVERDUE' })).counts).toEqual({ ...emptyAlertCounts(), paymentOverdue: 1 });
  });
  it('separates pending approval from a payment reminder', () => {
    const item = record({ categoryCode: 'WAGES_INCENTIVES_MISC', paymentStatus: 'PENDING', linkedModuleData: { reportStatusLabel: 'Pending Approval' } as CocoComplianceMergedItem['linkedModuleData'] });
    expect(preview(item).counts).toEqual({ ...emptyAlertCounts(), approvalPending: 1 });
  });
  it('keeps invalid, missing or discrepant records separate from candidate reminders', () => {
    expect(preview(
      record({ documentValidityStatus: 'EXPIRED', validityDueDate: '2026-02-30' }),
      record({ categoryCode: 'TAX', paymentStatus: 'OVERDUE', hasDiscrepancy: true }),
      record({ categoryCode: 'CONTRACT', complianceStatus: 'NOT_RECORDED' }),
      record({ categoryCode: 'NA', complianceStatus: 'NOT_APPLICABLE', paymentStatus: 'OVERDUE' }),
    ).counts).toEqual({ ...emptyAlertCounts(), review: 3 });
  });
  it('rejects other outlet data and invalid dates', () => {
    expect(() => preview(record({ outletId: 'outlet-b' }))).toThrow('Unexpected outlet');
    expect(() => buildWhatsAppPreview('outlet-a', [], '2026-02-30')).toThrow('Invalid report date');
  });
  it('deduplicates category events and excludes sensitive and review data from message copy', () => {
    const item = record({ documentValidityStatus: 'EXPIRED', validityDueDate: '2026-11-30', responsiblePerson: 'private-name', referenceNumber: 'private-ref', amountPaise: 123456 });
    const result = preview(item, item);
    expect(result.counts.expired).toBe(1);
    const message = formatWhatsAppDraft({ ...result.counts, review: 3 }, today);
    expect(message).toContain('Expired document / validity: 1');
    expect(message).not.toMatch(/private-name|private-ref|123456|Needs data review/);
  });
});

describe('expanded hierarchy-aware action brief', () => {
  const yesterday = '2026-11-30';
  const operational = (patch: Partial<DailyFuelSummary> = {}): DailyFuelSummary => ({
    outletId:'outlet-a', businessDate:yesterday, status:'IN_PROGRESS', operationalDsrStatus:'IN_PROGRESS',
    financialReconciliationStatus:'PENDING', shiftsCount:1,
    shifts:[{id:'shift-a',status:'OPEN',businessDate:yesterday}],
    completion:{expectedTanks:3,openingTankReadings:3,closingTankReadings:1,expectedNozzles:5,nozzleMeterReadings:3,unavailableNozzles:1,pendingReceipts:2,reconciliationComplete:false,uncalibratedTanksCount:1},
    ...patch,
  } as DailyFuelSummary);

  it('uses the previous IST calendar day across month/year boundaries', () => {
    expect(previousBusinessDate(today)).toBe(yesterday);
    expect(previousBusinessDate('2027-01-01')).toBe('2026-12-31');
  });
  it('accepts today and past valid IST dates but rejects future and invalid dates', () => {
    expect(isWhatsAppBusinessDate('2027-01-02','2027-01-02')).toBe(true);
    expect(isWhatsAppBusinessDate('2026-12-31','2027-01-02')).toBe(true);
    for (const invalid of ['', '2027-01-03', '2026-02-30', '02/01/2027']) expect(isWhatsAppBusinessDate(invalid,'2027-01-02')).toBe(false);
    const current = formatExpandedWhatsAppDraft({ reportDate:today,businessDate:today,audience:'Outlet',outlets:1,affectedOutlets:1,counts:emptyAlertCounts(),rows:[],operations:emptyOperationsCounts() });
    expect(current).toContain('DAILY OPERATIONS — '+today);
    expect(current).toContain('recorded progress is provisional');
  });
  it('separates urgent, near-term and planned deadline details', () => {
    const result = preview(
      record({documentValidityStatus:'EXPIRED',validityDueDate:'2026-11-29'}),
      record({categoryCode:'FIRE_EXTINGUISHER_REFILLING',documentValidityStatus:'EXPIRING_SOON',validityDueDate:today}),
      record({categoryCode:'SERVICE_PROVIDER_CONTRACT',documentValidityStatus:'EXPIRING_SOON',validityDueDate:'2026-12-08'}),
      record({categoryCode:'WEIGHTS_MEASURES_STAMPING',documentValidityStatus:'EXPIRING_SOON',validityDueDate:'2026-12-09'}),
    );
    expect(result.rows.map(r=>compliancePriority(r,today))).toEqual(['Urgent','Urgent','Attention','Planned']);
    expect(complianceDeadlineStats(result.rows,today)).toEqual({urgent:2,dueToday:1,dueWithin7:1});
    expect(formatDueTiming('2026-11-29',today)).toBe('2 days overdue');
  });
  it('adds recorded service actions but not missing service dates or duplicate payment actions', () => {
    expect(preview(
      record({categoryCode:'GENERATOR_MAINTENANCE',complianceStatus:'ACTION_REQUIRED',actionRequired:'Service required'}),
      record({categoryCode:'WATER_COOLER_MAINTENANCE',complianceStatus:'ACTION_REQUIRED',actionRequired:'Service dates missing'}),
      record({categoryCode:'ELECTRICITY_BILL',complianceStatus:'ACTION_REQUIRED',paymentStatus:'PENDING'}),
    ).counts).toEqual({...emptyAlertCounts(),actionRequired:1,review:1,paymentPending:1});
  });
  it('uses recorded reading gaps, excluding authorised nozzle unavailability', () => {
    expect(buildOperationalAlertPreview(operational(),'outlet-a',yesterday,true)).toEqual({
      ...emptyOperationsCounts(),dsrIncomplete:1,openShifts:1,tankReadings:2,nozzleReadings:1,pendingReceipts:2,stockReconciliation:1,uncalibratedTanks:1,financePending:1,
    });
  });
  it('keeps complete operational DSR independent of pending finance, and hides financial exceptions without permission', () => {
    const completed = operational({
      status:'COMPLETE',operationalDsrStatus:'COMPLETED',
      shifts:[{...operational().shifts[0],status:'CLOSED'}],
      completion:{...operational().completion,closingTankReadings:3,nozzleMeterReadings:4,pendingReceipts:0,reconciliationComplete:true,uncalibratedTanksCount:0},
    });
    expect(buildOperationalAlertPreview(completed,'outlet-a',yesterday,true)).toEqual({...emptyOperationsCounts(),financePending:1});
    expect(buildOperationalAlertPreview(completed,'outlet-a',yesterday,false)).toEqual(emptyOperationsCounts());
    expect(buildOperationalAlertPreview({...completed,financialReconciliationStatus:'UNKNOWN'},'outlet-a',yesterday,true)).toEqual({...emptyOperationsCounts(),financeUnknown:1});
  });
  it('labels no-entry as no recorded shift without inventing missing readings or financial dues', () => {
    expect(buildOperationalAlertPreview(operational({status:'NOT_STARTED',operationalDsrStatus:'NOT_STARTED',shiftsCount:0,shifts:[],financialReconciliationStatus:'NOT_STARTED'}),'outlet-a',yesterday,true)).toEqual({...emptyOperationsCounts(),noEntry:1});
  });
  it('rejects mismatched or malformed daily summary evidence', () => {
    expect(()=>buildOperationalAlertPreview(operational({outletId:'other'}),'outlet-a',yesterday,true)).toThrow('Unexpected DSR outlet/date');
    expect(()=>buildOperationalAlertPreview(operational(),'outlet-a',today,true)).toThrow('Unexpected DSR outlet/date');
    expect(()=>buildOperationalAlertPreview(operational({completion:{...operational().completion,pendingReceipts:NaN}}),'outlet-a',yesterday,true)).toThrow('Incomplete operational count');
    expect(()=>buildOperationalAlertPreview(operational({shifts:[]}),'outlet-a',yesterday,true)).toThrow('Incomplete shift evidence');
  });
  it('produces outlet deadlines using only controlled labels, and aggregate officer messages', () => {
    const p = preview(
      record({documentValidityStatus:'EXPIRED',validityDueDate:'2026-11-29',categoryName:'private-person',referenceNumber:'private-id',amountPaise:123456}),
      record({categoryCode:'CUSTOM_A',categoryName:'private-custom',documentValidityStatus:'EXPIRING_SOON',validityDueDate:'2026-12-02'}),
    );
    const base = {reportDate:today,businessDate:yesterday,outlets:1,affectedOutlets:1,counts:p.counts,rows:p.rows,operations:buildOperationalAlertPreview(operational(),'outlet-a',yesterday,true)};
    const outlet = formatExpandedWhatsAppDraft({...base,audience:'Outlet'});
    expect(outlet).toContain('PESO Licence');
    expect(outlet).toContain('2 days overdue');
    expect(outlet).toContain('Pending fuel receipt records: 2');
    expect(outlet).not.toMatch(/private-person|private-id|private-custom|123456/);
    const officer = formatExpandedWhatsAppDraft({...base,audience:alertAudience(['FIELD_OFFICER'],true,false)});
    expect(officer).toContain('Field Officer exception brief');
    expect(officer).not.toContain('PESO Licence');
  });
  it('does not claim an officer audience for single-outlet previews', () => {
    expect(alertAudience(['DIVISIONAL_HEAD'],false,false)).toBe('Outlet');
    expect(alertAudience(['DIVISIONAL_HEAD'],true,false)).toBe('Divisional Head');
    expect(alertAudience(['ADMIN'],true,true)).toBe('Global Admin');
  });
});

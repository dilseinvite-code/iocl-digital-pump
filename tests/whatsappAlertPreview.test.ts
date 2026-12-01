import { describe, expect, it } from 'vitest';
import type { CocoComplianceMergedItem } from '../src/shared/cocoComplianceUtils';
import { buildWhatsAppPreview, emptyAlertCounts, formatWhatsAppDraft, todayInIST } from '../src/shared/whatsappAlertPreview';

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

import { describe, expect, it } from 'vitest';
import { documentRecordSource, documentRecordGroup, assetInspectionCategory } from '../src/frontend/pages/documentRecordSources';
import { STANDARD_COCO_CATEGORIES } from '../src/shared/cocoComplianceUtils';

describe('Unified compliance record navigation', () => {
  it('routes source entries to their owning module even for legacy manual or missing records', () => {
    for (const [code, path] of Object.entries({ PROPERTY_TAX: '/municipal-taxes', WATER_BILL: '/municipal-taxes', LEASE_RENT: '/nfr', ELECTRICITY_BILL: '/utilities' })) {
      expect(documentRecordSource({ categoryCode: code })).toMatchObject({ path, permission: expect.any(String) });
    }
    expect(documentRecordSource({categoryCode: 'SERVICE_PROVIDER_CONTRACT'})).toMatchObject({master: 'agreements', preset: 'SERVICE_PROVIDER'});
    expect(documentRecordSource({categoryCode: 'LAND_LEASE'})).toMatchObject({master: 'agreements', preset: 'LAND_LEASE'});
    expect(documentRecordSource({categoryCode: 'WAGES_INCENTIVES_MISC'})).toMatchObject({master: 'claims'});
  });
  it('keeps asset service evidence separate from equipment inspections and licences editable', () => {
    for (const code of ['GENERATOR_MAINTENANCE','WATER_COOLER_MAINTENANCE','POS_AUTOMATION','CCTV_HEALTH_STATUS']) {
      expect(assetInspectionCategory(code)).toBe(true);
      expect(documentRecordGroup(code)).toBe('Maintenance');
      expect(documentRecordSource({categoryCode: code})).toBeNull();
    }
    expect(documentRecordSource({categoryCode: 'PESO_LICENCE'})).toBeNull();
    expect(documentRecordSource({categoryCode: 'BIOMETRIC_ATTENDANCE'})).toBeNull();
    expect(STANDARD_COCO_CATEGORIES.every(cat => documentRecordGroup(cat.code) !== 'Other')).toBe(true);
  });
});

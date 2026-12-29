import type { CocoComplianceMergedItem } from '../../shared/cocoComplianceUtils';
import { PERMISSIONS } from '../../shared/constants';

type SourceAction = {
  label: string;
  path?: string;
  permission?: string;
  master?: 'agreements' | 'claims' | 'inspections';
  preset?: 'LAND_LEASE' | 'SERVICE_PROVIDER' | 'WAGES_INCENTIVES_MISC';
};

export function documentRecordSource(item: Pick<CocoComplianceMergedItem, 'categoryCode'>): SourceAction | null {
  switch (item.categoryCode) {
    case 'PROPERTY_TAX': case 'WATER_BILL':
      return { label: 'Municipal taxes', path: '/municipal-taxes', permission: PERMISSIONS.MUNICIPAL_TAXES_READ };
    case 'LEASE_RENT':
      return { label: 'Lease & rent', path: '/nfr', permission: PERMISSIONS.NFR_READ };
    case 'ELECTRICITY_BILL':
      return { label: 'Utility bills', path: '/utilities', permission: PERMISSIONS.UTILITIES_READ };
    case 'LAND_LEASE':
      return { label: 'Land agreements', master: 'agreements', preset: 'LAND_LEASE' };
    case 'SERVICE_PROVIDER_CONTRACT':
      return { label: 'Service agreements', master: 'agreements', preset: 'SERVICE_PROVIDER' };
    case 'WAGES_INCENTIVES_MISC':
      return { label: 'Claims & settlements', master: 'claims', preset: 'WAGES_INCENTIVES_MISC' };
    default: return null;
  }
}

export function assetInspectionCategory(code: string): boolean {
  return ['WATER_COOLER_MAINTENANCE', 'POS_AUTOMATION', 'GENERATOR_MAINTENANCE', 'CCTV_HEALTH_STATUS'].includes(code);
}

export function documentRecordGroup(code: string): string {
  if (['PESO_LICENCE', 'WEIGHTS_MEASURES_STAMPING', 'FIRE_EXTINGUISHER_REFILLING'].includes(code)) return 'Licences & safety';
  if (['PROPERTY_TAX', 'WATER_BILL', 'ELECTRICITY_BILL', 'LEASE_RENT'].includes(code)) return 'Bills & rent';
  if (['LAND_LEASE', 'SERVICE_PROVIDER_CONTRACT', 'WAGES_INCENTIVES_MISC', 'BIOMETRIC_ATTENDANCE'].includes(code)) return 'Agreements & staff';
  if (assetInspectionCategory(code)) return 'Maintenance';
  return 'Other';
}

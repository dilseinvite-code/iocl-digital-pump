import { PERMISSIONS, ROLES } from './constants';
import type { UserContext } from './types';

// Narrow CNG-only delegation: CSP managers with existing CNG operations
// authority may configure sales totalizers in their assigned outlet scope.
// Never grant the unrelated liquid nozzle/infrastructure master permission.
export function canConfigureCngMeters(user: Pick<UserContext, 'roles' | 'permissions' | 'primaryScope' | 'isGlobalScope'> | null | undefined): boolean {
  if (!user) return false;
  return user.roles.includes(ROLES.ADMIN) ||
    user.permissions.includes(PERMISSIONS.NOZZLES_WRITE) ||
    (user.roles.includes(ROLES.CSP_MANAGER) &&
      user.primaryScope === 'OUTLET' && !user.isGlobalScope &&
      user.permissions.includes(PERMISSIONS.CNG_OPERATIONS_READ) &&
      user.permissions.includes(PERMISSIONS.CNG_OPERATIONS_WRITE));
}

export type CngSupplyMode = 'PIPELINE' | 'CASCADE';
export interface CngMeterConfig { id: string; label: string; }
export interface CngConfiguration { supplyMode: CngSupplyMode; meters: CngMeterConfig[]; updatedAt: string; }
export interface CngMeterEntry { meterId: string; openingKg: string; closingKg: string; }
export interface CngCascadeReceipt { reference: string; receivedKg: string; }
export interface CngEvidence {
  readings: CngMeterEntry[];
  gridIntakeKg: string;
  openingStockKg: string;
  closingStockKg: string;
  receipts: CngCascadeReceipt[];
  notes: string;
}
export type CngWorkstreamStatus = 'PENDING' | 'COMPLETED';
export interface CngShiftWorkstream extends CngConfiguration {
  shiftId: string;
  outletId: string;
  status: CngWorkstreamStatus;
  revision: number;
  evidence: CngEvidence | null;
  netSalesKgMilliunits: number | null;
  pricePaisePerUnit: number;
  writable: boolean;
  suggestedOpenings: Record<string,string>;
  replacementConfiguration?: CngConfiguration;
}
export interface CngShiftSummary {
  status: CngWorkstreamStatus;
  supplyMode: CngSupplyMode | 'LEGACY_MFM';
  netSalesKgMilliunits: number | null;
  revenuePaise: number | null;
}
export interface CngDailyDsr {
  status: CngWorkstreamStatus;
  completedShifts: number;
  expectedShifts: number;
  netSalesKgMilliunits: number;
  revenuePaise: number;
}

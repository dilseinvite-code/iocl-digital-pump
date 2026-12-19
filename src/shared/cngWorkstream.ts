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

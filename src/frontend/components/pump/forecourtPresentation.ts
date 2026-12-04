import type { Dispenser, Nozzle, Tank } from '../../../shared/types';
import type { ForecourtAssignment, ForecourtDuty, ForecourtOperations } from '../../../shared/forecourt';

export type StatusTone = 'muted' | 'good' | 'warning' | 'danger';
export type DisplayStatus = { label: string; tone: StatusTone };

/** Never infer live operation from an ACTIVE master or missing shift records. */
export function nozzleDisplayStatus(
  nozzle: Nozzle | undefined,
  dispenser: Dispenser | undefined,
  tank: Tank | undefined,
  assignments: ForecourtAssignment[],
  duty: ForecourtDuty | null,
  ops: ForecourtOperations | null,
  canDuty: boolean,
): { equipment: DisplayStatus; availability: DisplayStatus; personnel: DisplayStatus; mappingValid: boolean } {
  const mappingValid = !!nozzle && !!dispenser && !!tank &&
    nozzle.dispenserId === dispenser.id && nozzle.tankId === tank.id &&
    nozzle.outletId === dispenser.outletId && nozzle.outletId === tank.outletId &&
    nozzle.productId === tank.productId && (!nozzle.integrityStatus || nozzle.integrityStatus === 'VALID');
  const worker = assignments.length === 1 ? assignments[0] : null;
  const equipment: DisplayStatus = !nozzle ? {label:'Not configured',tone:'muted'}
    : !mappingValid ? {label:'Mapping warning',tone:'danger'}
    : nozzle.status !== 'ACTIVE' ? {label:nozzle.status,tone:'danger'}
    : dispenser!.status !== 'ACTIVE' ? {label:'DU '+dispenser!.status,tone:'danger'}
    : tank!.status !== 'ACTIVE' ? {label:'Tank '+tank!.status,tone:'danger'}
    : {label:'Active master',tone:'good'};
  const unavailable = nozzle && ops?.unavailable?.find(u => u.nozzleId === nozzle.id);
  const availability: DisplayStatus = !nozzle ? {label:'Not configured',tone:'muted'}
    : unavailable ? {label:'Unavailable in shift',tone:'danger'}
    : !ops?.unavailable ? {label:'Availability unknown',tone:'muted'}
    : !ops.shiftStatus ? {label:'Shift not opened',tone:'muted'}
    : {label:'No outage recorded',tone:'muted'};
  const personnel: DisplayStatus = !nozzle ? {label:'Not configured',tone:'muted'}
    : !canDuty ? {label:'Duty restricted',tone:'muted'}
    : !duty ? {label:'Duty unknown',tone:'muted'}
    : assignments.length > 1 ? {label:'Assignment conflict',tone:'danger'}
    : worker && (worker.rosterStatus !== 'SCHEDULED' || worker.staffStatus !== 'ACTIVE') ? {label:'Assignment needs review',tone:'warning'}
    : worker ? {label:worker.staffName,tone:'good'}
    : {label:'Unassigned',tone:'warning'};
  return {equipment, availability, personnel, mappingValid};
}

export function missingStockLabel(ops: ForecourtOperations | null, canOps: boolean, failed: boolean, noSelection = false): string {
  if (!canOps) return 'Stock access restricted';
  if (failed) return 'Stock data unavailable';
  if (noSelection) return 'Select a date and shift';
  if (!ops) return 'Loading recorded stock…';
  if (ops.stock === null) return 'Stock access restricted';
  if (!ops.shiftStatus) return 'Selected shift not opened';
  return 'No stock reading in this shift';
}

export function stockFillPercentage(volumeMilli: number, capacityLitres: number): number | null {
  if (!Number.isFinite(volumeMilli) || volumeMilli < 0 || !Number.isFinite(capacityLitres) || capacityLitres <= 0) return null;
  return volumeMilli / 1000 / capacityLitres * 100;
}

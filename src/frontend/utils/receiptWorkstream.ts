import type { DailyFuelSummary, OperationalShift } from '../../shared/types';

/** Presentation of verified server status; never infer approval from an empty receipt list. */
export function receiptWorkstream(summary: Pick<DailyFuelSummary,'shifts'|'shiftsCount'|'deferredReceiptClosureAvailable'|'financialReconciliationStatus'|'independentReceiptWorkflow'>) {
  const shifts=summary.shifts;
  if(summary.independentReceiptWorkflow){
    const overall=!summary.shiftsCount?'NOT STARTED':shifts.length!==summary.shiftsCount?'STATUS UNAVAILABLE':shifts.some(s=>s.overallClosureStatus==='REVIEW_REQUIRED')?'REVIEW REQUIRED':shifts.every(s=>s.overallClosureStatus==='CLOSED')?'CLOSED':shifts.some(s=>!s.overallClosureStatus)?'STATUS UNAVAILABLE':'PENDING';
    return {status:'INDEPENDENT',description:'Record and review tanker deliveries in the independent register. Receipt and final stock review do not block shift closure.',overall};
  }
  if (!summary.shiftsCount) return {status:'NOT STARTED',description:'Open a shift to record deliveries. No separate approval has been started.',overall:'NOT STARTED'};
  const legacy=shifts.filter(s=>s.status!=='OPEN'&&!s.deferredReceiptStatus);
  const active=shifts.filter(s=>s.status==='OPEN'||s.deferredReceiptStatus);
  if(!active.length && legacy.length===summary.shiftsCount) {
    return {status:'HISTORICAL · READ-ONLY',description:'These shifts were closed without separate receipt approval. Saved deliveries are available for review; no reopening or backfilled approval.',overall:summary.financialReconciliationStatus==='COMPLETED'&&!shifts.some(s=>s.cngOperations?.status==='PENDING'&&s.cngOperations.supplyMode!=='LEGACY_MFM')?'CLOSED':'PENDING'};
  }
  if(shifts.some(s=>s.deferredReceiptStatus==='REVIEW_REQUIRED'))return {status:'REVIEW REQUIRED',description:'Receipt approval requires authorized review. Do not retry until the saved status is verified.',overall:'REVIEW REQUIRED'};
  if(!summary.deferredReceiptClosureAvailable || shifts.length!==summary.shiftsCount) return {status:'STATUS UNAVAILABLE',description:'Independent receipt status could not be verified. Refresh saved records before closing.',overall:'STATUS UNAVAILABLE'};
  if(shifts.some(s=>s.status==='OPEN'||s.deferredReceiptStatus==='PENDING'))return {status:'PENDING',description:'Record each tanker delivery, complete dips and approve receipts or confirm no delivery separately.',overall:'PENDING'};
  if(active.every(s=>s.deferredReceiptStatus==='COMPLETED'))return {status:'COMPLETED',description:legacy.length?'Independent receipt approvals complete; historical shifts remain read-only.':'Receipt approval complete and final stock saved.',overall:summary.financialReconciliationStatus==='COMPLETED'&&!shifts.some(s=>s.cngOperations?.status==='PENDING'&&s.cngOperations.supplyMode!=='LEGACY_MFM')?'CLOSED':'PENDING'};
  return {status:'STATUS UNAVAILABLE',description:'Receipt approval status could not be verified.',overall:'STATUS UNAVAILABLE'};
}

export function receiptShiftStatus(shift: Pick<OperationalShift,'status'|'deferredReceiptStatus'|'historicalReceiptCorrection'>): string {
  if(shift.historicalReceiptCorrection?.status==='PENDING')return 'HISTORICAL CORRECTION PENDING';
  if(shift.deferredReceiptStatus==='REVIEW_REQUIRED') return 'REVIEW REQUIRED';
  if(shift.deferredReceiptStatus==='PENDING') return 'RECEIPTS PENDING';
  if(shift.deferredReceiptStatus==='COMPLETED') return 'RECEIPTS APPROVED';
  return shift.status==='OPEN'?'OPEN · RECEIPTS PENDING':'HISTORICAL · READ-ONLY';
}
export function receiptWorkQueue(shifts: OperationalShift[],outletId:string) {
  return shifts.filter(s=>s.outletId===outletId&&(s.status==='OPEN'||s.deferredReceiptStatus==='PENDING'||s.deferredReceiptStatus==='REVIEW_REQUIRED'));
}

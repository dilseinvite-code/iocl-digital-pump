import type { DailyFuelSummary, OperationalShift } from '../../shared/types';

/** Presentation of verified server status; never infer approval from an empty receipt list. */
export function receiptWorkstream(summary: Pick<DailyFuelSummary,'shifts'|'shiftsCount'|'deferredReceiptClosureAvailable'|'financialReconciliationStatus'|'independentReceiptWorkflow'|'dailyStockReconciliation'>) {
  const shifts=summary.shifts;
  if(summary.independentReceiptWorkflow){
    const overall=!summary.shiftsCount?'NOT STARTED':shifts.length!==summary.shiftsCount?'STATUS UNAVAILABLE':shifts.some(s=>s.overallClosureStatus==='REVIEW_REQUIRED')?'REVIEW REQUIRED':shifts.every(s=>s.overallClosureStatus==='CLOSED')?'CLOSED':shifts.some(s=>!s.overallClosureStatus)?'STATUS UNAVAILABLE':'PENDING';
    const stock=summary.dailyStockReconciliation;
    if(stock?.status==='CALCULATED')return {status:'DAILY STOCK RECONCILED',description:'Verified daily stock calculation complete. Historical shift approval records are unchanged.',overall};
    if(stock?.status==='PENDING')return {status:'DAILY STOCK PENDING',description:stock.reason,overall};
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

/** Only use a fresh, outlet/date/shift-matched day response. Never overwrite
 * the original shift approval field or infer completion from an empty register. */
export function verifiedStockDay(shift:OperationalShift|undefined,day:DailyFuelSummary|null|undefined){
  if(!shift||!day||!shift.independentReceiptWorkflow||day.independentReceiptWorkflow!==true||day.outletId!==shift.outletId||day.businessDate!==shift.businessDate||day.shiftsCount!==day.shifts.length||new Set(day.shifts.map(s=>s.id)).size!==day.shifts.length||!day.shifts.some(s=>s.id===shift.id&&s.businessDate===shift.businessDate&&s.status===shift.status))return undefined;
  return day;
}
export function stockDayState(shift:OperationalShift|undefined,day:DailyFuelSummary|null|undefined):'CALCULATED'|'PENDING'|'UNVERIFIED'|'LEGACY'{
  if(!shift?.independentReceiptWorkflow)return 'LEGACY';
  const verified=verifiedStockDay(shift,day);
  if(!verified)return 'UNVERIFIED';
  if(verified.dailyStockReconciliation?.status==='PENDING')return 'PENDING';
  if(verified.dailyStockReconciliation?.status==='CALCULATED'&&verified.completion.reconciliationComplete&&verified.shifts.every(s=>s.status==='CLOSED'||s.status==='LOCKED'))return 'CALCULATED';
  return 'UNVERIFIED';
}
export function stockShiftLabel(shift:OperationalShift,day:DailyFuelSummary|null|undefined,receiptOnly=false){
  const state=stockDayState(shift,day);
  if(state==='CALCULATED')return shift.status+' · DAILY STOCK RECONCILED';
  if(state==='PENDING')return shift.status+' · DAILY STOCK PENDING';
  if(state==='UNVERIFIED')return shift.status+' · CHECK DAILY STOCK';
  return receiptOnly?receiptShiftStatus(shift):shift.deferredReceiptStatus==='PENDING'?'READINGS CLOSED · RECEIPTS PENDING':shift.deferredReceiptStatus==='REVIEW_REQUIRED'?'RECEIPTS REVIEW REQUIRED':shift.status;
}

import type { DailyFuelSummary } from '../../shared/types';

export type WorkDeskIndicator = {label:string; detail:string; state:'complete'|'pending'|'unrecorded'};

// Read-only presentation of saved daily summary; no readiness decisions or writes.
export function getWorkDeskIndicators(summary: DailyFuelSummary): WorkDeskIndicator[] {
  const c = summary.completion;
  const count = (label:string, actual:number, expected:number):WorkDeskIndicator => ({
    label, detail: expected > 0 ? actual+' / '+expected : 'No expected readings recorded',
    state: expected === 0 ? 'unrecorded' : actual >= expected ? 'complete' : 'pending',
  });
  const hasShifts = summary.shiftsCount > 0;
  const daily=summary.dailyStockReconciliation;
  const dailyDone=daily?.status==='CALCULATED'&&c.reconciliationComplete;
  const dailyState=dailyDone?'complete':daily?.status==='PENDING'?'pending':'unrecorded';
  return [
    count('Opening tank dips',c.openingTankReadings,c.expectedTanks),
    count('Nozzle meters / unavailable',c.nozzleMeterReadings + c.unavailableNozzles,c.expectedNozzles),
    {label:summary.independentReceiptWorkflow?'Independent fuel receipts':'Fuel receipts',detail:summary.independentReceiptWorkflow?(dailyDone?'Reviewed daily evidence included':daily?.status==='PENDING'?'Review daily receipt evidence':'Separate register'):c.totalReceipts===0?'None recorded':c.completedReceipts+' / '+c.totalReceipts,
      state:summary.independentReceiptWorkflow?dailyState:c.totalReceipts===0?'unrecorded':c.pendingReceipts===0 && c.completedReceipts===c.totalReceipts?'complete':'pending'},
    count('Closing tank dips',c.closingTankReadings,c.expectedTanks),
    {label:summary.independentReceiptWorkflow?'DSR stock review':'Stock reconciliation',detail:summary.independentReceiptWorkflow?(dailyDone?'Daily stock reconciled':daily?.status==='PENDING'?daily.reason:c.reconciliationComplete?'Saved shift stock review':'Check daily stock status'):!hasShifts?'No shift recorded':c.reconciliationComplete?'Recorded complete':'Pending',
      state:summary.independentReceiptWorkflow?dailyState:!hasShifts?'unrecorded':c.reconciliationComplete?'complete':'pending'},
    {label:'Shift closure',detail:summary.independentReceiptWorkflow?summary.shifts.filter(s=>s.overallClosureStatus==='CLOSED').length+' / '+summary.shiftsCount+' closed':!hasShifts?'No shift recorded':summary.shifts.filter(s=>s.status!=='OPEN').length+' / '+summary.shiftsCount+' not open',
      state:!hasShifts?'unrecorded':summary.shifts.length===summary.shiftsCount && summary.shifts.every(s=>summary.independentReceiptWorkflow?s.overallClosureStatus==='CLOSED':s.status==='CLOSED'||s.status==='LOCKED')?'complete':'pending'}
  ];
}

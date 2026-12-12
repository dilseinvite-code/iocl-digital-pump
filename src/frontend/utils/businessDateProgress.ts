import type { DailyOperationsShiftWorkspace, DailyShiftSummaryItem } from '../../shared/types';
export type ProgressStatus='COMPLETE'|'PENDING'|'CLOSED'|'REVIEW REQUIRED'|'UNAVAILABLE'|'READ ONLY'|'NOT APPLICABLE';
export type ProgressTask={id:string;label:string;status:ProgressStatus;detail:string;tab:string;section?:string};
const countStatus=(n:number,total:number):ProgressStatus=>total===0?'NOT APPLICABLE':n>=total?'COMPLETE':'PENDING';
export function shiftProgress(ws:DailyOperationsShiftWorkspace,s?:DailyShiftSummaryItem):ProgressTask[]{
 const shift=ws.shift;
 const historical=shift.historicalReceiptCorrection;
 const receiptState=historical?.status||shift.deferredReceiptStatus;
 const independent=shift.independentReceiptWorkflow===true||s?.independentReceiptWorkflow===true;
 const receipts=ws.receipts;
 const completed=receipts.filter(r=>r.status==='COMPLETED').length;
 const cancelled=receipts.filter(r=>r.status==='CANCELLED').length;
 const pending=receipts.length-completed-cancelled;
 const closed=shift.status==='CLOSED'||shift.status==='LOCKED';
 const receipt:ProgressStatus=receiptState==='REVIEW_REQUIRED'?'REVIEW REQUIRED':receiptState==='PENDING'?'PENDING':pending>0?(closed?'REVIEW REQUIRED':'PENDING'):receiptState==='COMPLETED'?'COMPLETE':closed?'READ ONLY':shift.status==='OPEN'?'PENDING':'UNAVAILABLE';
 const financial=s?.financialReconciliationStatus;
 const finance:ProgressStatus=financial==='COMPLETED'?'COMPLETE':financial==='PENDING'||financial==='NOT_STARTED'?'PENDING':financial==='REVIEW_REQUIRED'?'REVIEW REQUIRED':'UNAVAILABLE';
 const overall:ProgressStatus=independent?(shift.overallClosureStatus==='CLOSED'?'CLOSED':shift.overallClosureStatus==='REVIEW_REQUIRED'?'REVIEW REQUIRED':shift.overallClosureStatus==='PENDING'?'PENDING':'UNAVAILABLE'):shift.overallClosureStatus==='REVIEW_REQUIRED'||historical?.status==='REVIEW_REQUIRED'?'REVIEW REQUIRED':historical?.status==='PENDING'?'PENDING':shift.overallClosureStatus==='PENDING'?'PENDING':shift.overallClosureStatus==='CLOSED'?'CLOSED':closed?'READ ONLY':shift.status==='OPEN'?'PENDING':'REVIEW REQUIRED';
 const coverage=(n:number|undefined,total:number|undefined)=>n===undefined||total===undefined?'Not verified':n+' / '+total+' saved';
 const covStatus=(n:number|undefined,total:number|undefined):ProgressStatus=>n===undefined||total===undefined?'UNAVAILABLE':countStatus(n,total);
 const meter=s?s.nozzleMeterReadings+s.unavailableNozzles:undefined;
 const cng=s?.cngOperations||shift.cngOperations;
 return [
  {id:'opening',label:'Opening tank readings',status:covStatus(s?.openingTankReadings,s?.expectedTanks),detail:coverage(s?.openingTankReadings,s?.expectedTanks),tab:'stock-ops',section:'OPENING'},
  {id:'meters',label:'Nozzle meter readings',status:covStatus(meter,s?.expectedNozzles),detail:coverage(meter,s?.expectedNozzles)+(s?.unavailableNozzles?' (includes '+s.unavailableNozzles+' unavailable)':''),tab:'daily-ops',section:'daily-nozzle-readings'},
  ...(!independent?[{id:'receipts',label:'Fuel receipt & decantation',status:receipt,detail:receipts.length+' TT · '+completed+' completed · '+pending+' pending · '+cancelled+' cancelled'+(receiptState==='PENDING'?' · approval pending':!receipts.length&&!closed?' · no delivery not yet confirmed':''),tab:'independent-fuel-receipts'}]:[]),
  {id:'closing',label:'Closing tank readings',status:covStatus(s?.closingTankReadings,s?.expectedTanks),detail:coverage(s?.closingTankReadings,s?.expectedTanks),tab:'stock-ops',section:'CLOSING'},
  ...(!independent?[{id:'stock',label:'Stock reconciliation',status:receiptState==='REVIEW_REQUIRED'?'REVIEW REQUIRED':receiptState==='PENDING'?'PENDING':!s?'UNAVAILABLE':s.reconciliationComplete?'COMPLETE':'PENDING',detail:receiptState==='PENDING'?'Provisional until receipt approval':s?.reconciliationComplete?'Saved reconciliation':'Review tank stock and variance',tab:'stock-ops',section:'RECONCILIATION'} as ProgressTask]:[]),
  ...(cng?[{id:'cng',label:'CNG operations',status:(cng.status==='COMPLETED'?'COMPLETE':'PENDING') as ProgressStatus,detail:cng.supplyMode,tab:'cng-ops'}]:[]),
  {id:'finance',label:'Financial reconciliation',status:finance,detail:financial?financial.replaceAll('_',' '):'Status not verified',tab:'financials',section:'reconciliation'},
  {id:'readings',label:'Daily readings closure',status:closed?'CLOSED':shift.status==='OPEN'?'PENDING':'REVIEW REQUIRED',detail:shift.status,tab:'daily-ops',section:'daily-shift-actions'},
  {id:'overall',label:'Overall shift closure',status:overall,detail:overall==='READ ONLY'?'Historical closure; separate approvals not verified':overall==='CLOSED'?(independent?'Readings and finance closed; receipt / DSR review separate':'Final closure recorded'):independent?'Check readings, finance and applicable CNG':'Check all applicable workstreams',tab:'daily-ops',section:'daily-shift-actions'}
 ];
}

// COCO brochure, 15 Dec 2023, clause 23(B)/(G). The rate applicable from
// 100–450 KL is not a conventional progressive slab. CNG sales MT can be
// combined with liquid supplies KL where the applicable contract confirms it.
// Volume is thousandths of a litre (or kg); 1 KL/MT = 1,000,000 such units.
export const PAYROLL_SKILLS=['HIGHLY_SKILLED','SKILLED','SEMI_SKILLED','UNSKILLED','SECURITY_DGR'] as const;
export const PAYROLL_STAGES=['DRAFT','CSP','FIELD','DIVISIONAL_MANAGER','DIVISIONAL_HEAD','STATE_OFFICE','APPROVED','RETURNED','REJECTED'] as const;
export type PayrollStage=typeof PAYROLL_STAGES[number];
export const PAYROLL_STAGE_LABELS:Record<PayrollStage,string>={
 DRAFT:'CSP Manager – draft',CSP:'CSP / Service Provider',FIELD:'Field Officer',DIVISIONAL_MANAGER:'Divisional Manager',
 DIVISIONAL_HEAD:'Divisional Head',STATE_OFFICE:'State Office',APPROVED:'Finally approved',RETURNED:'Returned to preparer',REJECTED:'Rejected'
};
export const PAYROLL_APPROVALS=[
 {stage:'CSP',role:'CSP',permission:'payroll.csp.verify',next:'FIELD'},
 {stage:'FIELD',role:'FIELD_OFFICER',permission:'payroll.field.review',next:'DIVISIONAL_MANAGER'},
 {stage:'DIVISIONAL_MANAGER',role:'DIVISIONAL_MANAGER',permission:'payroll.division.review',next:'DIVISIONAL_HEAD'},
 {stage:'DIVISIONAL_HEAD',role:'DIVISIONAL_HEAD',permission:'payroll.head.approve',next:'STATE_OFFICE'},
 {stage:'STATE_OFFICE',role:'STATE_OFFICE',permission:'payroll.state.approve',next:'APPROVED'}
] as const;
export function providerIncentivePaise(liquidMilliunits:number,cngKgMilliunits=0):number {
 if(!Number.isSafeInteger(liquidMilliunits)||!Number.isSafeInteger(cngKgMilliunits)||liquidMilliunits<0||cngKgMilliunits<0||!Number.isSafeInteger(liquidMilliunits+cngKgMilliunits)) throw Error('Invalid eligible volume');
 const v=BigInt(liquidMilliunits)+BigInt(cngKgMilliunits), m=1000000n;
 if(v<=100n*m)return 0;
 const rate=v<=175n*m?7500n:v<=250n*m?10000n:v<=350n*m?12500n:15000n;
 let numerator=(v>450n*m?350n*m:v-100n*m)*rate;
 if(v>450n*m)numerator+=(v>600n*m?150n*m:v-450n*m)*7500n;
 if(v>600n*m)numerator+=(v-600n*m)*5000n;
 const paise=Number((numerator+m/2n)/m);
 if(!Number.isSafeInteger(paise))throw Error('Incentive exceeds safe amount');
 return paise;
}
export function isRealDate(s:string):boolean {
 return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
}
export function monthBounds(month:string) {
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw Error('Select a valid month');
 const [y,m]=month.split('-').map(Number);
 return {start:month+'-01',end:new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)};
}
export const istToday=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
export const payrollPaymentStatus=(paid:number,net:number)=>net===0?'NO_AMOUNT_DUE':paid>=net?'PAID':paid>0?'PARTIALLY_PAID':'UNPAID';

// Versioned split claims leave the legacy combined claim/employee flow unchanged.
export const SPLIT_CLAIM_KINDS=['WAGES_MISC','INCENTIVE'] as const;
export type SplitClaimKind=typeof SPLIT_CLAIM_KINDS[number];
export const isSplitClaim=(kind:string):kind is SplitClaimKind=>(SPLIT_CLAIM_KINDS as readonly string[]).includes(kind);
export const payrollKindLabel=(kind:string)=>kind==='WAGES_MISC'?'Wages & Miscellaneous':kind==='INCENTIVE'?'Incentive':kind==='PROVIDER'?'Legacy combined claim':'Employee wages';
export type SplitStage='DRAFT'|'CSP'|'BUSINESS_MANAGER'|'DIVISIONAL_MANAGER'|'CHIEF_FINANCE_MANAGER'|'DIVISIONAL_HEAD'|'APPROVED'|'RETURNED';
export const splitStages=(kind:SplitClaimKind):SplitStage[]=>['CSP','BUSINESS_MANAGER','DIVISIONAL_MANAGER',...(kind==='INCENTIVE'?['CHIEF_FINANCE_MANAGER' as const]:[]),'DIVISIONAL_HEAD','APPROVED'];
const splitLabels:Record<SplitStage,string>={DRAFT:'Service Provider - draft',CSP:'Service Provider',BUSINESS_MANAGER:'Business Manager',DIVISIONAL_MANAGER:'District Manager',CHIEF_FINANCE_MANAGER:'Chief Finance Manager',DIVISIONAL_HEAD:'DRSH',APPROVED:'Finally approved',RETURNED:'Service Provider - correction'};
export const payrollStageLabel=(kind:string,stage:string)=>isSplitClaim(kind)?splitLabels[stage as SplitStage]||stage:PAYROLL_STAGE_LABELS[stage as PayrollStage]||stage;
export function payrollApproval(kind:string,stage:string){
 if(!isSplitClaim(kind))return PAYROLL_APPROVALS.find(s=>s.stage===stage);
 const stages=splitStages(kind),index=stages.indexOf(stage as SplitStage);
 const roles:Partial<Record<SplitStage,[string,string]>>={CSP:['CSP','payroll.csp.verify'],BUSINESS_MANAGER:['BUSINESS_MANAGER','payroll.business.review'],DIVISIONAL_MANAGER:['DIVISIONAL_MANAGER','payroll.division.review'],CHIEF_FINANCE_MANAGER:['STATE_OFFICE','payroll.cfm.review'],DIVISIONAL_HEAD:['DIVISIONAL_HEAD','payroll.head.approve']};
 const role=roles[stage as SplitStage];
 return index>=0&&index<stages.length-1&&role?{stage,role:role[0],permission:role[1],next:stages[index+1]}:undefined;
}

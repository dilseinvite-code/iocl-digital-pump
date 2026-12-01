// Synthetic test data and mock Android bridge. Never connects to live APIs.
const outs=[{id:'a',name:'Fixture COCO A',roCode:'79',outletType:'COCO',status:'ACTIVE',stateName:'Punjab',divisionName:'Fixture Division'},{id:'b',name:'Fixture Outlet B',roCode:'80',outletType:'DEALER',status:'ACTIVE',stateName:'Punjab',divisionName:'Fixture Division'}];
const capabilities={dsr:true,monthlyOperations:true,payroll:true,cocoDocumentation:true,stockReconciliation:true,financialReconciliation:true,consolidated:true};
const group={key:'DIVISION:div-a',level:'DIVISION',id:'div-a',name:'Fixture Division',outletIds:['a','b']};
const sample={kind:'EMPLOYEE',subjectName:'Fixture Employee',skillCategory:'SKILLED',wagePaise:100000,miscPaise:2000,incentivePaise:5000,deductionPaise:0,statutoryPaise:1000,fixedPaise:0,netPaise:107000,paidPaise:2000,outstandingPaise:105000,paymentStatus:'PARTIALLY_PAID',stage:'DIVISIONAL_HEAD',pendingWith:'Divisional Head',stageSince:'2026-11-20T11:00:00Z',pendingDays:5};
const mainDay='2026-11-24';
const dayReport=(a)=>{
 const entry=a.date===mainDay, dayEntryStatus=entry?'COMPLETE':'NO_ENTRY';
 return {summary:{outletId:a.outletId,businessDate:a.date,dayEntryStatus,status:entry?'COMPLETE':'NOT_STARTED',operationalDsrStatus:entry?'COMPLETED':'NOT_STARTED',financialReconciliationStatus:entry?'PENDING':'NOT_STARTED',shiftsCount:entry?1:0,missingFields:[],shifts:entry?[{id:'shift1',shiftNumber:1,shiftName:'General Shift',status:'CLOSED',financialReconciliationStatus:'PENDING',expectedTanks:1,openingTankReadings:1,closingTankReadings:1,expectedNozzles:1,nozzleMeterReadings:1}]:[],byDispenser:[],byProduct:entry?[{productId:'ms',productCode:'MS',productName:'MS',unit:'LITRE',status:'COMPLETE',missingFields:[],openingStockMilliunits:500000,receiptsMilliunits:0,availableStockMilliunits:500000,grossSalesMilliunits:130000,testingMilliunits:5000,netSalesMilliunits:125000,theoreticalClosingMilliunits:375000,physicalClosingMilliunits:375000,varianceMilliunits:0,tankReadings:[]}]:[]},shiftNames:{shift1:'General Shift'}};
};
const ops=(a)=>{
 const rows=Array.from({length:30},(_,i)=>{const day=i+1,entry=day===24;return {businessDate:'2026-11-'+String(day).padStart(2,'0'),status:entry?'COMPLETE':'NO_ENTRY',missingFields:[],tankOpeningStockL:entry?500:0,receiptsL:0,availableStockL:entry?500:0,meterSalesL:entry?130:0,testingL:entry?5:0,netSalesL:entry?125:0,cumulativeSalesL:day>=24?125:0,theoreticalClosingL:entry?375:0,physicalClosingL:entry?375:0,varianceL:0,tankReadings:[],nozzleReadings:[],rspPaise:entry?[9000]:[]};});
 return {outletId:a.outletId,outletName:'Fixture COCO A',month:a.month,cutoffMode:'MONTH_END',cutoffDate:'2026-11-30',latestDataDate:mainDay,fuelSummary:{totalShiftsCount:1,totalSalesPaise:1125000},dgSummary:{totalLogs:0,totalRunningHoursStr:'0:00',totalRunHours:0,totalDieselConsumedLitres:0},breakdownSummary:{totalTickets:0,openTickets:0,resolvedTickets:0},hrSummary:{totalStaff:0,presentDaysCount:0},productSections:[{productCode:'MS',productName:'MS',rows,totals:{totalReceiptsL:0,totalMeterSalesL:130,totalTestingL:5,totalNetSalesL:125,totalVarianceL:0}}],dgSection:{rows:[],totals:{totalRunningMinutes:0,totalHsdConsumedMilliunits:0,totalAmountPaise:0,totalRunningHoursStr:'0:00',totalHsdConsumedStr:'0.000',totalAmountStr:'0.00'}}};
};
window.requestLog=[];window.saved=[];window.denyId=null;
const reply=(id,data)=>queueMicrotask(()=>window.nativeResult(id,JSON.stringify({ok:true,data})));
window.ReportsNative={
 request(id,action,raw){const a=JSON.parse(raw);requestLog.push([action,a]);if(action==='login'||action==='logout')return reply(id,{});
 if(action==='catalog')return reply(id,{user:{name:'Fixture Manager',roles:['DIVISIONAL_MANAGER']},outlets:window.limited?[outs[1]]:outs,groups:window.limited?[]:[group],capabilities:window.limited?{dsr:true}:capabilities});
 if(action==='dsr')return reply(id,dayReport(a));
 if(action==='monthly')return reply(id,ops(a));
 if(action==='payroll')return reply(id,{outletId:a.outletId,month:a.month,records:[sample]});
 if(action==='stock-reconciliation')return reply(id,{outletId:a.outletId,businessDate:a.date,shifts:[{name:'General Shift',shiftStatus:'OPEN',expectedCount:1,savedCount:0,tanks:[{tankNumber:1,unit:'LITRE',productCode:'MS',recordStatus:'NOT_RECORDED',opening:null,receipt:null,sales:null,bookClose:null,physical:null,variance:null}]}]});
 if(action==='financial-reconciliation')return reply(id,{outletId:a.outletId,businessDate:a.date,status:'PENDING',shifts:[{name:'General Shift',shiftStatus:'CLOSED',financialStatus:'PENDING',recordStatus:'NOT_RECORDED',salesPaise:null,collectionPaise:null}]});
 if(action==='coco-documentation')return reply(id,{outletId:a.outletId,outletName:'Fixture COCO A',roCode:'79',reportDate:a.date,generatedBy:'Fixture Manager',sections:[{id:'DOCS',title:'Documentation',subtitle:'Fixture only',note:'Fixture only',noteTitle:'Notes',tables:[{id:'docs',title:'Evidence',source:'Fixture data',headers:['No.','Requirement','Status'],widths:[1,4,2],rows:[['1','Test document','Recorded']]}]}],missingRequirements:[]});
 if(action==='regional-summary'){if(a.outletId===window.denyId)return queueMicrotask(()=>window.nativeResult(id,JSON.stringify({ok:false,message:'Denied',status:403})));return reply(id,{outletId:a.outletId,month:a.month,cutoffDate:'2026-11-30',latestDataDate:mainDay,closedShifts:1,dgLogs:0,products:[{productId:'ms',productCode:'MS',unit:'LITRE',recordedNetMilliunits:125000,recordedDays:1,totalDays:30,completeDays:1,partialDays:0,noEntryDays:29},{productId:'cng',productCode:'CNG',unit:'KG',recordedNetMilliunits:10000,recordedDays:1,totalDays:30,completeDays:1,partialDays:0,noEntryDays:29}]});}
 throw Error('Unknown request: '+action);
 },save(id,name,mime,raw){saved.push({name,mime,raw});reply(id,{});}
};

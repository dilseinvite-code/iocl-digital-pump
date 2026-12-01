/** Shared presentation model for retrieval-only exports. All numbers come from
 * saved, permission-scoped API projections; no wage, stock or finance mutation. */
import * as XLSX from 'xlsx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatDsrIst } from '../../src/frontend/utils/dsrReportMetadata';
import { CocoSectionWisePdfService } from '../../src/worker/services/cocoSectionWisePdfService';

const money=x=>Number.isSafeInteger(x)?x/100:null;
const qty=x=>Number.isSafeInteger(x)?x/1000:null;
const str=x=>x==null?'Not recorded':String(x).replace(/_/g,' ');
const count=(arr,fn)=>arr.filter(fn).length;
const sumSafe=values=>{
  let total=0,seen=false;
  for(const v of values){if(v==null)continue;if(!Number.isSafeInteger(v)||!Number.isSafeInteger(total+v))return null;total+=v;seen=true;}
  return seen?total:null;
};
const currency=x=>x==null?'Not recorded':'INR '+x.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const t=(label,weight=1,format='text')=>({label,weight,format});
const table=(title,columns,rows)=>({title,columns,rows});
const mt=(label,weight=1)=>t(label,weight,'money');
const qt=(label,weight=1)=>t(label,weight,'qty');
const dt=x=>x?formatDsrIst(x):'Not recorded';
export const ADVANCED_TITLES={
 PAYROLL:'Wages & incentives',PAYMENT:'Payroll approval & payment tracker',COCO:'COCO documentation',
 STOCK:'Stock reconciliation',FINANCE:'Financial reconciliation',REGION:'Division / State consolidated report',
};
function base(s){
 return {title:ADVANCED_TITLES[s.kind],context:s.kind==='REGION'?s.group.level+' · '+s.group.name:s.outlet.name+' · RO '+s.outlet.roCode,
   period:s.period,generatedBy:s.generatedBy,retrievedAt:s.retrievedAt,summary:[],tables:[],notes:[]};
}
function payrollModel(s){
 const m=base(s),rows=s.report.records||[];
 m.notes.push('Saved payroll records for the period. Employee wages and service-provider reimbursement are separate views; do not add them together.',
 'Outstanding represents recorded net less recorded payment, not authorization to disburse. Pending stage and payment status are independent.');
 m.summary=[['Saved records',rows.length],['Pending / returned approvals',count(rows,r=>!['APPROVED','REJECTED'].includes(r.stage))],['Finally approved',count(rows,r=>r.stage==='APPROVED')],['Unpaid / partially paid',count(rows,r=>['UNPAID','PARTIALLY_PAID'].includes(r.paymentStatus))]];
 for(const [type,label] of [['EMPLOYEE','Employee'],['PROVIDER','Provider']]){
   const set=rows.filter(r=>r.kind===type);
   const fields=['wagePaise','miscPaise','incentivePaise','deductionPaise','statutoryPaise','fixedPaise','netPaise','paidPaise','outstandingPaise'];
   if(s.kind==='PAYROLL'){
     const cols=[t('Name',2),t('Skill',1.25),mt('Wages'),mt('Misc.'),mt('Incentive'),mt('Deduction'),mt('Statutory'),mt('Fixed'),mt('Net'),mt('Paid'),mt('Outstanding',1.1)];
     const data=set.map(r=>[r.subjectName,str(r.skillCategory),...fields.map(k=>money(r[k]))]);
     if(set.length)data.push(['RECORDED TOTAL','',...fields.map(k=>money(sumSafe(set.map(r=>r[k]))))]);
     m.tables.push(table(label+' amounts (INR)',cols,data));
   }
   m.tables.push(table(label+' approval and payment',[
     t('Name',1.9),t('Approval stage',1.3),t('Pending with / status',2),t('Stage since (IST)',2),t('Days in stage',.8,'int'),t('Payment status',1.3),mt('Net INR'),mt('Paid INR'),mt('Outstanding INR',1.1)
   ],[...set].sort((a,b)=>b.pendingDays-a.pendingDays).map(r=>[r.subjectName,str(r.stage),r.pendingWith||str(r.stage),dt(r.stageSince),
      r.pendingDays,str(r.paymentStatus),money(r.netPaise),money(r.paidPaise),money(r.outstandingPaise)])));
   if(set.length){m.summary.push([label+' net (INR)',currency(money(sumSafe(set.map(r=>r.netPaise))))],[label+' outstanding (INR)',currency(money(sumSafe(set.map(r=>r.outstandingPaise))))]);}
 }
 if(!rows.length)m.notes.push('No saved payroll records were returned for this outlet and month.');
 return m;
}
function cocoModel(s){
 const m=base(s),report=s.report;
 m.summary=[['Sections',report.sections.length],['Missing requirements',(report.missingRequirements||[]).length]];
 m.notes.push('Canonical section-wise COCO compliance report as of the chosen report date. Unpublished personal Excel drafts are not included.');
 for(const section of report.sections)for(const sectionTable of section.tables){
   m.tables.push(table(section.title+' — '+sectionTable.title,sectionTable.headers.map((h,i)=>t(h,Math.max(.6,sectionTable.widths?.[i]||1))),sectionTable.rows));
 }
 if(report.missingRequirements?.length)m.tables.push(table('Missing requirements',[t('Requirement')],report.missingRequirements.map(v=>[v])));
 return m;
}
function stockModel(s){
 const m=base(s),shifts=s.report.shifts||[];
 m.summary=[['Recorded shifts',shifts.length],['Saved tank reconciliations',shifts.reduce((n,r)=>n+r.savedCount,0)],['Expected tank records',shifts.reduce((n,r)=>n+r.expectedCount,0)]];
 m.notes.push('Shows persisted stock reconciliation records, not a newly computed reconciliation. A saved row is not a declaration that the shift is finalized or the evidence is current.',
 'Blank quantities mean the saved reconciliation is unavailable. Units are separate; do not mix litres and kilograms.');
 m.tables.push(table('Shift coverage',[t('Shift',2),t('Shift state'),t('Saved tanks',1,'int'),t('Expected tanks',1,'int'),t('Record coverage',1.5)],
 shifts.map(r=>[r.name,str(r.shiftStatus),r.savedCount,r.expectedCount,r.expectedCount===0?'NO TANK SNAPSHOTS':r.savedCount===r.expectedCount?'ALL TANK ROWS SAVED':r.savedCount?'PARTIAL':'NOT RECORDED'])));
 m.tables.push(table('Saved tank reconciliation',[t('Shift',1.4),t('Tank',.8),t('Product',.7),t('Unit',.7),t('Record',1.2),qt('Opening'),qt('Receipt'),qt('Sales'),qt('Book close'),qt('Physical'),qt('Variance'),t('Variance state',1),t('Calculated (IST)',1.6)],
 shifts.flatMap(r=>r.tanks.map(x=>[r.name,String(x.tankNumber),x.productCode,x.unit,str(x.recordStatus),qty(x.opening),qty(x.receipt),qty(x.sales),qty(x.bookClose),qty(x.physical),qty(x.variance),str(x.varianceStatus),dt(x.calculatedAt)]))));
 if(!shifts.length)m.notes.push('No recorded shifts on this business date.');
 return m;
}
function financeModel(s){
 const m=base(s),rows=s.report.shifts||[];
 m.summary=[['Financial reconciliation',str(s.report.status)],['Recorded shifts',rows.length],['Saved reconciliations',count(rows,r=>r.recordStatus==='SAVED')],['Pending or review required',count(rows,r=>r.financialStatus==='PENDING'||r.financialStatus==='REVIEW_REQUIRED')]];
 m.notes.push('Financial and operational closure are independent. Amounts are taken only from saved reconciliation evidence; pending shifts without evidence are blank, not zero or balanced.',
 'A saved amount is not evidence of financial completion when the workflow status requires review.');
 m.tables.push(table('Reconciliation status and variance (INR)',[t('Shift',1.5),t('Shift state'),t('Finance status',1.3),t('Record',1.1),mt('Total sales'),mt('Collections'),mt('Variance'),t('Variance state'),t('Variance reason',1.85),t('Calculated (IST)',1.7)],rows.map(r=>[r.name,str(r.shiftStatus),str(r.financialStatus),str(r.recordStatus),money(r.salesPaise),money(r.collectionPaise),money(r.variancePaise),str(r.varianceStatus),r.varianceReason||'',dt(r.calculatedAt)])));
 m.tables.push(table('Revenue and collection breakdown (INR)',[t('Shift',1.6),t('Finance status',1.4),mt('Fuel'),mt('CNG'),mt('Lube'),mt('Cash'),mt('POS'),mt('UPI'),mt('Fleet card'),mt('Credit'),mt('Bank drop')],rows.map(r=>[r.name,str(r.financialStatus),money(r.fuelRevenuePaise),money(r.cngRevenuePaise),money(r.lubeRevenuePaise),money(r.cashPaise),money(r.posPaise),money(r.upiPaise),money(r.fleetPaise),money(r.creditPaise),money(r.bankDropPaise)])));
 if(!rows.length)m.notes.push('No recorded shifts on this business date.');
 return m;
}
function regionModel(s){
 const m=base(s),entries=s.report.entries||[],products=new Map();
 m.summary=[['Outlets retrieved',entries.length],['Outlets with saved data',count(entries,e=>e.report.latestDataDate!=null)],['Closed shifts (recorded)',entries.reduce((a,e)=>a+e.report.closedShifts,0)],['DG logs (recorded)',entries.reduce((a,e)=>a+e.report.dgLogs,0)]];
 m.notes.push('All active accessible outlets of the selected authorized division/state were requested. A failed outlet retrieval prevents export.',
 'Recorded liquid fuel net sales only. Unknown/non-liquid units are excluded from regional totals. Missing days remain visible; opening/closing balances are not summed across time.',
 'Product-day coverage is limited to products present in the canonical outlet monthly register. Outlets with no recorded data are listed separately; totals are recorded quantities, not estimates.');
 m.tables.push(table('Outlet operational coverage',[t('Outlet',2),t('RO code'),t('Division',1.6),t('State',1.6),t('Data cutoff'),t('Latest saved date'),t('Closed shifts',1,'int'),t('DG logs',1,'int'),t('Coverage',1.3)],entries.map(e=>[e.outlet.name,e.outlet.roCode,e.outlet.divisionName,e.outlet.stateName,e.report.cutoffDate||'No data',e.report.latestDataDate||'No data',e.report.closedShifts,e.report.dgLogs,e.report.latestDataDate?'RECORDED DATA':'NO DATA'])));
 const productRows=[];
 for(const e of entries)for(const p of e.report.products){
   productRows.push([e.outlet.name,e.outlet.roCode,p.productCode,p.unit||'Unknown',qty(p.recordedNetMilliunits),p.recordedDays,p.totalDays,p.completeDays,p.partialDays,p.noEntryDays,p.unit==='LITRE'?'Liquid fuel':'Excluded from totals']);
   if(p.unit!=='LITRE')continue;
   const key=p.productId+'|'+p.unit;
   const a=products.get(key)||{code:p.productCode,unit:p.unit,values:[],recorded:0,productDays:0,complete:0,partial:0,noEntry:0,outlets:0};
   a.values.push(p.recordedNetMilliunits);a.recorded+=p.recordedDays;a.productDays+=p.totalDays;a.complete+=p.completeDays;a.partial+=p.partialDays;a.noEntry+=p.noEntryDays;a.outlets++;products.set(key,a);
 }
 m.tables.push(table('Consolidated liquid fuel — recorded net sales',[t('Product'),t('Unit'),qt('Net sales (recorded)',1.5),t('Recorded product-days',1.4,'int'),t('Expected product-days',1.4,'int'),t('Complete',.9,'int'),t('Partial',.9,'int'),t('No entry',.9,'int'),t('Outlets with product',1.3,'int')],[...products.values()].sort((a,b)=>a.code.localeCompare(b.code)).map(p=>[p.code,p.unit,qty(sumSafe(p.values)),p.recorded,p.productDays,p.complete,p.partial,p.noEntry,p.outlets])));
 m.tables.push(table('Outlet-wise product coverage',[t('Outlet',1.6),t('RO code'),t('Product'),t('Unit'),qt('Recorded net sales',1.5),t('Recorded days',1,'int'),t('Total days',1,'int'),t('Complete',1,'int'),t('Partial',1,'int'),t('No entry',1,'int'),t('Scope',1.4)],productRows));
 return m;
}
export function buildAdvancedModel(s){
 if(s.kind==='PAYROLL'||s.kind==='PAYMENT')return payrollModel(s);
 if(s.kind==='COCO')return cocoModel(s);
 if(s.kind==='STOCK')return stockModel(s);
 if(s.kind==='FINANCE')return financeModel(s);
 if(s.kind==='REGION')return regionModel(s);
 throw Error('Unsupported report.');
}

function sheetName(wb,title,index){
 const base=String(title).replace(/[\\/?*[\]:]/g,' ').trim().slice(0,27)||'Report';
 let name=base;while(wb.SheetNames.includes(name))name=base.slice(0,24)+' '+(++index);return name;
}
export function advancedExcel(snapshot){
 const model=buildAdvancedModel(snapshot),wb=XLSX.utils.book_new();
 const info=[['Field','Value'],['Report',model.title],['Context',model.context],['Period',model.period],['Retrieved (IST)',dt(model.retrievedAt)],['Generated by',model.generatedBy],['Source','Saved authorized website records'],...model.summary,...model.notes.map(n=>['Note',n])];
 const overview=XLSX.utils.aoa_to_sheet(info);overview['!cols']=[{wch:30},{wch:100}];XLSX.utils.book_append_sheet(wb,overview,'Report overview');
 for(const [i,table] of model.tables.entries()){
   const rows=[table.columns.map(c=>c.label),...table.rows],ws=XLSX.utils.aoa_to_sheet(rows);
   ws['!cols']=table.columns.map((c,n)=>({wch:Math.min(65,Math.max(13,c.label.length+2,...rows.slice(1,101).map(r=>String(r[n]??'').length+2)))}));
   if(rows.length>1)ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length-1,c:table.columns.length-1}})};
   table.columns.forEach((col,c)=>{if(col.format==='money'||col.format==='qty')for(let r=1;r<rows.length;r++){
     const cell=ws[XLSX.utils.encode_cell({r,c})];if(cell?.t==='n')cell.z=col.format==='money'?'#,##0.00':'#,##0.000';
   }});
   XLSX.utils.book_append_sheet(wb,ws,sheetName(wb,table.title,i));
 }
 return new Uint8Array(XLSX.write(wb,{type:'array',bookType:'xlsx',compression:true}));
}
const ascii=s=>String(s??'').replace(/[–—]/g,'-').replace(/₹/g,'INR ').replace(/[^\x20-\x7e]/g,'?');
function linesFor(value,font,size,width){
 const words=ascii(value).split(/\s+/).filter(Boolean),lines=[];let line='';
 for(let word of words){
   if(font.widthOfTextAtSize(word,size)>width){
     if(line){lines.push(line);line='';}
     while(word.length&&font.widthOfTextAtSize(word,size)>width){
       let n=word.length;while(n>1&&font.widthOfTextAtSize(word.slice(0,n),size)>width)n--;lines.push(word.slice(0,n));word=word.slice(n);
     }
   }
   if(!line||font.widthOfTextAtSize(line+' '+word,size)<=width)line=line?line+' '+word:word;
   else{lines.push(line);line=word;}
 }
 if(line||!lines.length)lines.push(line);return lines;
}
function cellText(v,format){
 if(v==null)return '-';
 if(typeof v==='number'&&format==='money')return v.toFixed(2);
 if(typeof v==='number'&&format==='qty')return v.toFixed(3);
 return String(v);
}
export async function advancedPdf(snapshot){
 if(snapshot.kind==='COCO')return CocoSectionWisePdfService.generatePdf(snapshot.report);
 const model=buildAdvancedModel(snapshot),doc=await PDFDocument.create();
 doc.setTitle('IOCL – '+ascii(model.title));doc.setAuthor('IOCL Digital Outlet Manager');
 const font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const W=841.89,H=595.28,M=25,CW=W-M*2,FOOT=34,navy=rgb(.04,.15,.27),orange=rgb(.94,.43,.13),ink=rgb(.13,.19,.25),grey=rgb(.38,.45,.51),light=rgb(.93,.95,.97),lineColor=rgb(.85,.88,.9),white=rgb(1,1,1);
 let page,y,pageNo=0;
 const draw=(v,x,at,size=9,f=font,color=ink)=>page.drawText(ascii(v),{x,y:at,size,font:f,color});
 function start(){
   page=doc.addPage([W,H]);pageNo++;
   page.drawRectangle({x:0,y:H-76,width:W,height:76,color:navy});page.drawRectangle({x:0,y:H-78,width:W,height:3,color:orange});
   draw('IOCL DIGITAL OUTLET MANAGER  /  READ-ONLY REPORT',M,H-19,8,bold,white);
   draw(model.title,M,H-39,17,bold,white);
   const ctx=linesFor(model.context+'  |  '+model.period,font,9,CW)[0];draw(ctx,M,H-56,9,font,white);
   draw('Retrieved: '+dt(model.retrievedAt)+'  |  Generated by: '+ascii(model.generatedBy),M,20,7.5,font,grey);
   draw('Page '+pageNo,W-M-42,20,7.5,bold,grey);y=H-94;
 }
 function sectionHeading(text){
   const rows=linesFor(text,bold,10,CW);
   if(y-rows.length*12<FOOT+16)start();
   for(const r of rows){draw(r,M,y,10,bold,navy);y-=12;}y-=5;
 }
 function paragraph(text){
   for(const l of linesFor(text,font,8.6,CW)){if(y<FOOT+9)start();draw(l,M,y,8.6,font,grey);y-=11;}y-=6;
 }
 function renderTable(tab){
   sectionHeading(tab.title);
   const weights=tab.columns.map(c=>c.weight||1),total=weights.reduce((a,b)=>a+b,0), widths=weights.map(v=>CW*v/total);
   const size=tab.columns.length>10?7.1:8,lh=size+3.4;
   const header=tab.columns.map((c,i)=>linesFor(c.label,bold,size,widths[i]-8));
   const headerHeight=Math.max(...header.map(l=>l.length))*lh+10;
   function tableHeader(){
     if(y-headerHeight<FOOT+12)start();
     page.drawRectangle({x:M,y:y-headerHeight,width:CW,height:headerHeight,color:navy});
     let x=M;header.forEach((ls,i)=>{ls.forEach((l,j)=>draw(l,x+4,y-8-j*lh,size,bold,white));x+=widths[i]});y-=headerHeight;
   }
   tableHeader();
   if(!tab.rows.length){draw('No saved records for this selection.',M+5,y-13,9,font,grey);y-=25;return;}
   for(const [r,row] of tab.rows.entries()){
     const cells=tab.columns.map((c,i)=>linesFor(cellText(row[i],c.format),font,size,widths[i]-8));
     const count=Math.max(...cells.map(x=>x.length));let offset=0;
     // Split an unusually long row across pages instead of clipping it.
     while(offset<count){
       const capacity=Math.floor((y-FOOT-10)/lh);
       if(capacity<1){start();sectionHeading(tab.title+' (continued)');tableHeader();continue;}
       const take=Math.min(count-offset,capacity),height=take*lh+10;
       page.drawRectangle({x:M,y:y-height,width:CW,height,color:r%2?light:white,borderColor:lineColor,borderWidth:.55});
       let x=M;
       cells.forEach((ls,i)=>{ls.slice(offset,offset+take).forEach((l,j)=>draw(l,x+4,y-8-j*lh,size,font,ink));x+=widths[i];});
       y-=height;offset+=take;
       if(offset<count){start();sectionHeading(tab.title+' (continued)');tableHeader();}
     }
   }
   y-=17;
 }
 start();sectionHeading('Report overview');
 for(const [k,v] of model.summary)paragraph(k+': '+v);
 for(const note of model.notes)paragraph(note);
 for(const tab of model.tables){if(y<FOOT+55)start();renderTable(tab);}
 return doc.save();
}

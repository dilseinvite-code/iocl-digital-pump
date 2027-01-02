import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont, type RGB } from 'pdf-lib';
import { financeMetrics, financeReportNote, permissibleLossRates, type ReportFinance } from '../../shared/reportFinance';
import type { DailyFuelSummary } from '../../shared/types';
import { dsrStatusLabel, getDsrWorkflowStatus } from '../../shared/dsrWorkflowStatus';
import { formatDsrMoney, financeReviewNote, needsFinanceReview, periodStockDifference } from './dsrPdfSummary';
import { provisionalIndependentDsrRows } from './dailyReadingPresentation';
import { formatMilliunits } from '../../shared/precision';
import { dsrPeriodProducts, dsrProductColumns } from './dsrReport';
import { DSR_LOGO_PNG_BASE64 } from './dsrLogoPng';
import { dsrDailyProductValues, dsrDailyUnitTotals, dsrTankPresentation, dsrDispenserSubtotals, dsrNozzleGrandTotals, nozzleHasSavedMeters,
  operationalShiftClosure, savedQuantity, signedVariance } from './dsrReportLayout';
import { consolidateDsr, dayUnitQuantity, periodProductCells, periodProductHeaders, periodDateStatusCells, periodQuantity, type DsrReportFormat } from './dsrConsolidated';
import { dsrShiftHeader, dsrShiftName, formatDsrIst, normalizeDsrRemark, type DsrShiftNames } from './dsrReportMetadata';

export interface DsrExport {
  outletName: string; roCode: string; days: DailyFuelSummary[];
  generatedAt: string; generatedBy: string; periodLabel: string; retrievedAt?: string;
  reportFormat?: DsrReportFormat;
  finance?: ReportFinance | null;
  financeUnavailable?: boolean;
  shiftNames?: DsrShiftNames; operatorRemarks?: Readonly<Record<string,string>>;
}

const W = 841.89, H = 595.28, M = 26, TW = W - 2*M, FOOT = 44;
const navy = rgb(.01,.13,.28), orange = rgb(.95,.39,.10), muted = rgb(.30,.35,.41);
const line = rgb(.81,.85,.89), pale = rgb(.94,.96,.98), ink = rgb(.10,.16,.23), white = rgb(1,1,1);
const green = rgb(.04,.39,.25), greenPale = rgb(.90,.97,.94), red = rgb(.67,.13,.14), redPale = rgb(1,.93,.93);
const amber = rgb(.55,.32,.04), amberPale = rgb(1,.96,.88);
const ascii = (s: unknown) => String(s ?? '').replace(/[–—]/g,'-').replace(/₹/g,'INR ').replace(/[^\x20-\x7e]/g,'?');
const humanDate = (s:string) => {
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return match ? match[3]+' '+(['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(match[2])-1]??match[2])+' '+match[1] : s;
};
function fit(text: unknown, font: PDFFont, size: number, width: number): string {
  const s = ascii(text);
  if (font.widthOfTextAtSize(s,size) <= width) return s;
  let clipped = s;
  while (clipped.length && font.widthOfTextAtSize(clipped+'...',size)>width) clipped = clipped.slice(0,-1);
  return clipped+'...';
}
function wrap(text: unknown, font: PDFFont, size: number, width: number): string[] {
  const words = ascii(text).split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (font.widthOfTextAtSize((current ? current+' ' : '')+word,size) <= width) current = (current ? current+' ' : '')+word;
    else { if (current) lines.push(current); current=fit(word,font,size,width); }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}
const operationalStatus = (d: DailyFuelSummary) => dsrStatusLabel(getDsrWorkflowStatus(d).operational);
const financialStatus = (d: DailyFuelSummary) => dsrStatusLabel(getDsrWorkflowStatus(d).financial);
const statusTone=(s:string) => {
  if(['COMPLETED','COMPLETE','CLOSED','LOCKED','ALL CLOSED / LOCKED'].includes(s))return {fg:green,bg:greenPale};
  if(s==='BLOCKED'||s==='REVIEW REQUIRED')return {fg:red,bg:redPale};
  return {fg:amber,bg:amberPale};
};
type TableRow={cells:string[];kind?:'total'|'subtotal'|'grand';varianceIndex?:number;review?:boolean};
type TableSpec={title:string;headers:string[];rows:TableRow[];weights:number[];heading:string;numeric?:number[];rowHeight?:number;empty?:string;reserveAfter?:number;afterGap?:number;tailRows?:number;keepTogether?:boolean};

export async function generateDsrPdf(report: DsrExport): Promise<Uint8Array> {
  if (!report.days.length) throw new Error('Retrieve a report before exporting.');
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Uint8Array.from(atob(DSR_LOGO_PNG_BASE64),c=>c.charCodeAt(0)));
  const first = report.days[0].businessDate, last = report.days[report.days.length-1].businessDate;
  const dates=humanDate(first)+(first===last?'':' - '+humanDate(last));
  const shiftNames=report.shiftNames??new Map<string,string>();
  let activeDay:DailyFuelSummary|undefined;
  const periodInfo=report.periodLabel+(report.retrievedAt?' | Retrieved '+formatDsrIst(report.retrievedAt):'');
  const consolidated=report.reportFormat==='CONSOLIDATED';
  const reportTitle=consolidated?report.periodLabel.toUpperCase()+' CONSOLIDATED DSR':'DAILY SALES REPORT (DSR)';
  pdf.setTitle('IOCL '+(consolidated?reportTitle:'Daily Sales Report')+' - '+first+' to '+last);
  pdf.setSubject('Operational fuel stock and sales report; financial reconciliation status is independent.');
  let page: PDFPage;
  let y=0;
  const draw = (t: unknown,x: number,at: number,size=9,font=normal,color=ink,max=TW,align:'left'|'right'|'center'='left') => {
    const text = fit(t,font,size,max);
    const width=font.widthOfTextAtSize(text,size);
    page.drawText(text,{x:align==='right'?x+max-width:align==='center'?x+(max-width)/2:x,y:at,size,font,color});
  };
  // Numeric values must never be visually abbreviated. Reduce the type size for
  // exceptionally long values rather than truncating a saved quantity.
  const drawNumber = (t:string,x:number,at:number,width:number,font:PDFFont,color:RGB) => {
    const text=ascii(t);
    const measured=font.widthOfTextAtSize(text,8.6);
    const size=measured>width ? 8.6*width/measured : 8.6;
    page.drawText(text,{x:x+width-font.widthOfTextAtSize(text,size),y:at,size,font,color});
  };
  const start=(heading:string)=>{
    page=pdf.addPage([W,H]);
    page.drawRectangle({x:M,y:H-23,width:TW,height:4,color:orange});
    page.drawRectangle({x:M,y:H-78,width:TW,height:55,color:navy});
    page.drawImage(logo,{x:M+12,y:H-69,width:37,height:37});
    draw('INDIAN OIL CORPORATION LIMITED',M+59,H-40,9.5,bold,white,TW-330);
    draw(reportTitle,M+59,H-61,17,bold,white,TW-330);
    draw(report.outletName+'  |  RO '+report.roCode,W-M-255,H-37,10,bold,white,243,'right');
    draw(activeDay?humanDate(activeDay.businessDate):dates,W-M-255,H-50,10,normal,white,243,'right');
    if(activeDay)draw(dsrShiftHeader(activeDay,shiftNames),W-M-255,H-64,9,bold,white,243,'right');
    draw(heading,M,H-94,11,bold,navy,TW*.55);
    draw(periodInfo,M+TW*.56,H-94,8,normal,muted,TW*.44,'right');
    y=H-109;
  };
  const ensure=(height:number,heading:string)=>{if(y-height<FOOT)start(heading+' (continued)');};
  const note=(t:string,heading:string,color=muted)=>{
    for(const l of wrap(t,normal,8.3,TW-8)){ensure(12,heading);draw(l,M+2,y-1,8.3,normal,color,TW-8);y-=12;}
    y-=3;
  };
  const band=(title:string)=>{
    page.drawRectangle({x:M,y:y-13,width:3,height:14,color:orange});
    draw(title,M+9,y-10,10.4,bold,navy,TW-12); y-=20;
  };
  const statusCards=(day:DailyFuelSummary,heading:string)=>{
    ensure(55,heading);
    const labels=['Operational DSR','Shift closure','Financial reconciliation'];
    const values=[operationalStatus(day),operationalShiftClosure(day),financialStatus(day)];
    const gap=7, w=(TW-gap*2)/3;
    values.forEach((s,i)=>{
      const x=M+i*(w+gap), tone=statusTone(s);
      page.drawRectangle({x,y:y-40,width:w,height:40,color:tone.bg,borderColor:line,borderWidth:.55});
      draw(labels[i].toUpperCase(),x+9,y-13,8,bold,muted,w-18);
      draw(s,x+9,y-30,12,bold,tone.fg,w-18);
    });
    y-=49;
  };
  const table=(spec:TableSpec)=>{
    const {title,headers,rows,weights,heading}=spec;
    if(!rows.length){note(title+': '+(spec.empty||'No recorded entries.'),heading);return;}
    const sum=weights.reduce((a,b)=>a+b,0), widths=weights.map(w=>TW*w/sum);
    const numeric=new Set(spec.numeric??[]);
    const rh=spec.rowHeight??16, hh=25;
    const header=()=>{
      ensure(20+hh+rh,heading);band(title);
      page.drawRectangle({x:M,y:y-hh,width:TW,height:hh,color:navy});
      let x=M;
      headers.forEach((h,i)=>{
        const ls=wrap(h,bold,8,widths[i]-8);
        const firstY=y-(ls.length>1?10:15);
        ls.slice(0,2).forEach((l,j)=>draw(l,x+4,firstY-j*10,8,bold,white,widths[i]-8,numeric.has(i)?'right':'left'));
        x+=widths[i];
      });
      y-=hh;
    };
    if(spec.keepTogether&&rows.length<=8)ensure(20+hh+rows.length*rh+(spec.afterGap??13),heading);
    header();
    const tailRows=Math.min(rows.length,spec.tailRows??3);
    rows.forEach((row,index)=>{
      if(y-rh<FOOT || (rows[index+1]?.kind==='subtotal' && y-rh*2<FOOT) ||
        (spec.reserveAfter && index===rows.length-tailRows && y-tailRows*rh-(spec.afterGap??13)-spec.reserveAfter<FOOT)){start(heading+' (continued)');header();}
      const grand=row.kind==='grand';
      const isTotal=grand||row.kind==='total'||row.kind==='subtotal';
      const font=isTotal?bold:normal;
      page.drawRectangle({x:M,y:y-rh,width:TW,height:rh,color:grand?navy:row.review?amberPale:isTotal?pale:index%2?rgb(.975,.982,.99):white,borderColor:line,borderWidth:.35});
      if(isTotal)page.drawLine({start:{x:M,y},end:{x:W-M,y},color:navy,thickness:.65});
      let x=M;
      row.cells.forEach((v,i)=>{
        const variance=row.varianceIndex===i;
        const text=variance?signedVariance(v):v;
        const fg=grand?white:variance&&text.startsWith('-')?red:variance&&text.startsWith('+')?green:
          text==='Not recorded'||text==='Missing'||text==='REVIEW'?amber:ink;
        if(variance&&(text.startsWith('-')||text.startsWith('+'))){
          page.drawRectangle({x:x+.6,y:y-rh+.5,width:widths[i]-1.2,height:rh-1,color:text.startsWith('-')?redPale:greenPale});
        }
        const at=y-rh/2-3;
        if(numeric.has(i)) drawNumber(text,x+4,at,widths[i]-8,font,fg);
        else draw(text,x+4,at,isTotal?8.4:8.5,font,fg,widths[i]-8);
        x+=widths[i];
      });
      y-=rh;
    });
    y-=spec.afterGap??13;
  };
  const operatorRemarks=(day:DailyFuelSummary,heading:string,withDate=false)=>{
    const remark=normalizeDsrRemark(report.operatorRemarks?.[day.businessDate]??'');
    const label=(withDate?humanDate(day.businessDate)+' | ':'')+'Operator remarks on stock differences (export only):';
    if(!remark){
      ensure(20,heading);draw(label,M+2,y-2,8.3,bold,muted,TW-8);
      const x=M+8+bold.widthOfTextAtSize(label,8.3);
      page.drawLine({start:{x,y:y-3},end:{x:W-M-2,y:y-3},color:line,thickness:.7});
      y-=20;return;
    }
    // Wrap by measured width, splitting a long uninterrupted reference if needed.
    // Unlike ordinary headings, a handwritten explanation must not be clipped.
    const full=label+' '+remark,lines:string[]=[];
    let remaining=full;
    while(remaining){
      let n=remaining.length;
      while(n>1&&normal.widthOfTextAtSize(remaining.slice(0,n),8.3)>TW-8)n--;
      if(n<remaining.length){const cut=remaining.lastIndexOf(' ',n);if(cut>=n*.6)n=cut;}
      lines.push(remaining.slice(0,n));remaining=remaining.slice(n).trimStart();
    }
    ensure(lines.length*11+3,heading);
    for(const l of lines){draw(l,M+2,y-1,8.3,normal,ink,TW-8);y-=11;}
    y-=3;
  };
  const signoff=(heading:string)=>{
    ensure(52,heading);
    band('Manual verification and sign-off');
    const w=TW/3;
    ['Prepared by','Checked by','Verified by'].forEach((label,i)=>{
      const x=M+i*w+5;
      page.drawLine({start:{x,y:y-16},end:{x:x+w-16,y:y-16},color:line,thickness:.8});
      draw(label+'  |  Signature / date',x,y-27,8.1,bold,muted,w-18);
    });
    y-=30;
  };
  const financeSummary=(heading:string)=>{
    if(!report.finance&&!report.financeUnavailable)return;
    const f=report.finance;
    if(!f){note('Finance data unavailable. Retrieve the report again.',heading,amber);return;}
    const flagged=f.days.filter(d=>needsFinanceReview(d.amounts));
    ensure(63,heading);
    const gap=8,w=(TW-gap*2)/3;
    const metrics=[['SALES REVENUE (INR)',f.amounts?.salesPaise],['TOTAL COLLECTIONS (INR)',f.amounts?.collectionPaise],['SALES LESS COLLECTIONS (INR)',f.amounts?.variancePaise]] as const;
    metrics.forEach(([label,value],i)=>{
      const x=M+i*(w+gap),warning=i===2&&flagged.length>0;
      page.drawRectangle({x,y:y-39,width:w,height:39,color:warning?amberPale:pale,borderColor:line,borderWidth:.55});
      draw(label,x+9,y-12,8,bold,muted,w-18);
      draw(formatDsrMoney(value),x+9,y-29,13,bold,warning?amber:navy,w-18);
    });
    y-=47;
    note('Collections (INR): '+financeMetrics.slice(1,7).map(([key,label])=>label+' '+formatDsrMoney(f.amounts?.[key])).join(' | '),heading);
    note('Finance coverage: '+f.completedShifts+'/'+f.expectedShifts+' completed shifts | '+f.completeDays+'/'+f.days.length+' fully covered dates. Positive variance = shortage; negative = excess.',heading);
    if(flagged.length)note('FINANCE REVIEW REQUIRED: '+flagged.length+' date(s) flagged. '+flagged.slice(0,3).map(d=>d.businessDate).join(', ')+(flagged.length>3?' and others':'')+'. See date-wise finance. Recorded figures retained.',heading,amber);
  };
  if(consolidated){
    const model=consolidateDsr(report.days),heading='Consolidated period summary';
    start(heading);
    note('Business dates: '+model.totalDays+'  |  Complete: '+model.complete+'  |  Partial: '+model.partial+'  |  No entry: '+model.noEntry,heading);
    if(model.complete!==model.totalDays)note('INCOMPLETE PERIOD COVERAGE - amounts are recorded subtotals, not a full-period result. Missing dates/readings are never zero.',heading,amber);
    financeSummary(heading);
    table({title:'01  Product-wise consolidated quantities',headers:periodProductHeaders,
      rows:model.rows.map(r=>({cells:periodProductCells(r),kind:r.isTotal?'total':undefined,varianceIndex:9})),
      weights:[1.4,.72,1.13,1.18,1.04,.85,1.05,.76,1.28,1.2],numeric:[2,3,4,5,6,8,9],rowHeight:14,afterGap:7,keepTogether:true,heading,
      empty:'No product quantities recorded for this period.'});
    note('Opening is stock on '+humanDate(first)+'; closing is physical stock on '+humanDate(last)+'. Missing boundary readings are not substituted. Use Detailed DSR for tank/nozzle evidence and daily sign-off.',heading);
    note('Sales days and [days] show fully covered dates out of selected dates. Totals include known product/date amounts only; receipts are completed recorded receipts; variance is the sum of recorded daily differences, not period stock loss. Units stay separate.',heading);
    const stockRows=model.rows.filter(r=>!r.isTotal);
    if(stockRows.length){
      const fullPeriod=model.complete===model.totalDays&&report.days.every((d,i)=>i===0||Date.parse(d.businessDate+'T00:00:00Z')-Date.parse(report.days[i-1].businessDate+'T00:00:00Z')===86400000);
      table({title:'Period stock difference and permissible loss reference',headers:['Product','Unit','Book closing','Physical closing','Stock gain (+)','Stock loss (-)','Permissible loss rate'],
        rows:stockRows.map(r=>{const v=periodStockDifference(r,fullPeriod);return {cells:[r.code,r.unit,periodQuantity(v.book),periodQuantity(r.physical),v.difference===null?'Not recorded':periodQuantity(Math.max(v.difference,0),true),v.difference===null?'Not recorded':periodQuantity(Math.min(v.difference,0),true),v.rate]};}),
        weights:[1.1,.7,1.3,1.3,1.2,1.2,1.2],numeric:[2,3,4,5],rowHeight:14,afterGap:5,keepTogether:true,heading});
      note('Period book closing = first opening + recorded receipts - net sales; physical minus book is the observed gain/loss, not a verified loss adjustment. Shown only for complete periods; percentage reference only, litre allowance basis not specified.',heading);
    }
    const dayHeaders=['Business date / range','Days','Operational DSR','Shift closure','Finance','Gross','Testing','Net sales','Receipts','Variance'];
    for(const unit of model.units){
      table({title:'02  Date-wise recorded quantities ('+unit.unit+')',headers:dayHeaders,
        rows:model.dateGroups.map(g=>{const s=periodDateStatusCells(g),m=unit.days[g.index].measures;
          return {cells:[s[0],s[4],s[1],s[2],s[3],dayUnitQuantity(m.gross),dayUnitQuantity(m.testing),dayUnitQuantity(m.net),dayUnitQuantity(m.receipts),dayUnitQuantity(m.variance,true)],varianceIndex:9};}),
        weights:[2.05,.43,1.22,1.2,1.48,.94,.84,.96,.94,1],numeric:[5,6,7,8,9],rowHeight:14,afterGap:7,keepTogether:true,heading:'Date-wise quantities | '+unit.unit});
    }
    if(!model.units.length)table({title:'02  Day-wise coverage and status',headers:['Business date / range','Days','Operational DSR','Shift closure','Finance'],
      rows:model.dateGroups.map(g=>{const s=periodDateStatusCells(g);return {cells:[s[0],s[4],s[1],s[2],s[3]]};}),weights:[2.4,.65,1.6,1.6,1.7],rowHeight:14,afterGap:7,keepTogether:true,heading});
    note('Consecutive dates without any recorded shift are grouped into ranges. * means a subtotal of known products; other product amounts are not recorded.',heading);
    for(const unit of model.units){
      for(let offset=0;offset<unit.products.length;offset+=7){
        const products=unit.products.slice(offset,offset+7);
        table({title:'03  Date-wise product net sales ('+unit.unit+')'+(unit.products.length>7?' | Products '+(offset+1)+'-'+(offset+products.length):''),
          headers:['Business date / range','Days',...products.map(p=>p.code)],
          rows:model.dateGroups.map(g=>({cells:[g.label,String(g.count),...unit.days[g.index].productNet.slice(offset,offset+products.length).map(v=>periodQuantity(v))]})),
          weights:[2.1,.55,...products.map(()=>1.25)],numeric:products.map((_,i)=>i+2),rowHeight:14,afterGap:7,keepTogether:true,heading:'Product-wise daily net sales | '+unit.unit});
      }
    }
    if(report.days.some(d=>d.cng))table({title:'CNG sales - separate KG statement',headers:['Business date','Shift','Supply mode','Status','Sales (kg)','Revenue (INR)'],
      rows:report.days.flatMap(d=>d.shifts.filter(s=>s.cngOperations).map(s=>({cells:[d.businessDate,String(s.shiftNumber),s.cngOperations!.supplyMode,s.cngOperations!.status,s.cngOperations!.netSalesKgMilliunits===null?'Not recorded':formatMilliunits(s.cngOperations!.netSalesKgMilliunits),s.cngOperations!.revenuePaise===null?'Not recorded':formatDsrMoney(s.cngOperations!.revenuePaise)]}))),
      weights:[1.35,.65,1.3,1.1,1.2,1.3],numeric:[4,5],heading:heading});
    const remarked=report.days.filter(d=>d.dayEntryStatus!=='NO_ENTRY'&&normalizeDsrRemark(report.operatorRemarks?.[d.businessDate]??''));
    if(remarked.length){ensure(35,heading);band('Operator remarks (export only)');for(const day of remarked)operatorRemarks(day,heading,true);}
  }else if(report.days.length>1){
    start('Period overview');
    const complete=report.days.filter(d=>d.dayEntryStatus==='COMPLETE').length;
    const none=report.days.filter(d=>d.dayEntryStatus==='NO_ENTRY').length;
    note('Business dates: '+report.days.length+'  |  Complete: '+complete+'  |  Partial: '+(report.days.length-complete-none)+'  |  No entry: '+none,'Period overview');
    financeSummary('Period overview');
    table({title:'Product-wise net sales (recorded dates only)',headers:['Product','Unit','Recorded days','Complete days','Recorded net sales','Coverage'],
      rows:dsrPeriodProducts(report.days).map(p=>({cells:[p.productCode+' - '+p.productName,p.unit,p.recordedDays+'/'+p.totalDays,p.completeDays+'/'+p.totalDays,
        p.recordedNetMilliunits===null?'Not recorded':formatMilliunits(p.recordedNetMilliunits),p.fullyRecorded?'Complete':'Incomplete subtotal']})),
      weights:[2.3,.7,1,1,1.4,1.5],numeric:[4],heading:'Period overview'});
    note('Incomplete subtotals exclude missing readings or dates. Units are not combined. Opening and closing stocks are daily balances, not additive.','Period overview');
    table({title:'Day-wise status',headers:['Business date','Operational DSR','Shift closure','Financial reconciliation','Shifts'],
      rows:report.days.map(d=>({cells:[d.businessDate,operationalStatus(d),operationalShiftClosure(d),financialStatus(d),String(d.shiftsCount)]})),
      weights:[1.2,1.7,2,2.1,.75],heading:'Period overview'});
  }
  if(!consolidated)for(const day of report.days){
    if(report.days.length>1&&day.dayEntryStatus==='NO_ENTRY')continue;
    const heading=humanDate(day.businessDate);
    activeDay=day;
    start(heading+' | Operational summary');
    statusCards(day,heading);
    if(report.days.length===1)financeSummary(heading);
    if(day.dayEntryStatus==='NO_ENTRY'){note('No shift or DSR entry recorded for this business date. No figures are inferred.',heading);continue;}
    const c=day.completion;
    const count=(a:unknown,b:unknown)=>Number.isInteger(a)&&Number.isInteger(b)?a+'/'+b:'Not available';
    note('Shifts: '+day.shiftsCount+'  |  Tank opening: '+count(c.openingTankReadings,c.expectedTanks)+
      '  |  Tank closing: '+count(c.closingTankReadings,c.expectedTanks)+'  |  Nozzle meters: '+count(c.nozzleMeterReadings,c.expectedNozzles)+
      '  |  Completed receipts: '+count(c.completedReceipts,c.totalReceipts)+'  |  Stock reconciliation: '+(c.reconciliationComplete===true?'COMPLETE':c.reconciliationComplete===false?'PENDING':'Not available'),heading);
    if(day.shiftsCount>1){
      table({title:'Shift-wise closure and reconciliation',headers:['Shift / name','Closure','Financial reconciliation','Stock reconciliation','Opening tanks','Closing tanks','Meter readings'],
        rows:(day.shifts??[]).map(s=>({cells:[String(s.shiftNumber)+' - '+dsrShiftName(s,shiftNames),s.status,s.financialReconciliationStatus?dsrStatusLabel(s.financialReconciliationStatus):'STATUS UNAVAILABLE',
          s.reconciliationComplete?'COMPLETE':'PENDING',count(s.openingTankReadings,s.expectedTanks),count(s.closingTankReadings,s.expectedTanks),count(s.nozzleMeterReadings,s.expectedNozzles)]})),
        weights:[2,1.2,1.8,1.4,1,1,1],heading});
    }
    table({title:'01  Product-wise daily stock and sales',headers:['Product','Unit','Status',...dsrProductColumns],
      rows:[...day.byProduct.map(p=>({cells:[p.productCode,p.unit,p.status.replaceAll('_',' '),...dsrDailyProductValues(p)],varianceIndex:11})),
        ...dsrDailyUnitTotals(day).map(t=>({cells:['TOTAL',t.unit,t.coverage,...t.values],kind:'total' as const,varianceIndex:11}))],
      weights:[1.08,.72,.9,1,1,1,1,.77,1,1,1,1], numeric:[3,4,5,6,7,8,9,10,11],rowHeight:14,afterGap:7,keepTogether:true,heading});
    note('Variance = physical closing minus book closing. Positive (+) is stock excess; negative (-) is stock shortage. These are observed differences, not confirmed financial gains or losses.',heading);
    note('Not recorded means a required reading is missing, not zero. Receipts may use invoiced quantities where measured receipt is unavailable. Totals never combine unlike units.',heading);
    if([day].some(d=>d.cng))table({title:'CNG sales - separate KG statement',headers:['Business date','Shift','Supply mode','Status','Sales (kg)','Revenue (INR)'],
      rows:[day].flatMap(d=>d.shifts.filter(s=>s.cngOperations).map(s=>({cells:[d.businessDate,String(s.shiftNumber),s.cngOperations!.supplyMode,s.cngOperations!.status,s.cngOperations!.netSalesKgMilliunits===null?'Not recorded':formatMilliunits(s.cngOperations!.netSalesKgMilliunits),s.cngOperations!.revenuePaise===null?'Not recorded':formatDsrMoney(s.cngOperations!.revenuePaise)]}))),
      weights:[1.35,.65,1.3,1.1,1.2,1.3],numeric:[4,5],heading:heading});
    operatorRemarks(day,heading);
    for(const p of day.byProduct)if(p.missingFields.length)note(p.productCode+': '+p.missingFields.join('; '),heading,amber);
    const tanks=dsrTankPresentation(day);
    if(tanks.mode==='PAIRED'){
      table({title:'02  Tank-wise opening and closing stock',headers:['Tank','Product','Unit','Opening dip (mm)','Opening water (mm)','Opening net stock','Closing dip (mm)','Closing water (mm)','Closing net stock'],
        rows:tanks.rows.map(t=>({cells:[t.tankNumber,t.productCode,t.unit,savedQuantity(t.opening?.productDipMmMilliunits),savedQuantity(t.opening?.waterDipMmMilliunits),
          savedQuantity(t.opening?.netProductVolumeMilliunits),savedQuantity(t.closing?.productDipMmMilliunits),savedQuantity(t.closing?.waterDipMmMilliunits),savedQuantity(t.closing?.netProductVolumeMilliunits)]})),
        weights:[.6,1.05,.7,1.1,1.1,1.3,1.1,1.1,1.3],numeric:[3,4,5,6,7,8],heading:'Tank stock | '+heading,rowHeight:14,afterGap:9,
        empty:'No saved individual tank readings in this report.'});
      note('Tank detail shows saved measurements; stock balances are not derived from or substituted for missing readings.',heading);
    }else{
      table({title:'02  Individual saved tank readings',headers:['Tank','Product','Unit','Reading type','Product dip (mm)','Water dip (mm)','Net physical stock'],
        rows:tanks.rows.map(t=>({cells:[t.tankNumber,t.productCode,t.unit,t.reading.readingType,savedQuantity(t.reading.productDipMmMilliunits),
          savedQuantity(t.reading.waterDipMmMilliunits),savedQuantity(t.reading.netProductVolumeMilliunits)]})),
        weights:[.6,1.05,.7,1.3,1.4,1.4,1.5],numeric:[4,5,6],heading:'Tank stock | '+heading,rowHeight:14,afterGap:9,
        empty:'No saved individual tank readings in this report.'});
      note('Individual readings are listed without pairing: the current daily-summary response does not identify the shift of each tank reading. Do not sum opening/closing readings across shifts.',heading);
    }
    if(day.missingFields.length)note('Day completeness: '+day.missingFields.join('; '),heading,amber);
    // Meter evidence receives its own readable page when the available space is
    // insufficient for a meaningful group of nozzles plus its subtotal.
    if(day.byDispenser.length && y<220)start(heading+' | Meter statement');
    const units=new Map(day.byProduct.map(p=>[p.productId,p.unit]));
    const rows:TableRow[]=day.byDispenser.flatMap(d=>[
      ...d.nozzles.map(n=>{
        const recorded=nozzleHasSavedMeters(n);
        const unit=units.get(n.productId)||'Unknown';
        const value=(v:unknown)=>recorded?savedQuantity(v):'Not recorded';
        return {cells:[String(n.shiftNumber),String(d.dispenserNumber),String(n.nozzleNumber),n.productCode+' / '+unit,
          savedQuantity(n.openingTotalizerMilliunits),savedQuantity(n.closingTotalizerMilliunits),value(n.grossSalesMilliunits),value(n.testingQuantityMilliunits),value(n.netSalesMilliunits),
          recorded?'Recorded':n.isUnavailable?'Unavailable':'Missing']};
      }),
      ...dsrDispenserSubtotals(d,units).map(s=>({kind:'subtotal' as const,cells:['All',String(d.dispenserNumber),'-','TOTAL '+s.unit,'-','-',s.gross,s.testing,s.net,s.recorded+'/'+s.expected+' recorded']})),
    ]);
    const grandTotals=dsrNozzleGrandTotals(day,units);
    rows.push(...grandTotals.map(s=>({kind:'grand' as const,cells:['All','All','-','GRAND TOTAL '+s.unit,'-','-',s.gross,s.testing,s.net,s.recorded+'/'+s.expected+' recorded']})));
    const listed=grandTotals.reduce((sum,s)=>sum+s.expected,0);
    const mismatch=Number.isSafeInteger(c.expectedNozzles)&&listed!==c.expectedNozzles;
    table({title:'03  Dispenser and nozzle-wise meter statement',headers:['Shift','DU / MPD','Nozzle','Product / unit','Opening totalizer','Closing totalizer','Gross','Testing','Net sales','Coverage'],
      rows,weights:[.65,.75,.6,1.6,1.45,1.45,1,1,1,1.3],numeric:[4,5,6,7,8],heading:'Meter statement | '+heading,rowHeight:12,reserveAfter:mismatch?82:67,tailRows:grandTotals.length+3});
    note('Dispenser and grand totals include recorded nozzle meters only, by unit. Coverage identifies missing or unavailable meters; no missing amount is replaced with zero.',heading);
    if(mismatch)note('Meter coverage warning: '+listed+' nozzle entries listed; '+c.expectedNozzles+' expected. Grand totals may be incomplete.',heading,amber);
    signoff(heading+' | Sign-off');
  }
  if(report.days.some(d=>d.independentIncoming)){
    activeDay=undefined;
    const heading='Independent incoming fuel | Separate ledger';
    if(consolidated)ensure(106,heading);else start(heading);
    note('Reviewed receipt-date allocations may include historical invoice basis. Reviewed quantities may already appear in provisional main DSR rows. Dates marked daily stock calculated are reconciled. Do not count twice.',heading,amber);
    table({title:'Reviewed independent incoming evidence',headers:['Actual receipt date','Product','Reviewed incoming (L)'],rows:report.days.flatMap(d=>d.independentIncoming?.status==='AVAILABLE'?(d.independentIncoming.byProduct.length?d.independentIncoming.byProduct.map(p=>({cells:[d.businessDate,p.productName,savedQuantity(p.quantityMilliunits)]})):[{cells:[d.businessDate,'No reviewed independent entries','0.000']}]):[{cells:[d.businessDate,'Evidence unavailable','Not recorded']}]),weights:[1.2,2,1.3],numeric:[2],rowHeight:consolidated?13:16,heading});
  }
  const calculatedDates=report.days.flatMap(d=>d.dailyStockReconciliation?.status==='CALCULATED'?[d.businessDate+' ('+d.dailyStockReconciliation.basis.replaceAll('_',' ').toLowerCase()+')']:[]);
  if(calculatedDates.length){activeDay=undefined;const heading='Daily stock calculated from verified daily evidence';const evidence='Already included in main DSR totals. Saved historical shift reconciliations are unchanged. Dates: '+calculatedDates.join(', ');if(consolidated){ensure(23+wrap(evidence,normal,8.3,TW-8).length*12,heading);band(heading);}else start(heading);note(evidence,heading);}
  const provisionalRows=provisionalIndependentDsrRows(report.days);
  if(provisionalRows.length){
    activeDay=undefined;
    const heading='Provisional combined stock gain / loss';
    start(heading);
    note('Opening + completed legacy receipts + reviewed independent receipts - net sales. Physical closing minus book closing gives provisional gain/loss. Pending receipts are excluded. Not an official stock posting.',heading,amber);
    table({title:'Provisional combined DSR (litres)',headers:['Date','Product','Independent (L)','Combined receipts (L)','Book close (L)','Gain/loss (L)','Evidence'],rows:provisionalRows.map(cells=>({cells})),weights:[1.15,1.6,1,1.15,1,1,1.7],numeric:[2,3,4,5],heading});
  }
  if(report.finance || report.financeUnavailable){
    activeDay=undefined;
    const heading='Financial reconciliation | Recorded collections';
    if(report.finance) {
      if(consolidated)ensure(100,heading);else start(heading);
      const f=report.finance;
      const money=formatDsrMoney;
      note(f.completedShifts+'/'+f.expectedShifts+' completed shifts | '+f.completeDays+'/'+f.days.length+' fully covered dates',heading);
      note(financeReportNote,heading);
      note(financeReviewNote,heading);
      table({title:'Date-wise finance (INR)',headers:['Date','Shifts',...financeMetrics.map(([,label])=>label),'Review'],weights:[1.15,.6,...financeMetrics.map(([key])=>key==='variancePaise'||key==='collectionPaise'?1.25:1),.65],numeric:financeMetrics.map((_,i)=>i+2),rowHeight:13,afterGap:7,heading,rows:f.days.map(d=>({review:needsFinanceReview(d.amounts),cells:[d.businessDate,d.completedShifts+'/'+d.expectedShifts,...financeMetrics.map(([key])=>money(d.amounts?.[key])),needsFinanceReview(d.amounts)?'REVIEW':'-']}))});
    }
  }
  const pages=pdf.getPages();
  pages.forEach((p,i)=>{
    p.drawLine({start:{x:M,y:35},end:{x:W-M,y:35},thickness:.6,color:line});
    p.drawText(fit('Generated by '+report.generatedBy+' | '+formatDsrIst(report.generatedAt),normal,7.7,TW-75),{x:M,y:23,size:7.7,font:normal,color:muted});
    p.drawText(fit('Saved data, not signed; operational closure is not finance approval. Permissible loss: '+Object.entries(permissibleLossRates).map(([product,rate])=>product+' '+rate).join('; ')+' (reference only; basis unspecified).',normal,7.2,TW),{x:M,y:12,size:7.2,font:normal,color:muted});
    p.drawText('Page '+(i+1)+' / '+pages.length,{x:W-M-57,y:23,size:7.7,font:normal,color:navy});
  });
  return pdf.save();
}

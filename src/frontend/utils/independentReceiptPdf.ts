import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import type {IndependentReceiptRecord} from '../../shared/independentFuelReceipt';
import {parseMilliunits,formatMilliunits} from '../../shared/precision';
export async function independentReceiptPdf(records:IndependentReceiptRecord[],outlet:string,roCode:string,range:string){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const clean=(v:unknown)=>String(v??'').replace(/[^\x20-\x7e]/g,'?');
  let page=doc.addPage([595.28,841.89]),y=0;
  const line=(v:unknown,strong=false)=>{const words=clean(v).split(/\s+/),f=strong?bold:font;let row='';
    const emit=(s:string)=>{if(y<54)newPage();page.drawText(s,{x:35,y,size:10,font:f,color:rgb(.12,.19,.26)});y-=15;};
    for(const word of words){let part=word;while(f.widthOfTextAtSize(part,10)>525){let n=1;while(n<part.length&&f.widthOfTextAtSize(part.slice(0,n+1),10)<=525)n++;if(row){emit(row);row='';}emit(part.slice(0,n));part=part.slice(n);}const next=row?row+' '+part:part;if(f.widthOfTextAtSize(next,10)>525){emit(row);row=part;}else row=next;}if(row)emit(row);};
  function header(){page.drawRectangle({x:0,y:760,width:596,height:82,color:rgb(.07,.19,.34)});page.drawText('IOCL | INDEPENDENT FUEL RECEIPT REGISTER',{x:35,y:802,size:15,font:bold,color:rgb(1,1,1)});page.drawText('DOCUMENTATION ONLY - NOT POSTED TO OFFICIAL DSR',{x:35,y:778,size:11,font:bold,color:rgb(1,.81,.45)});y=735;line(outlet+' | RO '+roCode,true);line(range+' | All event times IST');y-=10;}
  function newPage(){page=doc.addPage([595.28,841.89]);header();}
  header();
  for(const r of records){if(y<200)newPage();const p=r.payload;line('TT '+p.ttNumber+' | Invoice '+p.invoiceNumber+' | '+r.status,true);line('Invoice date: '+p.invoiceDate+' | Arrival: '+p.arrivalAt);line('Unloading start: '+(p.startAt||'Pending')+' | End: '+(p.endAt||'Pending'));line('Seal: '+p.seal+' '+p.sealNote);line('Document revision: '+r.revision+' | Reviewed: '+(r.reviewedAt||'Pending')+' | Reviewer ID: '+(r.reviewedBy||'-'));line('Record ID: '+r.id);
    for(const l of p.lines){if(y<140)newPage();const t=r.tanks.find(t=>t.id===l.tankId);line('Tank '+(t?.tankNumber??l.tankId)+' | '+(t?.productName||'Fuel')+' | Invoice '+l.invoiceQty+' L',true);line('Quantity basis: '+(l.quantityBasis==='INVOICE'?'Historical invoice - not dip verified':'Measured / verified'),true);if(l.missingDipReason)line('Missing dip reason: '+l.missingDipReason);line('PRE dip: '+(l.preDip||'Pending')+' mm; water '+(l.preWater||'Pending')+' mm; time '+(l.preAt||'Pending'));line('POST dip: '+(l.postDip||'Pending')+' mm; water '+(l.postWater||'Pending')+' mm; time '+(l.postAt||'Pending'));line('Observed density: '+(l.density||'Pending')+' | Invoice density: '+(l.invoiceDensity||'Pending')+' kg/m3 | Temperature: '+(l.temperature||'Pending')+' C');line('Verified received: '+(l.receivedQty||(l.quantityBasis==='INVOICE'?'Not verified':'Pending'))+' L'+(l.receivedQty?' | Difference vs invoice: '+formatMilliunits(parseMilliunits(l.receivedQty)-parseMilliunits(l.invoiceQty))+' L':''));line('Quantity evidence: '+(l.source||'Pending'));for(const a of l.allocations)line('  Actual receipt date '+a.date+': '+(a.qty||'Pending')+' L');y-=8;}
    if(p.remarks)line('Remarks: '+p.remarks);y-=20;}
  if(!records.length)line('No matching independent receipt documents.');
  const pages=doc.getPages();pages.forEach((p,i)=>p.drawText('Document register | Page '+(i+1)+' of '+pages.length,{x:35,y:25,size:9,font,color:rgb(.36,.4,.46)}));return doc.save();
}

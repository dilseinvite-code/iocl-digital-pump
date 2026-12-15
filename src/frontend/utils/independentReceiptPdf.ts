import {PDFDocument,StandardFonts,rgb,type PDFPage} from 'pdf-lib';
import type {IndependentReceiptRecord} from '../../shared/independentFuelReceipt';
import {parseMilliunits,formatMilliunits} from '../../shared/precision';

export async function independentReceiptPdf(records:IndependentReceiptRecord[],outlet:string,roCode:string,range:string){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const W=595.28,H=841.89,M=30,TW=W-2*M;
  const ink=rgb(.10,.15,.21),navy=rgb(.07,.19,.34),muted=rgb(.32,.38,.44),rule=rgb(.65,.69,.73),pale=rgb(.94,.95,.97),white=rgb(1,1,1);
  const clean=(v:unknown)=>String(v??'').replace(/[^\x20-\x7e]/g,'?');
  const show=(v:unknown)=>String(v??'').trim()||'Not recorded';
  const dateTime=(s:string)=>s?show(s).replace('T',' '):'Not recorded';
  const litres=(s:string)=>s?formatMilliunits(parseMilliunits(s))+' L':'Not recorded';
  let page:PDFPage,y=0,active:IndependentReceiptRecord|undefined;
  function wrap(value:unknown,width:number,size=9,strong=false):string[]{
    const f=strong?bold:font,lines:string[]=[];let row='';
    for(const word of clean(value).split(/\s+/)){
      let part=word;
      while(f.widthOfTextAtSize(part,size)>width){
        let n=1;while(n<part.length&&f.widthOfTextAtSize(part.slice(0,n+1),size)<=width)n++;
        if(row){lines.push(row);row='';}lines.push(part.slice(0,n));part=part.slice(n);
      }
      const next=row?row+' '+part:part;
      if(f.widthOfTextAtSize(next,size)>width&&row){lines.push(row);row=part;}else row=next;
    }
    if(row||!lines.length)lines.push(row);return lines;
  }
  function txt(value:string,x:number,top:number,size=9,strong=false,color=ink){
    page.drawText(clean(value),{x,y:top-size,size,font:strong?bold:font,color});
  }
  function rect(x:number,top:number,w:number,h:number,fill=white){
    page.drawRectangle({x,y:top-h,width:w,height:h,color:fill,borderColor:rule,borderWidth:.55});
  }
  function newPage(){
    page=doc.addPage([W,H]);y=H-M;
    rect(M,y,TW,62,pale);
    txt('DIGITAL OUTLET MANAGER',M+10,y-8,10,true,navy);
    txt('FUEL RECEIPT & DECANTATION RECORD',M+10,y-22,15,true,navy);
    txt('Internal receiving document - not an original IOCL invoice or official DSR posting',M+10,y-43,8,false,muted);
    y-=70;
    for(const s of wrap(outlet+'  |  RO '+roCode,TW,10,true)){txt(s,M,y,10,true);y-=12;}
    for(const s of wrap(range+'  |  All operational event times IST',TW,8)){txt(s,M,y,8,false,muted);y-=10;}
    if(active){for(const s of wrap('TT: '+active.payload.ttNumber+'  |  Invoice: '+active.payload.invoiceNumber+'  |  '+active.status,TW,9,true)){txt(s,M,y,9,true);y-=11;}}
    y-=6;
  }
  function ensure(h:number){if(y-h<48)newPage();}
  function section(name:string){
    ensure(48);rect(M,y,TW,20,pale);txt(name,M+7,y-4,9,true,navy);y-=20;
  }
  type Field=[string,unknown];
  function fields(items:Field[],columns=2){
    const w=TW/columns;
    for(let i=0;i<items.length;i+=columns){
      const cells=items.slice(i,i+columns);
      const wrapped=cells.map(([label,value])=>({label:wrap(label,w-14,7.5,true),value:wrap(show(value),w-14,9)}));
      const h=Math.max(33,...wrapped.map(c=>12+c.label.length*9+c.value.length*11));
      ensure(h);
      for(let j=0;j<columns;j++){
        const x=M+j*w;rect(x,y,w,h);
        const c=wrapped[j];if(!c)continue;
        let top=y-5;for(const s of c.label){txt(s,x+7,top,7.5,true,muted);top-=9;}
        top-=2;for(const s of c.value){txt(s,x+7,top);top-=11;}
      }y-=h;
    }
  }
  function table(headers:string[],rows:string[][],widths:number[]){
    const ws=widths.map(w=>w*TW);
    const row=(cells:string[],head=false)=>{
      const wrapped=cells.map((c,i)=>wrap(c,ws[i]-12,8.5,head));
      const h=Math.max(22,...wrapped.map(c=>c.length*10+10));ensure(h);
      let x=M;for(let i=0;i<ws.length;i++){
        rect(x,y,ws[i],h,head?pale:white);
        (wrapped[i]||[]).forEach((s,j)=>txt(s,x+6,y-5-j*10,8.5,head,head?navy:ink));x+=ws[i];
      }y-=h;
    };
    ensure(44);row(headers,true);
    for(const cells of rows){
      const h=Math.max(22,...cells.map((c,i)=>wrap(c,ws[i]-12,8.5).length*10+10));
      if(y-h<48){newPage();row(headers,true);}
      row(cells);
    }
  }
  if(!records.length){newPage();fields([['Register status','No matching independent receipt documents.']],1);}
  for(const r of records){
    active=r;newPage();const p=r.payload;
    section('01  |  INVOICE & TANKER DETAILS');
    fields([['TT number',p.ttNumber],['Invoice number',p.invoiceNumber],['Invoice date',p.invoiceDate],['Receipt status',r.status==='DRAFT'?'DRAFT - awaiting review':'REVIEWED - documentation locked'],['Actual arrival (IST)',dateTime(p.arrivalAt)],['Unloading start (IST)',dateTime(p.startAt)],['Unloading end (IST)',dateTime(p.endAt)],['Seal condition',p.seal],['Seal remarks',p.sealNote]],3);
    const total=p.lines.reduce((sum,l)=>sum+(l.invoiceQty?parseMilliunits(l.invoiceQty):0),0);
    section('02  |  TANK-WISE INVOICE QUANTITY');
    table(['Tank','Product','Quantity basis','Invoice quantity'],p.lines.map(l=>{
      const t=r.tanks.find(t=>t.id===l.tankId);
      return [String(t?.tankNumber??l.tankId),t?.productName||'Fuel',l.quantityBasis==='INVOICE'?'Historical invoice':'Measured / verified basis',litres(l.invoiceQty)];
    }).concat([['TOTAL','','',formatMilliunits(total)+' L']]),[.13,.32,.32,.23]);
    y-=9;
    for(const l of p.lines){
      const t=r.tanks.find(t=>t.id===l.tankId),historical=l.quantityBasis==='INVOICE';
      section('03  |  RECEIVING TANK '+(t?.tankNumber??l.tankId)+' - '+(t?.productName||'Fuel'));
      table(['Measurement','PRE decantation','POST decantation'],[
        ['Fuel dip (mm)',show(l.preDip),show(l.postDip)],
        ['Water dip (mm)',show(l.preWater),show(l.postWater)],
        ['Actual time (IST)',dateTime(l.preAt),dateTime(l.postAt)]
      ],[.30,.35,.35]);
      fields([['Invoice density (kg/m3)',l.invoiceDensity],['Observed density (kg/m3)',l.density],['Temperature (C)',l.temperature]],3);
      fields([['Quantity basis',historical?'Historical invoice - dip not verified':'Measured / verified basis'],['Verified received quantity',l.receivedQty?litres(l.receivedQty):'Not verified'],['Difference vs invoice',historical||!l.receivedQty?'Not verified':formatMilliunits(parseMilliunits(l.receivedQty)-parseMilliunits(l.invoiceQty))+' L']],3);
      if(l.missingDipReason)fields([['Reason dips unavailable',l.missingDipReason]],1);
      fields([['Quantity evidence / register reference',l.source]],1);
      section('04  |  ACTUAL DATE-WISE RECEIPT ALLOCATION');
      table(['Receipt date','Basis','Quantity (L)'],l.allocations.length?l.allocations.map(a=>[show(a.date),historical?'Invoice - provisional':'Measured basis',litres(a.qty)]):[['Not recorded','-','Not recorded']],[.30,.43,.27]);
      y-=8;
    }
    section('05  |  DOCUMENT CONTROL & REVIEW');
    fields([['Revision',r.revision],['Reviewed at (stored timestamp)',r.reviewedAt||'Pending'],['Reviewer ID',r.reviewedBy||'Pending']],3);
    fields([['Record ID',r.id],['General remarks',p.remarks]],1);
    ensure(50);rect(M,y,TW/2,44);rect(M+TW/2,y,TW/2,44);
    txt('Receiving operator / signature (manual)',M+7,y-5,8,false,muted);
    txt('Supervisor / signature (manual)',M+TW/2+7,y-5,8,false,muted);
    y-=44;
  }
  const pages=doc.getPages();pages.forEach((p,i)=>{
    p.drawLine({start:{x:M,y:37},end:{x:W-M,y:37},thickness:.5,color:rule});
    p.drawText('Internal receipt record | Page '+(i+1)+' of '+pages.length,{x:M,y:23,size:8,font,color:muted});
  });return doc.save();
}

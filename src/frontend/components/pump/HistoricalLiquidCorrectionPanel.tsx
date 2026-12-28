import React,{useState} from 'react';
import type {DailyOperationsShiftWorkspace} from '../../../shared/types';
import {apiFetch} from '../../services/api';
import {formatMilliunits} from '../../../shared/precision';
import {formatPaiseToMoney} from '../../../shared/financialUtils';
type Meter={id:string;label:string;opening:string;closing:string;testing:string};
type Dip={id:string;label:string;productDip:string;waterDip:string};
type Amounts={fuel:number;cng:number;lube:number;total:number;collections:number;variance:number};
type Preview={meterImpact:{id:string;before:string[];after:string[]}[];dipImpact:{id:string;before:string[];after:string[]}[];reviewToken:string;before:Amounts;after:Amounts;metersChanged:number;dipsChanged:number;tankImpact:{tankId:string;tankNumber:number;changes:{type:string;before:number;after:number}[];salesDelta:number}[];continuity:{readingId:string;nozzleId:string;previousDate:string|null;previousClosing:number|null;nextDate:string|null;nextOpening:number|null;newOpening:number;newClosing:number}[];stockLedgerUpdated:boolean};
const field='w-full rounded border border-slate-300 bg-white px-2 py-2 text-sm';
export function HistoricalLiquidCorrectionPanel({workspace,onSaved,initiallyOpen=false}:{workspace:DailyOperationsShiftWorkspace;onSaved:()=>Promise<unknown>;initiallyOpen?:boolean}){
  const [open,setOpen]=useState(initiallyOpen),[busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const originalMeters=():Meter[]=>workspace.nozzles.filter(n=>n.reading&&n.productUnit==='LITRE'&&n.productCategory!=='CNG').map(n=>({id:n.reading!.id,label:'DU '+n.dispenserNumber+' / N'+n.nozzleNumber+' · '+n.productCode,opening:n.reading!.openingTotalizerStr,closing:n.reading!.closingTotalizerStr,testing:n.reading!.testingQuantityStr}));
  const originalDips=():Dip[]=>workspace.tanks.filter(t=>t.productUnit==='LITRE').flatMap(t=>[t.openingReading,t.closingReading].flatMap(r=>r?[{id:r.id,label:'Tank '+t.tankNumber+' · '+t.productCode+' · '+r.readingType,productDip:r.productDipMmStr??formatMilliunits(r.productDipMmMilliunits),waterDip:r.waterDipMmStr??formatMilliunits(r.waterDipMmMilliunits)}]:[]));
  const [meters,setMeters]=useState<Meter[]>(originalMeters),[dips,setDips]=useState<Dip[]>(originalDips),[reason,setReason]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[verified,setVerified]=useState(false);
  const invalidate=()=>{setPreview(null);setVerified(false);setError('');setSuccess('');};
  const [baseMeters,setBaseMeters]=useState<Meter[]>(originalMeters),[baseDips,setBaseDips]=useState<Dip[]>(originalDips);
  const changedMeters=meters.filter(m=>JSON.stringify(m)!==JSON.stringify(baseMeters.find(b=>b.id===m.id))).map(({label,...m})=>m);
  const changedDips=dips.filter(m=>JSON.stringify(m)!==JSON.stringify(baseDips.find(b=>b.id===m.id))).map(({label,...m})=>m);
  const execute=async(apply:boolean)=>{
    if(apply&&(!preview||!verified))return;
    setError('');setSuccess('');setBusy(true);
    try{
      const response=await apiFetch<Preview>('/api/v1/shifts/'+encodeURIComponent(workspace.shift.id)+'/historical-liquid-correction/'+(apply?'apply':'preview'),{method:'POST',body:JSON.stringify({outletId:workspace.shift.outletId,businessDate:workspace.shift.businessDate,reason,meters:changedMeters,dips:changedDips,...(apply?{reviewToken:preview!.reviewToken}:{})})});
      if(!response.success||!response.data){setError(response.error?.message||'Correction could not be verified.');if(apply){setPreview(null);setVerified(false);}return;}
      if(apply){setOpen(false);setPreview(null);setVerified(false);setSuccess('Correction and audit saved. Review the updated DSR and financial reconciliation.');await onSaved();}
      else{setPreview(response.data);setVerified(false);}
    }catch{setError('Outcome not confirmed. Refresh the shift before retrying.');setPreview(null);setVerified(false);}
    finally{setBusy(false);}
  };
  const money=(n:number)=>'₹'+formatPaiseToMoney(n);
  return <section id="historical-liquid-correction" className="scroll-mt-24 rounded-xl border border-amber-300 bg-white p-4 space-y-3" data-testid="historical-liquid-correction">
    <div className="flex flex-wrap justify-between gap-3 items-center"><div><h3 className="font-bold text-[#17365D]">Admin historical reading correction</h3><p className="text-xs text-slate-600">Correct saved liquid nozzle and opening/closing dip readings without reopening the shift. CNG, receipts and collections stay unchanged.</p></div>
    <button type="button" className="rounded bg-[#17365D] px-4 py-2 text-sm text-white" disabled={busy} onClick={()=>{if(open){setOpen(false);invalidate();}else{setMeters(originalMeters());setBaseMeters(originalMeters());setDips(originalDips());setBaseDips(originalDips());setReason('');invalidate();setOpen(true);}}}>{open?'Cancel correction':'Edit closed readings'}</button></div>
    {success&&<p role="status" className="text-sm text-green-700">{success}</p>}
    {open&&<div className="space-y-3">
      <p className="text-sm font-semibold">{workspace.shift.businessDate} · {workspace.shiftTemplateName} · Closed</p>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Liquid nozzle</th><th>Opening L</th><th>Closing L</th><th>Testing L</th></tr></thead><tbody>{meters.map((m,i)=><tr key={m.id} className="border-t"><th className="text-left p-2">{m.label}</th>{(['opening','closing','testing'] as const).map(k=><td key={k} className="p-1"><input className={field+' min-w-[110px]'} inputMode="decimal" aria-label={m.label+' '+k} disabled={busy} value={m[k]} onChange={e=>{invalidate();setMeters(x=>x.map((r,j)=>i===j?{...r,[k]:e.target.value}:r));}}/></td>)}</tr>)}</tbody></table></div>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Tank reading</th><th>Product dip mm</th><th>Water dip mm</th></tr></thead><tbody>{dips.map((d,i)=><tr key={d.id} className="border-t"><th className="text-left p-2">{d.label}</th>{(['productDip','waterDip'] as const).map(k=><td className="p-1" key={k}><input className={field+' min-w-[110px]'} inputMode="decimal" aria-label={d.label+' '+k} disabled={busy} value={d[k]} onChange={e=>{invalidate();setDips(x=>x.map((r,j)=>i===j?{...r,[k]:e.target.value}:r));}}/></td>)}</tr>)}</tbody></table></div>
      <label className="block text-sm font-semibold">Correction reason / register reference<textarea className={field} disabled={busy} value={reason} maxLength={500} onChange={e=>{invalidate();setReason(e.target.value);}}/></label>
      <button type="button" disabled={busy||reason.trim().length<10||!changedMeters.length&&!changedDips.length} onClick={()=>execute(false)} className="rounded border border-slate-400 px-4 py-2 text-sm disabled:opacity-50">{busy?'Checking…':'Preview corrected sales and stock'}</button>
      {preview&&<div className="rounded border border-amber-300 bg-amber-50 p-3 space-y-3">
        <p className="font-semibold">Review before saving ({preview.metersChanged} nozzle / {preview.dipsChanged} dip corrections)</p>
        <table className="w-full text-sm"><thead><tr><th>Finance</th><th>Before</th><th>After</th></tr></thead><tbody>{([['Liquid sales','fuel'],['CNG sales','cng'],['Total sales','total'],['Actual collections','collections'],['Sales minus collections','variance']] as const).map(([label,k])=><tr key={k}><td>{label}</td><td>{money(preview.before[k])}</td><td>{money(preview.after[k])}</td></tr>)}</tbody></table>
        {preview.meterImpact.map(m=><p key={m.id} className="text-sm">{meters.find(x=>x.id===m.id)?.label}: opening / closing / testing L: {m.before.join(' / ')} → {m.after.join(' / ')}</p>)}
        {preview.dipImpact.map(d=><p key={d.id} className="text-sm">{dips.find(x=>x.id===d.id)?.label}: product / water dip mm: {d.before.join(' / ')} → {d.after.join(' / ')}</p>)}
        {preview.tankImpact.map(t=><div key={t.tankId} className="text-sm"><strong>Tank {t.tankNumber}</strong> · sales change {formatMilliunits(t.salesDelta)} L{t.changes.map(d=><div key={d.type}>{d.type} volume: {formatMilliunits(d.before)} → {formatMilliunits(d.after)} L</div>)}</div>)}
        {preview.continuity.map(c=><p key={c.nozzleId} className="text-xs">Nozzle {meters.find(m=>m.id===c.readingId)?.label||c.nozzleId}: previous closing {c.previousClosing===null?'not recorded':formatMilliunits(c.previousClosing)}, corrected opening {formatMilliunits(c.newOpening)}, closing {formatMilliunits(c.newClosing)}, next opening {c.nextOpening===null?'not recorded':formatMilliunits(c.nextOpening)}.</p>)}
        <p className="text-xs">Check the updated date-level DSR after saving. {preview.stockLedgerUpdated?'Existing shift stock reconciliation will be recalculated.':'Independent stock/receipt review remains separate.'}</p>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/>I reviewed the actual register, finance variance, stock and continuity impact. Save this correction with the original evidence in the audit history.</label>
        <button type="button" className="rounded bg-green-700 px-4 py-2 text-white text-sm disabled:opacity-50" disabled={busy||!verified} onClick={()=>execute(true)}>Apply reviewed correction</button>
      </div>}
      {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
    </div>}
  </section>;
}

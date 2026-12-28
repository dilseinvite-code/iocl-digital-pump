import React,{useState} from 'react';
import type {DailyOperationsShiftWorkspace} from '../../../shared/types';
import {apiFetch} from '../../services/api';
import {formatMilliunits} from '../../../shared/precision';
type Meter={id:string;label:string;opening:string;closing:string;testing:string};
type Dip={id:string;label:string;productDip:string;waterDip:string};
type Amounts={fuel:number;cng:number;lube:number;total:number;collections:number;variance:number};
type Preview={nextVariances?:{date:string;newVariance:number}[];meterImpact:{id:string;before:string[];after:string[]}[];dipImpact:{id:string;before:string[];after:string[]}[];reviewToken:string;before:Amounts;after:Amounts;metersChanged:number;dipsChanged:number;tankImpact:{tankId:string;tankNumber:number;changes:{type:string;before:number;after:number}[];salesDelta:number}[];continuity:{readingId:string;nozzleId:string;previousDate:string|null;previousClosing:number|null;nextDate:string|null;nextOpening:number|null;newOpening:number;newClosing:number}[];stockLedgerUpdated:boolean};
const field='w-full rounded border border-slate-300 bg-white px-2 py-2 text-sm';
export function HistoricalLiquidCorrectionPanel({workspace,onSaved,initiallyOpen=false}:{workspace:DailyOperationsShiftWorkspace;onSaved:()=>Promise<unknown>;initiallyOpen?:boolean}){
  const [open,setOpen]=useState(initiallyOpen),[busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const originalMeters=():Meter[]=>workspace.nozzles.filter(n=>n.reading&&n.productUnit==='LITRE'&&n.productCategory!=='CNG').map(n=>({id:n.reading!.id,label:'DU '+n.dispenserNumber+' / N'+n.nozzleNumber+' · '+n.productCode,opening:n.reading!.openingTotalizerStr,closing:n.reading!.closingTotalizerStr,testing:n.reading!.testingQuantityStr}));
  const originalDips=():Dip[]=>workspace.tanks.filter(t=>t.productUnit==='LITRE').flatMap(t=>[t.openingReading,t.closingReading].flatMap(r=>r?[{id:r.id,label:'Tank '+t.tankNumber+' · '+t.productCode+' · '+r.readingType,productDip:r.productDipMmStr??formatMilliunits(r.productDipMmMilliunits),waterDip:r.waterDipMmStr??formatMilliunits(r.waterDipMmMilliunits)}]:[]));
  const [meters,setMeters]=useState<Meter[]>(originalMeters),[dips,setDips]=useState<Dip[]>(originalDips),[reason,setReason]=useState('');
  const invalidate=()=>{setError('');setSuccess('');};
  const [baseMeters,setBaseMeters]=useState<Meter[]>(originalMeters),[baseDips,setBaseDips]=useState<Dip[]>(originalDips);
  const changedMeters=meters.filter(m=>JSON.stringify(m)!==JSON.stringify(baseMeters.find(b=>b.id===m.id))).map(({label,...m})=>m);
  const changedDips=dips.filter(m=>JSON.stringify(m)!==JSON.stringify(baseDips.find(b=>b.id===m.id))).map(({label,...m})=>m);
  const execute=async()=>{
    if(busy||reason.trim().length<10||(!changedMeters.length&&!changedDips.length))return;
    setError('');setSuccess('');setBusy(true);
    try{
      const endpoint='/api/v1/shifts/'+encodeURIComponent(workspace.shift.id)+'/historical-liquid-correction/';
      const body={outletId:workspace.shift.outletId,businessDate:workspace.shift.businessDate,reason,meters:changedMeters,dips:changedDips};
      const checked=await apiFetch<Preview>(endpoint+'preview',{method:'POST',body:JSON.stringify(body)});
      if(!checked.success||!checked.data){setError(checked.error?.message||'Unable to validate changes.');return;}
      const stale=checked.data.meterImpact.some(m=>{const b=baseMeters.find(x=>x.id===m.id);return !b||[b.opening,b.closing,b.testing].some((v,i)=>Number(v)!==Number(m.before[i]));})||checked.data.dipImpact.some(d=>{const b=baseDips.find(x=>x.id===d.id);return !b||[b.productDip,b.waterDip].some((v,i)=>Number(v)!==Number(d.before[i]));});
      if(stale){setError('Saved readings changed since you opened this shift. Refresh before editing again.');return;}
      const before=checked.data.before,after=checked.data.after;
      const next=checked.data.nextVariances||[];
      if(!window.confirm('Save changes to '+workspace.shift.businessDate+'? Liquid sales: ₹'+(before.fuel/100).toFixed(2)+' → ₹'+(after.fuel/100).toFixed(2)+'. '+(next.length?'Next-shift opening variance will also update. Actual saved opening readings remain unchanged. ':'')+'Saved stock and finance will be refreshed where applicable.'))return;
      const result=await apiFetch<Preview>(endpoint+'apply',{method:'POST',body:JSON.stringify({...body,reviewToken:checked.data.reviewToken})});
      if(!result.success||!result.data){setError(result.error?.message||'Save not confirmed.');return;}
      setOpen(false);setSuccess('Shift changes saved. Reports refreshed.');await onSaved();
    }catch{setError('Outcome not confirmed. Refresh the shift before retrying.');}
    finally{setBusy(false);}
  };
  return <section id="historical-liquid-correction" className="scroll-mt-24 rounded-xl border border-amber-300 bg-white p-4 space-y-3" data-testid="historical-liquid-correction">
    <div className="flex flex-wrap justify-between gap-3 items-center"><div><h3 className="font-bold text-[#17365D]">Admin shift editing</h3><p className="text-xs text-slate-600">Open this shift for editing without interrupting the current running shift.</p></div>
    <button type="button" className="rounded bg-[#17365D] px-4 py-2 text-sm text-white" disabled={busy} onClick={()=>{if(open){setOpen(false);invalidate();}else{setMeters(originalMeters());setBaseMeters(originalMeters());setDips(originalDips());setBaseDips(originalDips());setReason('');invalidate();setOpen(true);}}}>{open?'Cancel':'Open shift for edit'}</button></div>
    {success&&<p role="status" className="text-sm text-green-700">{success}</p>}
    {open&&<div className="space-y-3">
      <p className="text-sm font-semibold">{workspace.shift.businessDate} · {workspace.shiftTemplateName} · Open for edit</p>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Liquid nozzle</th><th>Opening L</th><th>Closing L</th><th>Testing L</th></tr></thead><tbody>{meters.map((m,i)=><tr key={m.id} className="border-t"><th className="text-left p-2">{m.label}</th>{(['opening','closing','testing'] as const).map(k=><td key={k} className="p-1"><input className={field+' min-w-[110px]'} inputMode="decimal" aria-label={m.label+' '+k} disabled={busy} value={m[k]} onChange={e=>{invalidate();setMeters(x=>x.map((r,j)=>i===j?{...r,[k]:e.target.value}:r));}}/></td>)}</tr>)}</tbody></table></div>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Tank reading</th><th>Product dip mm</th><th>Water dip mm</th></tr></thead><tbody>{dips.map((d,i)=><tr key={d.id} className="border-t"><th className="text-left p-2">{d.label}</th>{(['productDip','waterDip'] as const).map(k=><td className="p-1" key={k}><input className={field+' min-w-[110px]'} inputMode="decimal" aria-label={d.label+' '+k} disabled={busy} value={d[k]} onChange={e=>{invalidate();setDips(x=>x.map((r,j)=>i===j?{...r,[k]:e.target.value}:r));}}/></td>)}</tr>)}</tbody></table></div>
      <label className="block text-sm font-semibold">Correction reason / register reference<textarea className={field} disabled={busy} value={reason} maxLength={500} onChange={e=>{invalidate();setReason(e.target.value);}}/></label>
      <button type="button" disabled={busy||reason.trim().length<10||!changedMeters.length&&!changedDips.length} onClick={()=>void execute()} className="rounded bg-green-700 px-4 py-2 text-sm text-white disabled:opacity-50">{busy?'Saving…':'Save changes & close edit'}</button>
      {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
    </div>}
  </section>;
}

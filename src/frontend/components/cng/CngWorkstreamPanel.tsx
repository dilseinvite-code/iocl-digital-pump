import React,{useState,useEffect} from 'react';
import type {CngEvidence,CngShiftWorkstream} from '../../../shared/cngWorkstream';
import {apiFetch} from '../../services/api';
import {parseMilliunits,formatMilliunits} from '../../../shared/precision';
import {calculateRevenuePaise,formatPaiseToMoney} from '../../../shared/financialUtils';

const initial=(w:CngShiftWorkstream):CngEvidence=>w.evidence??{readings:w.meters.map(m=>({meterId:m.id,openingKg:w.suggestedOpenings[m.id]??'',closingKg:''})),gridIntakeKg:'',openingStockKg:'',closingStockKg:'',receipts:[],notes:''};
const inputClass='block w-full min-w-0 border border-slate-300 rounded-lg px-2 py-2 bg-white disabled:bg-slate-100';
function amount(s:string){try{const n=parseMilliunits(s);return Number.isSafeInteger(n)?n:null;}catch{return null;}}
export function CngWorkstreamPanel({workstream,canWrite,canFinalize,onSaved}:{workstream:CngShiftWorkstream;canWrite:boolean;canFinalize:boolean;onSaved:(w:CngShiftWorkstream)=>void}){
  const [entry,setEntry]=useState(()=>initial(workstream)),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false);
  useEffect(()=>{setEntry(initial(workstream));setError('');setConfirmed(false);},[workstream.shiftId,workstream.revision]);
  const editable=canWrite&&workstream.writable&&!busy;
  const patch=(v:Partial<CngEvidence>)=>{setEntry(e=>({...e,...v}));setConfirmed(false);};
  const rowSales=entry.readings.map(r=>{const a=amount(r.openingKg),b=amount(r.closingKg);return a===null||b===null||b<a?null:b-a;});
  const total=rowSales.every(x=>x!==null)?rowSales.reduce((a,b)=>a!+b!,0):null;
  let revenue:string|null=null;try{if(total!==null)revenue=formatPaiseToMoney(calculateRevenuePaise(total,workstream.pricePaisePerUnit));}catch{}
  const received=entry.receipts.reduce((sum,r)=>sum+(amount(r.receivedKg)??0),0),open=amount(entry.openingStockKg),close=amount(entry.closingStockKg);
  const variance=total!==null&&open!==null&&close!==null&&entry.receipts.every(r=>!!r.reference.trim()&&(amount(r.receivedKg)??0)>0)?close-(open+received-total):null;
  const save=async(finalize:boolean)=>{
    if(finalize&&!confirmed)return;
    setBusy(true);setError('');
    try{
      const r=await apiFetch<CngShiftWorkstream>('/api/v1/shifts/'+encodeURIComponent(workstream.shiftId)+'/cng-workstream',{method:'PUT',body:JSON.stringify({revision:workstream.revision,finalize,evidence:entry})});
      if(!r.success||!r.data){setError(r.error?.message||'CNG entry was not saved.');return;}
      onSaved(r.data);
    }catch{setError('Save could not be confirmed. Refresh the workstream before retrying.');}finally{setBusy(false);}
  };
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4" data-testid="cng-workstream">
    <div className="flex justify-between gap-2"><div><h2 className="font-bold text-[#17365D]">CNG sales meter readings</h2><p className="text-xs text-slate-600">{workstream.supplyMode==='PIPELINE'?'Pipeline supply · no liquid dips or tanker receipts':'Cascade supply · measured KG stock and receipts'}</p></div><span className={'text-xs font-bold '+(workstream.status==='COMPLETED'?'text-green-700':'text-amber-700')}>{workstream.status}</span></div>
    <div className="rounded-lg bg-slate-50 p-3 text-sm">Shift selling price: <strong>₹{formatPaiseToMoney(workstream.pricePaisePerUnit)} / KG</strong> · saved Price Master rate</div>
    <p className="text-xs text-slate-600">Use physical cumulative meter readings. Suggested opening values, if shown, are from the immediately preceding finalized shift; verify them against the actual meter.</p>
    <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="p-2">Meter / nozzle(s)</th><th className="p-2">Opening KG</th><th className="p-2">Closing KG</th><th className="p-2">Sales KG</th></tr></thead><tbody>
      {entry.readings.map((r,i)=><tr key={r.meterId} className="border-t"><td className="p-2"><strong>{workstream.meters.find(m=>m.id===r.meterId)?.label}</strong><p className="text-xs text-slate-500">{r.meterId}</p></td>
        {(['openingKg','closingKg'] as const).map(k=><td className="p-2 min-w-[110px]" key={k}><input aria-label={r.meterId+' '+k} inputMode="decimal" disabled={!editable} className={inputClass} value={r[k]} onChange={e=>patch({readings:entry.readings.map((m,j)=>j===i?{...m,[k]:e.target.value}:m)})}/></td>)}
        <td className="p-2 font-mono">{rowSales[i]===null?'—':formatMilliunits(rowSales[i])}</td></tr>)}
    </tbody></table></div>
    <div className="grid grid-cols-2 gap-3"><div className="p-3 rounded-lg bg-orange-50"><div className="text-xs text-slate-600">Total CNG sales</div><strong className="text-xl text-orange-800">{total===null?'—':formatMilliunits(total)} KG</strong></div><div className="p-3 rounded-lg bg-green-50"><div className="text-xs text-slate-600">Sales amount</div><strong className="text-xl text-green-800">{revenue===null?'—':'₹'+revenue}</strong></div></div>
    {workstream.supplyMode==='PIPELINE'?<label className="block text-sm">Pipeline intake KG (optional, if measured)<input className={inputClass} inputMode="decimal" disabled={!editable} value={entry.gridIntakeKg} onChange={e=>patch({gridIntakeKg:e.target.value})}/></label>:<>
      <p className="text-sm font-medium">Cascade stock — enter verified mass in KG, not pressure or liquid dips.</p>
      <div className="grid grid-cols-2 gap-2">{(['openingStockKg','closingStockKg'] as const).map((k,i)=><label key={k} className="text-sm">{i===0?'Opening stock KG':'Closing stock KG'}<input className={inputClass} disabled={!editable} inputMode="decimal" value={entry[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}</div>
      <div className="space-y-2"><h3 className="font-semibold">Cascade receipts</h3>{entry.receipts.length===0&&<p className="text-xs text-slate-500">No receipt recorded. Confirm no delivery before finalizing if none arrived.</p>}{entry.receipts.map((r,i)=><div className="grid grid-cols-[1fr_1fr_auto] gap-2" key={i}><input aria-label="Receipt reference" className={inputClass} disabled={!editable} value={r.reference} placeholder="Invoice / delivery reference" onChange={e=>patch({receipts:entry.receipts.map((x,j)=>i===j?{...x,reference:e.target.value}:x)})}/><input aria-label="Received KG" inputMode="decimal" className={inputClass} disabled={!editable} value={r.receivedKg} placeholder="Received KG" onChange={e=>patch({receipts:entry.receipts.map((x,j)=>i===j?{...x,receivedKg:e.target.value}:x)})}/>{editable&&<button className="text-red-700" onClick={()=>patch({receipts:entry.receipts.filter((_,j)=>j!==i)})}>Remove</button>}</div>)}
        {editable&&<button className="border rounded-lg p-2 text-sm" disabled={entry.receipts.length>=64} onClick={()=>patch({receipts:[...entry.receipts,{reference:'',receivedKg:''}]})}>+ Add receipt</button>}
        <p className="text-sm">Stock difference: <strong>{variance===null?'—':formatMilliunits(variance)+' KG'}</strong></p>
      </div></>}
    <label className="block text-sm">Notes / verified stock variance reason<textarea className={inputClass} disabled={!editable} maxLength={500} value={entry.notes} onChange={e=>patch({notes:e.target.value})}/></label>
    {canWrite&&workstream.writable&&<div className="space-y-2">
      <button disabled={busy} className="border border-slate-300 rounded-lg px-4 py-2 text-sm" onClick={()=>save(false)}>{busy?'Saving…':'Save draft'}</button>
      {canFinalize&&<><label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={!editable} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I verify the actual shift meter readings and applicable receipts/stock. Finalizing locks CNG evidence.</label>
      <button disabled={busy||!confirmed||total===null||revenue===null} onClick={()=>save(true)} className="rounded-lg bg-green-700 text-white px-4 py-2 disabled:opacity-50">Finalize CNG operations</button></>}
    </div>}
    {workstream.status==='COMPLETED'&&<p className="text-sm text-green-700">CNG finalized. This evidence is locked; finance uses the saved KG sales.</p>}
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}

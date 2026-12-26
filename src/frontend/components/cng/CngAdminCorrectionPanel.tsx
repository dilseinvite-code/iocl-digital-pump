import React,{useEffect,useState} from 'react';
import {apiFetch} from '../../services/api';
import type {CngShiftWorkstream} from '../../../shared/cngWorkstream';

type Action='ARCHIVE'|'REOPEN'|'RESTORE';
type Preview={revision:number;status:string;hasEvidence:number;eligible:number;restoreId:string|null;history:{id:string;action:Action;reason:string;createdAt:string;beforeStatus:string;beforeSales:number|null}[]};
export function CngAdminCorrectionPanel({workstream,businessDate,onSaved}:{workstream:CngShiftWorkstream;businessDate:string;onSaved:(w:CngShiftWorkstream)=>void}){
  const [preview,setPreview]=useState<Preview|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const endpoint='/api/v1/shifts/'+encodeURIComponent(workstream.shiftId)+'/cng-admin-correction';
  useEffect(()=>{
    let active=true;setPreview(null);setError('');setReason('');
    apiFetch<Preview>(endpoint).then(r=>{if(!active)return;if(r.success&&r.data)setPreview(r.data);else setError(r.error?.message||'Correction preview unavailable.');}).catch(()=>{if(active)setError('Correction preview unavailable.');});
    return()=>{active=false;};
  },[endpoint,workstream.revision]);
  const perform=async(action:Action)=>{
    if(!preview?.eligible||preview.revision!==workstream.revision||reason.trim().length<5||busy)return;
    const description=action==='ARCHIVE'?'Remove saved CNG readings from active totals and archive them':action==='REOPEN'?'Reopen CNG only for correction and archive the previous evidence':'Restore the immediately preceding archive';
    if(!window.confirm(description+' for '+businessDate+'? Liquid readings, receipts and collections remain unchanged.'))return;
    setBusy(true);setError('');
    try{
      const r=await apiFetch<CngShiftWorkstream>(endpoint,{method:'POST',body:JSON.stringify({confirm:true,outletId:workstream.outletId,businessDate,revision:preview.revision,reason,action,sourceId:action==='RESTORE'?preview.restoreId:null})});
      if(!r.success||!r.data){setError(r.error?.message||'Correction not confirmed.');return;}onSaved(r.data);
    }catch{setError('Correction could not be confirmed. Refresh before retrying.');}finally{setBusy(false);}
  };
  const disabled=busy||!preview?.eligible||preview.revision!==workstream.revision||reason.trim().length<5;
  return <details className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3"><summary className="font-semibold text-amber-950 cursor-pointer">Admin · CNG corrections and restore</summary>
    <p className="text-sm">Changes are audited. Only configured CNG with pending finance and no later saved CNG evidence can be corrected here.</p>
    {!preview&& !error&&<p className="text-sm">Checking saved evidence…</p>}
    {preview&&!preview.eligible&&<p className="text-sm text-amber-900">Blocked by finalized finance, shift lock, or later CNG evidence. No data can be changed here.</p>}
    {preview?.eligible&&<><label className="block text-sm">Reason<textarea className="block w-full border rounded p-2 bg-white" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label><div className="flex flex-wrap gap-2">
    {preview.status==='COMPLETED'&&<button type="button" disabled={disabled} onClick={()=>perform('REOPEN')} className="border rounded px-3 py-2 disabled:opacity-50">Reopen for edit</button>}
    {!!preview.hasEvidence&&<button type="button" disabled={disabled} onClick={()=>perform('ARCHIVE')} className="bg-red-700 text-white rounded px-3 py-2 disabled:opacity-50">Safe Delete readings</button>}
    {preview.restoreId&&<button type="button" disabled={disabled} onClick={()=>perform('RESTORE')} className="bg-green-700 text-white rounded px-3 py-2 disabled:opacity-50">Restore previous readings</button>}
    </div></>}
    {!!preview?.history.length&&<div className="text-sm space-y-2"><h3 className="font-semibold">Correction history</h3>{preview.history.map(h=><div key={h.id} className="border-t pt-2"><strong>{h.action}</strong> · {h.createdAt}<p>{h.reason}</p><p>Previous status: {h.beforeStatus}{h.beforeSales===null?'':' · '+(h.beforeSales/1000).toFixed(3)+' KG'}</p></div>)}</div>}
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  </details>;
}

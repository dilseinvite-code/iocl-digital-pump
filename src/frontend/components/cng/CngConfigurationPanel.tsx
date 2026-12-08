import React,{useEffect,useState} from 'react';
import type {CngConfiguration,CngMeterConfig,CngSupplyMode} from '../../../shared/cngWorkstream';
import {apiFetch} from '../../services/api';

type ConfigResponse={available:boolean;applicable:boolean;configuration:CngConfiguration|null};
const blank=():CngMeterConfig=>({id:'',label:''});
export function CngConfigurationPanel({outletId,canWrite,onSaved}:{outletId:string;canWrite:boolean;onSaved?:()=>void}){
  const [data,setData]=useState<ConfigResponse|null>(null);
  const [mode,setMode]=useState<CngSupplyMode>('PIPELINE');
  const [meters,setMeters]=useState<CngMeterConfig[]>([blank()]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
  const endpoint='/api/v1/outlets/'+encodeURIComponent(outletId)+'/cng/configuration';
  useEffect(()=>{let alive=true;setData(null);setError('');setSaved('');
    apiFetch<ConfigResponse>(endpoint).then(r=>{
      if(!alive)return;
      if(!r.success||!r.data){setError(r.error?.message||'Could not verify CNG configuration.');return;}
      setData(r.data);setMode(r.data.configuration?.supplyMode||'PIPELINE');setMeters(r.data.configuration?.meters||[blank()]);
    }).catch(()=>{if(alive)setError('Could not load CNG configuration.');});
    return()=>{alive=false;};
  },[endpoint]);
  if(data&&!data.applicable)return null;
  if(!data)return error?<div className="p-3 text-sm text-red-700 bg-red-50 rounded-lg">{error}</div>:null;
  if(!data.available)return <p className="text-sm text-slate-600">New CNG configuration is not enabled yet. Existing MFM workflow is unchanged.</p>;
  const change=(i:number,k:'id'|'label',v:string)=>setMeters(old=>old.map((m,j)=>j===i?{...m,[k]:v}:m));
  const save=async()=>{
    setBusy(true);setError('');setSaved('');
    try{
      const r=await apiFetch<CngConfiguration>(endpoint,{method:'PUT',body:JSON.stringify({supplyMode:mode,meters,expectedUpdatedAt:data.configuration?.updatedAt??null})});
      if(!r.success||!r.data){setError(r.error?.message||'Configuration not saved.');return;}
      setData({...data,configuration:r.data});setMeters(r.data.meters);setMode(r.data.supplyMode);setSaved('Configuration saved for future shifts. Existing open shifts require explicit attachment.');onSaved?.();
    }catch{setError('Save could not be confirmed. Refresh before retrying.');}finally{setBusy(false);}
  };
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" data-testid="cng-configuration">
    <div><h3 className="font-bold text-[#17365D]">CNG Configuration</h3><p className="text-xs text-slate-600">Configure the actual supply type and physical sales meters (KG). One meter per row, even if it serves multiple nozzles. No liquid tank mapping.</p></div>
    <label className="block text-sm font-medium">Supply type
      <select className="block w-full max-w-sm border border-slate-300 rounded-lg p-2" disabled={!canWrite||busy} value={mode} onChange={e=>setMode(e.target.value as CngSupplyMode)}>
        <option value="PIPELINE">Pipeline supplied CNG</option><option value="CASCADE">Cascade / stock supplied CNG</option>
      </select>
    </label>
    <div className="space-y-2">{meters.map((m,i)=><div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
      <label className="text-xs font-medium">Physical meter ID / serial (stable)<input className="block w-full border rounded-lg p-2" value={m.id} disabled={!canWrite||busy} onChange={e=>change(i,'id',e.target.value)} placeholder="Meter-01"/></label>
      <label className="text-xs font-medium">Dispenser / nozzle label(s)<input className="block w-full border rounded-lg p-2" value={m.label} disabled={!canWrite||busy} onChange={e=>change(i,'label',e.target.value)} placeholder="CNG DU 1 / N1 & N2"/></label>
      {canWrite&&<button type="button" disabled={busy||meters.length===1} className="self-end text-red-700 border rounded-lg p-2 disabled:opacity-50" onClick={()=>setMeters(x=>x.filter((_,j)=>j!==i))}>Remove</button>}
    </div>)}</div>
    {canWrite&&<div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy||meters.length>=64} className="border rounded-lg p-2 text-sm" onClick={()=>setMeters(x=>[...x,blank()])}>+ Add sales meter</button>
      <button type="button" disabled={busy||meters.some(m=>!m.id.trim()||!m.label.trim())} className="bg-[#17365D] text-white rounded-lg px-4 py-2 disabled:opacity-50" onClick={save}>{busy?'Saving…':'Save configuration'}</button>
    </div>}
    {saved&&<p role="status" className="text-sm text-green-700">{saved}</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}

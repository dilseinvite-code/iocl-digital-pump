import React,{useEffect,useState} from 'react';
import {apiFetch} from '../../services/api';
type Kind='FINANCE'|'COLLECTION'|'NOZZLE'|'DIP'|'RECEIPT'|'LEGACY_CNG';
type Entry={id:string;kind:Kind;label:string;snapshot:string;archiveBlockedReason?:string;reopenBlockedReason?:string};
type Archive={id:string;kind:Kind;recordId:string;action:string;reason:string;createdAt:string;shiftId:string|null;restoredAt:string|null};
type State={records:Entry[];archives:Archive[];shiftStatus:string|null};
const names:Record<Kind,string>={FINANCE:'Financial reconciliation',COLLECTION:'Collections',NOZZLE:'Nozzle readings',DIP:'Tank dip readings',RECEIPT:'Independent fuel receipts',LEGACY_CNG:'Legacy CNG MFM'};
export function AdminOperationCorrectionPanel({outletId,businessDate,shiftId,onSaved,onEditReading,onOpenReceipt}:{outletId:string;businessDate:string;shiftId:string|null;onSaved:()=>void;onEditReading:(kind:'NOZZLE'|'DIP',id:string)=>void;onOpenReceipt:()=>void}){
 const [state,setState]=useState<State|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[expanded,setExpanded]=useState(false);
 const endpoint='/api/v1/admin/operation-corrections';
 useEffect(()=>{if(!expanded||!outletId)return;let active=true;setState(null);setError('');setReason('');
  const query=new URLSearchParams({outletId,businessDate,...(shiftId?{shiftId}:{})});
  apiFetch<State>(endpoint+'?'+query).then(r=>{if(!active)return;if(r.success&&r.data)setState(r.data);else setError(r.error?.message||'Unable to load correction records.');}).catch(()=>{if(active)setError('Unable to load correction records.');});
  return()=>{active=false;};
 },[expanded,outletId,businessDate,shiftId,refresh]);
 const perform=async(kind:Kind,id:string,action:'ARCHIVE'|'RESTORE'|'REOPEN',snapshot?:string)=>{
  if(busy||reason.trim().length<5)return;
  const description=action==='ARCHIVE'?'Safe Delete (archive)':action==='REOPEN'?'Reopen for edit':'Restore';
  if(!window.confirm(description+' '+names[kind]+' for '+businessDate+'? Existing linked records and conflicts may block this action.'))return;
  setBusy(true);setError('');setMessage('');
  try{const r=await apiFetch(endpoint,{method:'POST',body:JSON.stringify({outletId,businessDate,shiftId:kind==='RECEIPT'?null:shiftId,kind,recordId:id,expectedSnapshot:snapshot,reason,action,confirm:true})});
   if(!r.success){setError(r.error?.message||'Action not confirmed.');return;}
   setMessage(kind==='RECEIPT'&&action==='REOPEN'?'Receipt reopened as Draft. Open the receipt register, edit and review again before relying on stock or DSR.':'Admin correction saved. Refresh affected reports and review before finalizing.');setRefresh(x=>x+1);onSaved();
  }catch{setError('Correction outcome not confirmed. Refresh before retrying.');}finally{setBusy(false);}
 };
 const activeFinance=!!state?.records.some(r=>r.kind==='FINANCE');
 const disabled=busy||reason.trim().length<5;
 const allowed=(r:Entry)=>r.kind==='FINANCE'?state?.shiftStatus==='CLOSED':r.kind==='RECEIPT'?true:r.kind==='NOZZLE'||r.kind==='DIP'?state?.shiftStatus==='OPEN':!activeFinance;
 return <details className="rounded-xl border border-slate-300 bg-white p-4 mb-4" onToggle={e=>setExpanded(e.currentTarget.open)}>
  <summary className="cursor-pointer font-bold text-slate-900">Admin Data Correction Centre</summary>
  <p className="text-sm text-slate-600 mt-3">Selected date: {businessDate}. {shiftId?'Selected operational shift.':'Select a shift above for shift-linked corrections.'} Closed liquid edits remain in Historical Liquid Correction. Use Edit for saved nozzle/dip readings; Safe Delete is available only when no dependent evidence would be invalidated. Finalized finance must be reopened before collections or CNG corrections.</p>
  {expanded&&<div className="space-y-3 mt-3">
   <label className="block text-sm font-medium">Reason for correction (at least 5 characters for archive/reopen/restore)<textarea className="block w-full border rounded-lg p-2 mt-1" maxLength={500} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {!state&&!error&&<p>Checking saved records…</p>}
   {state&&Object.entries(names).map(([kind,label])=>{const entries=state.records.filter(r=>r.kind===kind);return entries.length?<section key={kind} className="border rounded-lg p-3 space-y-2"><h3 className="font-semibold">{label}</h3>{entries.map(r=><div key={r.id} className="flex flex-wrap justify-between items-center gap-2 border-t pt-2 text-sm"><span>{r.label}</span><div className="flex gap-2">
    {(r.kind==='NOZZLE'||r.kind==='DIP')&&(state.shiftStatus==='OPEN'||state.shiftStatus==='CLOSED')&&<button type="button" className="border rounded px-2 py-1 text-[#17365D]" disabled={busy} onClick={()=>onEditReading(r.kind as 'NOZZLE'|'DIP',r.id)}>Edit reading</button>}
    {r.kind==='RECEIPT'&&JSON.parse(r.snapshot).status==='DRAFT'&&<button type="button" className="border rounded px-2 py-1" disabled={busy} onClick={onOpenReceipt}>Open receipt register</button>}
    {r.kind==='RECEIPT'&&JSON.parse(r.snapshot).status==='REVIEWED'&&!r.reopenBlockedReason&&<button type="button" className="border rounded px-2 py-1 disabled:opacity-50" disabled={disabled} onClick={()=>perform(r.kind,r.id,'REOPEN',r.snapshot)}>Reopen for edit</button>}
    {allowed(r)&&!r.archiveBlockedReason&&<button type="button" className="text-red-700 border rounded px-2 py-1 disabled:opacity-50" disabled={disabled} onClick={()=>perform(r.kind,r.id,'ARCHIVE',r.snapshot)}>{r.kind==='FINANCE'?'Reopen finance / Safe Delete':'Safe Delete'}</button>}</div>
    {(r.archiveBlockedReason||r.reopenBlockedReason)&&<p className="w-full text-xs text-amber-800">{[...new Set([r.archiveBlockedReason,r.reopenBlockedReason].filter(Boolean))].join(' · ')}</p>}</div>) }</section>:null;})}
   {state&&<section className="border rounded-lg p-3 space-y-2"><h3 className="font-semibold">Archived records and restore history</h3>{!state.archives.length&&<p className="text-sm text-slate-500">No archived records for this selection.</p>}{state.archives.map(a=><div key={a.id} className="border-t pt-2 flex flex-wrap justify-between items-center text-sm gap-2"><div><strong>{names[a.kind]}</strong> · {a.action}<p>{a.reason}</p><p className="text-xs">{a.createdAt}</p></div>{a.restoredAt?<span className="text-green-700">Restored</span>:a.action==='ARCHIVE'&&<button type="button" disabled={disabled||state.records.some(r=>r.id===a.recordId&&r.kind===a.kind)} className="bg-green-700 text-white rounded px-3 py-2 disabled:opacity-50" onClick={()=>perform(a.kind,a.id,'RESTORE')}>Restore</button>}</div>)}</section>}
   {message&&<p role="status" className="text-green-700 text-sm">{message}</p>}{error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
  </div>}
 </details>;
}

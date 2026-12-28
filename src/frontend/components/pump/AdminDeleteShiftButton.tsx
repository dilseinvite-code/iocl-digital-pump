import React,{useState} from 'react';
import {apiFetch} from '../../services/api';
export function AdminDeleteShiftButton({outletId,businessDate,shiftId,disabled,onSaved}:{outletId:string;businessDate:string;shiftId:string;disabled?:boolean;onSaved:()=>Promise<unknown>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function remove(){
  if(busy||disabled)return;
  const reason=window.prompt('Delete shift on '+businessDate+' — reason:');
  if(reason===null)return;if(reason.trim().length<5){setError('Enter a reason of at least 5 characters.');return;}
  if(!window.confirm('Delete this entire shift on '+businessDate+'? All shift-linked readings, receipts, collections, finance, CNG and lube sales will be removed. Independent deliveries not linked to this shift are untouched.'))return;
  setBusy(true);setError('');
  try{
   const endpoint='/api/v1/admin/operation-corrections';
   const q=new URLSearchParams({outletId,businessDate,shiftId,only:'SHIFT'});
   const preview=await apiFetch<{records:{id:string;kind:string;snapshot:string;archiveBlockedReason?:string}[]}>(endpoint+'?'+q,{cache:'no-store'});
   const entry=preview.data?.records.find(r=>r.kind==='SHIFT'&&r.id===shiftId);
   if(!preview.success||!entry||entry.archiveBlockedReason){setError(entry?.archiveBlockedReason||preview.error?.message||'Shift deletion is not available. Refresh.');return;}
   const result=await apiFetch(endpoint,{method:'POST',body:JSON.stringify({outletId,businessDate,shiftId,kind:'SHIFT',recordId:shiftId,expectedSnapshot:entry.snapshot,reason:reason.trim(),action:'ARCHIVE',confirm:true})});
   if(!result.success){setError(result.error?.message||'Deletion not confirmed.');return;}
   await onSaved();
  }catch{setError('Deletion outcome not confirmed. Refresh before retrying.');}
  finally{setBusy(false);}
 }
 return <div className="flex flex-wrap items-center gap-2"><button type="button" disabled={busy||disabled} onClick={()=>void remove()} className="rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">{busy?'Deleting…':'Delete shift'}</button>{error&&<p role="alert" className="text-xs text-red-700">{error}</p>}</div>;
}

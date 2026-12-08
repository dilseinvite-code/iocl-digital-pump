import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../../services/api';
import { AlertTriangle } from 'lucide-react';

type Preview = { target: { id: string; code: string; name: string; status: string; updatedAt: string; outletId: string | null }; eligible: boolean; blockers: string[] };
export type AdminDeleteTarget = { endpoint: string; code: string; name: string; kind: 'employee' | 'user' };
export function AdminDeleteDialog({ target, onClose, onDeleted }: { target: AdminDeleteTarget; onClose: () => void; onDeleted: () => void }) {
  const [preview,setPreview]=useState<Preview|null>(null);
  const [loading,setLoading]=useState(true);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const [code,setCode]=useState('');
  const [reason,setReason]=useState('');
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    apiFetch<Preview>(target.endpoint+'/deletion-check',{cache:'no-store'}).then(res=>{
      if(!active)return;
      if(res.success&&res.data&&res.data.target.code===target.code&&res.data.target.name===target.name) setPreview(res.data);
      else setError(res.error?.message||'The record changed. Close and refresh the directory.');
    }).catch(()=>{if(active)setError('Could not check the record. No deletion performed.');}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[target]);
  const ready=!!preview?.eligible&&code===target.code&&reason.trim().length>=3&&reason.trim().length<=300&&!loading&&!working&&!error;
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(!ready||!preview||lock.current)return;
    lock.current=true;setWorking(true);
    try {
      const res=await apiFetch(target.endpoint,{method:'DELETE',body:JSON.stringify({confirmationCode:code,reason:reason.trim(),expectedUpdatedAt:preview.target.updatedAt})});
      if(res.success)onDeleted();
      else setError(res.error?.message||'Could not confirm deletion. Refresh the directory before retrying.');
    } catch {setError('Could not confirm the outcome. Refresh the directory before retrying.');}
    finally {lock.current=false;setWorking(false);}
  };
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="admin-delete-title" className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl">
        <div className="flex items-center gap-2"><AlertTriangle className="h-6 w-6 text-red-700"/><h2 id="admin-delete-title" className="text-lg font-bold">Delete {target.kind === 'employee' ? 'employee' : 'user'}</h2></div>
        <p className="mt-3 font-semibold">{target.name} · {target.code}</p>
        <p className="mt-2 text-sm text-slate-600">This permanently removes the selected record. Linked operational history is protected. User deletion also removes account access, roles, scopes and sessions. Existing records and documents are not deleted.</p>
        {loading&&<p role="status" className="mt-4 text-sm text-slate-600">Checking linked records…</p>}
        {preview&&!preview.eligible&&<div role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><b>Deletion blocked</b><ul className="mt-2 list-disc pl-5">{preview.blockers.map((blocker,i)=><li key={i}>{blocker}</li>)}</ul><p className="mt-2">Use inactive status instead to preserve records.</p></div>}
        {preview?.eligible&&<p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">No linked records found. You may permanently delete this record after confirmation.</p>}
        {error&&<p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <form onSubmit={submit} className="mt-4 space-y-3">
          {preview?.eligible&&<>
            <label className="block text-sm font-semibold">Type employee code exactly: {target.code}<input autoComplete="off" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" value={code} onChange={e=>setCode(e.target.value)} disabled={working||!!error}/></label>
            <label className="block text-sm font-semibold">Deletion reason<textarea className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" value={reason} onChange={e=>setReason(e.target.value)} maxLength={300} disabled={working||!!error}/></label>
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={working} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button>
            {preview?.eligible&&<button type="submit" disabled={!ready} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{working?'Deleting…':'Permanently delete'}</button>}
          </div>
        </form>
      </div>
    </div>,document.body);
}

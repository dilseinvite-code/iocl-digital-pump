import { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../../services/api';

export function AdminPasswordResetDialog({target,onClose,onReset}:{target:{id:string;name:string;email:string;updatedAt:string};onClose:()=>void;onReset:()=>void}) {
  const [password,setPassword]=useState(''),[confirmPassword,setConfirm]=useState(''),[visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  const valid=password.length>=12 && new TextEncoder().encode(password).length<=72 && !!password.trim() && password===confirmPassword;
  return createPortal(<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
    <form role="dialog" aria-modal="true" aria-labelledby="reset-password-title" className="bg-white rounded-xl w-full max-w-md p-6 space-y-4" onSubmit={async e=>{
      e.preventDefault();if(lock.current||!valid)return;lock.current=true;setBusy(true);setError('');
      try {const res=await apiFetch('/api/v1/users/'+encodeURIComponent(target.id)+'/reset-password',{method:'PATCH',body:JSON.stringify({password,confirmPassword,expectedUpdatedAt:target.updatedAt})});
      if(res.success){setPassword('');setConfirm('');onReset();}else setError(res.error?.message||'Reset failed.');}
      catch{setError('Could not verify reset. Refresh before retrying.');}finally{lock.current=false;setBusy(false);}
    }}>
      <h2 id="reset-password-title" className="text-lg font-bold text-[#17365D]">Reset Password</h2>
      <p className="text-sm text-slate-600">{target.name} · {target.email}</p>
      <label className="block text-sm font-semibold">New password<input autoFocus autoComplete="new-password" type={visible?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} className="block w-full border rounded-lg p-2 mt-1" /></label>
      <label className="block text-sm font-semibold">Confirm password<input autoComplete="new-password" type={visible?'text':'password'} value={confirmPassword} onChange={e=>setConfirm(e.target.value)} disabled={busy} className="block w-full border rounded-lg p-2 mt-1" /></label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={visible} onChange={e=>setVisible(e.target.checked)}/>Show passwords</label>
      <p className="text-xs text-slate-600">Minimum 12 characters, maximum 72 UTF-8 bytes. Existing sessions will be signed out. Share the new password securely.</p>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={onClose} className="border rounded-lg px-4 py-2">Cancel</button><button type="submit" disabled={!valid||busy} className="bg-[#17365D] text-white rounded-lg px-4 py-2 disabled:opacity-50">{busy?'Resetting…':'Reset Password'}</button></div>
    </form></div>,document.body);
}

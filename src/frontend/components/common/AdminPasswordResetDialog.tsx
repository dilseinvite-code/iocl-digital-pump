import { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../../services/api';
import './adminPasswordResetDialog.css';

export function AdminPasswordResetDialog({target,onClose,onReset}:{target:{id:string;name:string;email:string;updatedAt:string};onClose:()=>void;onReset:()=>void}) {
  const [password,setPassword]=useState(''),[confirmPassword,setConfirm]=useState(''),[visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  const valid=password.length>=12 && new TextEncoder().encode(password).length<=72 && !!password.trim() && password===confirmPassword;
  return createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
    <form role="dialog" aria-modal="true" aria-labelledby="reset-password-title" className="admin-password-reset-dialog bg-white rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl" onSubmit={async e=>{
      e.preventDefault();if(lock.current||!valid)return;lock.current=true;setBusy(true);setError('');
      try {const res=await apiFetch('/api/v1/users/'+encodeURIComponent(target.id)+'/reset-password',{method:'PATCH',body:JSON.stringify({password,confirmPassword,expectedUpdatedAt:target.updatedAt})});
      if(res.success){setPassword('');setConfirm('');onReset();}else setError(res.error?.message||'Reset failed.');}
      catch{setError('Could not verify reset. Refresh before retrying.');}finally{lock.current=false;setBusy(false);}
    }}>
      <h2 id="reset-password-title" className="text-lg font-bold text-[#17365D]">Reset Password</h2>
      <p className="reset-account">{target.name}<span>{target.email}</span></p>
      <label className="reset-field">New password<input autoFocus placeholder="Enter new password" autoComplete="new-password" type={visible?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} className="reset-input" /></label>
      <label className="reset-field">Confirm password<input placeholder="Confirm new password" autoComplete="new-password" type={visible?'text':'password'} value={confirmPassword} onChange={e=>setConfirm(e.target.value)} disabled={busy} className="reset-input" /></label>
      <label className="reset-show"><input type="checkbox" checked={visible} onChange={e=>setVisible(e.target.checked)}/>Show passwords</label>
      <p className="reset-notice">Minimum 12 characters, maximum 72 UTF-8 bytes. Existing sessions will be signed out. Share the new password securely.</p>
      {error&&<p role="alert" className="reset-error">{error}</p>}
      <div className="reset-actions"><button type="button" disabled={busy} onClick={onClose} className="reset-cancel">Cancel</button><button type="submit" disabled={!valid||busy} className="reset-submit">{busy?'Resetting…':'Reset Password'}</button></div>
    </form></div>,document.body);
}

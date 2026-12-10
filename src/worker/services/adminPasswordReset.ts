import bcrypt from 'bcryptjs';
import type { AppContext } from '../middleware/auth';

export async function adminPasswordReset(c: AppContext) {
  const fail = (status: 400|403|404|409|500, code: string, message: string) =>
    c.json({success:false,data:null,error:{code,message}},status);
  if (!c.var.user?.isGlobalAdmin) return fail(403,'FORBIDDEN','Only Global Administrators can reset passwords.');
  const id=c.req.param('id');
  const actor=c.var.user.user.id;
  if (!id || id===actor) return fail(403,'PROTECTED_ACCOUNT','Administrator accounts are protected.');
  const body=await c.req.json().catch(()=>null);
  if (typeof body?.password!=='string' || body.password.length<12 || new TextEncoder().encode(body.password).length>72 || !body.password.trim() || body.password!==body.confirmPassword || typeof body.expectedUpdatedAt!=='string')
    return fail(400,'VALIDATION_ERROR','Enter matching passwords of at least 12 characters and at most 72 UTF-8 bytes.');
  try {
    const db=c.env.DB;
    const target=await db.prepare("SELECT id,updated_at,password_hash,EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=users.id AND r.code='ADMIN') AS protected_admin FROM users WHERE id=?").bind(id).first<{id:string;updated_at:string;password_hash:string;protected_admin:number}>();
    if(!target) return fail(404,'NOT_FOUND','User not found.');
    if(target.protected_admin) return fail(403,'PROTECTED_ACCOUNT','Administrator accounts are protected.');
    if(target.updated_at!==body.expectedUpdatedAt) return fail(409,'STALE_RECORD','User changed. Refresh before retrying.');
    if(bcrypt.compareSync(body.password,target.password_hash)) return fail(400,'PASSWORD_UNCHANGED','Choose a different password.');
    const hash=await bcrypt.hash(body.password,10);
    const now=new Date().toISOString(),auditId='aud-'+crypto.randomUUID();
    const guard="id=? AND updated_at=? AND password_hash=? AND NOT EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=users.id AND r.code='ADMIN')";
    const args=[id,target.updated_at,target.password_hash];
    const results=await db.batch([
      db.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,ip_address,user_agent,created_at) SELECT ?,?,'USER_PASSWORD_RESET','USER',id,'{}',?,?,? FROM users WHERE "+guard+" RETURNING id").bind(auditId,actor,c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,...args),
      db.prepare("UPDATE users SET password_hash=?,updated_at=? WHERE "+guard+" AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) RETURNING id").bind(hash,now,...args,auditId),
      db.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)").bind(now,id,auditId)
    ]);
    if(results[0].results.length!==1 || results[1].results.length!==1) return fail(409,'STALE_RECORD','User changed. Refresh before retrying.');
    return c.json({success:true,data:{id},error:null});
  } catch { return fail(500,'RESET_FAILED','Could not verify password reset. Refresh before retrying.'); }
}

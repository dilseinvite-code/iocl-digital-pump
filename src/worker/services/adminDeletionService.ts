import type { AppContext } from '../middleware/auth';
import { DELETION_REFERENCES } from './adminDeletionReferences';

type Kind = 'employee' | 'user';
type Target = { id: string; code: string; name: string; status: string; updatedAt: string; outletId: string | null };
const config = {
  employee: { table: 'hr_staff', code: 'employee_code', name: 'full_name', status: 'employment_status', entity: 'HR_STAFF', action: 'HR_STAFF_DELETE' },
  user: { table: 'users', code: 'emp_code', name: 'name', status: 'status', entity: 'USER', action: 'USER_DELETE' },
} as const;
const labels: Record<string,string> = {
  hr_roster_assignments: 'Shift roster', hr_attendance_records: 'Attendance',
  hr_nozzle_assignments: 'Nozzle assignments', hr_leave_requests: 'Leave requests',
  hr_uniform_issues: 'Uniform issues', payroll_records: 'Payroll records', payroll_provider_claims: 'Provider claim history', payroll_provider_claim_events: 'Provider claim approval history', payroll_provider_claim_payments: 'Provider claim payment history',
  forecourt_staff_contacts: 'Forecourt contact record', audit_logs: 'Audit history',
  idempotency_keys: 'Recorded system activity', independent_fuel_receipts: 'Independent fuel receipt history',
  admin_operation_archives: 'Admin correction archive history', admin_operation_restores: 'Admin correction restore history',
  cng_admin_corrections: 'CNG correction history',
};
const label = (table: string) => labels[table] || table.replaceAll('_', ' ');
const quote = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
function referenceTests(kind: Kind, alias: string) {
  return Object.entries(DELETION_REFERENCES[kind]).map(([table, columns]) => ({
    table,
    condition: 'EXISTS (SELECT 1 FROM ' + quote(table) + ' AS ref WHERE ' +
      columns.map(col => 'ref.' + quote(col) + ' = ' + alias + '.id').join(' OR ') + ')',
  }));
}
function adminTarget(alias: string) {
  return "EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=" + alias + ".id AND r.code='ADMIN')";
}
function targetPred(kind: Kind) {
  return kind === 'employee' ? 't.id=? AND t.outlet_id=?' : 't.id=?';
}
function targetArgs(kind: Kind, id: string, outletId: string | null) {
  return kind === 'employee' ? [id, outletId] : [id];
}
async function check(c: AppContext, kind: Kind, id: string, outletId: string | null) {
  const conf = config[kind];
  const refs = referenceTests(kind, 't');
  const fields = refs.map((ref, i) => ref.condition + ' AS blocker_' + i);
  if (kind === 'user') fields.push(adminTarget('t') + ' AS protected_admin');
  const row = await c.env.DB.prepare(
    'SELECT t.id,t.' + conf.code + ' AS code,t.' + conf.name + ' AS name,t.' + conf.status + ' AS status,t.updated_at AS updatedAt,' +
    (kind === 'employee' ? 't.outlet_id' : 'NULL') + ' AS outletId,' + fields.join(',') +
    ' FROM ' + conf.table + ' AS t WHERE ' + targetPred(kind)
  ).bind(...targetArgs(kind,id,outletId)).first<Target & Record<string,unknown>>();
  if (!row) return null;
  const blockers = refs.filter((_,i) => Number(row['blocker_'+i]) === 1).map(ref => label(ref.table));
  if (kind === 'user' && (row.protected_admin || id === c.var.user.user.id)) blockers.unshift('Protected administrator account');
  const target: Target = {id: row.id, code: row.code, name: row.name, status: row.status, updatedAt: row.updatedAt, outletId: row.outletId};
  return { target, blockers, eligible: !blockers.length };
}
const fail = (c: AppContext, status: 400|403|404|409|500, code: string, message: string, details?: unknown) =>
  c.json({success:false,data:null,error:{code,message,details}},status);

/** Global administrator only. No operational data is ever deleted or nulled as a side effect. */
export async function adminDeletion(c: AppContext, kind: Kind, execute: boolean) {
  if (!c.var.user?.isGlobalAdmin) return fail(c,403,'FORBIDDEN','Only Global Administrators may permanently delete employee or user records.');
  const id = c.req.param('id')!;
  const outletId = kind === 'employee' ? c.req.param('outletId') || null : null;
  if (!id || (kind === 'employee' && !outletId)) return fail(c,400,'BAD_REQUEST','An exact record and outlet are required.');
  try {
    const state = await check(c,kind,id,outletId);
    if (!state) return fail(c,404,'NOT_FOUND','Record not found in the selected outlet or directory.');
    if (!execute) return c.json({success:true,data:state,error:null});
    if (!state.eligible) return fail(c,409,'DELETE_BLOCKED','Deletion blocked by linked records: '+state.blockers.join(', ')+'. Use inactive status to preserve history.',state.blockers);
    const body = await c.req.json().catch(()=>null);
    if (!body || body.confirmationCode !== state.target.code || typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 300) {
      return fail(c,400,'DELETE_CONFIRMATION_REQUIRED','Enter the exact employee code and a reason (3–300 characters).');
    }
    if (body.expectedUpdatedAt !== state.target.updatedAt) return fail(c,409,'STALE_RECORD','The record changed. Refresh and review before deleting.');
    const conf = config[kind];
    // All statements run in one D1 atomic batch. Repeat all guards in the SQL,
    // so references inserted after the preflight cannot be lost to cascade.
    const guard = targetPred(kind) + ' AND t.'+conf.code+'=? AND t.updated_at=?' +
      referenceTests(kind,'t').map(ref=>' AND NOT '+ref.condition).join('') +
      (kind==='user'?' AND t.id<>? AND NOT '+adminTarget('t'):'');
    const args = [...targetArgs(kind,id,outletId),body.confirmationCode,body.expectedUpdatedAt,...(kind==='user'?[c.var.user.user.id]:[])];
    const auditId='aud-'+crypto.randomUUID();
    const snapshot = "json_object('code',t."+conf.code+",'name',t."+conf.name+",'status',t."+conf.status+",'outletId',"+(kind==='employee'?'t.outlet_id':'NULL')+")";
    const now=new Date().toISOString();
    const audit = c.env.DB.prepare('INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address,user_agent,created_at) '+
      'SELECT ?,?,?,?,t.id,'+snapshot+',json_object(\'reason\',?),?,?,? FROM '+conf.table+' AS t WHERE '+guard+' RETURNING id')
      .bind(auditId,c.var.user.user.id,conf.action,conf.entity,body.reason.trim(),c.req.header('cf-connecting-ip')||null,c.req.header('user-agent')||null,now,...args);
    // The unique audit row is inserted only if the guarded record was eligible.
    // Do not repeat the audit_logs actor guard after the insert; the audit actor is
    // the admin, never the deleted target. The batch locks writes until commit.
    const deletion = c.env.DB.prepare('DELETE FROM '+conf.table+' AS t WHERE '+guard+' AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?) RETURNING id').bind(...args,auditId);
    const statements = [audit];
    if (kind === 'employee') {
      // 0054 retains the DB-level blanket prohibition unless this transaction
      // supplies a one-use audited authorization. The permit cascades on delete.
      statements.push(c.env.DB.prepare('INSERT INTO hr_staff_admin_deletion_permits(staff_id,audit_id) SELECT ?,id FROM audit_logs WHERE id=?').bind(id,auditId));
    }
    statements.push(deletion);
    const results = await c.env.DB.batch<{id:string}>(statements);
    if (results[0].results.length !== 1 || results[results.length-1].results.length !== 1) return fail(c,409,'DELETE_BLOCKED','The record changed or acquired linked records. No deletion was performed; refresh before retrying.');
    return c.json({success:true,data:{id,code:state.target.code},error:null});
  } catch(err) {
    console.error('[admin deletion]', err instanceof Error ? err.name : 'unknown');
    return fail(c,500,'DELETE_CHECK_FAILED','Could not safely verify or complete deletion. No retry should be attempted until the directory is refreshed.');
  }
}

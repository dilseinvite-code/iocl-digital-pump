// Production RBAC-only migration. No account, scope, infrastructure, shift,
// collection, reconciliation or other application data mutations.
import fs from 'node:fs';

const roles = { CSP_MANAGER: 'role-csp-manager', DEALER_MANAGER: 'role-dealer-manager' };
const codes = [
  'financial_reconciliation.read','collections.read','collections.write',
  'cash_handover.read','cash_handover.write','bank_deposits.read',
  'product_prices.read','credit_parties.read','shifts.close',
];
const quoted = values => values.map(x => "'" + x + "'").join(',');
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const database = '305f76c6-c940-443f-86a9-33c309a55578';
const config = JSON.parse(fs.readFileSync('wrangler.jsonc','utf8'));
const binding = config.d1_databases?.[0];
const guard = (ok,message) => { if(!ok) throw new Error(message); };
guard(process.env.GITHUB_REF === 'refs/heads/main', 'Production grant requires the reviewed main branch');
guard(token && account === '93888554ef9d9e0b8c18b322683a9652' &&
  config.name === 'iocl-digital-pump-manager' && config.vars?.ENVIRONMENT === 'production' &&
  config.d1_databases?.length === 1 && binding?.binding === 'DB' &&
  binding.database_name === 'iocl-pump-manager-d1' && binding.database_id === database,
  'Production identity or credentials mismatch');
const url = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/d1/database/' + database;
const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
async function metadata(path) {
  const response = await fetch(url + path, {headers,signal:AbortSignal.timeout(35000)});
  const data = await response.json();
  guard(response.ok && data.success, 'Production identity or recovery metadata unavailable');
  return data.result;
}
const identity = await metadata('');
guard(identity.uuid === database && identity.name === binding.database_name && identity.version === 'production', 'D1 identity mismatch');
const recovery = await metadata('/time_travel/bookmark');
guard(typeof recovery.bookmark === 'string' && recovery.bookmark.length > 0, 'Recovery bookmark unavailable');

// Only the checked and reviewed additive INSERT is allowed to write.
const expectedSQL = "INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code IN ('CSP_MANAGER', 'DEALER_MANAGER') AND p.code IN (" + quoted(codes) + ")";
const normalize = sql => sql.replace(/--[^\n]*/g,'').replace(/\s+/g,' ').replace(/\s*,\s*/g,',').replace(/\(\s+/g,'(').replace(/\s+\)/g,')').trim().replace(/;$/,'');
const migration = fs.readFileSync('migrations/additive/0049_outlet_manager_finance.sql','utf8');
guard(normalize(migration) === normalize(expectedSQL), 'Migration SQL differs from the approved nine-code allowlist');
async function query(sql) {
  guard((/^SELECT\b/i.test(sql) && !sql.includes(';')) || normalize(sql) === normalize(expectedSQL), 'Unexpected SQL');
  const response = await fetch(url + '/query',{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({sql}),signal:AbortSignal.timeout(35000),
  });
  const data = await response.json();
  guard(response.ok && data.success && data.result?.length === 1 && data.result[0].success, 'Production RBAC query failed');
  return data.result[0].results;
}
const installed = await query('SELECT code,id FROM roles WHERE code IN ('+quoted(Object.keys(roles))+')');
guard(installed.length===2 && installed.every(r=>roles[r.code]===r.id),'Manager roles missing or identity mismatch');
const permissions = await query('SELECT code,id FROM permissions WHERE code IN ('+quoted(codes)+')');
guard(permissions.length===codes.length && codes.every(code=>permissions.some(p=>p.code===code)), 'Required permission definitions missing');

const key = row => JSON.stringify([row.role_id,row.permission_id]);
const snapshot = async () => new Set((await query('SELECT role_id,permission_id FROM role_permissions')).map(key));
const expected = new Set(installed.flatMap(r=>permissions.map(p=>key({role_id:r.id,permission_id:p.id}))));
const before = await snapshot();
const missing = [...expected].filter(k=>!before.has(k));
console.log('Preflight passed; '+missing.length+' missing manager finance grants across two roles.');
if(missing.length>0) await query(expectedSQL);
const after = await snapshot();
guard([...before].every(k=>after.has(k)), 'Existing grant unexpectedly removed');
guard([...expected].every(k=>after.has(k)), 'Required manager grants not fully installed');
guard([...after].filter(k=>!before.has(k)).every(k=>expected.has(k)), 'Unexpected grant added');
console.log('Verified: all nine finance permission codes on both manager roles. All other role grants preserved. No operational or user records modified.');

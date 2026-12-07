/** Production read-only preflight. Never mutate D1 or print outlet/user records. */
import fs from 'node:fs';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const database = '305f76c6-c940-443f-86a9-33c309a55578';
const config = JSON.parse(fs.readFileSync('wrangler.jsonc', 'utf8'));
const binding = config.d1_databases?.[0];
function guard(ok, message) { if (!ok) throw new Error(message); }
guard(token && account === '93888554ef9d9e0b8c18b322683a9652' &&
  config.name === 'iocl-digital-pump-manager' && config.vars?.ENVIRONMENT === 'production' &&
  config.d1_databases?.length === 1 && binding.binding === 'DB' &&
  binding.database_name === 'iocl-pump-manager-d1' && binding.database_id === database,
  'Production identity or credentials mismatch');
const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}`;
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
async function metadata(path) {
  const response = await fetch(url + path, { headers, signal: AbortSignal.timeout(35000) });
  const data = await response.json();
  guard(response.ok && data.success, 'Production identity/recovery metadata unavailable');
  return data.result;
}
async function query(sql, params = []) {
  guard(/^SELECT\b/i.test(sql) && !sql.includes(';'), 'Only one SELECT is allowed');
  const response = await fetch(url + '/query', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(35000),
  });
  const data = await response.json();
  if (!response.ok || !data.success || !data.result?.[0]?.success) {
    // Classify a bind-limit failure without printing raw SQL, IDs, or API errors.
    if (/too many (?:SQL variables|bound parameters)|bind(?:ing)? limit|maximum.*(?:parameter|variable)/i.test(JSON.stringify(data.errors ?? data.result ?? []))) {
      throw new Error('D1_BIND_LIMIT');
    }
    throw new Error(`Read-only D1 query failed (HTTP ${response.status})`);
  }
  return data.result[0].results;
}
const identity = await metadata('');
guard(identity.uuid === database && identity.name === binding.database_name && identity.version === 'production', 'Production database identity mismatch');
const recovery = await metadata('/time_travel/bookmark');
guard(typeof recovery.bookmark === 'string' && recovery.bookmark.length > 0, 'Recovery bookmark unavailable');
console.log('Production identity and recovery bookmark verified.');

// Validate the exact directory schema: the Worker uses a full outlet projection.
const outletFields = ['id','ro_code','name','outlet_type','state_id','division_id','sales_area_id','address','city','district','pincode','latitude','longitude','status','directory_hidden','directory_hidden_at','directory_hidden_by','lifecycle_status','is_archived','archived_at','archived_by','created_at','updated_at'];
await query(`SELECT ${outletFields.map(f => `o.${f}`).join(',')},s.name,d.name,a.name FROM retail_outlets o INNER JOIN states s ON o.state_id=s.id INNER JOIN divisions d ON o.division_id=d.id INNER JOIN sales_areas a ON o.sales_area_id=a.id LIMIT 0`);
await query('SELECT a.id,a.outlet_id,a.user_id,a.assignment_type,a.effective_from,a.effective_to,a.is_active,a.created_at,a.created_by,u.name,u.email,u.emp_code FROM outlet_user_assignments a INNER JOIN users u ON a.user_id=u.id LIMIT 0');
const outlets = await query('SELECT o.id, o.is_archived, o.directory_hidden, o.lifecycle_status FROM retail_outlets o INNER JOIN states s ON o.state_id=s.id INNER JOIN divisions d ON o.division_id=d.id INNER JOIN sales_areas a ON o.sales_area_id=a.id ORDER BY o.id');
const ids = outlets.map(row => row.id);
const visible = outlets.filter(row => !row.is_archived && !row.directory_hidden && row.lifecycle_status !== 'ARCHIVED').length;
console.log(`Directory preflight: ${ids.length} joined outlets (${visible} visible, ${ids.length-visible} archived/hidden).`);
const assignmentCount = async group => {
  const rows = await query(`SELECT COUNT(*) AS n FROM outlet_user_assignments a INNER JOIN users u ON a.user_id=u.id WHERE a.outlet_id IN (${group.map(() => '?').join(',')})`, group);
  return Number(rows[0].n);
};
if (ids.length > 100) {
  console.log('Old Worker directory query exceeded the 100-variable limit.');
  // Probe old shape via D1 REST, which may have different binding limits than Worker.
  try { await assignmentCount(ids); console.log('Old unbounded shape accepted by REST; Worker binding limit still requires batching.'); }
  catch (err) { if (err.message !== 'D1_BIND_LIMIT') throw err; console.log('Production D1 also rejected old unbounded shape with D1_BIND_LIMIT.'); }
} else {
  console.log('Current outlet count is below the binding limit; production error cause requires separate authenticated verification.');
}
let actual = 0;
for (let i = 0; i < ids.length; i += 80) actual += await assignmentCount(ids.slice(i, i + 80));
const reference = Number((await query('SELECT COUNT(*) AS n FROM outlet_user_assignments x INNER JOIN users u ON x.user_id=u.id INNER JOIN retail_outlets o ON x.outlet_id=o.id INNER JOIN states s ON o.state_id=s.id INNER JOIN divisions d ON o.division_id=d.id INNER JOIN sales_areas a ON o.sales_area_id=a.id'))[0].n);
guard(actual === reference, 'Assignment counts changed during preflight; retry safely before release');
console.log(`Batched assignment read verified (${actual} joined assignments); no records modified.`);

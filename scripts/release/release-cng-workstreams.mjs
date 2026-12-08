// Approved additive CNG workstream release only. No existing operational row writes.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const NAME = 'iocl-digital-pump-manager';
const DB = 'iocl-pump-manager-d1';
const UUID = '305f76c6-c940-443f-86a9-33c309a55578';
const ACCOUNT = '93888554ef9d9e0b8c18b322683a9652';
const MIGRATION = 'migrations/additive/0053_cng_workstreams.sql';
const HASH = '822a9079fbca18eb298740c2d2158b8746fd19976436aa1d841bf0637a2afd6c';
const account = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const token = process.env.CLOUDFLARE_API_TOKEN || '';
const guard = (ok,message)=>{ if(!ok) throw new Error(message); };
let phase='production preflight';
const wrangler = (args)=>{
  try {
    return execFileSync('./node_modules/.bin/wrangler',args,{encoding:'utf8',maxBuffer:20*1024*1024,stdio:['ignore','pipe','pipe']});
  } catch(error) {
    // Public logs: report only known error categories and numeric status, never raw stderr/SQL/records.
    const raw=String(error?.stderr??'')+' '+String(error?.stdout??'');
    const category=[['authorization',/not authorized|authentication|permission|unauthorized|forbidden/i],
      ['query limit',/too many|exceeded|limit|too large/i],['missing schema',/no such table|no such column/i],
      ['timeout',/timed? out|timeout/i],['SQL error',/SQLITE_ERROR|D1_ERROR|syntax error/i],
      ['network',/network|fetch failed|connection|ECONN/i],['CLI argument',/unknown argument|invalid argument/i]]
      .find(([,pattern])=>pattern.test(raw))?.[0]??'unclassified';
    throw new Error('Wrangler failed during '+phase+' ('+category+', exit '+(Number.isInteger(error?.status)?error.status:'unknown')+')');
  }
};
function query(sql) {
  const result=JSON.parse(wrangler(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--command',sql,'--json','--yes']));
  guard(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 read verification failed');
  return result[0].results;
}
async function metadata(path) {
  const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+UUID+path,{
    headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(35000)
  });
  const json=await response.json();
  guard(response.ok&&json.success===true,'Production D1 identity/recovery metadata unavailable');
  return json.result;
}
const protectedTables=[
  'users','retail_outlets','operational_shifts','operational_shift_nozzles','nozzle_meter_readings',
  'operational_shift_tanks','tank_stock_readings','fuel_receipts','fuel_receipt_tank_lines',
  'shift_stock_reconciliations','operational_shift_product_prices','shift_collections',
  'cash_handover_logs','bank_deposits','shift_financial_reconciliations','deferred_shift_finance','deferred_shift_receipts',
  'historical_receipt_corrections','cng_shift_logs','lube_shift_sales','audit_logs','tanks','tank_calibration_charts',
  'tank_calibration_points','global_tank_calibration_templates','global_tank_calibration_template_points'
];
const normalize=s=>s.replace(/--[^\n]*/g,'').replace(/\bIF\s+NOT\s+EXISTS\s+/gi,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
const names = [
  'cng_outlet_configurations','cng_shift_workstreams','idx_cng_workstreams_outlet_status',
  'cng_workstream_insert_guard','cng_workstream_update_guard','cng_legacy_insert_guard','cng_legacy_update_guard',
  'cng_finance_pending_guard','cng_workstream_shift_delete_guard','cng_config_audit_insert',
  'cng_config_audit_update','cng_workstream_audit_insert','cng_workstream_audit_update'
];
const schema=()=>query("SELECT name,sql FROM sqlite_master WHERE name IN ("+names.map(n=>"'"+n+"'").join(',')+") ORDER BY name");
function counts() {
  phase='read-only protected table inventory';
  const names=new Set(query("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
  guard(protectedTables.every(t=>names.has(t)),'Required protected tables or migration 0042 missing');
  const result={};
  for(const table of protectedTables){
    phase='read-only protected count: '+table;
    const rows=query('SELECT COUNT(*) AS n FROM "'+table+'"');
    guard(rows.length===1&&Number.isSafeInteger(rows[0].n),'Protected count unavailable: '+table);
    result[table]=rows[0].n;
  }
  return result;
}
function verifySchema(expected) {
  phase='read-only CNG schema verification';
  const actual=schema();
  guard(actual.length===names.length&&actual.every(r=>typeof r.sql==='string'&&expected.get(r.name)===normalize(r.sql)),'CNG table/index/trigger definition mismatch');
  phase='read-only CNG foreign key verification';
  for(const table of ['cng_outlet_configurations','cng_shift_workstreams']) {
    guard(query('PRAGMA foreign_key_check('+table+')').length===0,'CNG metadata has foreign key violations');
  }
}
try {
  guard(process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_SHA,'Production release must run on reviewed main');
  const head=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
  guard(head===process.env.GITHUB_SHA,'Main advanced; stop rather than deploy an outdated Worker');
  const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8')),binding=config.d1_databases?.[0];
  guard(token.length>=12&&account===ACCOUNT&&config.name===NAME&&config.vars?.ENVIRONMENT==='production'&&config.d1_databases?.length===1&&binding.binding==='DB'&&binding.database_name===DB&&binding.database_id===UUID,'Wrong production target or missing release authorization');
  const identity=await metadata('');
  guard(identity.uuid===UUID&&identity.name===DB&&identity.version==='production','Wrong D1 instance');
  const recovery=await metadata('/time_travel/bookmark');
  guard(typeof recovery.bookmark==='string'&&recovery.bookmark.length>=20,'Recovery bookmark unavailable');
  console.log('Preflight: production identity and Time Travel recovery point verified at '+new Date().toISOString()+'.');
  const sql=fs.readFileSync(MIGRATION,'utf8');
  guard(createHash('sha256').update(sql).digest('hex')===HASH,'0053 differs from reviewed migration');
  // CREATE TRIGGER contains internal semicolons; split only at top-level CREATE lines.
  // The pinned hash ensures no added or altered DDL/DML is executed.
  const statements=sql.replace(/--[^\n]*/g,'').trim().split(/(?=^CREATE (?:TABLE|INDEX|TRIGGER) IF NOT EXISTS )/m).map(s=>s.trim()).filter(Boolean);
  const expected=new Map(statements.map(statement=>{
    const match=/^CREATE (?:TABLE|INDEX|TRIGGER) IF NOT EXISTS (\w+)\b/.exec(statement);
    guard(match&&names.includes(match[1]),'Unreviewed schema object');
    return [match[1],normalize(statement)];
  }));
  guard(statements.length===names.length&&expected.size===names.length,'Unexpected CNG schema object count');
  const before=counts();
  console.log('Read-only baseline checks passed.');
  phase='read-only finance marker column verification';
  query('SELECT operational_shift_id,outlet_id,finance_status FROM deferred_shift_finance LIMIT 0');
  query('SELECT operational_shift_id,outlet_id,receipt_status FROM deferred_shift_receipts LIMIT 0');
  phase='read-only CNG schema existence verification';
  const existing=schema();
  // The repository is public: never publish recovery bookmarks, row counts, or credentials.
  if(existing.length===0){
    phase='apply reviewed additive 0053';
    wrangler(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--file',MIGRATION,'--yes']);
    verifySchema(expected);
    phase='read-only new marker count verification';
    for(const table of ['cng_outlet_configurations','cng_shift_workstreams']) guard(query('SELECT COUNT(*) AS n FROM '+table)[0]?.n===0,'New CNG table unexpectedly contains rows');
    console.log('Applied only additive 0053. No shift was opened, closed, or updated.');
  }else{
    verifySchema(expected);
    console.log('Exact 0053 tables/index/triggers already present; skipped DDL.');
  }
  const after=counts();
  guard(protectedTables.every(t=>before[t]===after[t]),'Protected counts changed during migration; pause release and investigate concurrent activity');
  console.log('Verified protected outlet, infrastructure, stock, receipt and financial row counts unchanged.');
  const latest=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
  guard(latest===process.env.GITHUB_SHA,'Main advanced after schema check; do not deploy stale Worker');
  phase='deploy production Worker';
  const output=wrangler(['deploy','--config','wrangler.jsonc']);
  guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker deploy confirmation missing');
  console.log('SUCCESS: additive CNG schema verified, production Worker deployed.');
}catch(error){
  console.error('RELEASE STOPPED: '+(error instanceof Error?error.message:'unknown failure'));
  process.exitCode=1;
}

// Approved additive 0051 release only. Never write to existing outlet or operational records.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const NAME = 'iocl-digital-pump-manager';
const DB = 'iocl-pump-manager-d1';
const UUID = '305f76c6-c940-443f-86a9-33c309a55578';
const ACCOUNT = '93888554ef9d9e0b8c18b322683a9652';
const MIGRATION = 'migrations/additive/0051_historical_receipt_corrections.sql';
const HASH = 'a578a53749ec77e9fc53618cbe63d6307cf234cda7d285256db9da9e5493dd5a';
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
  'cng_shift_logs','lube_shift_sales','audit_logs','tanks','tank_calibration_charts',
  'tank_calibration_points','global_tank_calibration_templates','global_tank_calibration_template_points'
];
const normalize=s=>s.replace(/--[^\n]*/g,'').replace(/\bIF\s+NOT\s+EXISTS\s+/gi,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
const schema=()=>query("SELECT name,sql FROM sqlite_master WHERE name IN ('historical_receipt_corrections','idx_historical_receipt_active','idx_historical_receipt_outlet') ORDER BY name");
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
  phase='read-only marker schema verification';
  const actual=schema();
  guard(actual.length===3&&actual.every(r=>typeof r.sql==='string'&&expected.includes(normalize(r.sql))),'Receipt marker table/index schema mismatch');
  phase='read-only marker foreign key verification';
  guard(query('PRAGMA foreign_key_check(historical_receipt_corrections)').length===0,'Receipt metadata has foreign key violations');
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
  guard(createHash('sha256').update(sql).digest('hex')===HASH,'0051 differs from reviewed migration');
  const statements=sql.replace(/--[^\n]*/g,'').split(';').map(s=>s.trim()).filter(Boolean);
  guard(statements.length===3&&/^CREATE TABLE IF NOT EXISTS historical_receipt_corrections\s*\(/i.test(statements[0])&&/^CREATE UNIQUE INDEX IF NOT EXISTS idx_historical_receipt_active\s+ON historical_receipt_corrections/i.test(statements[1])&&/^CREATE INDEX IF NOT EXISTS idx_historical_receipt_outlet\s+ON historical_receipt_corrections/i.test(statements[2]),'Only additive receipt DDL is approved');
  const expected=statements.map(normalize);
  const before=counts();
  console.log('Read-only baseline checks passed.');
  phase='read-only finance marker column verification';
  query('SELECT operational_shift_id,outlet_id,finance_status FROM deferred_shift_finance LIMIT 0');
  query('SELECT operational_shift_id,outlet_id,receipt_status FROM deferred_shift_receipts LIMIT 0');
  phase='read-only marker existence verification';
  const existing=schema();
  // The repository is public: never publish recovery bookmarks, row counts, or credentials.
  if(existing.length===0){
    phase='apply reviewed additive 0051';
    wrangler(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--file',MIGRATION,'--yes']);
    verifySchema(expected);
    phase='read-only new marker count verification';
    guard(query('SELECT COUNT(*) AS n FROM historical_receipt_corrections')[0]?.n===0,'New marker table unexpectedly contains rows');
    console.log('Applied only additive 0051. No shift was opened, closed, or updated.');
  }else{
    verifySchema(expected);
    console.log('Exact 0051 table/index already present; skipped DDL.');
  }
  const after=counts();
  guard(protectedTables.every(t=>before[t]===after[t]),'Protected counts changed during migration; pause release and investigate concurrent activity');
  console.log('Verified protected outlet, infrastructure, stock, receipt and financial row counts unchanged.');
  const latest=execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
  guard(latest===process.env.GITHUB_SHA,'Main advanced after schema check; do not deploy stale Worker');
  phase='deploy production Worker';
  const output=wrangler(['deploy','--config','wrangler.jsonc']);
  guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker deploy confirmation missing');
  console.log('SUCCESS: additive receipt schema verified, production Worker deployed.');
}catch(error){
  console.error('RELEASE STOPPED: '+(error instanceof Error?error.message:'unknown failure'));
  process.exitCode=1;
}

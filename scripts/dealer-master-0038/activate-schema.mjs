/**
 * Explicitly approved, schema-only D1 extension 0038.
 * No hosted staging database or SQL export. Require native Time Travel bookmark,
 * exact target and frozen SQL digest. Never write/import existing business records.
 */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const DB='iocl-pump-manager-d1';
const UUID='305f76c6-c940-443f-86a9-33c309a55578';
const ACCOUNT='93888554ef9d9e0b8c18b322683a9652';
const CONFIG='wrangler.jsonc';
const SQL='docs/dealer-master-migration-0038/0038_dealer_master_ro_land_lease_source.sql';
const SHA='02a1ca6aa157d3a0cb5aa51bb4242d9044e31f8a711362d166fb3daadd052781';
const expected={
  dealer_ro_master_details:'table',
  dealer_land_master_details:'table',
  dealer_lease_source_records:'table',
  idx_dealer_lease_sources_outlet:'index',
  idx_dealer_lease_sources_agreement:'index',
  uq_dealer_lease_sources_one_per_agreement:'index',
  trg_dealer_lease_same_outlet_insert:'trigger',
  trg_dealer_lease_same_outlet_update:'trigger',
  trg_dealer_ro_master_details_protect_existing:'trigger',
  trg_dealer_land_master_details_protect_existing:'trigger',
  trg_dealer_lease_source_records_protect_existing:'trigger',
};
const require=(ok,why)=>{if(!ok)throw Error('BLOCKED: '+why)};
const sha=x=>createHash('sha256').update(x).digest('hex');
const run=(args)=>execFileSync('./node_modules/.bin/wrangler',args,{encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe'],env:{...process.env,CLOUDFLARE_SEND_METRICS:'false'}});
const query=(sql)=>{
  const r=JSON.parse(run(['d1','execute',DB,'--remote','--config',CONFIG,'--command',sql,'--json']));
  require(r?.[0]?.success===true&&Array.isArray(r[0].results),'D1 query did not return verified results');
  return r[0].results;
};
const currentMain=()=>execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
const objects=()=>query("SELECT name,type FROM sqlite_master WHERE name IN ("+Object.keys(expected).map(n=>"'"+n+"'").join(',')+") ORDER BY name");
const fingerprint=()=>sha(JSON.stringify(query('SELECT id,ro_code,outlet_type FROM retail_outlets ORDER BY id')));
async function get(path,token){
  const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database/'+UUID+path,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(30000)});
  require(response.ok,'Cloudflare metadata/recovery HTTP '+response.status);
  const data=await response.json();
  require(data.success===true,'Cloudflare metadata/recovery unsuccessful');
  return data.result;
}
try{
  const token=process.env.CLOUDFLARE_API_TOKEN||'';
  require(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REF==='refs/heads/main','Run only on reviewed main from GitHub Actions');
  require(currentMain()===process.env.GITHUB_SHA,'main moved');
  require(process.env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&token.length>=12,'Missing or mismatched production account');
  const cfg=JSON.parse(readFileSync(CONFIG,'utf8'));
  const d=cfg.d1_databases?.[0];
  require(cfg.name==='iocl-digital-pump-manager'&&cfg.vars?.ENVIRONMENT==='production'&&cfg.d1_databases.length===1&&d.database_id===UUID&&d.database_name===DB&&d.binding==='DB','Production config mismatch');
  require(sha(readFileSync(SQL))===SHA,'Approved additive 0038 SQL changed');
  const metadata=await get('',token);
  require(metadata?.uuid===UUID&&metadata?.name===DB&&metadata?.version==='production','Hosted database mismatch');
  const bookmark=await get('/time_travel/bookmark',token);
  require(typeof bookmark?.bookmark==='string'&&bookmark.bookmark.length>=20,'Native recovery unavailable');
  console.log('Verified native Time Travel recovery point. No export or alternate hosted database created.');
  query('SELECT id,ro_code,outlet_type FROM retail_outlets LIMIT 0');
  query('SELECT id,outlet_id,agreement_type FROM coco_agreement_details LIMIT 0');
  query('SELECT id FROM users LIMIT 0');
  const before=fingerprint();
  const present=objects();
  require(present.length===0,'Extension objects exist (partial or prior activation); refuse blind replay');
  require(currentMain()===process.env.GITHUB_SHA,'main moved before migration');
  run(['d1','execute',DB,'--remote','--config',CONFIG,'--file',SQL,'--yes']);
  const post=objects();
  require(post.length===Object.keys(expected).length&&post.every(o=>expected[o.name]===o.type),'Expected tables/indexes/triggers missing');
  for(const t of Object.keys(expected).filter(t=>expected[t]==='table')){
    require(query('SELECT COUNT(*) AS n FROM '+t)[0]?.n===0,'Expected empty source table');
    require(query('PRAGMA foreign_key_check('+t+')').length===0,'New extension foreign key violation');
  }
  require(before===fingerprint(),'Outlet identity/classification changed while migrating; investigate');
  console.log('SUCCESS: 0038 extension schema activated (3 tables, 3 indexes, 5 triggers). No Excel import, existing outlet edits, agreement edits or data overwrite.');
}catch(e){
  // Do not log Wrangler output, query contents, credentials or database records.
  console.error(e instanceof Error&&e.message.startsWith('BLOCKED:')?e.message:'0038 release stopped; verify schema before retry.');
  process.exitCode=1;
}

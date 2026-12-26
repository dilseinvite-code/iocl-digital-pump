// Schema-only correction: replace exactly one existing guard; never write operational rows.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const DB='iocl-pump-manager-d1', UUID='305f76c6-c940-443f-86a9-33c309a55578';
const ACCOUNT='93888554ef9d9e0b8c18b322683a9652', NAME='iocl-digital-pump-manager';
const previous='migrations/additive/0056_cng_blank_shift_configuration.sql';
const migration='migrations/additive/0057_cng_blank_deferred_finance_configuration.sql';
const guard=(condition,message)=>{if(!condition)throw new Error(message);};
const hash=s=>createHash('sha256').update(s).digest('hex');
const normalize=s=>s.replace(/--[^\n]*/g,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
const w=args=>execFileSync('./node_modules/.bin/wrangler',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const query=sql=>{const result=JSON.parse(w(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--command',sql,'--json','--yes']));guard(result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 read verification failed');return result[0].results;};
const head=()=>execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
const trigger=()=>query("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='cng_workstream_update_guard'")[0]?.sql;
const readDefinition=s=>normalize(s.split('CREATE TRIGGER cng_workstream_update_guard')[1].split('DROP TRIGGER IF EXISTS cng_workstream_audit_update;')[0].replace(/^/,'CREATE TRIGGER cng_workstream_update_guard'));
try{
  const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8')),binding=config.d1_databases?.[0];
  guard(process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_SHA===head(),'Production release must run on current reviewed main');
  guard(process.env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&process.env.CLOUDFLARE_API_TOKEN&&config.name===NAME&&config.vars?.ENVIRONMENT==='production'&&config.d1_databases?.length===1&&binding.binding==='DB'&&binding.database_name===DB&&binding.database_id===UUID,'Wrong production identity or missing authorization');
  const metadata=async suffix=>{const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database/'+UUID+suffix,{headers:{Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN},signal:AbortSignal.timeout(35000)});const json=await response.json();guard(response.ok&&json.success===true,'Production identity or recovery metadata unavailable');return json.result;};
  const identity=await metadata('');guard(identity.uuid===UUID&&identity.name===DB&&identity.version==='production','Wrong D1 instance');
  const recovery=await metadata('/time_travel/bookmark');guard(typeof recovery.bookmark==='string'&&recovery.bookmark.length>=20,'Recovery bookmark unavailable');
  const oldSql=fs.readFileSync(previous,'utf8'),newSql=fs.readFileSync(migration,'utf8');
  guard(hash(oldSql)==='9d7685bdbf2411c07a394500c8c68d867ff4487e2ba2ae6a0e7608ea0fb5b7ed'&&hash(newSql)==='9de51d289e38ee00d581d429a5da97a356a92cc9cf6d0e062f2f35e61299c777','Migration differs from reviewed SQL');
  const oldDefinition=readDefinition(oldSql),newDefinition=readDefinition(newSql);
  guard(newDefinition!==oldDefinition,'Expected trigger correction missing');
  const actual=trigger();guard(typeof actual==='string'&&[oldDefinition,newDefinition].includes(normalize(actual)),'Unexpected live CNG guard definition');
  query('SELECT operational_shift_id,outlet_id,finance_status FROM deferred_shift_finance LIMIT 0');
  const audit=()=>query("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'cng_%' AND name!='cng_workstream_update_guard' ORDER BY name");
  const before=JSON.stringify(audit());
  guard(head()===process.env.GITHUB_SHA,'Main advanced; stop before schema correction');
  if(normalize(actual)===oldDefinition)w(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--file',migration,'--yes']);
  guard(normalize(trigger())===newDefinition&&JSON.stringify(audit())===before,'CNG trigger verification failed');
  guard(head()===process.env.GITHUB_SHA,'Main advanced; stop before Worker deployment');
  const output=w(['deploy','--config','wrangler.jsonc']);guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker deploy confirmation missing');
  console.log('Verified exact protected CNG trigger correction and Worker deployment. No operational rows written by migration.');
}catch(e){console.error('Release stopped: '+(e?.code?'release command failed':e.message));process.exitCode=1;}

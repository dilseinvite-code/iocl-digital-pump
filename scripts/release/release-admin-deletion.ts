// Deploy only the reviewed 0054 guarded deletion schema and code.
// Do not read, change, reset or delete any operational records.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DELETION_REFERENCES } from '../../src/worker/services/adminDeletionReferences';

const db='iocl-pump-manager-d1';
const migration='migrations/additive/0054_admin_employee_deletion.sql';
const guard=(ok:unknown,message:string)=>{if(!ok)throw new Error(message)};
const wrangler=(args:string[])=>execFileSync('./node_modules/.bin/wrangler',args,{encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
const query=(sql:string)=>{
  const rows=JSON.parse(wrangler(['d1','execute',db,'--remote','--config','wrangler.jsonc','--command',sql,'--json','--yes']));
  guard(rows.length===1&&rows[0].success===true,'Remote schema query failed');
  return rows[0].results;
};
const verifyHead=()=>{
  guard(process.env.GITHUB_REF==='refs/heads/main'&&!!process.env.GITHUB_SHA,'Not a main release');
  guard(execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0]===process.env.GITHUB_SHA,'Main advanced; stop outdated release');
};
const normalize=(s:string)=>s.replace(/--[^\n]*/g,'').replace(/\bIF\s+NOT\s+EXISTS\s+/gi,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
try {
  verifyHead();
  const conf=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8'));
  const account=process.env.CLOUDFLARE_ACCOUNT_ID;
  const token=process.env.CLOUDFLARE_API_TOKEN;
  const uuid='305f76c6-c940-443f-86a9-33c309a55578';
  guard(account==='93888554ef9d9e0b8c18b322683a9652'&&token&&conf.name==='iocl-digital-pump-manager'&&conf.vars.ENVIRONMENT==='production'&&conf.d1_databases.length===1&&conf.d1_databases[0].binding==='DB'&&conf.d1_databases[0].database_name===db&&conf.d1_databases[0].database_id===uuid,'Wrong production target or missing authorization');
  const metadata=async(path:string)=>{
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+uuid+path,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(35000)});
    const body=await response.json() as {success:boolean;result:any};
    guard(response.ok&&body.success,'D1 metadata unavailable');
    return body.result;
  };
  const identity=await metadata('');
  guard(identity.uuid===uuid&&identity.name===db&&identity.version==='production','Wrong database instance');
  const recovery=await metadata('/time_travel/bookmark');
  guard(typeof recovery.bookmark==='string'&&recovery.bookmark.length>=20,'Recovery point unavailable');
  // Compile every guard against the live schema without fetching records.
  for(const [kind,refs] of Object.entries(DELETION_REFERENCES)){
    const expressions=Object.entries(refs).map(([table,cols])=>'EXISTS (SELECT 1 FROM "'+table+'" ref WHERE '+cols.map(col=>'ref."'+col+'"=t.id').join(' OR ')+')');
    query('SELECT '+expressions.join(',')+' FROM '+(kind==='employee'?'hr_staff':'users')+' t WHERE 0');
  }
  const old=query("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_hr_staff_delete_forbidden'");
  const next=query("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_hr_staff_delete_authorized_only'");
  const permits=query("SELECT sql FROM sqlite_master WHERE type='table' AND name='hr_staff_admin_deletion_permits'");
  const ddl=fs.readFileSync(migration,'utf8');
  const expectedTrigger=ddl.match(/CREATE TRIGGER IF NOT EXISTS[\s\S]+?\nEND;/)?.[0];
  const expectedTable=ddl.match(/CREATE TABLE IF NOT EXISTS[\s\S]+?\n\);/)?.[0];
  guard(expectedTrigger&&expectedTable,'Missing reviewed guard definitions');
  guard(old.length===0||old.length===1&&/RAISE\(ABORT, 'HR_STAFF_DELETE_FORBIDDEN'\)/i.test(old[0].sql),'Unknown legacy guard');
  guard(next.length===0||next.length===1&&normalize(next[0].sql)===normalize(expectedTrigger!),'Unexpected replacement guard');
  guard(permits.length===0||permits.length===1&&normalize(permits[0].sql)===normalize(expectedTable!),'Unexpected permit table');
  guard(old.length===1||next.length===1,'No existing staff deletion protection; stop');
  if(permits.length)guard(query('SELECT COUNT(*) AS n FROM hr_staff_admin_deletion_permits')[0]?.n===0,'Outstanding deletion permits; stop');
  if(old.length||!next.length||!permits.length) {
    // New guard is installed before dropping the blanket guard.
    wrangler(['d1','execute',db,'--remote','--config','wrangler.jsonc','--file',migration,'--yes']);
  }
  const actual=query("SELECT name,sql FROM sqlite_master WHERE name IN ('hr_staff_admin_deletion_permits','trg_hr_staff_delete_forbidden','trg_hr_staff_delete_authorized_only')");
  guard(actual.length===2&&actual.some((r:any)=>r.name==='hr_staff_admin_deletion_permits'&&normalize(r.sql)===normalize(expectedTable!))&&actual.some((r:any)=>r.name==='trg_hr_staff_delete_authorized_only'&&normalize(r.sql)===normalize(expectedTrigger!)),'Guard verification failed');
  guard(query('SELECT COUNT(*) AS n FROM hr_staff_admin_deletion_permits')[0]?.n===0,'Permit table not empty');
  console.log('Verified production identity, recovery point, dependency schema, and guarded 0054. No employee or user records modified.');
  verifyHead();
  const output=wrangler(['deploy','--config','wrangler.jsonc']);
  guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker release confirmation missing');
  console.log('Admin-only deletion Worker deployed.');
} catch(error) {
  // Do not print remote query output, row data or credentials.
  console.error('Release stopped: '+(error instanceof Error&&!(error as any).stderr?error.message:'remote command failed'));
  process.exitCode=1;
}

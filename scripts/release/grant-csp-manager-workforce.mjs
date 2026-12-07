// Production RBAC-only grant following the reviewed Worker release.
// Explicit allowlist; no writes to workforce, outlet, finance or user records.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';

const codes=['hr.read','hr.staff.create','hr.roster.write'];
const expectedPermission={id:'perm-hr-staff-c',code:'hr.staff.create',name:'Add Employee',description:'Create employee profiles within assigned outlet scope, no staff or designation updates'};
const quote=s=>"'"+s.replace(/'/g,"''")+"'";
const quoted=values=>values.map(quote).join(',');
const expectedDefinition="INSERT OR IGNORE INTO permissions (id, code, name, description) VALUES ("+quoted(Object.values(expectedPermission))+")";
const expectedGrant="INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'CSP_MANAGER' AND p.code IN ("+quoted(codes)+")";
const normalize=s=>s.replace(/--[^\n]*/g,'').replace(/\s+/g,' ').replace(/\s*,\s*/g,',').replace(/\(\s+/g,'(').replace(/\s+\)/g,')').trim().replace(/;$/,'');
const allowed=[expectedDefinition,expectedGrant].map(normalize);
const database='305f76c6-c940-443f-86a9-33c309a55578';
const account=process.env.CLOUDFLARE_ACCOUNT_ID, token=process.env.CLOUDFLARE_API_TOKEN;
const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8')), binding=config.d1_databases?.[0];
const guard=(ok,message)=>{if(!ok)throw new Error(message)};
const main=()=>execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
guard(process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_SHA&&main()===process.env.GITHUB_SHA,'Release requires current reviewed main');
guard(token&&account==='93888554ef9d9e0b8c18b322683a9652'&&config.name==='iocl-digital-pump-manager'&&config.vars?.ENVIRONMENT==='production'&&config.d1_databases?.length===1&&binding?.binding==='DB'&&binding.database_name==='iocl-pump-manager-d1'&&binding.database_id===database,'Production identity or credentials mismatch');
const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database;
const headers={Authorization:'Bearer '+token,Accept:'application/json'};
async function metadata(path){
 const res=await fetch(url+path,{headers,signal:AbortSignal.timeout(35000)});const data=await res.json();
 guard(res.ok&&data.success,'Production identity or recovery metadata unavailable');return data.result;
}
async function query(sql){
 guard((/^SELECT\b/i.test(sql)&&!sql.includes(';'))||allowed.includes(normalize(sql)),'Unexpected SQL');
 const res=await fetch(url+'/query',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({sql}),signal:AbortSignal.timeout(35000)});
 const data=await res.json();
 guard(res.ok&&data.success&&data.result?.length===1&&data.result[0].success,'Production RBAC query failed');
 return data.result[0].results;
}
const identity=await metadata('');
guard(identity.uuid===database&&identity.name===binding.database_name&&identity.version==='production','Production D1 identity mismatch');
const recovery=await metadata('/time_travel/bookmark');
guard(typeof recovery.bookmark==='string'&&recovery.bookmark.length>=20,'Recovery bookmark unavailable');
const migration=fs.readFileSync('migrations/additive/0052_csp_manager_workforce.sql','utf8');
const statements=migration.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()).map(normalize);
guard(statements.length===2&&statements.every((s,i)=>s===allowed[i]),'0052 differs from the approved narrow RBAC allowance');
const role=await query("SELECT id,code FROM roles WHERE code='CSP_MANAGER'");
guard(role.length===1&&role[0].id==='role-csp-manager','CSP Manager role missing or identity mismatch');
const existing=await query("SELECT id,code,name,description FROM permissions WHERE id='perm-hr-staff-c' OR code='hr.staff.create'");
const matchesDefinition=r=>Object.keys(expectedPermission).every(k=>r[k]===expectedPermission[k]);
guard(existing.length<=1&&existing.every(matchesDefinition),'Employee-create permission conflicts with another definition');
const required=await query("SELECT id,code FROM permissions WHERE code IN ('hr.read','hr.roster.write')");
guard(required.length===2&&['hr.read','hr.roster.write'].every(code=>required.some(p=>p.code===code)),'Existing workforce definitions unavailable');
const key=r=>JSON.stringify([r.role_id,r.permission_id]);
const snapshots=async()=>new Set((await query('SELECT role_id,permission_id FROM role_permissions')).map(key));
const before=await snapshots();
const definitions=async()=>new Set((await query('SELECT id,code,name,description FROM permissions')).map(r=>JSON.stringify([r.id,r.code,r.name,r.description])));
const definitionsBefore=await definitions();
// Deploy only the reviewed Worker. The create-only permission is not granted until
// the Worker that recognizes it has been successfully uploaded.
console.log('Production preflight and reviewed additive RBAC SQL verified.');
guard(main()===process.env.GITHUB_SHA,'Main advanced before deployment');
let output;
try{
 output=execFileSync('./node_modules/.bin/wrangler',['deploy','--config','wrangler.jsonc'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:20*1024*1024});
}catch{throw new Error('Worker deployment failed; no new production grants have been applied.')}
guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker deployment confirmation unavailable');
guard(main()===process.env.GITHUB_SHA,'Main advanced after deployment; stop before modifying RBAC');
if(!existing.length)await query(expectedDefinition);
const installed=await query('SELECT id,code FROM permissions WHERE code IN ('+quoted(codes)+')');
guard(installed.length===3&&codes.every(code=>installed.some(p=>p.code===code)),'Required permission definitions missing after insertion');
const expected=new Set(installed.map(p=>key({role_id:role[0].id,permission_id:p.id})));
const missing=[...expected].filter(k=>!before.has(k));
if(missing.length)await query(expectedGrant);
const after=await snapshots(), definitionsAfter=await definitions();
guard([...before].every(k=>after.has(k)),'An existing grant was removed unexpectedly');
guard([...expected].every(k=>after.has(k)),'CSP Manager workforce grants incomplete');
guard([...after].filter(k=>!before.has(k)).every(k=>expected.has(k)),'An unexpected role grant was added');
const expectedDef=JSON.stringify(Object.values(expectedPermission));
guard([...definitionsBefore].every(k=>definitionsAfter.has(k))&&definitionsAfter.has(expectedDef)&&[...definitionsAfter].filter(k=>!definitionsBefore.has(k)).every(k=>k===expectedDef),'Unexpected permission definition change');
console.log('SUCCESS: Worker deployed; CSP Manager has workforce read, create employee and roster write. All other role grants and user overrides preserved.');

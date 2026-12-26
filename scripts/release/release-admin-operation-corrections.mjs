// Production release: additive schema and one audited CNG guard replacement only.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const DB='iocl-pump-manager-d1', UUID='305f76c6-c940-443f-86a9-33c309a55578';
const ACCOUNT='93888554ef9d9e0b8c18b322683a9652', NAME='iocl-digital-pump-manager';
const stages=[
  {
    "file": "migrations/additive/0057_cng_blank_deferred_finance_configuration.sql",
    "sha256": "9de51d289e38ee00d581d429a5da97a356a92cc9cf6d0e062f2f35e61299c777",
    "objects": {
      "cng_workstream_update_guard": "4cd2e66005cca30f9e7db16906514bfca9099e024513e0372a954cefdf330328"
    }
  },
  {
    "file": "migrations/additive/0058_cng_admin_safe_corrections.sql",
    "sha256": "caf87a11b63dcbf83d6a703c8223c82139f54a3255c8fb8a7ed5b03a2c17f1d4",
    "objects": {
      "cng_admin_correction_apply": "2ea6cd49ab864b093838d9bf47211833ce0971de0fd0d3b7015ad23f6e685bd3",
      "cng_admin_correction_immutable_delete": "e23a98a4e73d80c22c3db0a57bedd604f2684ca63668cfcedb786f7936d31f24",
      "cng_admin_correction_immutable_update": "7ddc1297943fdc95af2d9b7158d279d1e2c651520abd0f350feb247f16dafca2",
      "cng_admin_correction_verify": "fe775265f5601029b3446d51d13c4bcfb9b16f3eca640591a4d0c3cc456f04fe",
      "cng_admin_corrections": "131e52cf6074282f3a039b63db63c50f472d345d25c52b93140e7ecfb6653c56",
      "cng_workstream_update_guard": "9720a3834f1429f6e19bce3ab25a65228fcabb9ede634f935679266e5384e6d8"
    }
  },
  {
    "file": "migrations/additive/0059_admin_operation_archives.sql",
    "sha256": "eca54ca0005a9e5b0c6980e3edd07e2b347d800e5eeb8dc237a6268b48fc50a6",
    "objects": {
      "admin_operation_archive_no_delete": "4482a219b333da284dbd96d8fb589008ff7a78b026713fb1c938c007634181a3",
      "admin_operation_archive_no_update": "c485fbf21b6472f35c5891fb9e40da784a1c40e7545c8cfb88eda8125f6d0d04",
      "admin_operation_archives": "6c23d2f7c8b5714e5126d35ecbebd64e8d4475d6a6a73be5d7e9e37e5b6525fe",
      "admin_operation_archives_scope": "4cf36f046d7f28848facae87a5a1c492af6ac4ae3069b8f15220f48775d02138",
      "admin_operation_restore_no_delete": "75eb69ce3dec01ac560b4b41e5260b4724e9f99af70a83c5effe87a46727bd90",
      "admin_operation_restore_no_update": "af1431de9f349ec3ef9dd2ff310c61ab4ada06fd2c4771c800407c20fa101270",
      "admin_operation_restores": "c2f130feaefa87b3a25dcd07a63ec9fee37f7fecc39c52282b097013902ba226",
      "cng_admin_correction_apply": "2ea6cd49ab864b093838d9bf47211833ce0971de0fd0d3b7015ad23f6e685bd3",
      "cng_admin_correction_immutable_delete": "e23a98a4e73d80c22c3db0a57bedd604f2684ca63668cfcedb786f7936d31f24",
      "cng_admin_correction_immutable_update": "7ddc1297943fdc95af2d9b7158d279d1e2c651520abd0f350feb247f16dafca2",
      "cng_admin_correction_verify": "fe775265f5601029b3446d51d13c4bcfb9b16f3eca640591a4d0c3cc456f04fe",
      "cng_admin_corrections": "131e52cf6074282f3a039b63db63c50f472d345d25c52b93140e7ecfb6653c56",
      "cng_workstream_update_guard": "9720a3834f1429f6e19bce3ab25a65228fcabb9ede634f935679266e5384e6d8"
    }
  }
];
const guard=(condition,message)=>{if(!condition)throw new Error(message);};
const hash=s=>createHash('sha256').update(s).digest('hex');
const normalize=s=>s.replace(/--[^\n]*/g,'').replace(/\s+/g,' ').replace(/;\s*$/,'').trim().toLowerCase();
const w=args=>execFileSync('./node_modules/.bin/wrangler',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const query=sql=>{
  const result=JSON.parse(w(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--command',sql,'--json','--yes']));
  guard(result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 read verification failed');
  return result[0].results;
};
const head=()=>execFileSync('git',['ls-remote','origin','refs/heads/main'],{encoding:'utf8'}).trim().split(/\s+/)[0];
const main=()=>guard(process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_SHA===head(),'Main changed or production branch invalid');
const fingerprint=rows=>Object.fromEntries(rows.map(r=>[r.name,hash(r.type+'\n'+normalize(r.sql))]));
const schema=()=>fingerprint(query("SELECT type,name,sql FROM sqlite_master WHERE (name LIKE 'cng_admin_%' OR name LIKE 'admin_operation_%' OR name='cng_workstream_update_guard') AND sql IS NOT NULL ORDER BY name"));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const otherCng=()=>fingerprint(query("SELECT type,name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'cng_%' AND name NOT LIKE 'cng_admin_%' AND name!='cng_workstream_update_guard' ORDER BY name"));
try{
  main();
  const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8')),binding=config.d1_databases?.[0];
  guard(process.env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT&&process.env.CLOUDFLARE_API_TOKEN&&config.name===NAME&&config.vars?.ENVIRONMENT==='production'&&config.d1_databases?.length===1&&binding.binding==='DB'&&binding.database_name===DB&&binding.database_id===UUID,'Wrong production identity or missing authorization');
  for(const stage of stages)guard(hash(fs.readFileSync(stage.file))===stage.sha256,'Reviewed SQL checksum mismatch');
  const metadata=async suffix=>{
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database/'+UUID+suffix,{headers:{Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN},signal:AbortSignal.timeout(35000)});
    const json=await response.json();guard(response.ok&&json.success===true,'Production identity or recovery metadata unavailable');return json.result;
  };
  const identity=await metadata('');guard(identity.uuid===UUID&&identity.name===DB&&identity.version==='production','Wrong D1 instance');
  const recovery=await metadata('/time_travel/bookmark');guard(typeof recovery.bookmark==='string'&&recovery.bookmark.length>=20,'Recovery bookmark unavailable');
  console.log('Verified production database identity and pre-migration recovery bookmark.');
  for(const table of ['operational_shifts','retail_outlets','users','audit_logs','cng_shift_workstreams','cng_shift_logs','cng_outlet_configurations','deferred_shift_finance','shift_financial_reconciliations','shift_collections','nozzle_meter_readings','tank_stock_readings','shift_stock_reconciliations','operational_shift_nozzles','operational_shift_product_prices','nozzle_unavailability_records','lube_shift_sales','independent_fuel_receipts','fuel_receipt_tank_lines','fuel_receipts'])query('SELECT * FROM '+table+' LIMIT 0');
  const live=schema(),before=otherCng();
  const start=stages.findIndex(stage=>same(live,stage.objects));
  guard(start>=0,'Unexpected live schema or partial migration; stop without applying');
  for(let i=start+1;i<stages.length;i++){
    main();guard(same(schema(),stages[i-1].objects),'Schema changed since preflight');
    w(['d1','execute',DB,'--remote','--config','wrangler.jsonc','--file',stages[i].file,'--yes']);
    guard(same(schema(),stages[i].objects)&&same(otherCng(),before),'Migration schema fingerprint mismatch; stop without Worker deployment');
    console.log('Verified migration '+stages[i].file);
  }
  guard(same(schema(),stages.at(-1).objects)&&same(otherCng(),before),'Final schema verification failed');
  main();
  const output=w(['deploy','--config','wrangler.jsonc']);guard(/(?:Deployed|Uploaded).*iocl-digital-pump-manager/i.test(output),'Worker deployment confirmation missing');
  console.log('Admin archive/recovery schema verified and Worker deployed. No operational rows modified by release.');
}catch(e){console.error('Release stopped: '+(e?.code?'release command failed':e.message));process.exitCode=1;}

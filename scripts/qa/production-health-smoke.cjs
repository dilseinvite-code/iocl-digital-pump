// Production synthetic monitor. Public/read-only requests, no credentials or real outlet IDs.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { performance } = require('node:perf_hooks');
const api = 'https://iocl-digital-pump-manager.goyalaclasses.workers.dev';
const frontend = 'https://iocl-digital-pump-xi.vercel.app';
const requireDbq = process.argv.includes('--require-dbq');
const apiOnly = process.argv.includes('--api-only');
const results = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const probeDate = new Date().toISOString().slice(0,10);
const paths = [
  ['Health', '/api/health'],
  ['Daily operations access guard', '/api/v1/outlets/release-probe/daily-operations?businessDate='+probeDate],
  ['Daily DSR access guard', '/api/v1/outlets/release-probe/fuel/daily-summary?businessDate='+probeDate],
  ['Batch DSR access guard', '/api/v1/outlets/release-probe/fuel/daily-summaries?dates='+probeDate],
];
function checkTiming(response) {
  const timing=response.headers.get('server-timing')||'';
  for(const metric of ['auth','db','handler','total']){
    const match=timing.match(new RegExp('(?:^|,\\s*)'+metric+';dur=(\\d+(?:\\.\\d+)?)'));
    assert(match&&Number.isFinite(Number(match[1])),'Missing or invalid timing metric: '+metric);
  }
  const dbq=timing.match(/dbq;desc="(\d+)"/);
  if(requireDbq)assert(dbq,'Missing D1 invocation count');
  return {workerMs:Number(timing.match(/total;dur=(\d+(?:\.\d+)?)/)[1]),dbRequests:dbq?Number(dbq[1]):null};
}
async function probe(label, url, options, verify) {
  // Retry once for transient connectivity, not repeatedly for an outage.
  let failure;
  for(let attempt=1;attempt<=2;attempt++){
    let status=null;
    try{
      const start=performance.now();
      const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
      status=response.status;
      const extra=await verify(response);
      const elapsed=Math.round(performance.now()-start);
      results.push({label,status,elapsed,...extra});
      console.log('PASS '+label+' HTTP '+status+' '+elapsed+'ms');
      return;
    }catch(error){
      // No response body, URL query parameters, credentials or identifiers in logs.
      failure=error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Network/timeout failure';
      if(attempt===1)await sleep(1500);
    }
  }
  results.push({label,status:'FAILED',elapsed:null,reason:failure});
  console.error('FAIL '+label+': '+failure);
}
async function main(){
  if(!apiOnly)await probe('Frontend shell',frontend,{},async response=>{
    assert.equal(response.status,200,'Frontend must return HTTP 200');
    const html=await response.text();
    assert(html.includes('IOCL Digital Outlet Manager')&&html.includes('id="root"'),'Unexpected HTML shell');
    return {};
  });
  for(const [label,path] of paths){
    await probe(label,api+path,{headers:{Origin:frontend}},async response=>{
      const isHealth=path==='/api/health';
      assert.equal(response.status,isHealth?200:401,'Unexpected API HTTP status');
      const body=await response.json();
      if(isHealth)assert.equal(body.status,'HEALTHY','Worker is not healthy');
      else assert(body.success===false&&body.data===null&&body.error?.code==='UNAUTHORIZED','Protected endpoint did not fail closed');
      assert.equal(response.headers.get('access-control-allow-origin'),frontend,'Wrong or missing CORS origin');
      const exposed=response.headers.get('access-control-expose-headers')||'';
      assert(exposed.toLowerCase().split(',').map(s=>s.trim()).includes('server-timing'),'Server-Timing is not exposed');
      return checkTiming(response);
    });
  }
  await probe('Approved frontend CORS preflight',api+paths[2][1],{
    method:'OPTIONS',headers:{Origin:frontend,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'},
  },async response=>{
    assert.equal(response.status,204,'Preflight must succeed');
    assert.equal(response.headers.get('access-control-allow-origin'),frontend,'Wrong or missing CORS origin');
    return {};
  });
  const summary=['### IOCL production synthetic smoke (read-only)',
    'These are health, availability and unauthenticated access checks, not authenticated DSR retrieval benchmarks.',
    '',
    '| Probe | Status | HTTP wall time | Worker total | D1 calls |',
    '|---|---:|---:|---:|---:|',
    ...results.map(r=>'| '+r.label+' | '+r.status+' | '+(r.elapsed===null?'—':r.elapsed+' ms')+' | '+(r.workerMs==null?'—':r.workerMs+' ms')+' | '+(r.dbRequests==null?'—':r.dbRequests)+' |'),
  ].join('\n')+'\n';
  if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary);
  if(results.some(r=>r.status==='FAILED'))process.exitCode=1;
}
main().catch(()=>{console.error('Synthetic monitor could not finish.');process.exitCode=1;});

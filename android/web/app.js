import { generateDsrPdf } from '../../src/frontend/utils/dsrReportPdf';
import { dsrDates } from '../../src/frontend/utils/dsrReport';
import { consolidateDsr } from '../../src/frontend/utils/dsrConsolidated';
import { dsrStatusLabel, getDsrWorkflowStatus } from '../../src/shared/dsrWorkflowStatus';
import { formatDsrIst } from '../../src/frontend/utils/dsrReportMetadata';
import { MonthlyOperationsPdfService } from '../../src/worker/services/monthlyOperationsPdfService';
import { dsrExcel, operationsExcel } from './exports';
import { ADVANCED_TITLES, advancedPdf, advancedExcel, buildAdvancedModel } from './advancedExports';

const $=id=>document.getElementById(id);
const pending=new Map();
let seq=0;
window.nativeResult=(id,text)=>{
  const item=pending.get(id);
  if(!item)return;
  pending.delete(id);
  try{
    const value=JSON.parse(text);
    if(value.ok)item.resolve(value.data);
    else{const err=new Error(value.message||'Request failed.');err.status=value.status;item.reject(err);}
  }catch(e){item.reject(e);}
};
function native(action,args={}){
  return new Promise((resolve,reject)=>{
    if(!window.ReportsNative){reject(new Error('Open this companion in the Android app.'));return;}
    const id=String(++seq);pending.set(id,{resolve,reject});
    try{window.ReportsNative.request(id,action,JSON.stringify(args));}catch(e){pending.delete(id);reject(e);}
  });
}
function save(name,bytes,mime){
  return new Promise((resolve,reject)=>{
    let binary='';
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const id=String(++seq);pending.set(id,{resolve,reject});
    try{window.ReportsNative.save(id,name,mime,btoa(binary));}catch(e){pending.delete(id);reject(e);}
  });
}
const istToday=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
let account=null,outlets=[],groups=[],capabilities={},kind='DAY',snapshot=null,busy=false;
const capabilityFor={DAY:'dsr',MONTH:'dsr',OPS:'monthlyOperations',PAYROLL:'payroll',PAYMENT:'payroll',COCO:'cocoDocumentation',STOCK:'stockReconciliation',FINANCE:'financialReconciliation',REGION:'consolidated'};
const dayKinds=new Set(['DAY','COCO','STOCK','FINANCE']);
const cocoKinds=new Set(['PAYROLL','PAYMENT','COCO']);
const isAdvanced=k=>Object.prototype.hasOwnProperty.call(ADVANCED_TITLES,k);
const available=k=>!!capabilities[capabilityFor[k]]&&(!cocoKinds.has(k)||outlets.some(o=>o.outletType==='COCO'&&o.status==='ACTIVE'));
const groupSelected=()=>groups.find(g=>g.key===$('group').value);
function status(text,tone=''){
  $('status').hidden=!text;$('status').textContent=text||'';$('status').className='status '+tone;
}
function setBusy(value){
  busy=value;
  for(const el of document.querySelectorAll('input,button,select'))el.disabled=value;
  if(!value&&account)syncChoices();
}
function selectedOutlet(){return outlets.find(o=>o.id===$('outlet').value);}
function syncChoices(){
  for(const b of document.querySelectorAll('.report-choice')){
    b.disabled=busy||!available(b.dataset.kind);
    b.classList.toggle('selected',b.dataset.kind===kind);b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
  }
  const isRegion=kind==='REGION',isDay=dayKinds.has(kind);
  $('outlet-control').hidden=isRegion;$('group-control').hidden=!isRegion;
  $('retrieve').disabled=busy||!(isRegion?groupSelected():selectedOutlet())||!available(kind);
  $('day-control').hidden=!isDay;$('month-control').hidden=isDay;
  $('date-label').textContent=kind==='COCO'?'Report as-of date':'Business date';
  $('report-guidance').textContent=isRegion?'All active accessible outlets in this authorized group are retrieved. Missing or failed data is never silently counted as zero.':
    cocoKinds.has(kind)?'Only active COCO outlets are eligible. Values and approval status come from the saved website records.':
    'Data comes from the same saved records as the website. Unrecorded dates stay unrecorded.';
  $('pdf').disabled=busy||!snapshot;$('excel').disabled=busy||!snapshot;
}
function fillGroups(){
  const before=$('group').value;
  $('group').replaceChildren();
  for(const g of groups){const o=document.createElement('option');o.value=g.key;o.textContent=(g.level==='STATE'?'State · ':'Division · ')+g.name+' ('+g.outletIds.length+' outlets)';$('group').append(o);}
  if(groups.some(g=>g.key===before))$('group').value=before;
  $('group-details').textContent=groupSelected()?'Includes '+groupSelected().outletIds.length+' active accessible outlets.':'No authorized division or state.';
  syncChoices();
}
function clearSnapshot(){
  snapshot=null;$('output').hidden=true;$('metrics').replaceChildren();status('');
}
function fillOutlets(){
  const before=$('outlet').value,q=$('search').value.toLowerCase().trim();
  $('outlet').replaceChildren();
  const list=outlets.filter(o=>(!cocoKinds.has(kind)||(o.outletType==='COCO'&&o.status==='ACTIVE'))&&[o.name,o.roCode,o.stateName,o.divisionName,o.salesAreaName].filter(Boolean).join(' ').toLowerCase().includes(q));
  for(const o of list){
    const option=document.createElement('option');option.value=o.id;option.textContent=o.name+' · RO '+o.roCode;$('outlet').append(option);
  }
  if(list.some(o=>o.id===before))$('outlet').value=before;
  if(!list.length){const option=document.createElement('option');option.value='';option.textContent='No matching authorized outlets';$('outlet').append(option);}
  $('location').textContent=[selectedOutlet()?.stateName,selectedOutlet()?.divisionName,selectedOutlet()?.salesAreaName].filter(Boolean).join(' / ')||'';
  syncChoices();
}
function resetToLogin(){
  account=null;outlets=[];groups=[];capabilities={};clearSnapshot();
  $('home').hidden=true;$('login').hidden=false;$('password').value='';$('search').value='';$('outlet').replaceChildren();$('group').replaceChildren();
  $('email').focus();
}
function handleError(error){if(error.status===401){resetToLogin();}status(error.message||'Unable to complete this request.','error');}
$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;
  setBusy(true);status('Signing in…');
  try{
    await native('login',{email:$('email').value.trim(),password:$('password').value});
    $('password').value='';
    const data=await native('catalog');
    account=data.user;outlets=data.outlets||[];groups=data.groups||[];capabilities=data.capabilities||{};
    $('login').hidden=true;$('home').hidden=false;$('greeting').textContent='Welcome, '+account.name;
    $('roles').textContent=(account.roles||[]).map(r=>r.replace(/_/g,' ')).join(' · ')+' · Read-only access';
    kind=Object.keys(capabilityFor).find(available)||'DAY';fillOutlets();fillGroups();status(!outlets.length?'No accessible outlets are assigned to this account.':!Object.keys(capabilityFor).some(available)?'This account does not have report export permission. Contact your administrator.':'');
  }catch(e){$('password').value='';await native('logout').catch(()=>{});resetToLogin();handleError(e);}
  finally{setBusy(false);}
});
$('logout').addEventListener('click',async()=>{
  if(busy)return;setBusy(true);status('Signing out…');
  try{await native('logout');}catch{}finally{resetToLogin();setBusy(false);status('Signed out.','success');}
});
$('search').addEventListener('input',()=>{clearSnapshot();fillOutlets();});
$('outlet').addEventListener('change',()=>{clearSnapshot();fillOutlets();});
$('group').addEventListener('change',()=>{clearSnapshot();fillGroups();});
for(const input of [$('date'),$('month')])input.addEventListener('change',()=>clearSnapshot());
for(const b of document.querySelectorAll('.report-choice'))b.addEventListener('click',()=>{kind=b.dataset.kind;clearSnapshot();fillOutlets();fillGroups();syncChoices();});
const titleFor=k=>ADVANCED_TITLES[k]||(k==='DAY'?'Daily DSR':k==='MONTH'?'Monthly DSR':'Monthly operations');
function badge(text,cls=''){
  const el=document.createElement('span');el.className=cls;el.textContent=text;$('coverage').append(el);
}
function metric(label,value){
  const line=document.createElement('div');line.className='metric';
  const a=document.createElement('span');a.textContent=label;
  const b=document.createElement('strong');b.textContent=String(value);line.append(a,b);$('metrics').append(line);
}
function showReport(s){
  $('output').hidden=false;
  $('result-title').textContent=titleFor(s.kind)+' · '+(s.kind==='REGION'?s.group.name:s.outlet.name);
  $('result-context').textContent=s.period+' · Retrieved '+formatDsrIst(s.retrievedAt);
  $('coverage').replaceChildren();$('metrics').replaceChildren();
  if(isAdvanced(s.kind)){
    const view=buildAdvancedModel(s);
    for(const [label,value] of view.summary)metric(label,value);
    if(s.kind==='PAYMENT'||s.kind==='PAYROLL'){
      const pending=s.report.records.filter(r=>!['APPROVED','REJECTED'].includes(r.stage));
      const stages=new Map();
      for(const r of pending){const label=r.pendingWith||r.stage;stages.set(label,(stages.get(label)||0)+1);}
      for(const [label,n] of stages)badge(label+': '+n,'partial');
    }else if(s.kind==='FINANCE')badge(String(s.report.status).replace(/_/g,' '),s.report.status==='COMPLETED'?'complete':'partial');
    else if(s.kind==='REGION')badge('Read-only regional snapshot','complete');
    else badge('Saved records only','complete');
  }else if(s.kind==='OPS'){
    const rows=s.report.productSections.flatMap(p=>p.rows);
    badge(rows.filter(r=>r.status==='COMPLETE').length+' complete product-days','complete');
    badge(rows.filter(r=>r.status==='PARTIAL').length+' partial','partial');
    badge(rows.filter(r=>r.status==='NO_ENTRY').length+' no entry','empty');
    metric('Data cutoff',s.report.cutoffDate||'No data');metric('Closed shifts',s.report.fuelSummary.totalShiftsCount);metric('DG logs',s.report.dgSummary.totalLogs);
  }else{
    const m=consolidateDsr(s.days);
    badge(m.complete+' complete','complete');badge(m.partial+' partial','partial');badge(m.noEntry+' no entry','empty');
    if(s.kind==='DAY'){
      const w=getDsrWorkflowStatus(s.days[0]);metric('Operational DSR',dsrStatusLabel(w.operational));metric('Financial reconciliation',dsrStatusLabel(w.financial));
    }
    for(const p of m.rows.filter(r=>!r.isTotal)){
      const value=p.measures.net.value;metric(p.code+' · Net sales'+(p.measures.net.fullDays<m.totalDays?' (recorded)':''),value===null?'Not recorded':(value/1000).toFixed(3)+' '+p.unit);
    }
  }
  $('output').scrollIntoView({behavior:'smooth',block:'start'});
}
$('retrieve').addEventListener('click',async()=>{
  if(busy||!available(kind)||!(kind==='REGION'?groupSelected():selectedOutlet()))return;
  clearSnapshot();setBusy(true);
  const outlet={...selectedOutlet()},group=groupSelected(),retrievedKind=kind,month=$('month').value,day=$('date').value;
  try{
    if(retrievedKind==='REGION'){
      if(!/^\d{4}-\d{2}$/.test(month)||month>istToday().slice(0,7))throw Error('Select a valid reporting month.');
      // Refresh membership before selecting a region export. Every outlet is
      // still separately scoped by the server when its summary is retrieved.
      const catalog=await native('catalog');
      const refreshed=(catalog.groups||[]).find(g=>g.key===group.key);
      if(!refreshed||!catalog.capabilities?.consolidated)throw Error('The selected hierarchy group is no longer available.');
      outlets=catalog.outlets||[];groups=catalog.groups||[];capabilities=catalog.capabilities||{};
      fillGroups();
      const ids=[...new Set(refreshed.outletIds)],entries=[];
      if(!ids.length)throw Error('No active outlets in this group.');
      for(let i=0;i<ids.length;i+=2){
        status('Retrieving '+Math.min(i+2,ids.length)+' of '+ids.length+' outlets…');
        const result=await Promise.all(ids.slice(i,i+2).map(async id=>{
          const o=outlets.find(x=>x.id===id&&x.status==='ACTIVE');
          if(!o)throw Error('Authorized group changed. Sign in again.');
          const report=await native('regional-summary',{outletId:id,month});
          if(report.outletId!==id||report.month!==month)throw Error('Report identity does not match the request.');
          return {outlet:o,report};
        }));
        entries.push(...result);
      }
      snapshot={kind:retrievedKind,group:{...refreshed},report:{entries},period:month,retrievedAt:new Date().toISOString(),generatedBy:account.name};
    }else if(isAdvanced(retrievedKind)){
      const isDay=dayKinds.has(retrievedKind),period=isDay?day:month;
      if(isDay){if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>istToday())throw Error('Select a valid report date.');}
      else if(!/^\d{4}-\d{2}$/.test(month)||month>istToday().slice(0,7))throw Error('Select a valid reporting month.');
      const actions={PAYROLL:'payroll',PAYMENT:'payroll',COCO:'coco-documentation',STOCK:'stock-reconciliation',FINANCE:'financial-reconciliation'};
      status('Retrieving '+titleFor(retrievedKind)+'…');
      const report=await native(actions[retrievedKind],{outletId:outlet.id,date:day,month});
      const actualPeriod=retrievedKind==='COCO'?report.reportDate:isDay?report.businessDate:report.month;
      if(report.outletId!==outlet.id||actualPeriod!==period)throw Error('Report identity does not match the request.');
      snapshot={kind:retrievedKind,outlet,report,period,retrievedAt:new Date().toISOString(),generatedBy:account.name};
    }else if(retrievedKind==='OPS'){
      if(!/^\d{4}-\d{2}$/.test(month)||month>istToday().slice(0,7))throw new Error('Select a valid reporting month.');
      status('Retrieving monthly operations…');
      const report=await native('monthly',{outletId:outlet.id,month});
      if(report.outletId!==outlet.id||report.month!==month)throw new Error('Report identity does not match the request.');
      snapshot={kind:retrievedKind,outlet,report,period:month,retrievedAt:new Date().toISOString(),generatedBy:account.name};
    }else{
      const dates=dsrDates(retrievedKind,day,month,'','',istToday());
      const days=[],shiftNames=new Map();
      for(let i=0;i<dates.length;i+=3){
        status('Retrieving '+Math.min(i+3,dates.length)+' of '+dates.length+' dates…');
        const batch=await Promise.all(dates.slice(i,i+3).map(async date=>{
          const result=await native('dsr',{outletId:outlet.id,date});
          if(result.summary.outletId!==outlet.id||result.summary.businessDate!==date)throw new Error('Report identity does not match the request.');
          return result;
        }));
        for(const result of batch){days.push(result.summary);for(const [id,name] of Object.entries(result.shiftNames||{}))shiftNames.set(id,name);}
      }
      snapshot={kind:retrievedKind,outlet,days,shiftNames,period:dates.length===1?dates[0]:dates[0]+' to '+dates[dates.length-1],retrievedAt:new Date().toISOString(),generatedBy:account.name};
    }
    showReport(snapshot);status('Report retrieved. Choose an export format.','success');
  }catch(e){snapshot=null;handleError(e);}
  finally{setBusy(false);}
});
async function exportFile(format){
  if(busy||!snapshot)return;
  const s=snapshot;setBusy(true);status('Preparing '+format.toUpperCase()+'…');
  try{
    let bytes;
    if(isAdvanced(s.kind)){bytes=format==='pdf'?await advancedPdf(s):advancedExcel(s);}
    else if(format==='pdf'){
      bytes=s.kind==='OPS'?await MonthlyOperationsPdfService.generatePdf(s.report):await generateDsrPdf({
        outletName:s.outlet.name,roCode:s.outlet.roCode,days:s.days,generatedAt:new Date().toISOString(),generatedBy:s.generatedBy,
        periodLabel:s.kind==='DAY'?'Daily':'Monthly',retrievedAt:s.retrievedAt,shiftNames:s.shiftNames,reportFormat:s.kind==='DAY'?'DETAILED':'CONSOLIDATED'
      });
    }else bytes=s.kind==='OPS'?operationsExcel(s.outlet,s.report,s.retrievedAt,s.generatedBy):dsrExcel(s.outlet,s.days,s.shiftNames,s.retrievedAt,s.generatedBy);
    const safe=String(s.kind==='REGION'?s.group.id:s.outlet.roCode).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,70);
    const period=isAdvanced(s.kind)?s.period:s.kind==='OPS'?s.report.month:s.days[0].businessDate+(s.days.length>1?'--'+s.days[s.days.length-1].businessDate:'');
    const prefix=isAdvanced(s.kind)?s.kind:s.kind==='OPS'?'Monthly-Operations':'DSR';
    await save(prefix+'-'+safe+'-'+period+'.'+format,new Uint8Array(bytes),format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    status('File saved successfully. Open it from your chosen location.','success');
  }catch(e){handleError(e);}
  finally{setBusy(false);}
}
$('pdf').addEventListener('click',()=>exportFile('pdf'));
$('excel').addEventListener('click',()=>exportFile('xlsx'));
$('date').value=istToday();$('date').max=istToday();$('month').value=istToday().slice(0,7);$('month').max=istToday().slice(0,7);

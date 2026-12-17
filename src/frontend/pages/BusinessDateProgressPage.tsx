import React,{useEffect,useState} from 'react';
import {ArrowUpRight,CalendarDays,RefreshCw,ClipboardList} from 'lucide-react';
import {useActiveOutlet} from '../context/ActiveOutletContext';
import {useShiftWorkbench} from '../context/ShiftWorkbenchContext';
import {useAuth} from '../context/AuthContext';
import {fetchDailyOperationsBootstrap} from '../services/api';
import {PERMISSIONS} from '../../shared/constants';
import type {DailyOperationsBootstrapResponse,DailyOperationsShiftWorkspace} from '../../shared/types';
import {shiftCompletionWarnings} from '../../shared/dsrWorkflowStatus';
import {shiftProgress,type ProgressTask,type ProgressStatus} from '../utils/businessDateProgress';
import {toWorkbenchSelection} from '../utils/shiftWorkbench';
import {openWorkspaceTask} from '../components/layout/workspaceTaskCatalog';

const tones:Record<ProgressStatus,string>={COMPLETE:'bg-emerald-50 text-emerald-800 border-emerald-200',CLOSED:'bg-blue-50 text-blue-800 border-blue-200',PENDING:'bg-amber-50 text-amber-900 border-amber-200','REVIEW REQUIRED':'bg-red-50 text-red-800 border-red-200',UNAVAILABLE:'bg-slate-100 text-slate-700 border-slate-200','READ ONLY':'bg-slate-100 text-slate-700 border-slate-200','NOT APPLICABLE':'bg-slate-100 text-slate-700 border-slate-200'};
const pill=(s:ProgressStatus)=><span className={'inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold '+tones[s]}>{s}</span>;
export function BusinessDateProgressPage({onNavigate}:{onNavigate:(tab:string)=>void}){
 const {activeOutletId,activeOutlet,accessibleOutlets,setActiveOutletId}=useActiveOutlet();
 const {selection,remember}=useShiftWorkbench();
 const {hasPermission}=useAuth();
 const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
 const [date,setDate]=useState(()=>selection?.businessDate||today());
 const [refresh,setRefresh]=useState(0);
 const [result,setResult]=useState<DailyOperationsBootstrapResponse|null>(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [filter,setFilter]=useState<'ALL'|'PENDING'|'COMPLETE'>('ALL');
 useEffect(()=>{
  let live=true;setResult(null);setError('');setLoading(true);
  if(!activeOutletId||!date){setLoading(false);return;}
  fetchDailyOperationsBootstrap(activeOutletId,date).then(r=>{
   if(!live)return;
   const d=r.data;
   if(!r.success||!d||d.outletId!==activeOutletId||d.businessDate!==date||d.dailySummary.outletId!==activeOutletId||d.dailySummary.businessDate!==date||d.shifts.some(w=>w.shift.outletId!==activeOutletId||w.shift.businessDate!==date)){setError(r.error?.message||'Could not verify records for this outlet and business date.');return;}
   setResult(d);
  }).catch(()=>{if(live)setError('Could not retrieve saved records. Retry.');}).finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[activeOutletId,date,refresh]);
 const data=!loading&&result?.outletId===activeOutletId&&result.businessDate===date?result:null;
 const canOpen=(task:Pick<ProgressTask,'tab'>)=>{
  switch(task.tab){
   case 'stock-ops':return hasPermission(PERMISSIONS.TANK_STOCK_READ);
   case 'fuel-receipts':case 'independent-fuel-receipts':return hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ);
   case 'financials':return hasPermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ);
   case 'cng-ops':return hasPermission(PERMISSIONS.CNG_OPERATIONS_READ);
   case 'lube-ops':return hasPermission(PERMISSIONS.LUBE_OPERATIONS_READ);
   case 'dsr-reports':return hasPermission(PERMISSIONS.REPORTS_READ);
   default:return hasPermission(PERMISSIONS.SHIFTS_READ);
  }
 };
 const open=(task:Pick<ProgressTask,'tab'|'section'>,ws?:DailyOperationsShiftWorkspace)=>{
  if(!data||!activeOutletId||!canOpen(task))return;
  remember(ws?toWorkbenchSelection(ws.shift):{outletId:activeOutletId,businessDate:date,shiftId:null});
  openWorkspaceTask({id:'date-progress-link',label:'',description:'',keywords:'',tab:task.tab,section:task.section,permissions:[]},onNavigate);
 };
 const shifts=(data?.shifts||[]).map(ws=>({ws,tasks:shiftProgress(ws,data?.dailySummary.shifts.find(s=>s.id===ws.shift.id))}));
 const tasks=shifts.flatMap(s=>s.tasks);
 const complete=tasks.filter(t=>t.status==='COMPLETE'||t.status==='CLOSED').length;
 const pending=tasks.filter(t=>t.status==='PENDING').length;
 const review=tasks.filter(t=>t.status==='REVIEW REQUIRED'||t.status==='UNAVAILABLE').length;
 const neutral=tasks.length-complete-pending-review;
 const show=(t:ProgressTask)=>filter==='ALL'||(filter==='PENDING'?['PENDING','REVIEW REQUIRED','UNAVAILABLE'].includes(t.status):['COMPLETE','CLOSED','READ ONLY'].includes(t.status));
 const link=(task:Pick<ProgressTask,'tab'|'section'>,ws?:DailyOperationsShiftWorkspace,label='Open module')=>canOpen(task)?<button type="button" onClick={()=>open(task,ws)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#CAD8E5] bg-white px-3 py-2 text-xs font-semibold text-[#17365D] hover:bg-blue-50">{label}<ArrowUpRight size={14}/></button>:<span className="text-xs text-slate-600">Access restricted</span>;
 return <div className="space-y-5 text-[#17365D]">
  <header className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-orange-700">Daily Work / Progress</p><h1 className="text-2xl font-black">Business Date Progress Tracker</h1><p className="text-sm text-slate-600">View saved operational work and open the exact shift's module.</p></div><button type="button" disabled={loading} onClick={()=>setRefresh(x=>x+1)} className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-sm"><RefreshCw size={16} className={loading?'animate-spin':''}/>Refresh</button></header>
  <section className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2"><label className="text-xs font-bold">Retail outlet<select className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D]" value={activeOutletId||''} onChange={e=>setActiveOutletId(e.target.value)}>{accessibleOutlets.map(o=><option key={o.id} value={o.id}>{o.name} · {o.roCode}</option>)}</select></label><label className="text-xs font-bold">Business date<input type="date" value={date} onChange={e=>{if(e.target.value)setDate(e.target.value);}} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#17365D]"/></label></section>
  {loading&&<p role="status" className="rounded-xl border bg-white p-5 text-sm">Loading verified saved records…</p>}
  {error&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</p>}
  {data&&<>
   <section className="rounded-xl bg-[#17365D] p-5 text-white"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2 text-sm"><CalendarDays size={18}/>{activeOutlet?.name} · {date}</div><h2 className="mt-2 text-xl font-bold">{shifts.length} recorded shift(s)</h2><p className="mt-1 text-xs text-blue-100">Counts refer to saved shift tasks, not certification of the full day.</p></div><strong className="text-3xl">{complete}/{tasks.length}</strong></div>{tasks.length>0&&<div className="mt-4 h-2 rounded-full bg-white/20 overflow-hidden"><div className="h-full bg-emerald-400" style={{width:(100*complete/tasks.length)+'%'}}/></div>}</section>
   <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[{n:complete,l:'Complete / closed',c:'text-emerald-800'},{n:pending,l:'Pending',c:'text-amber-800'},{n:review,l:'Review / unavailable',c:'text-red-800'},{n:neutral,l:'Read-only / not applicable',c:'text-slate-700'}].map(x=><div key={x.l} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-600">{x.l}</p><p className={'text-2xl font-bold '+x.c}>{x.n}</p></div>)}</div>
   <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-2" role="group" aria-label="Filter tasks">{(['ALL','PENDING','COMPLETE'] as const).map(f=><button key={f} type="button" aria-pressed={filter===f} onClick={()=>setFilter(f)} className={'rounded-lg border px-3 py-2 text-xs font-semibold '+(filter===f?'bg-[#17365D] text-white border-[#17365D]':'bg-white border-slate-300 text-[#17365D]')}>{f==='ALL'?'All tasks':f==='PENDING'?'Pending / review':'Completed / closed'}</button>)}</div>{link({tab:'dsr-reports'},undefined,'Open day DSR')}</div>
   {shifts.length===0&&<section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-bold">No recorded shifts for this business date</h2><p className="mt-2 text-sm text-slate-600">No record is not zero sales or a completed shift.</p><div className="mt-3">{link({tab:'daily-ops'},undefined,'Open shift workspace')}</div></section>}
   {shifts.map(({ws,tasks})=><section key={ws.shift.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3"><div><h2 className="text-lg font-bold">{ws.shiftTemplateName||ws.shiftTemplateCode||'Shift'}</h2><p className="text-xs text-slate-600">{ws.shift.businessDate} · Daily readings: {ws.shift.status}</p></div>{link({tab:'daily-ops',section:'daily-shift-actions'},ws,'View shift')}</header>
    {tasks.filter(show).length===0&&<p className="text-sm text-slate-600">No tasks match this filter.</p>}
    <div className="divide-y divide-slate-200">{tasks.filter(show).map(t=><div key={t.id} className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-[150px] flex-1"><h3 className="text-sm font-semibold">{t.label}</h3><p className="mt-1 text-xs text-slate-600">{t.detail}</p></div>{pill(t.status)}{link(t,ws,t.status==='PENDING'?'Open pending work':'View module')}</div>)}</div>
    {!data.dailySummary.independentReceiptWorkflow&&canOpen({tab:'independent-fuel-receipts'})&&ws.receipts.length>0&&<details open={filter==='PENDING'} className="rounded-lg bg-slate-50 p-3"><summary className="cursor-pointer text-sm font-semibold">Tanker delivery details ({ws.receipts.length})</summary><div className="mt-2 divide-y divide-slate-200">{ws.receipts.filter(r=>filter==='ALL'||(filter==='PENDING'?!['COMPLETED','CANCELLED'].includes(r.status):['COMPLETED','CANCELLED'].includes(r.status))).map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-xs"><div className="flex-1"><strong>{r.ttNumber}</strong><p>Invoice {r.invoiceNumber} · {r.status}</p></div>{link({tab:'independent-fuel-receipts'},ws,'Open receipts')}</div>)}</div></details>}
    <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">{link({tab:'financials',section:'collections'},ws,'Collections')}{link({tab:'financials',section:'handovers'},ws,'Cash handovers')}{link({tab:'financials',section:'deposits'},ws,'Bank deposits')}{canOpen({tab:'lube-ops'})&&link({tab:'lube-ops'},ws,'Lube sales')}</div><p className="text-xs text-slate-600">Additional links do not imply independent completion or applicability.</p>
   </section>)}
   {data.shiftTemplates.filter(t=>t.status==='ACTIVE'&&!data.shifts.some(w=>w.shift.shiftTemplateId===t.id)).length>0&&<section className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="flex items-center gap-2 font-semibold"><ClipboardList size={17}/>Current templates without a recorded shift</h2><p className="my-2 text-xs text-slate-600">Current configuration only; not proof these shifts were required on a historical date.</p>{data.shiftTemplates.filter(t=>t.status==='ACTIVE'&&!data.shifts.some(w=>w.shift.shiftTemplateId===t.id)).map(t=><p key={t.id} className="py-1 text-sm">{t.name} · No record</p>)}{link({tab:'daily-ops'},undefined,'View shift workspace')}</section>}
   {data.dailySummary.independentReceiptWorkflow&&<section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"><h2 className="font-semibold">Independent fuel receipt and DSR stock review</h2><div className="flex flex-wrap items-center gap-2">{pill(data.dailySummary.dailyStockReconciliation?.status==='CALCULATED'&&data.dailySummary.completion.reconciliationComplete?'COMPLETE':data.dailySummary.dailyStockReconciliation?.status==='PENDING'?'PENDING':'UNAVAILABLE')}<p className="text-xs text-slate-600">{data.dailySummary.dailyStockReconciliation?.status==='CALCULATED'?'Daily stock reconciled; historical shift approval unchanged.':data.dailySummary.dailyStockReconciliation?.status==='PENDING'?data.dailySummary.dailyStockReconciliation.reason:'Check daily DSR stock evidence separately from shift closure.'}</p></div>{link({tab:'independent-fuel-receipts'},undefined,'Open independent receipt register')}{link({tab:'dsr-reports'},undefined,'View DSR')}{!!data.dailySummary.separateStockReviewWarnings?.length&&<details><summary className="cursor-pointer text-xs font-semibold">Separate stock review warnings ({data.dailySummary.separateStockReviewWarnings.length})</summary><ul className="mt-2 list-disc pl-5 text-xs">{data.dailySummary.separateStockReviewWarnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>}</section>}
   {shiftCompletionWarnings(data.dailySummary).length>0&&<section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900"><h2 className="font-semibold">Recorded completion warnings</h2><ul className="mt-2 list-disc pl-5 text-xs space-y-1">{shiftCompletionWarnings(data.dailySummary).map((w,i)=><li key={i}>{w}</li>)}</ul></section>}
  </>}
 </div>;
}

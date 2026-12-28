import React,{useEffect,useRef,useState} from 'react';
import {useActiveOutlet} from '../context/ActiveOutletContext';
import {useAuth} from '../context/AuthContext';
import {useShiftWorkbench} from '../context/ShiftWorkbenchContext';
import {apiFetch} from '../services/api';
import {PERMISSIONS} from '../../shared/constants';
import {emptyIndependentLine,independentReceiptSchema,independentReceiptIssues,type IndependentReceiptInput,type IndependentReceiptRecord,type IndependentLine,type ReceiptTankOption,type LegacyFuelReceiptSummary,INDEPENDENT_RECEIPT_CUTOVER,historicalInvoiceBasisAllowed,originalReceiptId,type OriginalReceiptEvidence} from '../../shared/independentFuelReceipt';
import {parseMilliunits,formatMilliunits} from '../../shared/precision';
import type {DailyFuelSummary} from '../../shared/types';
const control='w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900';
const btn='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50';
const primary='rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const field=(label:string,child:React.ReactNode)=><label className="block min-w-0 space-y-1 text-xs font-semibold text-slate-700"><span>{label}</span>{child}</label>;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const defaultFrom=()=>{const oldest=new Date(Date.parse(today()+'T00:00:00Z')-92*86400000).toISOString().slice(0,10);return oldest>INDEPENDENT_RECEIPT_CUTOVER?oldest:INDEPENDENT_RECEIPT_CUTOVER;};
const blank=():IndependentReceiptInput=>({ttNumber:'',invoiceNumber:'',invoiceDate:today(),arrivalAt:'',startAt:'',endAt:'',seal:'UNKNOWN',sealNote:'',remarks:'',lines:[emptyIndependentLine()]});
type Register={outletId:string;records:IndependentReceiptRecord[];legacyReceipts?:LegacyFuelReceiptSummary[];tanks:ReceiptTankOption[]};
export const IndependentFuelReceiptPage:React.FC=()=>{
  const {activeOutletId,activeOutlet}=useActiveOutlet(),{hasPermission,userCtx}=useAuth();
  const isGlobalAdmin=Boolean(userCtx?.roles?.includes('ADMIN')&&userCtx?.isGlobalScope);
  const {remember,navigate}=useShiftWorkbench();
  const canOpenLegacy=hasPermission(PERMISSIONS.SHIFTS_READ)&&hasPermission(PERMISSIONS.TANK_STOCK_READ);
  const canWrite=hasPermission(PERMISSIONS.FUEL_RECEIPTS_WRITE),canReview=canWrite&&hasPermission(PERMISSIONS.SHIFTS_CLOSE);
  const [from,setFrom]=useState(defaultFrom),[to,setTo]=useState(today),[loaded,setLoaded]=useState<Register|null>(null),[filter,setFilter]=useState(''),[status,setStatus]=useState('ALL');
  const [draft,setDraft]=useState<IndependentReceiptInput|null>(null),[editing,setEditing]=useState<IndependentReceiptRecord|null>(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const [validationMode,setValidationMode]=useState<boolean|null>(null);
  const [focusRequest,setFocusRequest]=useState(0);
  const [originalView,setOriginalView]=useState<OriginalReceiptEvidence|null>(null);
  const formRef=useRef<HTMLElement|null>(null);
  const imported=!!(editing&&originalReceiptId(editing.id));
  const allocationTanks=imported?[...(editing?.tanks||[]),...(loaded?.tanks||[]).filter(t=>!editing?.tanks.some(x=>x.id===t.id))]:loaded?.tanks||[];
  const tankTitle=(i:number)=>{
    const tank=allocationTanks.find(t=>t.id===draft?.lines[i]?.tankId);
    return tank?'Tank '+tank.tankNumber+' · '+tank.productName:'Receiving tank '+(i+1);
  };
  type FormIssue={path:string;message:string};
  const fieldNames:Record<string,string>={ttNumber:'TT number',invoiceNumber:'Invoice number',invoiceDate:'Invoice date',arrivalAt:'Actual arrival',startAt:'Actual unloading start',endAt:'Actual unloading end',seal:'Seal condition',sealNote:'Seal remarks',remarks:'General remarks',tankId:'Receiving tank',invoiceQty:'Invoice quantity',preDip:'PRE fuel dip',preWater:'PRE water dip',preAt:'PRE actual date/time',postDip:'POST fuel dip',postWater:'POST water dip',postAt:'POST actual date/time',density:'Observed density',invoiceDensity:'Invoice density',temperature:'Temperature',receivedQty:'Verified received quantity',source:'Actual quantity evidence',missingDipReason:'Reason dips unavailable',quantityBasis:'Quantity basis',allocations:'Date-wise receipt quantities',date:'Receipt date',qty:'Litres',reason:'Correction / review reason'};
  const issueLabel=(path:string)=>{
    const parts=path.split('.');
    const label=fieldNames[parts[parts.length-1]]||'Receipt details';
    return parts[0]==='lines'&&parts.length>1?tankTitle(Number(parts[1]))+' — '+(parts.length>4?'Receipt date row '+(Number(parts[3])+1)+' — ':'')+label:label;
  };
  const validate=(review:boolean):FormIssue[]=>{
    if(!draft)return [];
    const parsed=independentReceiptSchema.safeParse(draft);
    const issues:FormIssue[]=parsed.success?independentReceiptIssues(parsed.data,review):parsed.error.issues.map(z=>{
      const path=z.path.join('.');
      const key=path.split('.').pop()||'';
      const quantity=['invoiceQty','preDip','preWater','postDip','postWater','density','invoiceDensity','receivedQty','qty'].includes(key);
      return {path,message:quantity?'Enter a non-negative quantity with up to 3 decimal places.':key==='tankId'?'Select a receiving tank.':key==='invoiceDate'||key==='arrivalAt'?'Enter a valid date'+(key==='arrivalAt'?' and time (IST).':'.'):'Required or invalid value. Check this field.'};
    });
    if(editing&&reason.trim().length<5)issues.push({path:'reason',message:'Enter the correction / review reason (at least 5 characters).'});
    return issues;
  };
  const validationIssues=validationMode===null?[]:validate(validationMode);
  const messagesFor=(path:string)=>validationIssues.filter(issue=>issue.path===path);
  const fieldId=(path:string)=>'receipt-field-'+path.replace(/\./g,'-');
  const focusField=(path:string)=>{
    const el=document.getElementById(fieldId(path));
    if(!el){formRef.current?.scrollIntoView({block:'start'});return;}
    el.scrollIntoView({behavior:'smooth',block:'center'});
    const target=el.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')||el;
    target.focus({preventScroll:true});
  };
  useEffect(()=>{
    if(focusRequest&&validationIssues.length)focusField(validationIssues[0].path);
  },[focusRequest]);
  const receiptField=(label:string,child:React.ReactElement<any>,path:string)=>{
    const problems=messagesFor(path);
    const id=fieldId(path);
    return <label id={id} className="block min-w-0 space-y-1 text-xs font-semibold text-slate-700 scroll-mt-24"><span>{label}</span>{React.cloneElement(child,{className:(child.props.className||'')+(problems.length?' !border-red-500 ring-1 ring-red-500':''),'aria-invalid':problems.length?true:undefined,'aria-describedby':problems.length?id+'-error':undefined})}{!!problems.length&&<span id={id+'-error'} className="block text-xs font-medium text-red-700">{problems.map(p=>p.message).join(' ')}</span>}</label>;
  };
  const allocatedTotal=(draft?.lines||[]).reduce((sum,l)=>{try{return sum+(parseMilliunits(l.invoiceQty)||0)}catch{return sum}},0);
  const [movement,setMovement]=useState<DailyFuelSummary|null>(null),[movementError,setMovementError]=useState(''),[movementDate,setMovementDate]=useState(today);
  const alive=useRef(true),seq=useRef(0);
  const endpoint='/api/v1/outlets/'+encodeURIComponent(activeOutletId||'')+'/independent-fuel-receipts';
  const load=async()=>{
    const n=++seq.current;setBusy(true);setError('');setLoaded(null);setMovement(null);
    try{const res=await apiFetch<Register>(endpoint+'?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to),{cache:'no-store'});
      if(!alive.current||n!==seq.current)return;
      if(!res.success||!res.data||res.data.outletId!==activeOutletId){setError(res.error?.message||'Independent register unavailable. Existing shift-linked receipt workflow is unchanged.');return;}
      setLoaded(res.data);
    }finally{if(alive.current&&n===seq.current)setBusy(false);}
  };
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;seq.current++;};},[activeOutletId,from,to]);
  const change=(p:Partial<IndependentReceiptInput>)=>setDraft(d=>d?{...d,...p}:d);
  const changeLine=(i:number,p:Partial<IndependentLine>)=>setDraft(d=>d?{...d,lines:d.lines.map((l,j)=>j===i?{...l,...p}:l)}:d);
  const open=(r?:IndependentReceiptRecord)=>{setValidationMode(null);setError('');setSuccess('');setReason('');setEditing(r||null);setDraft(r?JSON.parse(JSON.stringify(r.payload)):blank());};
  const save=async(review=false)=>{
    if(!draft||busy||!canWrite||!loaded)return;
    const parsed=independentReceiptSchema.safeParse(draft);
    const issues=validate(review);
    if(issues.length||!parsed.success){setError('');setValidationMode(review);setFocusRequest(n=>n+1);return;}
    setValidationMode(null);
    if(review&&(!editing||!canReview||!window.confirm('Confirm the selected quantity basis, available readings, and date-wise delivery evidence. Eligible measured allocations may enter daily DSR; invoice basis remains provisional. No shift records are rewritten.')))return;
    setBusy(true);setError('');setSuccess('');
    try{const res=await apiFetch<IndependentReceiptRecord>(endpoint+(editing?'/'+encodeURIComponent(editing.id):''),{method:editing?'PATCH':'POST',body:JSON.stringify({payload:parsed.data,expectedRevision:editing?.revision,reason,review,confirm:review})});
      if(!alive.current)return;
      if(!res.success||!res.data||res.data.outletId!==activeOutletId){setError(res.error?.message||'Save not confirmed.');return;}
      setDraft(null);setEditing(null);setSuccess(review?'Receipt documentation reviewed and locked. Check daily DSR for calculation status.':'Independent receipt draft saved.');
      await load();
    }finally{if(alive.current)setBusy(false);}
  };
  const adminReceiptAction=async(r:IndependentReceiptRecord,action:'REOPEN'|'ARCHIVE')=>{
    if(!isGlobalAdmin||!activeOutletId||busy||draft)return;
    const businessDate=r.payload.arrivalAt.slice(0,10),outletId=activeOutletId,actionSeq=seq.current;
    const note=window.prompt(action==='REOPEN'?'Reason to open invoice '+r.payload.invoiceNumber+' for edit:':'Reason to delete invoice '+r.payload.invoiceNumber+':');
    if(note===null)return;
    if(note.trim().length<5){setError('Enter a reason of at least 5 characters.');return;}
    if(!window.confirm((action==='REOPEN'?'Open for edit: ':'Delete: ')+r.payload.invoiceNumber+'? Linked reports will be updated or marked pending.'))return;
    setBusy(true);setError('');setSuccess('');
    try{
      const admin='/api/v1/admin/operation-corrections';
      const state=await apiFetch<{records:{id:string;kind:string;snapshot:string;archiveBlockedReason?:string;reopenBlockedReason?:string}[]}>(admin+'?'+new URLSearchParams({outletId,businessDate}),{cache:'no-store'});
      if(!alive.current||seq.current!==actionSeq)return;
      const entry=state.data?.records.find(x=>x.kind==='RECEIPT'&&x.id===r.id);
      if(!state.success||!entry){setError(state.error?.message||'Receipt changed. Refresh.');return;}
      if(JSON.parse(entry.snapshot).revision!==r.revision){setError('Receipt changed. Refresh.');return;}
      const blocker=action==='REOPEN'?entry.reopenBlockedReason:entry.archiveBlockedReason;
      if(blocker){setError(blocker);return;}
      const res=await apiFetch(admin,{method:'POST',body:JSON.stringify({outletId,businessDate,shiftId:null,kind:'RECEIPT',recordId:r.id,expectedSnapshot:entry.snapshot,reason:note.trim(),action,confirm:true})});
      if(!alive.current||seq.current!==actionSeq)return;
      if(!res.success){setError(res.error?.message||'Action not confirmed.');return;}
      const refreshed=await apiFetch<Register>(endpoint+'?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to),{cache:'no-store'});
      if(!alive.current||seq.current!==actionSeq)return;
      if(!refreshed.success||!refreshed.data||refreshed.data.outletId!==outletId){setError('Action saved. Refresh the register to verify.');return;}
      setLoaded(refreshed.data);setMovement(null);
      if(action==='REOPEN'){
        const item=refreshed.data.records.find(x=>x.id===r.id&&x.status==='DRAFT');
        if(!item){setError('Receipt open not verified. Refresh.');return;}
        open(item);setReason(note.trim());setSuccess('Receipt open for edit. Save and lock when done.');
        requestAnimationFrame(()=>formRef.current?.scrollIntoView({block:'start',behavior:'smooth'}));
      }else setSuccess('Receipt deleted. Check updated daily stock and DSR.');
    }catch{if(alive.current&&seq.current===actionSeq)setError('Outcome not confirmed. Refresh before retrying.');}
    finally{if(alive.current&&seq.current===actionSeq)setBusy(false);}
  };
  const visible=(loaded?.records||[]).filter(r=>(status==='ALL'||r.status===status)&&[r.payload.ttNumber,r.payload.invoiceNumber].some(x=>x.toLowerCase().includes(filter.toLowerCase())));
  const legacyVisible=(loaded?.legacyReceipts||[]).filter(r=>(status==='ALL'||status===r.status||(status==='DRAFT'&&['ARRIVED','VERIFIED','DECANTED'].includes(r.status)))&&[r.ttNumber,r.invoiceNumber].some(x=>x.toLowerCase().includes(filter.toLowerCase())));
  const adminLegacyAction=async(r:LegacyFuelReceiptSummary,action:'ARCHIVE'|'REOPEN')=>{
    if(!isGlobalAdmin||busy||draft||r.outletId!==activeOutletId)return;
    const note=window.prompt((action==='ARCHIVE'?'Delete':'Open for edit')+' invoice '+r.invoiceNumber+' — reason:');
    if(note===null)return;if(note.trim().length<5){setError('Enter a reason of at least 5 characters.');return;}
    if(!window.confirm((action==='ARCHIVE'?'Delete ':'Open for edit ')+r.invoiceNumber+'? Receipt and its linked dips will be corrected together.'))return;
    const n=seq.current;setBusy(true);setError('');setSuccess('');
    try{
      const correction='/api/v1/admin/operation-corrections';
      const q=new URLSearchParams({outletId:r.outletId,businessDate:r.businessDate,shiftId:r.shiftId});
      const state=await apiFetch<{records:{id:string;kind:string;snapshot:string;archiveBlockedReason?:string;reopenBlockedReason?:string}[]}>(correction+'?'+q,{cache:'no-store'});
      if(!alive.current||seq.current!==n)return;
      const entry=state.data?.records.find(x=>x.kind==='LEGACY_RECEIPT'&&x.id===r.id);
      const blocker=action==='ARCHIVE'?entry?.archiveBlockedReason:entry?.reopenBlockedReason;
      if(!state.success||!entry||blocker){setError(blocker||state.error?.message||'Receipt not available. Refresh.');return;}
      const res=await apiFetch(correction,{method:'POST',body:JSON.stringify({outletId:r.outletId,businessDate:r.businessDate,shiftId:r.shiftId,kind:'LEGACY_RECEIPT',recordId:r.id,expectedSnapshot:entry.snapshot,reason:note.trim(),action,confirm:true})});
      if(!alive.current||seq.current!==n)return;
      if(!res.success){setError(res.error?.message||'Action not confirmed.');return;}
      if(action==='REOPEN'){
        if(r.businessDate>=INDEPENDENT_RECEIPT_CUTOVER){
          const continued=await apiFetch<IndependentReceiptRecord>(endpoint+'/original/'+encodeURIComponent(r.id)+'/continue',{method:'POST',body:JSON.stringify({})});
          if(!alive.current||seq.current!==n)return;
          if(continued.success&&continued.data){open(continued.data);setReason(note.trim());setSuccess('Receipt open for edit. Verify and save.');return;}
        }
        remember({outletId:r.outletId,businessDate:r.businessDate,shiftId:r.shiftId,receiptId:r.id});navigate('fuel-receipts');return;
      }
      await load();setSuccess('Receipt deleted. Stock review updated.');
    }catch{if(alive.current&&seq.current===n)setError('Action outcome not confirmed. Refresh before retrying.');}
    finally{if(alive.current&&seq.current===n)setBusy(false);}
  };
  const openLegacy=async(r:LegacyFuelReceiptSummary)=>{
    if(r.outletId!==activeOutletId||busy||draft)return;
    const pending=['ARRIVED','VERIFIED','DECANTED'].includes(r.status);
    if(pending&&r.businessDate<INDEPENDENT_RECEIPT_CUTOVER&&canOpenLegacy){remember({outletId:r.outletId,businessDate:r.businessDate,shiftId:r.shiftId,receiptId:r.id});navigate('fuel-receipts');return;}
    const transfer=pending&&r.businessDate>=INDEPENDENT_RECEIPT_CUTOVER&&canWrite;
    if(transfer&&!window.confirm('Continue this invoice independently? Its original readings will be preserved and the old receipt editor will be locked. Official stock posting and legacy shift approval remain pending until the DSR cutover.'))return;
    setBusy(true);setError('');setOriginalView(null);
    try{
      if(transfer){
        const res=await apiFetch<IndependentReceiptRecord>(endpoint+'/original/'+encodeURIComponent(r.id)+'/continue',{method:'POST',body:JSON.stringify({})});
        if(!alive.current)return;
        if(!res.success||!res.data||res.data.outletId!==activeOutletId){setError(res.error?.message||'Could not continue independently. Original receipt is unchanged.');return;}
        const saved=res.data;
        setLoaded(old=>old?{...old,records:[saved,...old.records.filter(x=>x.id!==saved.id)],legacyReceipts:(old.legacyReceipts||[]).filter(x=>x.id!==r.id)}:old);
        if(saved.status==='DRAFT'){open(saved);setSuccess('Original data copied with audit trail. Verify imported timestamps and complete missing evidence independently.');}
        else setSuccess('Receipt is already reviewed. See its PDF below.');
      }else{
        const res=await apiFetch<OriginalReceiptEvidence>(endpoint+'/original/'+encodeURIComponent(r.id),{cache:'no-store'});
        if(!alive.current)return;
        if(!res.success||!res.data||res.data.outletId!==activeOutletId){setError(res.error?.message||'Original receipt unavailable.');return;}
        setOriginalView(res.data);
      }
    }finally{if(alive.current)setBusy(false);}
  };
  useEffect(()=>{if(draft||originalView)formRef.current?.scrollIntoView({behavior:'smooth',block:'start'});},[!!draft,!!originalView]);
  const exportPdf=async(records:IndependentReceiptRecord[])=>{
    try{const {independentReceiptPdf}=await import('../utils/independentReceiptPdf');const bytes=await independentReceiptPdf(records,activeOutlet?.name||'',activeOutlet?.roCode||'',records.length===1?'Individual receipt document':from+' to '+to+' (includes pending drafts)');
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}));const a=document.createElement('a');a.href=url;a.download=records.length===1?'Fuel-receipt-'+records[0].id+'.pdf':'Independent-fuel-register-'+from+'-'+to+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{setError('PDF could not be generated. Retry.');}
  };
  const loadMovement=async()=>{
    setMovement(null);setMovementError('');
    if(!loaded||movementDate<from||movementDate>to){setMovementError('Select a date within the loaded register range.');return;}
    const res=await apiFetch<DailyFuelSummary>('/api/v1/outlets/'+encodeURIComponent(activeOutletId||'')+'/fuel/daily-summary?businessDate='+encodeURIComponent(movementDate),{cache:'no-store'});
    if(!alive.current)return;
    if(!res.success||!res.data||res.data.outletId!==activeOutletId||res.data.businessDate!==movementDate){setMovementError(res.error?.message||'Existing DSR unavailable.');return;}
    setMovement(res.data);
  };
  const incoming=new Map<string,{name:string;qty:number}>();
  for(const r of loaded?.records||[])if(r.status==='REVIEWED')for(const l of r.payload.lines){const t=r.tanks.find(t=>t.id===l.tankId);if(!t)continue;for(const a of l.allocations)if(a.date===movementDate){const old=incoming.get(t.productId);incoming.set(t.productId,{name:t.productName,qty:(old?.qty||0)+parseMilliunits(a.qty)});}}
  return <div className="space-y-4 p-4 text-slate-900">
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-2"><h1 className="text-xl font-bold text-[#17365D]">Fuel Receipt &amp; Decantation</h1><p className="text-sm">{activeOutlet?.name} · RO {activeOutlet?.roCode} · No operational shift selection</p></section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{field('From date',<input className={control} type="date" value={from} onChange={e=>{if(!draft)setFrom(e.target.value);}} disabled={!!draft||busy}/>)}{field('To date',<input className={control} type="date" value={to} onChange={e=>{if(!draft)setTo(e.target.value);}} disabled={!!draft||busy}/>)}{field('Search TT / invoice',<input className={control} value={filter} onChange={e=>setFilter(e.target.value)}/>)}{field('Status',<select className={control} value={status} onChange={e=>setStatus(e.target.value)}><option>ALL</option><option value="DRAFT">Pending (all sources)</option><option>REVIEWED</option><option>ARRIVED</option><option>VERIFIED</option><option>DECANTED</option><option>COMPLETED</option><option>CANCELLED</option></select>)}</div><p className="text-xs text-slate-600">All pending receipts remain visible across dates. Original finalized receipts match business, arrival or invoice date; independent reviewed documents match arrival or allocated date.</p><div className="flex flex-wrap gap-2"><button className={primary} disabled={!loaded||busy||!!draft||!canWrite} onClick={()=>open()}>+ New Receipt</button><button className={btn} disabled={busy||!!draft} onClick={()=>void load()}>Refresh</button><button className={btn} disabled={!visible.length||busy} onClick={()=>void exportPdf(visible)}>Download independent documents PDF</button></div></section>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}{success&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{success}</p>}
    {originalView&&!draft&&<section ref={formRef} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><div className="flex justify-between"><h2 className="font-bold">Original receipt · {originalView.payload.invoiceNumber}</h2><button className={btn} onClick={()=>setOriginalView(null)}>Close</button></div><p className="text-sm">{originalView.payload.ttNumber} · {originalView.status} · {originalView.businessDate} · Original record (read-only)</p><p className="text-sm">Arrival {originalView.payload.arrivalAt} IST · Start {originalView.payload.startAt||'Not recorded'} · End {originalView.payload.endAt||'Not recorded'}</p>{originalView.payload.lines.map(l=>{const evidence=originalView.readings.find(r=>r.tankId===l.tankId);return <div key={l.tankId} className="rounded border p-3 text-sm space-y-1"><strong>Tank {originalView.tanks.find(t=>t.id===l.tankId)?.tankNumber} · {l.invoiceQty} L invoice</strong><p>PRE: {l.preDip||'Not recorded'} mm · Water {l.preWater||'Not recorded'} · Saved at {evidence?.preRecordedAt?new Date(evidence.preRecordedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'Not recorded'}</p><p>POST: {l.postDip||'Not recorded'} mm · Water {l.postWater||'Not recorded'} · Saved at {evidence?.postRecordedAt?new Date(evidence.postRecordedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'Not recorded'}</p><p>Density {l.density||'Not recorded'} · Invoice density {l.invoiceDensity||'Not recorded'} · Temperature {l.temperature||'Not recorded'} · Quality {evidence?.qualityStatus}</p><p>Original recorded received quantity: {evidence?.measuredReceivedQuantityMilliunits!=null?formatMilliunits(evidence.measuredReceivedQuantityMilliunits)+' L':'Not recorded'}</p></div>})}</section>}
    {draft&&<section ref={formRef} className="rounded-xl border border-slate-200 bg-white p-4 space-y-4"><h2 className="font-bold text-[#17365D]">{editing?'Edit receipt · '+editing.payload.invoiceNumber:'New independent receipt'}</h2>{imported&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Imported from original receipt. Saved dip readings and quality values are prefilled. Original timestamps are retained in audit; confirm physical times, missing values and actual received quantity from evidence. Existing tank identities and evidence are preserved. Managers may add tanks and redistribute the original product-wise invoice totals. No stock posted yet.</p>}{validationIssues.length>0&&<section role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-2"><h3 className="text-sm font-bold text-red-800">Correct {validationIssues.length} validation issue{validationIssues.length===1?'':'s'} before saving</h3><p className="text-xs text-red-800">Click any issue to jump to its field. Your entered values are retained.</p><ul className="space-y-1">{validationIssues.map((issue,j)=><li key={issue.path+'-'+j}><button type="button" onClick={()=>focusField(issue.path)} className="text-left text-sm text-red-800 underline underline-offset-2"><strong>{issueLabel(issue.path)}:</strong> {issue.message}</button></li>)}</ul></section>}<fieldset disabled={busy} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{receiptField('TT number',<input className={control} value={draft.ttNumber} onChange={e=>change({ttNumber:e.target.value})}/>,'ttNumber')}{receiptField('Invoice number',<input className={control} disabled={imported} value={draft.invoiceNumber} onChange={e=>change({invoiceNumber:e.target.value})}/>,'invoiceNumber')}{receiptField('Invoice date',<input className={control} type="date" value={draft.invoiceDate} onChange={e=>change({invoiceDate:e.target.value})}/>,'invoiceDate')}{(['arrivalAt','startAt','endAt'] as const).map((k,i)=><React.Fragment key={k}>{receiptField(['Actual arrival (IST)','Actual unloading start (IST)','Actual unloading end (IST)'][i],<input className={control} type="datetime-local" value={draft[k]} onChange={e=>change({[k]:e.target.value})}/>,k)}</React.Fragment>)}{receiptField('Seal condition',<select className={control} value={draft.seal} onChange={e=>change({seal:e.target.value as IndependentReceiptInput['seal']})}><option>UNKNOWN</option><option>INTACT</option><option>EXCEPTION</option></select>,'seal')}{receiptField('Seal remarks',<input className={control} value={draft.sealNote} onChange={e=>change({sealNote:e.target.value})}/>,'sealNote')}</div>
      <div className="rounded-lg bg-slate-50 p-3 text-sm"><strong>Invoice allocated: {formatMilliunits(allocatedTotal)} L</strong> · {draft.lines.length} receiving tank(s){imported?' · Preserve original product totals':''}</div>
      {draft.lines.map((l,i)=><section className="rounded-lg border border-slate-200 p-3 space-y-3" key={i}><div className="flex justify-between"><h3 className="font-semibold">Receiving tank {i+1} · {tankTitle(i)}</h3>{draft.lines.length>1&&(!imported||!editing?.tanks.some(t=>t.id===l.tankId))&&<button className={btn} onClick={()=>change({lines:draft.lines.filter((_,j)=>j!==i)})}>Remove</button>}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{receiptField('Receiving tank',<select className={control} disabled={imported&&!!editing?.tanks.some(t=>t.id===l.tankId)} value={l.tankId} onChange={e=>{if(l.tankId&&l.tankId!==e.target.value&&!window.confirm('Changing tank clears this row’s saved draft details. Continue?'))return;changeLine(i,{...emptyIndependentLine(),tankId:e.target.value,quantityBasis:l.quantityBasis,missingDipReason:l.tankId?'':l.missingDipReason});}}><option value="">Select tank</option>{allocationTanks.filter(t=>!draft.lines.some((other,j)=>j!==i&&other.tankId===t.id)).map(t=><option key={t.id} value={t.id}>Tank {t.tankNumber} · {t.productName}</option>)}</select>,'lines.'+i+'.tankId')}
      {receiptField('Quantity basis',<select className={control} value={l.quantityBasis||'MEASURED'} onChange={e=>changeLine(i,{quantityBasis:e.target.value as 'MEASURED'|'INVOICE'})}><option value="MEASURED">Measured / verified</option><option value="INVOICE" disabled={!historicalInvoiceBasisAllowed(draft.arrivalAt)&&l.quantityBasis!=='INVOICE'}>Historical invoice basis (dip unavailable)</option></select>,'lines.'+i+'.quantityBasis')}{l.quantityBasis==='INVOICE'&&receiptField('Reason dips unavailable',<input className={control} value={l.missingDipReason||''} onChange={e=>changeLine(i,{missingDipReason:e.target.value})}/>,'lines.'+i+'.missingDipReason')}
      <p className="text-xs text-slate-600 sm:col-span-2 lg:col-span-3">{l.quantityBasis==='INVOICE'?'PRE/POST dips and water readings may be left blank if unavailable. Enter delivery evidence and allocate invoice litres by actual receipt date. Do not enter verified received litres.':'For historical deliveries from 1–15 December 2026, enter the actual arrival date to enable invoice basis.'}</p>
      {([['invoiceQty','Invoice quantity (L)'],['preDip','PRE fuel dip (mm)'],['preWater','PRE water dip (mm)'],['preAt','PRE actual date/time (IST)'],['postDip','POST fuel dip (mm)'],['postWater','POST water dip (mm)'],['postAt','POST actual date/time (IST)'],['density','Observed density (kg/m³)'],['invoiceDensity','Invoice density (kg/m³)'],['temperature','Temperature (°C)'],['receivedQty','Verified received quantity (L)'],['source','Actual quantity evidence / register reference']] as const).map(([k,label])=><React.Fragment key={k}>{receiptField(l.quantityBasis==='INVOICE'&&['preDip','preWater','preAt','postDip','postWater','postAt','density','invoiceDensity','temperature'].includes(k)?label+' (optional)':label,<input className={control} type={k==='preAt'||k==='postAt'?'datetime-local':'text'} inputMode={k==='source'||k.endsWith('At')?undefined:'decimal'} disabled={(imported&&!canReview&&k==='invoiceQty')||(k==='receivedQty'&&l.quantityBasis==='INVOICE'&&!l.receivedQty)} value={l[k]} onChange={e=>changeLine(i,{[k]:e.target.value})}/>,'lines.'+i+'.'+k)}</React.Fragment>)}</div>
      <div id={fieldId('lines.'+i+'.allocations')} tabIndex={-1} className={'space-y-2 rounded-lg '+(messagesFor('lines.'+i+'.allocations').length?'border border-red-500 bg-red-50 p-2':'')}><h4 className="text-sm font-semibold">Actual date-wise receipt quantities</h4>{messagesFor('lines.'+i+'.allocations').map((p,j)=><p key={j} className="text-xs font-semibold text-red-700">{p.message}</p>)}<p className="text-xs text-slate-600">Use documented delivery dates, not a time-based split. Invoice basis: sum must equal invoice litres; measured basis: sum must equal verified received litres.</p>{l.allocations.map((a,j)=><div key={j} className="grid grid-cols-[1fr_1fr_auto] gap-2">{receiptField('Receipt date',<input className={control} type="date" value={a.date} onChange={e=>changeLine(i,{allocations:l.allocations.map((x,k)=>k===j?{...x,date:e.target.value}:x)})}/>,'lines.'+i+'.allocations.'+j+'.date')}{receiptField('Litres',<input className={control} value={a.qty} inputMode="decimal" onChange={e=>changeLine(i,{allocations:l.allocations.map((x,k)=>k===j?{...x,qty:e.target.value}:x)})}/>,'lines.'+i+'.allocations.'+j+'.qty')}<button className={btn} onClick={()=>changeLine(i,{allocations:l.allocations.filter((_,k)=>k!==j)})}>Remove</button></div>)}<button className={btn} disabled={l.allocations.length>=31} onClick={()=>changeLine(i,{allocations:[...l.allocations,{date:draft.startAt.slice(0,10),qty:''}]})}>+ Add receipt date</button></div></section>)}
      <button className={btn} disabled={(imported&&!canReview)||draft.lines.length>=16} onClick={()=>change({lines:[...draft.lines,emptyIndependentLine()]})}>+ Add receiving tank</button>{receiptField('General remarks',<textarea className={control} value={draft.remarks} onChange={e=>change({remarks:e.target.value})}/>,'remarks')}{editing&&receiptField('Correction / review reason',<textarea className={control} value={reason} onChange={e=>setReason(e.target.value)}/>,'reason')}
      </fieldset><div className="flex flex-wrap gap-2"><button className={primary} disabled={busy} onClick={()=>void save()}>Save Draft</button>{editing&&canReview&&<button className={btn} disabled={busy} onClick={()=>void save(true)}>Save &amp; lock receipt</button>}<button className={btn} disabled={busy} onClick={()=>{if(window.confirm('Discard unsaved changes?')){setDraft(null);setEditing(null);}}}>Cancel</button></div></section>}
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><h2 className="font-bold text-[#17365D]">Saved receipts — all sources</h2><p className="text-xs">{busy?'Loading…':loaded?(visible.length+legacyVisible.length)+' matching receipts · '+visible.length+' independent · '+legacyVisible.length+' original':'Register unavailable'}</p>{visible.map(r=><article key={r.id} className="rounded-lg border border-slate-200 p-3 space-y-2"><div className="flex flex-wrap justify-between gap-2"><strong>{r.payload.ttNumber} · Invoice {r.payload.invoiceNumber}</strong><span className="text-sm font-semibold">{r.status==='REVIEWED'?(r.payload.lines.some(l=>l.quantityBasis==='INVOICE')?'Reviewed · Invoice basis · Not posted':'Reviewed · See DSR'):'Pending draft'}</span></div><p className="text-xs">Arrival {r.payload.arrivalAt} IST · {r.payload.lines.length} tanks · Revision {r.revision}</p><p className="text-sm">{r.payload.lines.map(l=>'Tank '+(r.tanks.find(t=>t.id===l.tankId)?.tankNumber||l.tankId)+' · '+l.invoiceQty+' L').join(' | ')}</p><div className="flex gap-2">{r.status==='DRAFT'&&canWrite&&<button className={btn} disabled={busy||!!draft} onClick={()=>open(r)}>Edit / Continue Receipt</button>}{isGlobalAdmin&&r.status==='REVIEWED'&&<button className={btn} disabled={busy||!!draft} onClick={()=>void adminReceiptAction(r,'REOPEN')}>Open for edit</button>}{isGlobalAdmin&&<button className={btn+' text-red-700'} disabled={busy||!!draft} onClick={()=>void adminReceiptAction(r,'ARCHIVE')}>Delete</button>}<button className={btn} onClick={()=>void exportPdf([r])}>Download PDF</button></div></article>)}
      {loaded&&!Array.isArray(loaded.legacyReceipts)&&<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Original receipt list is temporarily unavailable; backend update may still be deploying. Do not recreate existing invoices.</p>}
      {legacyVisible.map(r=><article key={'legacy-'+r.id} className="rounded-lg border border-slate-200 p-3 space-y-2"><div className="flex flex-wrap justify-between gap-2"><strong>{r.ttNumber} · Invoice {r.invoiceNumber}</strong><span className="text-sm font-semibold">{r.status} · Original</span></div><p className="text-xs">Receiving business date {r.businessDate} · Invoice {r.invoiceDate} · Arrival {new Date(r.arrivalAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p><p className="text-sm">{r.tankCount} tank(s) · Invoice {formatMilliunits(r.invoiceQuantityMilliunits)} L{r.measuredReceivedQuantityMilliunits!==null?' · Recorded net dip quantity '+formatMilliunits(r.measuredReceivedQuantityMilliunits)+' L':''}</p><p className="text-xs text-slate-600">Original record. No additional stock posting has been created.</p><button className={btn} disabled={busy||!!draft} onClick={()=>void openLegacy(r)}>{r.status==='COMPLETED'||r.status==='CANCELLED'||!canWrite?'View Original Receipt':r.businessDate>=INDEPENDENT_RECEIPT_CUTOVER?'Continue Receipt Independently':'Continue Original Receipt'}</button>{isGlobalAdmin&&<div className="flex gap-2"><button className={btn} disabled={busy||!!draft} onClick={()=>void adminLegacyAction(r,'REOPEN')}>Open for edit</button><button className={btn+' text-red-700'} disabled={busy||!!draft} onClick={()=>void adminLegacyAction(r,'ARCHIVE')}>Delete</button></div>}</article>)}
      </section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><h2 className="font-bold text-[#17365D]">Daily fuel movement preview</h2><p className="text-sm text-slate-600">Reviewed receipt evidence is shown here. Eligible measured allocations may already be included in daily DSR after reconciliation; do not add twice. Invoice-only or incomplete dates remain provisional.</p>{field('Actual receipt date',<input className={control} type="date" value={movementDate} onChange={e=>{setMovementDate(e.target.value);setMovement(null);}}/>)}{loaded&&movementDate>=from&&movementDate<=to?<div>{[...incoming.values()].map((v,i)=><p key={i}>{v.name}: <strong>{formatMilliunits(v.qty)} L</strong> reviewed independent incoming (may include invoice basis)</p>)}{!incoming.size&&<p className="text-sm">No reviewed independent incoming records for this date.</p>}</div>:<p className="text-sm">Load a range containing this date to view incoming documents.</p>}{hasPermission(PERMISSIONS.REPORTS_READ)&&hasPermission(PERMISSIONS.SHIFTS_READ)&&<button className={btn} disabled={!loaded||busy} onClick={()=>void loadMovement()}>Retrieve existing DSR outgoing sales</button>}{movementError&&<p role="alert">{movementError}</p>}{movement&&movement.businessDate===movementDate&&<div className="space-y-1 text-sm"><p className="font-semibold">Existing DSR · {movement.businessDate} · {movement.dayEntryStatus}</p>{movement.byProduct.filter(v=>v.unit==='LITRE').map(v=><p key={v.productId}>{v.productName}: DSR incoming {v.status==='NO_ENTRY'?'Not recorded':formatMilliunits(v.receiptsMilliunits)+' L'} · outgoing {v.nozzleReadings.length?formatMilliunits(v.netSalesMilliunits)+' L (recorded subtotal)':'Not recorded'}</p>)}<p className="text-xs text-slate-600">Daily DSR calculation status: {movement.dailyStockReconciliation?.status==='CALCULATED'?'Reviewed measured receipts included in DSR.':movement.dailyStockReconciliation?.status==='PENDING'?movement.dailyStockReconciliation.reason:'Not calculated from independent receipts.'}</p></div>}</section>
  </div>;
};

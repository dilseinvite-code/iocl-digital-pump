import React,{useEffect,useMemo,useRef,useState} from 'react';
import { Fuel, UserRound, Map as MapIcon, Clock, RefreshCw, ArrowLeft, ArrowRight, Phone, ShieldCheck, AlertTriangle, Plus, X, CheckCircle2, GripVertical, Maximize, Minimize, LayoutGrid, MapPin, Users, ArrowRightCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch, getAuthToken } from '../../services/api';
import { getApiBaseUrl } from '../../services/apiBase';
import { PERMISSIONS } from '../../../shared/constants';
import type { Dispenser, Nozzle, Tank, ShiftTemplate, OutletProduct } from '../../../shared/types';
import { assignmentCounts, orderedDispensers, forecourtContactSchema, forecourtBuildSchema } from '../../../shared/forecourt';
import type { ForecourtLayout, ForecourtDuty, ForecourtStaffProfile, ForecourtOperations, ForecourtAssignment } from '../../../shared/forecourt';
import { nozzleDisplayStatus, missingStockLabel, stockFillPercentage } from './forecourtPresentation';
import { ForecourtCanvas } from './ForecourtCanvas';
import { bulkDutySchema, infrastructureReview, BULK_DUTY_LIMIT, type BulkDutyResult } from '../../../shared/forecourtCanvas';
import './forecourt.css';

type BaseProps={outletId:string;tanks:Tank[];dispensers:Dispenser[];nozzles:Nozzle[];shiftTemplates:ShiftTemplate[];outletProducts:OutletProduct[];onReload:()=>Promise<void>;};
const endpoint=(outletId:string,path:string)=>`/api/v1/outlets/${encodeURIComponent(outletId)}/forecourt/${path}`;
const safeGet=<T,>(url:string)=>apiFetch<T>(url,{cache:'no-store'});
const fmt=(v:number)=> (v/1000).toLocaleString('en-IN',{minimumFractionDigits:3,maximumFractionDigits:3});
const time=(v?:string|null)=>v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'Not recorded';
const istToday=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
function initialDuty(shifts:ShiftTemplate[]){
  const now=new Date(Date.now()+19800000), hm=now.toISOString().slice(11,16), today=now.toISOString().slice(0,10);
  const active=shifts.filter(s=>s.status==='ACTIVE');
  const shift=active.find(s=>s.startTime<s.endTime?hm>=s.startTime&&hm<s.endTime:hm>=s.startTime||hm<s.endTime)||active[0]||shifts[0];
  const previous=shift&&shift.endTime<shift.startTime&&hm<shift.endTime;
  return {date:previous?new Date(now.getTime()-86400000).toISOString().slice(0,10):today,shiftId:shift?.id||''};
}
const grade=(code?:string)=>code?.toUpperCase().replace(/[\s-]/g,'')||'';
const fuelClass=(code?:string)=>grade(code)==='HSD'?'fc-diesel':grade(code)==='XP95'?'fc-premium':grade(code)==='XP100'?'fc-super':'fc-petrol';
const nozzleLabel=(n:Nozzle)=>`DU ${n.dispenserNumber??''} / N${n.nozzleNumber}`;
const errorText=(r:any,fallback:string)=>r.error?.message||fallback;

function PumpIcon({number}:{number:number}){
  return <svg className="fc-pump-art" viewBox="0 0 132 77" aria-hidden="true">
    <path d="M33 18 H20 Q10 18 10 32 V60 Q10 67 20 67 H25 V40 M99 18 H112 Q122 18 122 32 V60 Q122 67 112 67 H107 V40" fill="none" stroke="#64748b" strokeWidth="3" strokeLinecap="round"/>
    <rect x="32" y="4" width="68" height="67" rx="6" fill="#e8eef7" stroke="#8ba1b9"/>
    <rect x="38" y="10" width="56" height="28" rx="3" fill="#18365d"/><rect x="44" y="16" width="44" height="8" rx="2" fill="#d1fae5"/>
    <rect x="44" y="28" width="19" height="4" rx="1" fill="#9daec3"/><rect x="69" y="28" width="19" height="4" rx="1" fill="#9daec3"/>
    <rect x="38" y="42" width="56" height="22" rx="3" fill="#f47721"/>
    <text x="66" y="57" textAnchor="middle" fontWeight="800" fontSize="12" fill="white">DU {number}</text>
    <path d="M25 38v10m82-10v10" stroke="#475569" strokeWidth="6" strokeLinecap="round"/><rect x="28" y="70" width="76" height="4" rx="1" fill="#a5b5c8"/>
  </svg>;
}

function StaffPhoto({id,name}:{id:string|null;name:string}){
  const [url,setUrl]=useState<string|null>(null);
  useEffect(()=>{
    let stopped=false, local:string|null=null;setUrl(null);
    if(!id)return;
    const ctrl=new AbortController();
    const token=getAuthToken(),base=getApiBaseUrl();
    fetch(`${base}/api/v1/documents/${encodeURIComponent(id)}/download`,{credentials:'include',cache:'no-store',signal:ctrl.signal,
      headers:token?{Authorization:`Bearer ${token}`}:{}}).then(async r=>{
        if(!r.ok||!/^image\/(jpeg|png|webp|gif)(;|$)/i.test(r.headers.get('content-type')||''))return;
        const blob=await r.blob();if(stopped||blob.size>5*1024*1024)return;
        local=URL.createObjectURL(blob);setUrl(local);
    }).catch(()=>{});
    return ()=>{stopped=true;ctrl.abort();if(local)URL.revokeObjectURL(local);};
  },[id]);
  return <div className="fc-avatar">{url?<img src={url} alt={name}/>:<UserRound aria-hidden="true" size={25}/>}</div>;
}
function ProfileDetails({outletId,staffId,query,onSaved}:{outletId:string;staffId:string;query:string;onSaved?:()=>void}){
  const {hasPermission}=useAuth();
  const [profile,setProfile]=useState<ForecourtStaffProfile|null>(null);
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false);
  const [mobile,setMobile]=useState(''),[relationship,setRelationship]=useState('');
  useEffect(()=>{
    let live=true;setProfile(null);setError('');setLoading(true);setEditing(false);
    safeGet<ForecourtStaffProfile>(endpoint(outletId,'staff/'+encodeURIComponent(staffId))+'?'+query).then(r=>{
      if(!live)return;
      if(r.success&&r.data){setProfile(r.data);setMobile(r.data.mobile||'');setRelationship(r.data.emergencyRelationship||'');}
      else setError(errorText(r,'Personnel profile unavailable.'));
    }).catch(()=>{if(live)setError('Personnel profile unavailable.');}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[outletId,staffId,query]);
  const save=async()=>{
    const validated=forecourtContactSchema.safeParse({mobile:mobile.trim()||null,emergencyRelationship:relationship.trim()||null});
    if(!validated.success){setError(validated.error.issues[0].message);return;}
    setBusy(true);setError('');
    try{
      const r=await apiFetch<{mobile:string|null;emergencyRelationship:string|null}>(endpoint(outletId,'staff/'+encodeURIComponent(staffId)+'/contact'),{method:'PUT',body:JSON.stringify(validated.data)});
      if(!r.success||!r.data){setError(errorText(r,'Contact not saved.'));return;}
      setProfile(prev=>prev?{...prev,...r.data}:prev);setEditing(false);onSaved?.();
    }catch{setError('Contact save could not be confirmed. Reopen the profile to verify.');}finally{setBusy(false);}
  };
  if(loading)return <p className="fc-muted" role="status">Loading permitted personnel details…</p>;
  if(!profile)return <p className="fc-muted" role="status">{error||'No personnel details available.'}</p>;
  return <div className="fc-profile">
    <div className="fc-row"><StaffPhoto id={profile.photoDocumentId} name={profile.fullName}/><div><strong>{profile.fullName}</strong><div className="fc-muted">{profile.employeeCode} · {profile.designation||'Designation not recorded'}</div><span className="fc-tag">{profile.employmentStatus}</span></div></div>
    <dl className="fc-facts"><dt>Joining date</dt><dd>{profile.joiningDate}</dd><dt>Contact number</dt><dd>{profile.mobile||'Not recorded'}</dd><dt>Emergency contact</dt><dd>{profile.emergencyContactName||'Not recorded'}</dd><dt>Emergency phone</dt><dd>{profile.emergencyContactPhone||'Not recorded'}</dd><dt>Relationship</dt><dd>{profile.emergencyRelationship||'Not recorded'}</dd></dl>
    {hasPermission(PERMISSIONS.HR_STAFF_WRITE)&&profile.contactEditingAvailable&&(!editing?<button type="button" className="fc-btn" onClick={()=>setEditing(true)}><Phone size={14}/> Update contact details</button>:<div className="fc-fields">
      <label>Personal mobile<input type="tel" maxLength={25} value={mobile} onChange={e=>setMobile(e.target.value)} disabled={busy}/></label>
      <label>Emergency contact relationship<input value={relationship} maxLength={80} onChange={e=>setRelationship(e.target.value)} disabled={busy}/></label>
      <div className="fc-row"><button className="fc-btn fc-primary" disabled={busy} onClick={save}>Save contact</button><button className="fc-btn" disabled={busy} onClick={()=>{setEditing(false);setMobile(profile.mobile||'');setRelationship(profile.emergencyRelationship||'');setError('');}}>Cancel</button></div>
    </div>)}
    {error&&<p role="alert" className="fc-error">{error}</p>}
    <small className="fc-muted">Restricted personnel information. Do not share outside authorized outlet operations.</small>
  </div>;
}
export function ForecourtView({outletId,tanks,dispensers,nozzles,shiftTemplates}:BaseProps){
  const {hasPermission,userCtx}=useAuth();
  const canDuty=hasPermission(PERMISSIONS.HR_ATTENDANCE_READ);
  const canAssign=canDuty&&hasPermission(PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE);
  const canProfile=canDuty&&(hasPermission(PERMISSIONS.HR_READ)||canAssign);
  const canOps=hasPermission(PERMISSIONS.SHIFTS_READ);
  const canLayout=hasPermission(PERMISSIONS.DISPENSERS_WRITE);
  const [selection,setSelection]=useState(()=>initialDuty(shiftTemplates));
  const [selectedId,setSelectedId]=useState('');
  const [layout,setLayout]=useState<ForecourtLayout & {editable:boolean}>({order:[],columns:2,version:0,editable:false});
  const [layoutEditing,setLayoutEditing]=useState(false),[order,setOrder]=useState<string[]>([]),[columns,setColumns]=useState(2);
  const [layoutError,setLayoutError]=useState(''),[layoutBusy,setLayoutBusy]=useState(false);
  const [filter,setFilter]=useState('all');
  const [reload,setReload]=useState(0);
  const [dutyResult,setDutyResult]=useState<{key:string;data:ForecourtDuty|null;error:string}>({key:'',data:null,error:''});
  const [opResult,setOpResult]=useState<{key:string;data:ForecourtOperations|null;error:string}>({key:'',data:null,error:''});
  const [rosterId,setRosterId]=useState(''),[assignmentBusy,setAssignmentBusy]=useState(false),[assignmentError,setAssignmentError]=useState('');
  const drag=useRef<string|null>(null);
  const inspectorRef=useRef<HTMLElement|null>(null);
  const shellRef=useRef<HTMLElement|null>(null);
  const [viewMode,setViewMode]=useState<'grid'|'canvas'>('grid'),[canvasEditing,setCanvasEditing]=useState(false);
  const [bulkMode,setBulkMode]=useState(false),[bulkIds,setBulkIds]=useState<string[]>([]),[bulkRosterId,setBulkRosterId]=useState(''),[bulkConfirmed,setBulkConfirmed]=useState(false);
  const [bulkRequestId,setBulkRequestId]=useState(()=>crypto.randomUUID()),[bulkNotice,setBulkNotice]=useState(''),[bulkError,setBulkError]=useState('');
  const [compact,setCompact]=useState(false),[fullscreen,setFullscreen]=useState(false),[fullscreenError,setFullscreenError]=useState('');
  useEffect(()=>{
    const update=()=>setFullscreen(!!shellRef.current&&document.fullscreenElement===shellRef.current);
    document.addEventListener('fullscreenchange',update);
    return()=>document.removeEventListener('fullscreenchange',update);
  },[]);
  const toggleFullscreen=async()=>{
    setFullscreenError('');
    try{
      if(shellRef.current&&document.fullscreenElement===shellRef.current)await document.exitFullscreen();
      else if(shellRef.current?.requestFullscreen){await shellRef.current.requestFullscreen();if(!layoutEditing)setCompact(true);}
      else {setCompact(true);setFullscreenError('Fullscreen is not supported here. Compact view is enabled instead.');}
    }catch{setCompact(true);setFullscreenError('Fullscreen could not be opened. Compact view is enabled instead.');}
  };
  useEffect(()=>{if(!selection.shiftId&&shiftTemplates.length)setSelection(initialDuty(shiftTemplates));},[shiftTemplates,selection.shiftId]);
  const query=new URLSearchParams({date:selection.date,shiftTemplateId:selection.shiftId}).toString();
  const key=outletId+'|'+query+'|'+reload+'|'+(userCtx?.user.id||'')+'|'+canDuty+'|'+canOps;
  const duty=dutyResult.key===key?dutyResult.data:null, ops=opResult.key===key?opResult.data:null;
  useEffect(()=>{
    let current=true;
    safeGet<ForecourtLayout&{editable:boolean}>(endpoint(outletId,'layout')).then(r=>{
      if(!current)return;if(r.success&&r.data)setLayout(r.data);else setLayoutError(errorText(r,'Saved layout unavailable; automatic order shown.'));
    }).catch(()=>{if(current)setLayoutError('Saved layout unavailable; automatic order shown.');});
    return()=>{current=false;};
  },[outletId,reload]);
  useEffect(()=>{
    let live=true;setRosterId('');
    if(!selection.date||!selection.shiftId)return;
    if(canDuty)safeGet<ForecourtDuty>(endpoint(outletId,'duty')+'?'+query).then(r=>{if(live)setDutyResult({key,data:r.success?r.data:null,error:r.success?'':errorText(r,'Assignments unavailable.')});}).catch(()=>{if(live)setDutyResult({key,data:null,error:'Assignments unavailable.'});});
    if(canOps)safeGet<ForecourtOperations>(endpoint(outletId,'operations')+'?'+query).then(r=>{if(live)setOpResult({key,data:r.success?r.data:null,error:r.success?'':errorText(r,'Recorded readings unavailable.')});}).catch(()=>{if(live)setOpResult({key,data:null,error:'Recorded readings unavailable.'});});
    return()=>{live=false;};
  },[key,canDuty,canOps,selection.date,selection.shiftId]);
  const ordered=orderedDispensers(dispensers,layoutEditing?order:layout.order);
  const visibleDus=ordered.filter(d=>filter==='all'||nozzles.some(n=>n.dispenserId===d.id&&n.productId===filter));
  const selected=nozzles.find(n=>n.id===selectedId);
  const connectedTank=tanks.find(t=>t.id===selected?.tankId);
  const assignmentList=duty?.assignments||[];
  const counts=assignmentCounts(assignmentList);
  const staffFor=(id:string)=>assignmentList.filter(a=>a.nozzleId===id);
  const selectedAssignments=selected?staffFor(selected.id):[];
  const selectedAssignment=selectedAssignments.length===1?selectedAssignments[0]:null;
  const reading=ops?.readings?.find(r=>r.nozzleId===selected?.id);
  const unavailable=ops?.unavailable?.find(n=>n.nozzleId===selected?.id);
  const historical=selection.date<istToday();
  const selectedShift=shiftTemplates.find(s=>s.id===selection.shiftId);
  const selectedDispenser=dispensers.find(d=>d.id===selected?.dispenserId);
  const selectedStatus=nozzleDisplayStatus(selected,selectedDispenser,connectedTank,selectedAssignments,duty,ops,canDuty);
  const assignable=selectedStatus.mappingValid&&selectedStatus.equipment.tone==='good';
  const stockMissing=missingStockLabel(ops,canOps,opResult.key===key&&!!opResult.error,!selection.date||!selection.shiftId);
  const assignmentWritable=canAssign&&!layoutEditing&&!canvasEditing&&!!duty&&!assignmentBusy&&(!canOps||!!ops)&&selectedShift?.status==='ACTIVE'&&(!historical||ops?.shiftStatus==='OPEN')&&(!ops?.shiftStatus||ops.shiftStatus==='OPEN');
  const resetBulk=()=>{setBulkIds([]);setBulkRosterId('');setBulkConfirmed(false);setBulkRequestId(crypto.randomUUID());setBulkError('');};
  const leaveBulk=()=>{setBulkMode(false);resetBulk();};
  const canPick=(id:string)=>{
    if(!assignmentWritable||canvasEditing||!duty?.roster.length)return false;
    const n=nozzles.find(n=>n.id===id),d=dispensers.find(d=>d.id===n?.dispenserId),t=tanks.find(t=>t.id===n?.tankId);
    const a=staffFor(id),state=nozzleDisplayStatus(n,d,t,a,duty,ops,canDuty);
    return !!n&&!!d&&n.nozzleNumber>=1&&n.nozzleNumber<=(d.nozzleCapacity||0)&&state.mappingValid&&state.equipment.tone==='good'&&!a.length;
  };
  const pickNozzle=(id:string)=>{
    if(bulkMode){
      if(!bulkIds.includes(id)&&(!canPick(id)||bulkIds.length>=BULK_DUTY_LIMIT))return;
      setBulkIds(prev=>prev.includes(id)?prev.filter(v=>v!==id):[...prev,id]);setBulkConfirmed(false);setBulkRequestId(crypto.randomUUID());setBulkError('');setBulkNotice('');return;
    }
    setAssignmentError('');setRosterId('');setSelectedId(id);
    if(window.matchMedia('(max-width:1100px)').matches)requestAnimationFrame(()=>inspectorRef.current?.scrollIntoView({block:'start',behavior:'smooth'}));
  };
  const bulkValid=bulkIds.length>0&&bulkIds.every(canPick)&&!!duty?.roster.some(r=>r.id===bulkRosterId);
  const saveBulk=async()=>{
    if(!bulkMode||!bulkValid||!bulkConfirmed||assignmentBusy)return;
    const payload=bulkDutySchema.safeParse({requestId:bulkRequestId,date:selection.date,shiftTemplateId:selection.shiftId,rosterAssignmentId:bulkRosterId,nozzleIds:bulkIds,confirmed:true});
    if(!payload.success)return;
    setAssignmentBusy(true);setBulkError('');setBulkNotice('');
    try{
      const res=await apiFetch<BulkDutyResult>(endpoint(outletId,'bulk-duty'),{method:'POST',body:JSON.stringify(payload.data)});
      if(!res.success||!res.data){setBulkError(errorText(res,'Bulk assignment not confirmed. Refresh and verify before retrying.'));return;}
      setBulkNotice(`${res.data.assignmentIds.length} nozzle assignment(s) saved${res.data.replayed?' (previous request confirmed)':''}. One roster member; no existing duties replaced.`);leaveBulk();setReload(x=>x+1);
    }catch{setBulkError('Save outcome uncertain. Refresh and verify saved duties; if not saved, retry the same selection without changing the request.');}
    finally{setAssignmentBusy(false);}
  };
  const beginLayout=()=>{setCompact(false);setFilter('all');setOrder(orderedDispensers(dispensers,layout.order).map(d=>d.id));setColumns(layout.columns);setLayoutEditing(true);setLayoutError('');};
  const move=(id:string,direction:number)=>setOrder(prev=>{const next=[...prev],i=next.indexOf(id),j=i+direction;if(i>=0&&j>=0&&j<next.length)[next[i],next[j]]=[next[j],next[i]];return next;});
  const saveLayout=async()=>{
    setLayoutBusy(true);setLayoutError('');
    try{const r=await apiFetch<ForecourtLayout&{editable:boolean}>(endpoint(outletId,'layout'),{method:'PUT',body:JSON.stringify({order,columns,version:layout.version})});
      if(r.success&&r.data){setLayout(r.data);setLayoutEditing(false);}else setLayoutError(errorText(r,'Layout save not confirmed.'));
    }catch{setLayoutError('Layout save not confirmed. Reload before retrying.');}finally{setLayoutBusy(false);}
  };
  const assign=async()=>{
    if(!selected||!rosterId||!assignmentWritable||!assignable||selectedAssignments.length||!duty?.roster.some(r=>r.id===rosterId))return;
    setAssignmentBusy(true);setAssignmentError('');
    try{const r=await apiFetch(`/api/v1/outlets/${outletId}/hr/nozzle-assignments`,{method:'POST',body:JSON.stringify({rosterAssignmentId:rosterId,nozzleId:selected.id})});
      if(!r.success)setAssignmentError(errorText(r,'Could not confirm assignment.'));
      setReload(x=>x+1);
    }catch{setAssignmentError('Assignment outcome uncertain. Refresh and verify.');setReload(x=>x+1);}finally{setAssignmentBusy(false);}
  };
  const cancel=async(a:ForecourtAssignment)=>{
    if(!assignmentWritable||!window.confirm(`Cancel ${a.staffName}'s assignment for this nozzle and selected shift? Other nozzle assignments are unaffected.`))return;
    setAssignmentBusy(true);setAssignmentError('');
    try{const r=await apiFetch(`/api/v1/outlets/${outletId}/hr/nozzle-assignments/${a.id}/cancel`,{method:'PATCH'});
      if(!r.success)setAssignmentError(errorText(r,'Cancellation was not confirmed.'));
      setReload(x=>x+1);
    }catch{setAssignmentError('Cancellation outcome uncertain. Refresh and verify.');setReload(x=>x+1);}finally{setAssignmentBusy(false);}
  };
  return <section ref={shellRef} className={'fc-shell'+(compact?' fc-compact':'')} aria-label="Digital forecourt visual layout">
    <div className="fc-hero"><div><div className="fc-eyebrow"><MapIcon size={16}/> DIGITAL FORECOURT</div><h2>Interactive pump layout</h2><p>Current infrastructure · select a business date and shift to inspect recorded duty and readings.</p></div><div className="fc-view-actions"><button type="button" className="fc-btn" aria-pressed={viewMode==='canvas'} disabled={layoutEditing||canvasEditing||assignmentBusy} onClick={()=>setViewMode(v=>v==='grid'?'canvas':'grid')}>{viewMode==='grid'?<MapPin size={16}/>:<LayoutGrid size={16}/>} {viewMode==='grid'?'Canvas view':'Grid view'}</button>{viewMode==='grid'&&<button className="fc-btn" aria-pressed={compact} disabled={layoutEditing||assignmentBusy} onClick={()=>setCompact(v=>!v)}><LayoutGrid size={16}/> {compact?'Standard view':'Compact view'}</button>}<button className="fc-btn" disabled={(layoutEditing||canvasEditing)&&!fullscreen} onClick={toggleFullscreen}>{fullscreen?<Minimize size={16}/>:<Maximize size={16}/>} {fullscreen?'Exit fullscreen':'Fullscreen'}</button><button className="fc-btn" onClick={()=>setReload(x=>x+1)} disabled={assignmentBusy||layoutBusy||canvasEditing}><RefreshCw size={16}/> Refresh</button></div></div>
    {fullscreenError&&<p className="fc-muted" role="status">{fullscreenError}</p>}
    <div className="fc-stats">
      {[['Tanks',tanks.length],['Dispensers',dispensers.length],['Configured nozzles',nozzles.length],['Assigned nozzles',duty?counts.nozzles:'—'],['Unique staff',duty?counts.staff:'—']].map(([l,v])=><div key={l}><span>{l}</span><strong>{v}</strong></div>)}
    </div>
    <div className="fc-toolbar">
      <label>Business date<input type="date" value={selection.date} onChange={e=>{setAssignmentError('');resetBulk();setBulkNotice('');setSelection(s=>({...s,date:e.target.value}));}} disabled={assignmentBusy||canvasEditing}/></label>
      <label>Shift<select value={selection.shiftId} onChange={e=>{setAssignmentError('');resetBulk();setBulkNotice('');setSelection(s=>({...s,shiftId:e.target.value}));}} disabled={assignmentBusy||canvasEditing}><option value="">Select shift</option>{shiftTemplates.map(s=><option key={s.id} value={s.id}>{s.name} · {s.startTime}–{s.endTime}{s.status==='INACTIVE'?' (inactive)':''}</option>)}</select></label>
      <label>Show DUs with fuel<select value={filter} onChange={e=>{setFilter(e.target.value);setSelectedId('');setRosterId('');setAssignmentError('');}} disabled={layoutEditing||assignmentBusy||canvasEditing||bulkMode}><option value="all">All products</option>{Array.from(new Map(tanks.map(t=>[t.productId,t.productCode||t.productName||t.name])).entries()).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
      {viewMode==='grid'&&!bulkMode&&canLayout&&layout.editable&&!layoutEditing&&<button className="fc-btn" disabled={assignmentBusy} onClick={beginLayout}><GripVertical size={16}/> Arrange layout</button>}
      {layoutEditing&&<><label>Columns<select value={columns} onChange={e=>setColumns(Number(e.target.value))} disabled={layoutBusy}>{[1,2,3,4].map(v=><option key={v}>{v}</option>)}</select></label><button className="fc-btn fc-primary" disabled={layoutBusy} onClick={saveLayout}>Save arrangement</button><button className="fc-btn" disabled={layoutBusy} onClick={()=>setLayoutEditing(false)}>Cancel</button></>}
    </div>
    {canAssign&&!layoutEditing&&!canvasEditing&&<div className="fc-bulk">
      <div className="fc-row fc-between"><div><strong>Multi-nozzle duty assignment</strong><p className="fc-muted">Assign one scheduled employee to several free nozzles for the selected shift. No replacements.</p></div><button className="fc-btn" disabled={assignmentBusy} aria-pressed={bulkMode} onClick={()=>{if(bulkMode)leaveBulk();else{setSelectedId('');setFilter('all');resetBulk();setBulkMode(true);setBulkNotice('');}}}><Users size={15}/> {bulkMode?'Cancel selection':'Select multiple nozzles'}</button></div>
      {bulkMode&&<div className="fc-bulk-form">
        {!assignmentWritable?<p className="fc-roster-help">Duty changes are unavailable for this date/shift or the records have not loaded.</p>:!duty?.roster.length?<p className="fc-roster-help">No scheduled staff for this date and shift. Add staff in Workforce &amp; Roster → Shift Roster.</p>:<label>Scheduled employee<select value={bulkRosterId} disabled={assignmentBusy} onChange={e=>{setBulkRosterId(e.target.value);setBulkConfirmed(false);setBulkRequestId(crypto.randomUUID());setBulkError('');}}><option value="">Select roster member</option>{duty.roster.map(r=><option key={r.id} value={r.id}>{r.staffName} · {r.employeeCode}</option>)}</select></label>}
        <div className="fc-bulk-selection"><strong>{bulkIds.length} / {BULK_DUTY_LIMIT} selected</strong><small>Tap eligible nozzles in either view. Orange outlines indicate your selection.</small><div className="fc-bulk-chips">{bulkIds.map(id=>{const n=nozzles.find(n=>n.id===id);return <button key={id} className="fc-btn" disabled={assignmentBusy} onClick={()=>pickNozzle(id)}>{n?nozzleLabel({...n,dispenserNumber:dispensers.find(d=>d.id===n.dispenserId)?.dispenserNumber}):id} <X size={12}/></button>;})}</div></div>
        <label className="fc-checkbox"><input type="checkbox" checked={bulkConfirmed} disabled={!bulkValid||assignmentBusy} onChange={e=>setBulkConfirmed(e.target.checked)}/> Confirm this employee and the selected nozzles for {selection.date} · {selectedShift?.name||'selected shift'}.</label>
        <button className="fc-btn fc-primary" disabled={!bulkValid||!bulkConfirmed||assignmentBusy} onClick={saveBulk}>{assignmentBusy?'Saving…':`Assign ${bulkIds.length} nozzles`}</button>
        {bulkError&&<p className="fc-error" role="alert">{bulkError}</p>}
      </div>}
      {bulkNotice&&<p className="fc-success" role="status">{bulkNotice}</p>}
    </div>}
    {layoutError&&<p className="fc-error" role="alert">{layoutError}</p>}
    {canDuty&&dutyResult.key===key&&dutyResult.error&&<p className="fc-error">{dutyResult.error} Do not treat unavailable data as unassigned.</p>}
    {canOps&&opResult.key===key&&opResult.error&&<p className="fc-error">{opResult.error}</p>}
    <p className="fc-muted">{layoutEditing?'Move or drag DU cards to arrange them. This only changes display order, not fuel connections.':!canDuty?'Staff details are restricted by your permissions.':!selection.date||!selection.shiftId?'Select a business date and shift to inspect duty.':duty?'Duty is scheduled assignment data, not live physical location.':dutyResult.key===key&&dutyResult.error?'Duty coverage could not be loaded.':'Loading duty coverage…'} {historical?' Historical shift data is shown against current infrastructure; recording snapshots are labelled separately.':''}</p>
    <div className="fc-row fc-between fc-section-head"><h3>Underground tanks</h3><span className="fc-muted">Stock: latest saved reading for selected shift, not live tank level</span></div>
    <div className="fc-tanks">{tanks.map(t=>{
      const stock=ops?.stock?.find(r=>r.tankId===t.id&&r.productId===t.productId);
      const fill=stock?stockFillPercentage(stock.volume,t.capacityLitres):null;
      return <div key={t.id} className={'fc-tank '+fuelClass(t.productCode)+(connectedTank?.id===t.id?' fc-highlight':'')}>
        <div className="fc-row"><span className="fc-tank-mark">T{t.tankNumber}</span><div><strong>{t.productCode||t.productName||t.name}</strong><small>{t.capacityLitres/1000} KL · {t.status}</small></div></div>
        {stock?<>{fill!==null&&<div className="fc-volume" aria-label={`Recorded stock: ${fill.toFixed(1)}% of capacity`}><div style={{width:Math.min(100,fill)+'%'}}/></div>}<small>{fmt(stock.volume)} L · {stock.readingType}</small><small>{time(stock.recordedAt)}</small>{(fill===null||fill>100)&&<small className="fc-stock-warning">Check recorded volume / tank capacity</small>}</>:<small className="fc-stock-missing">{stockMissing}</small>}
      </div>;
    })}{!tanks.length&&<p className="fc-muted">No tanks configured.</p>}</div>
    <div className={'fc-workspace'+(selected?' fc-has-inspector':'')}>
      <div className="fc-map">
        <h3>Dispensing units <span className="fc-muted">· tap any nozzle</span></h3>
        <div className="fc-map-legend"><span>Fuel colour = product</span><span>Equipment = master status</span><span>Shift = recorded availability</span><span>Duty = scheduled person</span></div>
        {viewMode==='canvas'?<ForecourtCanvas outletId={outletId} tanks={tanks} dispensers={dispensers} nozzles={nozzles} duty={duty} ops={ops} canDuty={canDuty} canOps={canOps} opsFailed={opResult.key===key&&!!opResult.error} noSelection={!selection.date||!selection.shiftId} canEdit={canLayout} selectedId={selectedId} onSelect={pickNozzle} filter={filter} bulkIds={bulkIds} bulkMode={bulkMode} canPick={canPick} busy={assignmentBusy} onEditChange={setCanvasEditing} reload={reload}/>:<div className="fc-grid" style={{'--fc-columns':layoutEditing?columns:layout.columns} as React.CSSProperties}>
          {visibleDus.map((d,i)=>{
            const ns=nozzles.filter(n=>n.dispenserId===d.id), cap=[2,4,6].includes(d.nozzleCapacity||0)?d.nozzleCapacity!:6;
            const slot=(num:number)=>{
              const n=ns.find(n=>n.nozzleNumber===num), a=n?staffFor(n.id):[], worker=a.length===1?a[0]:null;
              const linked=tanks.find(t=>t.id===n?.tankId), sameWorker=!!selectedAssignment&&worker?.staffId===selectedAssignment.staffId;
              const status=nozzleDisplayStatus(n,d,linked,a,duty,ops,canDuty);
              return <button type="button" key={num} disabled={!n||layoutEditing||assignmentBusy||(bulkMode&&!canPick(n.id)&&!bulkIds.includes(n.id))} className={'fc-nozzle '+fuelClass(n?.productCode||linked?.productCode)+(n?.id===selectedId||!!n&&bulkIds.includes(n.id)?' fc-selected':'')+(sameWorker?' fc-same-worker':'')} aria-pressed={n?.id===selectedId||!!n&&bulkIds.includes(n.id)}
                title={n?`DU ${d.dispenserNumber} / N${num} · ${n.productCode||linked?.productCode||'Fuel'} · T${linked?.tankNumber??'?'} · ${status.equipment.label} · ${status.availability.label} · ${status.personnel.label}${selectedShift?' · '+selectedShift.startTime+'–'+selectedShift.endTime:''}`:'Nozzle position not configured'} onClick={()=>n&&pickNozzle(n.id)}>
                <div><Fuel size={14}/><strong>N{num}</strong><span>{n?.productCode||linked?.productCode||'—'}</span></div>
                <small>{n&&linked?'T'+linked.tankNumber:'—'} · <span className={'fc-status fc-status-'+status.equipment.tone}>{status.equipment.label}</span></small>
                {n&&<><small className={'fc-status fc-status-'+status.availability.tone}>{status.availability.label}</small><small className={'fc-status fc-status-'+status.personnel.tone}><UserRound size={11} aria-hidden="true"/> {status.personnel.label}</small></>}
              </button>;
            };
            return <article key={d.id} className="fc-du" draggable={layoutEditing&&!layoutBusy} onDragStart={()=>{drag.current=d.id;}} onDragOver={e=>{if(layoutEditing)e.preventDefault();}} onDrop={e=>{e.preventDefault();const from=drag.current;drag.current=null;if(layoutEditing&&from&&from!==d.id)setOrder(o=>{const a=o.filter(x=>x!==from);a.splice(o.indexOf(d.id),0,from);return a;});}}>
              <div className="fc-du-head"><strong>DU {d.dispenserNumber}</strong><small>{ns.length}/{cap} · {d.status}</small></div>
              {layoutEditing&&<div className="fc-row"><button className="fc-btn" aria-label={'Move DU '+d.dispenserNumber+' earlier'} disabled={i===0||layoutBusy} onClick={()=>move(d.id,-1)}><ArrowLeft size={15}/></button><button className="fc-btn" aria-label={'Move DU '+d.dispenserNumber+' later'} disabled={i===visibleDus.length-1||layoutBusy} onClick={()=>move(d.id,1)}><ArrowRight size={15}/></button></div>}
              <div className="fc-du-body"><div className="fc-nozzle-side">{Array.from({length:cap/2},(_,j)=>slot(j*2+1))}</div><PumpIcon number={d.dispenserNumber}/><div className="fc-nozzle-side">{Array.from({length:cap/2},(_,j)=>slot(j*2+2))}</div></div>
            </article>;
          })}
        </div>}
        {!visibleDus.length&&<p className="fc-empty">No dispensers match this view. Use Visual Setup to configure the first DU.</p>}
      </div>
      {selected&&<aside ref={inspectorRef} className="fc-inspector" aria-label="Nozzle information">
        <>
          <div className="fc-row fc-between"><h3>{nozzleLabel({...selected,dispenserNumber:dispensers.find(d=>d.id===selected.dispenserId)?.dispenserNumber})}</h3><button className="fc-icon" aria-label="Close nozzle information" disabled={assignmentBusy} onClick={()=>setSelectedId('')}><X size={18}/></button></div>
          <dl className="fc-facts"><dt>Fuel</dt><dd>{selected.productCode||connectedTank?.productCode||'Unknown'}</dd><dt>Connected tank</dt><dd>{connectedTank?'Tank '+connectedTank.tankNumber:'Missing mapping'}</dd><dt>Nozzle master status</dt><dd>{selected.status}</dd><dt>Equipment</dt><dd className={'fc-status fc-status-'+selectedStatus.equipment.tone}>{selectedStatus.equipment.label}</dd><dt>Recorded availability</dt><dd className={'fc-status fc-status-'+selectedStatus.availability.tone}>{selectedStatus.availability.label}</dd><dt>Duty</dt><dd className={'fc-status fc-status-'+selectedStatus.personnel.tone}>{selectedStatus.personnel.label}</dd><dt>Shift</dt><dd>{selectedShift?selectedShift.name+' · '+selectedShift.startTime+'–'+selectedShift.endTime:'Not selected'}</dd></dl>
          {unavailable&&<p className="fc-error"><AlertTriangle size={16}/> Unavailable for selected shift: {unavailable.reason}</p>}
          <h4>Assigned personnel</h4>
          {selectedAssignments.length>1?<p className="fc-error">Conflicting personnel records. Review in Workforce Operations; no automatic replacement.</p>:selectedAssignment?<div key={selectedAssignment.id+'|'+query}>
            <div className="fc-row"><UserRound size={18}/><div><strong>{selectedAssignment.staffName}</strong><small>{selectedAssignment.employeeCode} · {selectedAssignment.designation||'Staff'}</small></div></div>
            <dl className="fc-facts"><dt>Roster</dt><dd>{selectedAssignment.rosterStatus}</dd><dt>Attendance</dt><dd>{selectedAssignment.attendanceStatus||'Not recorded'}</dd><dt>Check-in</dt><dd>{time(selectedAssignment.checkInAt)}</dd><dt>Check-out</dt><dd>{time(selectedAssignment.checkOutAt)}</dd><dt>Assigned nozzles</dt><dd>{assignmentList.filter(a=>a.staffId===selectedAssignment.staffId).map(a=>{const n=nozzles.find(n=>n.id===a.nozzleId);return n?nozzleLabel({...n,dispenserNumber:dispensers.find(d=>d.id===n.dispenserId)?.dispenserNumber}):'Historical nozzle';}).join(', ')}</dd></dl>
            {canProfile&&<ProfileDetails key={selectedAssignment.staffId+'|'+query} outletId={outletId} staffId={selectedAssignment.staffId} query={query}/>}
            {assignmentWritable&&<button className="fc-btn" disabled={assignmentBusy} onClick={()=>cancel(selectedAssignment)}>Cancel assignment</button>}
          </div>:<p className="fc-muted">{duty?'No assigned employee.':canDuty?'Duty information unavailable.':'Staff information restricted.'}</p>}
          {assignmentWritable&&!selectedAssignments.length&&assignable&&<div className="fc-fields">{duty!.roster.length===0?<p className="fc-roster-help">No scheduled staff for this business date and shift. Add staff in Workforce &amp; Roster → Shift Roster, then refresh this view.</p>:<><label>Assign scheduled staff<select value={rosterId} onChange={e=>setRosterId(e.target.value)}><option value="">Select roster member</option>{duty!.roster.map(r=><option key={r.id} value={r.id}>{r.staffName} · {r.employeeCode}</option>)}</select></label><button className="fc-btn fc-primary" disabled={!rosterId||assignmentBusy} onClick={assign}><Plus size={16}/> Assign nozzle</button><small>One employee may operate multiple nozzles. Existing assignments are not replaced.</small></>}</div>}
          {assignmentWritable&&!selectedAssignments.length&&!assignable&&<p className="fc-roster-help">Assignment unavailable here: check equipment mapping and master status first.</p>}
          {assignmentError&&<p className="fc-error" role="alert">{assignmentError}</p>}
          <h4>Recorded nozzle readings</h4>
          {reading?<><dl className="fc-facts"><dt>Opening</dt><dd>{fmt(reading.opening)} L</dd><dt>Closing</dt><dd>{fmt(reading.closing)} L</dd><dt>Testing</dt><dd>{fmt(reading.testing)} L</dd><dt>Net recorded sales</dt><dd>{fmt(reading.net)} L</dd><dt>Shift snapshot</dt><dd>{reading.productCode} · T{reading.tankNumber}</dd><dt>Updated</dt><dd>{time(reading.updatedAt)}</dd></dl><small className="fc-muted">Recorded nozzle totals, not individual employee sales or live dispenser activity.</small></>:<p className="fc-muted">{!canOps||ops?.readings===null?'Meter reading access restricted.':!selection.date||!selection.shiftId?'Select a business date and shift.':opResult.key===key&&opResult.error?'Meter reading data unavailable.':!ops?'Loading recorded meter readings…':!ops.shiftStatus?'Selected shift not opened.':'No saved meter reading for this nozzle in the selected shift.'}</p>}
        </>
      </aside>}
    </div>
    <div className="fc-foot"><ShieldCheck size={16}/> Display-only layout changes never alter tank or nozzle mapping. Schematic is not a surveyed engineering drawing.</div>
  </section>;
}

export function ForecourtBuilder({outletId,tanks,dispensers,nozzles,outletProducts,onReload,onNavigate}:{onNavigate:(tab:'products'|'tanks'|'dispensers'|'nozzles'|'visualLayout')=>void}&BaseProps){
  const {hasPermission}=useAuth();
  const canCreate=hasPermission(PERMISSIONS.DISPENSERS_WRITE);
  const canWrite=hasPermission(PERMISSIONS.NOZZLES_WRITE);
  const [wizardStarted,setWizardStarted]=useState(false);
  const [mode,setMode]=useState<'new'|'existing'>(canCreate?'new':'existing');
  const [existing,setExisting]=useState(''),[clone,setClone]=useState('');
  const [number,setNumber]=useState(()=>Math.max(0,...dispensers.map(d=>d.dispenserNumber))+1);
  const [name,setName]=useState(''),[serial,setSerial]=useState(''),[manufacturer,setManufacturer]=useState(''),[model,setModel]=useState('');
  const [cap,setCap]=useState<2|4|6>(4),[slots,setSlots]=useState<Record<number,string>>({}),[review,setReview]=useState(false),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const target=dispensers.find(d=>d.id===existing);
  const capacity=mode==='new'?cap:target?.nozzleCapacity||6;
  const present=mode==='existing'?nozzles.filter(n=>n.dispenserId===existing):[];
  const tankOptions=tanks.filter(t=>t.status==='ACTIVE'&&outletProducts.some(p=>p.productId===t.productId&&p.status==='ACTIVE'&&(!p.product||p.product.status==='ACTIVE')&&(!p.product||p.product.unit==='LITRE')));
  const inventory=infrastructureReview(tanks,dispensers,nozzles);
  const missingDus=dispensers.filter(d=>d.status==='ACTIVE'&&Array.from({length:d.nozzleCapacity||0},(_,i)=>i+1).some(n=>!nozzles.some(x=>x.dispenserId===d.id&&x.nozzleNumber===n)));
  const numbers=Array.from({length:capacity},(_,i)=>i+1).filter(n=>!present.some(p=>p.nozzleNumber===n));
  const proposed=numbers.filter(n=>slots[n]).map(n=>({number:n,tankId:slots[n]}));
  const payload={requestId,...(mode==='new'?{dispenser:{dispenserNumber:number,name:name.trim()||'DU '+number,serialNumber:serial.trim()||null,manufacturer:manufacturer.trim()||null,model:model.trim()||null,nozzleCapacity:cap,status:'ACTIVE' as const}}:{existingDispenserId:existing}),slots:proposed,confirmed:true as const};
  const validated=forecourtBuildSchema.safeParse(payload);
  const valid=validated.success&&canWrite&&(mode==='new'?canCreate&&!dispensers.some(d=>d.dispenserNumber===number):!!target&&target.status==='ACTIVE')&&proposed.every(s=>tankOptions.some(t=>t.id===s.tankId));
  const resetReview=()=>{setReview(false);setConfirmed(false);setRequestId(crypto.randomUUID());setError('');setSuccess('');};
  const cloneFrom=(id:string)=>{
    setClone(id);resetReview();
    const d=dispensers.find(d=>d.id===id);if(!d)return;
    if([2,4,6].includes(d.nozzleCapacity||0))setCap(d.nozzleCapacity as 2|4|6);
    setSlots(Object.fromEntries(nozzles.filter(n=>n.dispenserId===id&&n.status==='ACTIVE'&&tankOptions.some(t=>t.id===n.tankId)).map(n=>[n.nozzleNumber,n.tankId])));
    setName('');setSerial('');setManufacturer(d.manufacturer||'');setModel(d.model||'');
  };
  const save=async()=>{
    if(!valid||!confirmed||busy||!review)return;setBusy(true);setError('');setSuccess('');
    try{const res=await apiFetch<{dispenserId:string;replayed:boolean}>(endpoint(outletId,'build'),{method:'POST',body:JSON.stringify(payload)});
      if(!res.success){setError(errorText(res,'Save could not be confirmed. Refresh existing records before retrying the same request.'));return;}
      setSuccess('Infrastructure saved and audited. Existing records were preserved.');setReview(false);setConfirmed(false);setSlots({});setExisting('');setClone('');setName('');setSerial('');setNumber(Math.max(number,...dispensers.map(d=>d.dispenserNumber))+1);setRequestId(crypto.randomUUID());
      await onReload();
    }catch{setError('Unable to confirm save. Refresh first; retry only the same reviewed request if not saved.');}finally{setBusy(false);}
  };
  return <section className="fc-shell" aria-label="Visual infrastructure builder">
    <div className="fc-hero"><div><div className="fc-eyebrow"><Fuel size={16}/> SAFE SETUP BUILDER</div><h2>Build your forecourt</h2><p>Create a new dispensing unit with mapped nozzles, or complete empty positions on an existing unit.</p></div><span className="fc-tag">Additive only</span></div>
    <div className="fc-prereq"><div><strong>1. Fuel products</strong><small>{outletProducts.filter(p=>p.status==='ACTIVE').length} active mappings</small><button className="fc-btn" disabled={busy} onClick={()=>onNavigate('products')}>Mapped products</button></div><div><strong>2. Tanks & calibration</strong><small>{tankOptions.length} eligible active tanks</small><button className="fc-btn" disabled={busy} onClick={()=>onNavigate('tanks')}>Manage tanks</button></div><div><strong>3. Visual nozzle configuration</strong><small>Use verified physical connections only</small><span className="fc-tag">Current step</span></div></div>
    <div className="fc-wizard-progress" aria-label="Setup steps">{['1. Verify products & tanks','2. DU and nozzle positions','3. Tank mapping','4. Review & save'].map((label,i)=><span key={label} className={(!wizardStarted?i===0:review?i===3:i===1||i===2)?'fc-wizard-active':''}>{label}</span>)}</div>
    {!wizardStarted?<div className="fc-review">
      <div><h3>Existing infrastructure review</h3><p className="fc-muted">Review before adding equipment. Existing master records will not be modified.</p></div>
      <div className="fc-stats fc-inventory-stats">{[['Tanks',inventory.tankCount],['DUs',inventory.dispenserCount],['Nozzles',inventory.nozzleCount],['Capacity (KL)',inventory.capacityLitres/1000]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      {inventory.issues.length?<div className="fc-inventory-issues">{inventory.issues.map((issue,i)=><p key={i} className={issue.level==='error'?'fc-error':'fc-roster-help'}>{issue.message}</p>)}</div>:<p className="fc-success">{inventory.dispenserCount?'No mapping or missing-position warnings detected in the loaded masters. Verify actual equipment before adding records.':'No dispensers configured. Start with verified mapped products and tanks, then add your first DU.'}</p>}
      {tankOptions.length===0&&<p className="fc-roster-help">Map liquid fuel products and add active tanks first using the existing setup and calibration screens.</p>}
      <div className="fc-row fc-wizard-actions"><button className="fc-btn" onClick={()=>onNavigate('visualLayout')}><MapPin size={15}/> Open visual layout</button>{canWrite&&canCreate&&<button className="fc-btn fc-primary" disabled={!tankOptions.length} onClick={()=>{setMode('new');setSlots({});resetReview();setWizardStarted(true);}}><Plus size={15}/> Add a new DU</button>}{canWrite&&<button className="fc-btn" disabled={!missingDus.length||!tankOptions.length} onClick={()=>{setMode('existing');setExisting(missingDus[0]?.id||'');setSlots({});resetReview();setWizardStarted(true);}}>Fill missing positions ({missingDus.length} DUs)</button>}</div>
    </div>:<>
    <div className="fc-row"><button className="fc-btn" disabled={busy} onClick={()=>{setWizardStarted(false);resetReview();}}> <ArrowLeft size={15}/> Back to review</button><span className="fc-muted">Add or complete one DU at a time using verified tank links.</span></div>
    {!canWrite?<p className="fc-error">You have view-only access. Nozzle-write permission is needed to configure infrastructure.</p>:<>
    <div className="fc-toolbar"><label>Setup mode<select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value as 'new'|'existing');setSlots({});resetReview();}}>{canCreate&&<option value="new">Create new DU</option>}<option value="existing" disabled={!missingDus.length}>Fill missing nozzle positions</option></select></label>
      {mode==='new'?<label>Clone tank mapping (optional)<select value={clone} onChange={e=>cloneFrom(e.target.value)} disabled={busy}><option value="">Select template DU</option>{dispensers.map(d=><option key={d.id} value={d.id}>DU {d.dispenserNumber} · {d.name}</option>)}</select></label>:<label>Existing dispenser<select value={existing} onChange={e=>{setExisting(e.target.value);setSlots({});resetReview();}} disabled={busy}><option value="">Select DU</option>{missingDus.map(d=><option key={d.id} value={d.id}>DU {d.dispenserNumber} · {d.name}</option>)}</select></label>}</div>
    {mode==='new'&&<div className="fc-form-grid">
      <label>DU number<input type="number" min="1" step="1" value={number} onChange={e=>{setNumber(Number(e.target.value));resetReview();}} disabled={busy}/></label>
      <label>DU name<input value={name} placeholder={'DU '+number} onChange={e=>{setName(e.target.value);resetReview();}} disabled={busy}/></label>
      <label>Nozzle positions<select value={cap} onChange={e=>{setCap(Number(e.target.value) as 2|4|6);setSlots({});setClone('');resetReview();}} disabled={busy}>{[2,4,6].map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Unique serial number<input value={serial} onChange={e=>{setSerial(e.target.value);resetReview();}} disabled={busy}/></label>
      <label>Manufacturer<input value={manufacturer} onChange={e=>{setManufacturer(e.target.value);resetReview();}} disabled={busy}/></label>
      <label>Model<input value={model} onChange={e=>{setModel(e.target.value);resetReview();}} disabled={busy}/></label>
    </div>}
    {(mode==='new'||target)&&<div className="fc-builder-stage">
      <PumpIcon number={mode==='new'?number:target!.dispenserNumber}/>
      <div className="fc-builder-slots">{Array.from({length:capacity},(_,i)=>i+1).map(n=>{
        const old=present.find(p=>p.nozzleNumber===n), tank=tankOptions.find(t=>t.id===slots[n]);
        return <div key={n} className={'fc-slot '+fuelClass(tank?.productCode||old?.productCode)}><strong><Fuel size={16}/> Nozzle {n}</strong>
          {old?<p>Configured · {old.productCode||'Fuel'} · Tank {old.tankNumber||tanks.find(t=>t.id===old.tankId)?.tankNumber||'?'}. Preserved.</p>:<label>Connected tank<select value={slots[n]||''} disabled={busy} onChange={e=>{setSlots(s=>({...s,[n]:e.target.value}));resetReview();}}><option value="">Select tank</option>{tankOptions.map(t=><option key={t.id} value={t.id}>T{t.tankNumber} · {t.productCode||t.productName||t.name} · {t.capacityLitres/1000} KL</option>)}</select></label>}
        </div>;
      })}</div>
    </div>}
    <div className="fc-review"><strong>{proposed.length} new position(s) selected</strong><p className="fc-muted">Existing nozzles cannot be overwritten here. Create tanks using the existing calibration workflow. Active operational shifts block saves.</p>
      {!review?<button className="fc-btn fc-primary" disabled={!valid||busy} onClick={()=>{setReview(true);setConfirmed(false);setError('');}}>Review configuration</button>:<>
      <p>Review the exact new records: {proposed.map(s=>`N${s.number} → T${tanks.find(t=>t.id===s.tankId)?.tankNumber} (${tanks.find(t=>t.id===s.tankId)?.productCode||'fuel'})`).join(' · ')}</p>
      <label className="fc-checkbox"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> I verified the physical nozzle numbering and tank connections. No existing records should change.</label>
      <button className="fc-btn fc-primary" disabled={!confirmed||!valid||busy} onClick={save}><CheckCircle2 size={16}/>{busy?'Saving…':'Confirm & save'}</button></>}
      {!valid&&mode==='new'&&dispensers.some(d=>d.dispenserNumber===number)&&<p className="fc-error">DU number is already in use.</p>}
    </div>
    </>}
    </>}
    {success&&<p role="status" className="fc-success">{success}</p>}{error&&<p role="alert" className="fc-error">{error}</p>}
  </section>;
}

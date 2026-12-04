import React,{useEffect,useMemo,useRef,useState} from 'react';
import { AlertTriangle, Grid3X3, Link2, Move, Minus, Plus, RotateCcw, Save, ZoomIn } from 'lucide-react';
import type { Tank, Dispenser, Nozzle } from '../../../shared/types';
import type { ForecourtDuty, ForecourtOperations } from '../../../shared/forecourt';
import { autoCanvas, canvasBounds, canvasConnections, canvasHasOverlap, canvasKey, canvasSize, CANVAS_LIMIT, type CanvasLayout, type CanvasNode } from '../../../shared/forecourtCanvas';
import { apiFetch } from '../../services/api';
import { missingStockLabel, nozzleDisplayStatus, stockFillPercentage } from './forecourtPresentation';
import './forecourtCanvas.css';

const fuel=(code?:string)=>({MS:'#2563eb',HSD:'#16803d',XP95:'#a6530c',XP100:'#7c3aed'}[code?.toUpperCase().replace(/[\s-]/g,'')||'']||'#52677e');
type Props={ outletId:string;tanks:Tank[];dispensers:Dispenser[];nozzles:Nozzle[];duty:ForecourtDuty|null;ops:ForecourtOperations|null;canDuty:boolean;canOps:boolean;opsFailed:boolean;noSelection:boolean;canEdit:boolean;selectedId:string;onSelect:(id:string)=>void;filter:string;bulkIds:string[];bulkMode:boolean;canPick:(id:string)=>boolean;busy:boolean;onEditChange:(v:boolean)=>void;reload:number;};
export function ForecourtCanvas({outletId,tanks,dispensers,nozzles,duty,ops,canDuty,canOps,opsFailed,noSelection,canEdit,selectedId,onSelect,filter,bulkIds,bulkMode,canPick,busy,onEditChange,reload}:Props){
  const path=`/api/v1/outlets/${encodeURIComponent(outletId)}/forecourt/canvas`;
  const [layout,setLayout]=useState<CanvasLayout>({nodes:[],version:0,editable:false});
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState<CanvasNode[]>([]),[saving,setSaving]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [refresh,setRefresh]=useState(0),[zoom,setZoom]=useState(1),[lineMode,setLineMode]=useState<'all'|'selected'|'none'>('all'),[tankSelection,setTankSelection]=useState('');
  const drag=useRef<{key:string;pointer:number;x:number;y:number;node:CanvasNode;scale:number;width:number;height:number}|null>(null);
  const pan=useRef<{pointer:number;x:number;y:number;left:number;top:number}|null>(null);
  const viewport=useRef<HTMLDivElement>(null),initialFit=useRef(false);
  // Preserve unsaved positions when duty is refreshed. Explicit reload after cancel/reopen.
  useEffect(()=>{
    if(editing||saving)return;
    let live=true;setLoading(true);setError('');
    apiFetch<CanvasLayout>(path,{cache:'no-store'}).then(r=>{if(!live)return;if(r.success&&r.data)setLayout(r.data);else{setLayout({nodes:[],version:0,editable:false});setError('Saved canvas unavailable. Automatic schematic shown.');}}).catch(()=>{if(live){setLayout({nodes:[],version:0,editable:false});setError('Saved canvas unavailable. Automatic schematic shown.');}}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[path,refresh,reload]); // editing toggles are controlled by explicit actions, not background refetch
  useEffect(()=>()=>onEditChange(false),[]);
  const base=useMemo(()=>autoCanvas(tanks,dispensers,layout.nodes),[tanks,dispensers,layout.nodes]);
  const nodes=editing?draft:base;
  const bounds=canvasBounds(nodes),overlap=editing&&canvasHasOverlap(nodes);
  const displayDus=editing||filter==='all'?dispensers:dispensers.filter(d=>nozzles.some(n=>n.dispenserId===d.id&&n.productId===filter));
  const visible=new Set(displayDus.map(d=>d.id));
  const selected=nozzles.find(n=>n.id===selectedId);
  const selectedTank=tankSelection||selected?.tankId;
  const links=useMemo(()=>canvasConnections(nozzles,tanks,dispensers,nodes),[nozzles,tanks,dispensers,nodes]);
  const displayedLinks=links.filter(l=>visible.has(l.dispenserId)&&(lineMode==='all'||lineMode==='selected'&&(tankSelection?l.tankId===tankSelection:l.nozzleId===selectedId||bulkIds.includes(l.nozzleId))));
  const changeEditing=(v:boolean)=>{setEditing(v);onEditChange(v);};
  const begin=()=>{setDraft(base.map(n=>({...n})));changeEditing(true);setError('');setNotice('');};
  const save=async()=>{
    if(!editing||saving||overlap||loading||!layout.editable)return;
    setSaving(true);setError('');setNotice('');
    try{
      const r=await apiFetch<CanvasLayout>(path,{method:'PUT',body:JSON.stringify({nodes:draft,version:layout.version})});
      if(r.success&&r.data){setLayout(r.data);changeEditing(false);setNotice('Canvas arrangement saved. Fuel mapping unchanged.');}
      else setError(r.error?.message||'Save could not be confirmed. Cancel editing and reload to verify before retrying.');
    }catch{setError('Save outcome uncertain. Cancel editing and reload before retrying.');}
    finally{setSaving(false);}
  };
  const moveNode=(key:string,x:number,y:number)=>setDraft(prev=>prev.map(n=>canvasKey(n)===key?{...n,x:Math.round(Math.max(0,Math.min(CANVAS_LIMIT,x))),y:Math.round(Math.max(0,Math.min(CANVAS_LIMIT,y)))}:n));
  const fit=()=>{if(viewport.current){setZoom(Math.min(1,Math.max(.15,Math.min((viewport.current.clientWidth-12)/bounds.width,(viewport.current.clientHeight-12)/bounds.height))));viewport.current.scrollTo({left:0,top:0});}};
  useEffect(()=>{if(!loading&&!initialFit.current&&viewport.current){initialFit.current=true;if(viewport.current.clientWidth>=700)fit();}},[loading,bounds.width,bounds.height]);
  const zoomBy=(v:number)=>setZoom(z=>Math.max(.15,Math.min(1.75,Math.round((z+v)*100)/100)));
  const pick=(id:string)=>{setTankSelection('');onSelect(id);};
  const renderTank=(t:Tank)=>{
    const reading=ops?.stock?.find(r=>r.tankId===t.id&&r.productId===t.productId);
    const percent=reading?stockFillPercentage(reading.volume,t.capacityLitres):null;
    return <div className="fcc-tank-body"><button type="button" className="fcc-tank-select" disabled={editing||busy} aria-pressed={selectedTank===t.id} onClick={()=>{setTankSelection(v=>v===t.id?'':t.id);}}><strong>T{t.tankNumber} · {t.productCode||t.productName}</strong><small>{t.capacityLitres/1000} KL · {t.status}</small></button>{percent!==null&&percent<=100&&<div className="fc-volume"><div style={{width:Math.min(100,percent)+'%',background:fuel(t.productCode)}}/></div>}<small title={reading?new Date(reading.recordedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):undefined}>{reading?`${(reading.volume/1000).toLocaleString('en-IN',{maximumFractionDigits:3})} L · ${reading.readingType}`:missingStockLabel(ops,canOps,opsFailed,noSelection)}</small>{reading&&(percent===null||percent>100)&&<small className="fc-status-danger">Check volume / capacity</small>}</div>;
  };
  const renderDU=(d:Dispenser)=>{
    const cap=[2,4,6].includes(d.nozzleCapacity||0)?d.nozzleCapacity!:6;
    const renderSlot=(num:number)=>{
      const n=nozzles.find(n=>n.dispenserId===d.id&&n.nozzleNumber===num);
      const t=tanks.find(t=>t.id===n?.tankId),a=duty?.assignments.filter(a=>a.nozzleId===n?.id)||[];
      const status=nozzleDisplayStatus(n,d,t,a,duty,ops,canDuty);
      const sameWorker=!!n&&!!selected&&duty?.assignments.some(a=>a.nozzleId===selected.id&&duty.assignments.some(b=>b.nozzleId===n.id&&b.staffId===a.staffId));
      const active=!!n&&(n.id===selectedId||bulkIds.includes(n.id));
      return <button key={num} type="button" className={'fcc-nozzle'+(active?' fcc-nozzle-selected':'')+(!active&&sameWorker?' fcc-nozzle-peer':'')} style={{'--fcc-fuel':fuel(n?.productCode||t?.productCode)} as React.CSSProperties} disabled={!n||editing||busy||(bulkMode&&!canPick(n.id)&&!bulkIds.includes(n.id))} aria-pressed={active} aria-label={`DU ${d.dispenserNumber} nozzle ${num}`} title={n?`N${num} · ${n.productCode||t?.productCode||'Fuel'} · T${t?.tankNumber??'?'} · ${status.equipment.label} · ${status.availability.label} · ${status.personnel.label}`:'Not configured'} onClick={()=>n&&pick(n.id)}><strong>N{num} · {n?.productCode||t?.productCode||'—'}</strong><small>{t?'T'+t.tankNumber:'—'} · {status.equipment.label}</small><small className={'fc-status-'+status.personnel.tone}>{status.personnel.label}</small>{status.availability.tone==='danger'&&<span className="fcc-outage" aria-label="Unavailable in shift">!</span>}</button>;
    };
    return <><div className="fcc-du-label"><strong>DU {d.dispenserNumber}</strong><small>{d.status}</small></div><div className="fcc-du-body"><div>{Array.from({length:cap/2},(_,i)=>renderSlot(i*2+1))}</div><svg viewBox="0 0 45 64" width="36" aria-hidden="true"><rect x="7" y="4" width="32" height="52" rx="5" fill="#1b3658"/><rect x="11" y="9" width="24" height="16" rx="2" fill="#b7e5df"/><rect x="11" y="35" width="24" height="15" rx="2" fill="#f47721"/><path d="M7 14H2v34m37-34h4v34" stroke="#52677e" strokeWidth="3" fill="none"/><rect x="3" y="57" width="40" height="5" rx="2" fill="#64748b"/></svg><div>{Array.from({length:cap/2},(_,i)=>renderSlot(i*2+2))}</div></div></>;
  };
  return <div className="fcc-shell">
    <div className="fcc-controls">
      <div className="fcc-caption"><strong>Forecourt canvas</strong><small>Logical equipment placement · not to scale</small></div>
      <label>Connections<select value={lineMode} onChange={e=>setLineMode(e.target.value as typeof lineMode)}><option value="all">All mapped links</option><option value="selected">Selected only</option><option value="none">Hide links</option></select></label>
      <div className="fc-row fcc-zoom"><button type="button" className="fc-btn" aria-label="Zoom out" onClick={()=>zoomBy(-.15)}><Minus size={15}/></button><span>{Math.round(zoom*100)}%</span><button type="button" className="fc-btn" aria-label="Zoom in" onClick={()=>zoomBy(.15)}><Plus size={15}/></button><button type="button" className="fc-btn" onClick={fit}><ZoomIn size={15}/> Fit map</button></div>
      {canEdit&&layout.editable&&!editing&&!bulkMode&&<button type="button" className="fc-btn" disabled={busy||loading} onClick={begin}><Move size={15}/> Edit canvas</button>}
      {editing&&<><button type="button" className="fc-btn" disabled={saving} onClick={()=>setDraft(autoCanvas(tanks,dispensers))}><Grid3X3 size={15}/> Auto arrange</button><button type="button" className="fc-btn fc-primary" disabled={saving||overlap} onClick={save}><Save size={15}/> {saving?'Saving…':'Save canvas'}</button><button type="button" className="fc-btn" disabled={saving} onClick={()=>{changeEditing(false);setError('');}}>Cancel</button></>}
      {!editing&&<button type="button" className="fc-btn" disabled={loading||busy} aria-label="Reload canvas" onClick={()=>setRefresh(v=>v+1)}><RotateCcw size={15}/></button>}
    </div>
    <div className="fcc-legend"><span><Link2 size={14}/> Lines show recorded tank-to-nozzle mappings only, not physical pipe routes.</span><span>{editing?'Drag equipment handles or focus a handle and use arrow keys.':'Drag empty canvas to pan; tap a nozzle for details or a tank to trace links.'}</span></div>
    {loading&&<p className="fc-muted" role="status">Loading saved layout…</p>}
    {!loading&&!layout.editable&&canEdit&&<p className="fc-muted">Canvas editing is unavailable; the automatic view remains usable.</p>}
    {error&&<p role="alert" className="fc-error">{error}</p>}{notice&&<p role="status" className="fc-success">{notice}</p>}{overlap&&<p role="alert" className="fc-error"><AlertTriangle size={15}/> Equipment boxes overlap. Move the boxes apart before saving.</p>}
    <div className="fcc-viewport" ref={viewport} aria-label="Scrollable forecourt canvas" onPointerDown={e=>{if(e.button!==0||!(e.target instanceof Element)||e.target.closest('.fcc-node,button,input,select'))return;const el=e.currentTarget;pan.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop};el.setPointerCapture(e.pointerId);}} onPointerMove={e=>{const p=pan.current;if(!p||p.pointer!==e.pointerId)return;e.currentTarget.scrollLeft=p.left+p.x-e.clientX;e.currentTarget.scrollTop=p.top+p.y-e.clientY;}} onPointerUp={()=>{pan.current=null;}} onPointerCancel={()=>{pan.current=null;}}>
      <div className="fcc-scale" style={{width:bounds.width*zoom,height:bounds.height*zoom}}><div className="fcc-stage" style={{width:bounds.width,height:bounds.height,transform:`scale(${zoom})`}}>
        <svg className="fcc-links" width={bounds.width} height={bounds.height} aria-hidden="true">{displayedLinks.map(l=>{const active=(tankSelection?l.tankId===tankSelection:l.nozzleId===selectedId)||bulkIds.includes(l.nozzleId);return <path key={l.nozzleId} d={l.path} stroke={fuel(l.productCode)} strokeWidth={active?3:1.7} opacity={active?.95:.42} fill="none" strokeDasharray={active?undefined:'6 4'}/>;})}</svg>
        {nodes.map(node=>{
          const t=node.kind==='tank'?tanks.find(t=>t.id===node.id):undefined,d=node.kind==='du'?displayDus.find(d=>d.id===node.id):undefined;
          if(!t&&!d)return null;const size=canvasSize(node.kind),key=canvasKey(node);
          return <div key={key} className={'fcc-node '+(t?'fcc-tank':'fcc-dispenser')+(t&&selectedTank===t.id?' fcc-node-highlight':'')} style={{left:node.x,top:node.y,width:size.w,height:size.h,'--fcc-fuel':fuel(t?.productCode)} as React.CSSProperties}>
            {editing&&<button type="button" className="fcc-handle" disabled={saving} aria-label={`Move ${t?'tank '+t.tankNumber:'DU '+d?.dispenserNumber}`} onKeyDown={e=>{const v=e.shiftKey?20:5;const offsets:Record<string,number[]>={ArrowLeft:[-v,0],ArrowRight:[v,0],ArrowUp:[0,-v],ArrowDown:[0,v]};const offset=offsets[e.key];if(offset){e.preventDefault();moveNode(key,node.x+offset[0],node.y+offset[1]);}}} onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();drag.current={key,pointer:e.pointerId,x:e.clientX,y:e.clientY,node,scale:zoom,width:bounds.width,height:bounds.height};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{const a=drag.current;if(!a||a.pointer!==e.pointerId||a.key!==key)return;moveNode(key,Math.min(a.width-size.w+180,a.node.x+(e.clientX-a.x)/a.scale),Math.min(a.height-size.h+180,a.node.y+(e.clientY-a.y)/a.scale));}} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}><Move size={12}/> {t?'T'+t.tankNumber:'DU '+d?.dispenserNumber}</button>}
            {t?renderTank(t):renderDU(d!)}
          </div>;
        })}
      </div></div>
    </div>
    <small>Canvas arrangement is display-only. Editing does not move equipment physically or change nozzle connections. Duty/stock are recorded, not live.</small>
  </div>;
}

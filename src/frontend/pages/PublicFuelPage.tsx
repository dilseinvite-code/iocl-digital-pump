import React,{useEffect,useState} from 'react';
import { ArrowLeft, ChevronRight, Clock3, Fuel, MapPin, Navigation, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import type { PublicFuelGrade, PublicFuelList, PublicFuelOutlet } from '../../shared/publicFuel';
import { PUBLIC_FUEL_MAX_AGE_HOURS } from '../../shared/publicFuel';
import './publicFuel.css';
import { getApiBaseUrl } from '../services/apiBase';
const apiBase=getApiBaseUrl();
const base='/api/v1/public/fuel/outlets';
export const publicFuelPath=(id?:string|null)=>id?'/fuel/'+encodeURIComponent(id):'/fuel';
export function publicFuelDirections(o:PublicFuelOutlet){
 const target=o.latitude!==null&&o.longitude!==null?o.latitude+','+o.longitude:[o.name,o.address,o.city,o.district,o.pincode,'India'].filter(Boolean).join(', ');
 return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(target);
}
export const fuelStatus={red:{label:'Low stock',color:'#c52735'},orange:{label:'Limited stock',color:'#c45e12'},yellow:{label:'Good stock',color:'#946200'},green:{label:'High stock',color:'#137a49'},unknown:{label:'Stock not confirmed',color:'#64748b'}};
const dateTime=(value:string)=>new Date(value).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
export function FuelStockCard({fuel}:{fuel:PublicFuelGrade}){
 const s=fuelStatus[fuel.level];
 return <article className={'pf-grade pf-'+fuel.level}>
  <div className="pf-grade-top"><Fuel size={21} color={s.color}/><strong>{fuel.name}</strong><span className="pf-level" style={{color:s.color}}>{s.label}</span></div>
  {fuel.litres===null?<div className="pf-amount pf-unknown-text">Check at station</div>:<div className="pf-amount" style={{color:s.color}}>{fuel.litres.toLocaleString('en-IN')} <small>litres</small></div>}
  <div className="pf-progress" aria-label={fuel.percent===null?'Level unknown':fuel.percent+' percent recorded'}><span style={{width:(fuel.percent??0)+'%',background:s.color}}/></div>
  <small className="pf-time"><Clock3 size={13}/>{fuel.recordedAt?'Oldest included reading: '+dateTime(fuel.recordedAt):'Missing, invalid or outdated reading'}</small>
 </article>;
}
export function FuelOutletCard({outlet,detail=false,preview=false}:{outlet:PublicFuelOutlet;detail?:boolean;preview?:boolean}){
 return <section className="pf-outlet">
  <div className="pf-outlet-head">
   <div className="pf-pin"><MapPin size={22}/></div>
   <div><h2>{outlet.name}</h2><p>{[outlet.address,outlet.city,outlet.district,outlet.pincode].filter(Boolean).join(', ')}</p><small>Outlet code: {outlet.code}</small></div>
  </div>
  {outlet.fuels.length?<div className="pf-grades">{outlet.fuels.map((f,i)=><FuelStockCard key={f.name+'-'+i} fuel={f}/>)}</div>:<p className="pf-empty">No recorded liquid fuel stock to display. Please check at the station.</p>}
  {!preview&&<div className="pf-actions">
   {!detail&&outlet.publicId&&<a className="pf-button pf-outline" href={publicFuelPath(outlet.publicId)}>View outlet <ChevronRight size={16}/></a>}
   <a className="pf-button pf-primary" href={publicFuelDirections(outlet)} target="_blank" rel="noopener noreferrer"><Navigation size={16}/> Directions</a>
  </div>}
 </section>;
}
async function readPublic<T>(path:string,signal:AbortSignal):Promise<T>{
 const res=await fetch(apiBase+path,{credentials:'omit',cache:'no-store',signal,headers:{Accept:'application/json'}});
 const body=await res.json() as {success:boolean;data:T};
 if(!res.ok||!body.success)throw new Error(res.status===404?'This outlet has not published fuel stock information.':'Unable to load fuel stock. Please try again.');
 return body.data;
}
export function PublicFuelPage(){
 const raw=window.location.pathname.replace(/\/+$/,'').split('/')[2],id=raw||'';
 const [query,setQuery]=useState(''),[search,setSearch]=useState(''),[offset,setOffset]=useState(0),[reload,setReload]=useState(0);
 const [list,setList]=useState<PublicFuelList|null>(null),[outlet,setOutlet]=useState<PublicFuelOutlet|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 useEffect(()=>{
  document.title='Fuel Availability | IndianOil Digital Pump';
  const meta=document.createElement('meta');meta.name='robots';meta.content='noindex,nofollow';document.head.appendChild(meta);
  const timer=window.setInterval(()=>setReload(x=>x+1),60_000);
  return()=>{window.clearInterval(timer);meta.remove();};
 },[]);
 useEffect(()=>{
  const ctrl=new AbortController();setLoading(true);setError('');
  const run=async()=>{
   try{
    if(id){const data=await readPublic<PublicFuelOutlet>(base+'/'+encodeURIComponent(id),ctrl.signal);if(!ctrl.signal.aborted)setOutlet(data);}
    else{const data=await readPublic<PublicFuelList>(base+'?'+new URLSearchParams({q:search,offset:String(offset)}),ctrl.signal);if(!ctrl.signal.aborted)setList(data);}
   }catch(e:any){if(!ctrl.signal.aborted){setOutlet(null);setList(null);setError(e.message||'Stock information unavailable.');}}
   finally{if(!ctrl.signal.aborted)setLoading(false);}
  };void run();return()=>ctrl.abort();
 },[id,search,offset,reload]);
 return <main className="pf-page">
  <header className="pf-header"><div className="pf-header-inner"><div className="pf-logo"><Fuel size={29}/></div><div><strong>IndianOil</strong><small>Fuel Availability</small></div><span className="pf-public-tag"><ShieldCheck size={15}/> Public view</span></div></header>
  <div className="pf-main">
   <div className="pf-heading">
    {id&&<a className="pf-back" href="/fuel"><ArrowLeft size={17}/> All petrol pumps</a>}
    <div className="pf-heading-row"><div><h1>{id?'Check fuel at this pump':'Find your fuel'}</h1><p>{id?'Recorded fuel stock at this outlet.':'Find a participating petrol pump and check its recorded fuel stock.'}</p></div><button className="pf-button pf-outline" type="button" aria-label="Refresh fuel stock" disabled={loading} onClick={()=>setReload(v=>v+1)}><RefreshCw size={16}/> Refresh</button></div>
   </div>
   {!id&&<form className="pf-search" onSubmit={e=>{e.preventDefault();setOffset(0);setSearch(query.trim());setReload(v=>v+1);}}><Search size={20}/><input aria-label="Search petrol pumps" placeholder="Search by city, pump or outlet code" maxLength={100} value={query} onChange={e=>setQuery(e.target.value)}/><button className="pf-button pf-primary">Search</button></form>}
   <div className="pf-legend"><span><i style={{background:'#c52735'}}/> Low</span><span><i style={{background:'#ea580c'}}/> Limited</span><span><i style={{background:'#ca8a04'}}/> Good</span><span><i style={{background:'#16a34a'}}/> High</span><span><i style={{background:'#94a3b8'}}/> Unknown</span></div>
   {loading?<div className="pf-state" role="status">Checking latest recorded stock…</div>:error?<div className="pf-state pf-error" role="alert">{error}<button className="pf-button pf-outline" onClick={()=>setReload(v=>v+1)}>Try again</button></div>:id?outlet&&<FuelOutletCard outlet={outlet} detail/>:list&&<>
    {list.outlets.length?list.outlets.map(o=><FuelOutletCard key={o.publicId} outlet={o}/>):<div className="pf-state">No participating pumps found{search?' for this search':''}. Not all outlets publish stock information yet.</div>}
    <div className="pf-pagination">{offset>0&&<button className="pf-button pf-outline" onClick={()=>setOffset(v=>Math.max(0,v-24))}>Previous</button>}{list.nextOffset!==null&&<button className="pf-button pf-outline" onClick={()=>setOffset(list.nextOffset!)}>Next pumps <ChevronRight size={16}/></button>}</div>
   </>}
   <footer className="pf-disclaimer"><Clock3 size={19}/><p><strong>Recorded stock, not live dispensing availability.</strong> Amounts may change after the last reading. If any active tank reading is missing, invalid or older than {PUBLIC_FUEL_MAX_AGE_HOURS} hours, the fuel total is not shown. Confirm at the station before travel.</p></footer>
   <p className="pf-no-login">No login or app installation required.</p>
  </div>
 </main>;
}

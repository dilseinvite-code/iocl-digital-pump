import React,{useEffect,useState} from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Download, ExternalLink, QrCode, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { FuelOutletCard,publicFuelPath } from '../../pages/PublicFuelPage';
import type { PublicFuelSettings } from '../../../shared/publicFuel';
export function PublicFuelAdmin({outletId}:{outletId:string}){
 const path='/api/v1/outlets/'+encodeURIComponent(outletId)+'/forecourt/public-fuel';
 const [settings,setSettings]=useState<PublicFuelSettings|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0),[qr,setQr]=useState('');
 const url=settings?.publicId?window.location.origin+publicFuelPath(settings.publicId):'';
 useEffect(()=>{let current=true;setLoading(true);setConfirmed(false);setError('');apiFetch<PublicFuelSettings>(path,{cache:'no-store'}).then(r=>{if(current){if(r.success&&r.data)setSettings(r.data);else{setSettings(null);setError(r.error?.message||'Publication settings unavailable.');}}}).catch(()=>{if(current){setSettings(null);setError('Publication settings unavailable.');}}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[path,reload]);
 useEffect(()=>{let current=true;setQr('');if(url&&settings?.enabled)QRCode.toDataURL(url,{width:600,margin:4,errorCorrectionLevel:'M',color:{dark:'#102d50',light:'#ffffff'}}).then(data=>{if(current)setQr(data);}).catch(()=>{if(current)setError('QR could not be generated. Use the public link instead.');});return()=>{current=false;};},[url,settings?.enabled]);
 const save=async()=>{
  if(!settings||!confirmed||busy||loading)return;
  setBusy(true);setError('');setNotice('');
  try{const r=await apiFetch<PublicFuelSettings>(path,{method:'PUT',body:JSON.stringify({enabled:!settings.enabled,version:settings.version,confirmed:true})});
   if(r.success&&r.data){setSettings(r.data);setConfirmed(false);setNotice(r.data.enabled?'Published. Customers can now view this outlet without login.':'Unpublished. The QR link and directory listing are disabled.');}
   else{setError(r.error?.message||'Unable to confirm save. Refresh before retrying.');setSettings(null);}
  }catch{setSettings(null);setError('Save outcome uncertain. Refresh to verify publication.');}finally{setBusy(false);}
 };
 const downloadPoster=async()=>{
  if(!qr||!settings?.enabled)return;
  try{
   const img=new Image();img.src=qr;await img.decode();const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1600;const ctx=canvas.getContext('2d');if(!ctx)throw Error();
   ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,1600);ctx.fillStyle='#102d50';ctx.fillRect(0,0,1200,285);ctx.fillStyle='#f18127';ctx.fillRect(0,285,1200,12);
   ctx.textAlign='center';ctx.fillStyle='#fff';ctx.font='bold 68px sans-serif';ctx.fillText('IndianOil',600,106);ctx.font='bold 43px sans-serif';ctx.fillText(settings.preview.name,600,190,1060);ctx.font='28px sans-serif';ctx.fillText('Outlet '+settings.preview.code,600,245);
   ctx.fillStyle='#102d50';ctx.font='bold 51px sans-serif';ctx.fillText('SCAN TO CHECK FUEL',600,410);ctx.fillText('AVAILABILITY',600,475);ctx.drawImage(img,240,515,720,720);
   ctx.font='bold 36px sans-serif';ctx.fillText('Petrol • Diesel • Fuel grades',600,1300);ctx.font='31px sans-serif';ctx.fillText('No login or app installation required',600,1375);ctx.font='25px sans-serif';ctx.fillText('Recorded stock only. Confirm at the station.',600,1450,1080);
   const a=document.createElement('a');a.href=canvas.toDataURL('image/png');a.download='fuel-availability-qr-'+settings.preview.code+'.png';a.click();
  }catch{setError('Poster download failed. Download the QR image instead.');}
 };
 return <section className="pf-admin" aria-label="Customer fuel availability settings">
  <div className="pf-admin-panel"><div className="fc-row"><QrCode size={24}/><div><div className="fc-eyebrow">CUSTOMER QR</div><h2 className="text-xl font-bold">Public fuel availability</h2></div></div>
   <p className="pf-admin-note">Show only fuel-wise aggregate recorded stock and the outlet location to customers. No login, tank numbers, staff details or operational records. Publication is off by default and must be explicitly authorized for each outlet.</p>
   <button type="button" className="pf-button pf-outline" disabled={loading||busy} onClick={()=>setReload(v=>v+1)}><RefreshCw size={15}/> Refresh settings &amp; stock</button>
   {loading?<p role="status">Loading publication settings…</p>:error&&<p role="alert" className="fc-error">{error}</p>}
   {notice&&<p role="status" className="fc-success"><CheckCircle2 size={15}/> {notice}</p>}
   {settings&&!loading&&<div className="pf-admin-details">
    {settings.enabled&&qr&&<img src={qr} className="pf-qr" alt="Scannable QR code for public fuel availability"/>}
    <div className="pf-admin-controls">
     <strong>{settings.enabled?'Published — visible to customers':'Private — not visible to customers'}</strong>
     {settings.enabled&&url&&<><a href={url} className="pf-address" target="_blank" rel="noopener noreferrer">{url}</a><div className="pf-admin-actions"><a className="pf-button pf-outline" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Open customer page</a><a className="pf-button pf-outline" href="/fuel" target="_blank" rel="noopener noreferrer">Find a pump</a>{qr&&<><a className="pf-button pf-outline" href={qr} download={'fuel-qr-'+settings.preview.code+'.png'}><Download size={15}/> QR PNG</a><button type="button" className="pf-button pf-primary" onClick={downloadPoster}><Download size={15}/> Printable poster</button></>}</div></>}
     <label className="pf-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>{settings.enabled?'Confirm removing this outlet from the public directory and disabling its public QR link.':'Confirm that this outlet’s aggregate recorded fuel stock and location may be shared publicly without login.'}</label>
     <button type="button" className="pf-button pf-primary" disabled={!confirmed||busy||!settings.editable} onClick={save}>{busy?'Saving…':settings.enabled?'Unpublish outlet':'Publish outlet & generate QR'}</button>
    </div>
   </div>}
  </div>
  {settings&&!loading&&<><h3>Customer preview — recorded data</h3><FuelOutletCard outlet={settings.preview} preview/><p className="pf-admin-note">Grey means at least one included tank reading is missing, invalid or stale. New stock readings automatically update the public page; no separate stock entry is needed.</p></>}
 </section>;
}

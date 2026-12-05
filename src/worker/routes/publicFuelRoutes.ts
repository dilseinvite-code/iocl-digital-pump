import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../../db';
import { PERMISSIONS } from '../../shared/constants';
import { aggregateFuel, fuelLabel, type PublicFuelOutlet, type PublicFuelSettings, type StockSample } from '../../shared/publicFuel';
import { requireAuth, type AppContext, type EnvBindings } from '../middleware/auth';
import { OutletRepository } from '../repositories/outletRepository';
import { ScopeService } from '../services/scopeService';

export const publicFuelRoutes=new Hono<{Bindings:EnvBindings}>();
const publicBase='/public/fuel/outlets',adminBase='/outlets/:outletId/forecourt/public-fuel';
const maxPage=24;
class FuelError extends Error{constructor(public status:400|403|404|409|503,message:string){super(message);}}
const fail=(status:400|403|404|409|503,message:string):never=>{throw new FuelError(status,message);};
const send=(fn:(c:AppContext)=>Promise<unknown>)=>async(c:AppContext)=>{
 c.header('Cache-Control','private, no-store, max-age=0');c.header('X-Robots-Tag','noindex, nofollow');
 try{return c.json({success:true,data:await fn(c),error:null});}
 catch(e){if(e instanceof FuelError)return c.json({success:false,data:null,error:{code:'PUBLIC_FUEL_ERROR',message:e.message}},e.status);
 if(e instanceof z.ZodError)return c.json({success:false,data:null,error:{code:'INVALID_INPUT',message:'Invalid request.'}},400);
 return c.json({success:false,data:null,error:{code:'PUBLIC_FUEL_UNAVAILABLE',message:'Fuel stock information is temporarily unavailable.'}},503);}
};
const has=(c:AppContext,p:string)=>c.var.user.roles.includes('ADMIN')||c.var.user.permissions.includes(p as any);
const scope=async(c:AppContext)=>{
 const id=c.req.param('outletId');
 if(!id||!has(c,PERMISSIONS.TANK_STOCK_READ)||!has(c,PERMISSIONS.OUTLETS_UPDATE)||!await ScopeService.canAccessOutlet(c.var.user,id,new OutletRepository(getDb(c.env.DB))))fail(403,'Publishing requires authorized outlet management and stock access.');
 return id!;
};
type Row={outletId:string;publicId:string|null;enabled:number|null;version:number|null;name:string;code:string;address:string;city:string;district:string;pincode:string;latitude:number|null;longitude:number|null;productId:string|null;productCode:string|null;productName:string|null;capacity:number|null;volumeMilliunits:number|null;recordedAt:string|null;readingProductId:string|null};
const selectOutlets=async(c:AppContext,where:string,args:any[],limit:number,offset:number)=>{
 // One statement joins only active, explicitly published outlets (unless scoped admin preview).
 // Latest physical reading is selected once per tank, then validated against its current grade.
 const query=`WITH selected AS (
 SELECT o.id,o.ro_code,o.name,o.address,o.city,o.district,o.pincode,o.latitude,o.longitude,s.public_id,s.enabled,s.version
 FROM retail_outlets o LEFT JOIN public_fuel_settings s ON s.outlet_id=o.id
 WHERE o.status='ACTIVE' AND o.is_archived=0 AND (${where})
 ORDER BY o.name COLLATE NOCASE,o.id LIMIT ? OFFSET ?
 )
 SELECT o.id outletId,o.public_id publicId,o.enabled,o.version,o.name,o.ro_code code,o.address,o.city,o.district,o.pincode,o.latitude,o.longitude,
 p.id productId,p.code productCode,p.name productName,t.capacity_litres capacity,r.net_product_volume_milliunits volumeMilliunits,r.recorded_at recordedAt,r.product_id readingProductId
 FROM selected o
 LEFT JOIN tanks t ON t.outlet_id=o.id AND t.status='ACTIVE' AND EXISTS (
 SELECT 1 FROM outlet_products op JOIN products p2 ON p2.id=op.product_id AND p2.status='ACTIVE' AND p2.unit='LITRE'
 WHERE op.outlet_id=o.id AND op.product_id=t.product_id AND op.status='ACTIVE')
 LEFT JOIN products p ON p.id=t.product_id
 LEFT JOIN tank_stock_readings r ON r.id=(
 SELECT x.id FROM tank_stock_readings x JOIN operational_shifts sh ON sh.id=x.operational_shift_id AND sh.outlet_id=x.outlet_id
 WHERE x.outlet_id=o.id AND x.tank_id=t.id AND sh.status IN ('OPEN','CLOSING','CLOSED','LOCKED')
 ORDER BY x.recorded_at DESC,x.id DESC LIMIT 1)
 ORDER BY o.name COLLATE NOCASE,o.id,p.code,t.id`;
 const rows=(await c.env.DB.prepare(query).bind(...args,limit,offset).all<Row>()).results;
 const grouped=new Map<string,{row:Row;products:Map<string,{name:string;samples:StockSample[]}>}>();
 for(const r of rows){
  let g=grouped.get(r.outletId);
  if(!g){g={row:r,products:new Map()};grouped.set(r.outletId,g);}
  if(r.productId&&r.capacity!==null){
   let p=g.products.get(r.productId);
   if(!p){p={name:fuelLabel(r.productCode||'',r.productName||''),samples:[]};g.products.set(r.productId,p);}
   p.samples.push({capacity:r.capacity,volumeMilliunits:r.volumeMilliunits,recordedAt:r.recordedAt,productMatches:r.readingProductId===r.productId});
  }
 }
 const now=Date.now();
 return [...grouped.values()].map(({row:r,products})=>{
  const validCoords=typeof r.latitude==='number'&&Math.abs(r.latitude)<=90&&typeof r.longitude==='number'&&Math.abs(r.longitude)<=180&&!(r.latitude===0&&r.longitude===0);
  const fuels=[...products.values()].map(p=>aggregateFuel(p.name,p.samples,now));
  const order=['Petrol','Diesel','XP95','XP100','XTRAGREEN Diesel'];
  const rank=(s:string)=>order.includes(s)?order.indexOf(s):order.length;
  fuels.sort((a,b)=>rank(a.name)-rank(b.name)||a.name.localeCompare(b.name));
  const outlet:PublicFuelOutlet={publicId:r.publicId,name:r.name,code:r.code,address:r.address,city:r.city,district:r.district,pincode:r.pincode,latitude:validCoords?r.latitude:null,longitude:validCoords?r.longitude:null,fuels};
  return {outlet,enabled:r.enabled===1,version:r.version||0};
 });
};
publicFuelRoutes.get(publicBase,send(async c=>{
 const {q,offset}=z.object({q:z.string().trim().max(100).default(''),offset:z.coerce.number().int().min(0).max(100000).default(0)}).parse({q:c.req.query('q'),offset:c.req.query('offset')});
 const term='%'+q.replace(/[\\%_]/g,m=>'\\'+m)+'%';
 const result=await selectOutlets(c,"s.enabled=1 AND (o.name LIKE ? ESCAPE '\\' OR o.ro_code LIKE ? ESCAPE '\\' OR o.city LIKE ? ESCAPE '\\' OR o.district LIKE ? ESCAPE '\\' OR o.pincode LIKE ? ESCAPE '\\')",[term,term,term,term,term],maxPage+1,offset);
 return {outlets:result.slice(0,maxPage).map(r=>r.outlet),nextOffset:result.length>maxPage?offset+maxPage:null};
}));
publicFuelRoutes.get(publicBase+'/:publicId',send(async c=>{
 const id=z.uuid().parse(c.req.param('publicId'));
 const [result]=await selectOutlets(c,'s.enabled=1 AND s.public_id=?',[id],1,0);
 if(!result)fail(404,'This outlet has not published fuel stock information.');
 return result.outlet;
}));
publicFuelRoutes.use(adminBase,requireAuth as any);
const settings=async(c:AppContext,id:string):Promise<PublicFuelSettings>=>{
 const [r]=await selectOutlets(c,'o.id=?',[id],1,0);
 if(!r)fail(404,'Only active, non-archived outlets may publish fuel stock.');
 return {enabled:r.enabled,publicId:r.outlet.publicId,version:r.version,editable:true,preview:r.outlet};
};
publicFuelRoutes.get(adminBase,send(async c=>settings(c,await scope(c))));
publicFuelRoutes.put(adminBase,send(async c=>{
 const id=await scope(c),p=z.object({enabled:z.boolean(),version:z.number().int().min(0),confirmed:z.literal(true)}).strict().parse(await c.req.json());
 const at=new Date().toISOString(),actor=c.var.user.user.id;
 const result=await c.env.DB.batch([
 c.env.DB.prepare(`INSERT INTO public_fuel_settings(outlet_id,public_id,enabled,version,updated_by,updated_at)
 SELECT ?,?,?,1,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM public_fuel_settings WHERE outlet_id=? AND version=?))
 AND EXISTS(SELECT 1 FROM retail_outlets WHERE id=? AND status='ACTIVE' AND is_archived=0)
 ON CONFLICT(outlet_id) DO UPDATE SET enabled=excluded.enabled,version=public_fuel_settings.version+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by
 WHERE public_fuel_settings.version=? RETURNING public_id`).bind(id,crypto.randomUUID(),p.enabled?1:0,actor,at,p.version,id,p.version,id,p.version),
 c.env.DB.prepare("INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),actor,'PUBLIC_FUEL_PUBLICATION','RETAIL_OUTLET',id,JSON.stringify({enabled:p.enabled}),at)
 ]);
 if(result[0].results?.length!==1)fail(409,'Publication setting changed. Reload before trying again.');
 return settings(c,id);
}));

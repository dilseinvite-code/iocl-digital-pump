export const PUBLIC_FUEL_MAX_AGE_HOURS=12;
export const PUBLIC_FUEL_LOW_LITRES=10_000;
export type FuelLevel='red'|'orange'|'yellow'|'green'|'unknown';
export type PublicFuelGrade={name:string;litres:number|null;percent:number|null;level:FuelLevel;recordedAt:string|null};
export type PublicFuelOutlet={publicId:string|null;name:string;code:string;address:string;city:string;district:string;pincode:string;latitude:number|null;longitude:number|null;fuels:PublicFuelGrade[]};
export type PublicFuelSettings={enabled:boolean;publicId:string|null;version:number;editable:boolean;preview:PublicFuelOutlet};
export type PublicFuelList={outlets:PublicFuelOutlet[];nextOffset:number|null};
export const fuelLabel=(code:string,name:string):string=>{
 const canonical=code.toUpperCase().replace(/[\s-]/g,'');
 return ({MS:'Petrol',PETROL:'Petrol',HSD:'Diesel',DIESEL:'Diesel',XP95:'XP95',XP100:'XP100',XTRAGREEN:'XTRAGREEN Diesel'} as Record<string,string>)[canonical]||name||code;
};
export function fuelLevel(litres:number,capacity:number):FuelLevel{
 if(!Number.isFinite(litres)||!Number.isFinite(capacity)||capacity<=0||litres<0||litres>capacity)return 'unknown';
 return litres<=PUBLIC_FUEL_LOW_LITRES?'red':litres/capacity<.6?'orange':litres/capacity<.8?'yellow':'green';
}
export type StockSample={capacity:number;volumeMilliunits:number|null;recordedAt:string|null;productMatches:boolean};
/** All active tanks must have recent, valid readings; never present a partial sum as total. */
export function aggregateFuel(name:string,samples:StockSample[],now=Date.now()):PublicFuelGrade{
 const unknown:PublicFuelGrade={name,litres:null,percent:null,level:'unknown',recordedAt:null};
 if(!samples.length)return unknown;
 let total=0,capacity=0,oldest=Infinity;
 for(const s of samples){
  const at=s.recordedAt?Date.parse(s.recordedAt):NaN;
  const volume=s.volumeMilliunits===null?NaN:s.volumeMilliunits/1000;
  if(!s.productMatches||!Number.isFinite(at)||at>now||now-at>PUBLIC_FUEL_MAX_AGE_HOURS*3600000||
    !Number.isFinite(s.capacity)||s.capacity<=0||!Number.isFinite(volume)||volume<0||volume>s.capacity)return unknown;
  total+=volume;capacity+=s.capacity;oldest=Math.min(oldest,at);
 }
 const level=fuelLevel(total,capacity);
 if(level==='unknown')return unknown;
 return {name,litres:Math.floor(total),percent:Math.floor(total/capacity*100),level,recordedAt:new Date(oldest).toISOString()};
}

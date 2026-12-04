import { z } from 'zod';
import type { Tank, Dispenser, Nozzle } from './types';

export const CANVAS_LIMIT=100000;
const id=z.string().min(1).max(160);
// 20 assignments + 20 audits + one journal fit even conservative D1 batch budgets.
export const BULK_DUTY_LIMIT=20;
export const canvasNodeSchema=z.object({kind:z.enum(['tank','du']),id,x:z.number().int().min(0).max(CANVAS_LIMIT),y:z.number().int().min(0).max(CANVAS_LIMIT)}).strict();
export type CanvasNode=z.infer<typeof canvasNodeSchema>;
export type CanvasLayout={nodes:CanvasNode[];version:number;editable:boolean};
export const canvasKey=(n:Pick<CanvasNode,'kind'|'id'>)=>n.kind+':'+n.id;
export const canvasSaveSchema=z.object({nodes:z.array(canvasNodeSchema).max(1000).refine(a=>new Set(a.map(canvasKey)).size===a.length,'Duplicate canvas equipment'),version:z.number().int().min(0).max(2147483646)}).strict();
export const bulkDutySchema=z.object({requestId:z.string().uuid(),date:z.string().refine(s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,'Invalid business date'),shiftTemplateId:id,rosterAssignmentId:id,nozzleIds:z.array(id).min(1).max(BULK_DUTY_LIMIT).refine(a=>new Set(a).size===a.length,'Duplicate nozzle'),confirmed:z.literal(true)}).strict();
export type BulkDutyRequest=z.infer<typeof bulkDutySchema>;
export type BulkDutyResult={assignmentIds:string[];replayed:boolean};

// Fixed logical boxes (not surveyed dimensions). Grid supplies every equipment
// record exactly once, including newly created records missing from saved layout.
export const CANVAS_TANK={w:190,h:112};
export const CANVAS_DU={w:300,h:218};
export function canvasSize(kind:CanvasNode['kind']){return kind==='tank'?CANVAS_TANK:CANVAS_DU;}
export function nodesOverlap(a:CanvasNode,b:CanvasNode){
  const as=canvasSize(a.kind),bs=canvasSize(b.kind);
  return a.x<b.x+bs.w&&a.x+as.w>b.x&&a.y<b.y+bs.h&&a.y+as.h>b.y;
}
export function canvasHasOverlap(nodes:CanvasNode[]){return nodes.some((n,i)=>nodes.slice(i+1).some(other=>nodesOverlap(n,other)));}
export function autoCanvas(tanks:Pick<Tank,'id'|'tankNumber'>[],dus:Pick<Dispenser,'id'|'dispenserNumber'>[],saved:CanvasNode[]=[]):CanvasNode[]{
  const tankSorted=[...tanks].sort((a,b)=>a.tankNumber-b.tankNumber);
  const duSorted=[...dus].sort((a,b)=>a.dispenserNumber-b.dispenserNumber);
  const keys=new Set([...tankSorted.map(t=>'tank:'+t.id),...duSorted.map(d=>'du:'+d.id)]);
  const valid=saved.filter(n=>keys.has(canvasKey(n)));
  const existing=new Set(valid.map(canvasKey));
  const result=[...valid];
  const tankRows=Math.max(1,Math.ceil(tankSorted.length/6));
  const add=(node:CanvasNode,step:number)=>{
    if(existing.has(canvasKey(node)))return;
    // Preserve saved positions. Find a clear slot for newly added equipment.
    const fallback={...node};
    while(result.some(n=>nodesOverlap(n,node))&&node.y+step<=CANVAS_LIMIT)node={...node,y:node.y+step};
    if(result.some(n=>nodesOverlap(n,node)))node=fallback;
    result.push(node);existing.add(canvasKey(node));
  };
  tankSorted.forEach((t,i)=>add({kind:'tank',id:t.id,x:30+(i%6)*216,y:32+Math.floor(i/6)*136},136));
  duSorted.forEach((d,i)=>add({kind:'du',id:d.id,x:30+(i%4)*326,y:40+tankRows*136+Math.floor(i/4)*244},244));
  return result;
}
export function canvasBounds(nodes:CanvasNode[]){
  return {width:Math.max(1320,...nodes.map(n=>n.x+canvasSize(n.kind).w+40)),height:Math.max(680,...nodes.map(n=>n.y+canvasSize(n.kind).h+40))};
}
// Derive each nozzle link only from immutable master mapping; never infer any pipe route.
export function canvasConnections(nozzles:Nozzle[],tanks:Tank[],dus:Dispenser[],nodes:CanvasNode[]){
  const map=new Map(nodes.map(n=>[canvasKey(n),n]));
  const tankMap=new Map(tanks.map(t=>[t.id,t])),duMap=new Map(dus.map(d=>[d.id,d]));
  return nozzles.flatMap(n=>{
    const t=tankMap.get(n.tankId),d=duMap.get(n.dispenserId),from=map.get('tank:'+n.tankId),to=map.get('du:'+n.dispenserId);
    if(!t||!d||!from||!to||t.outletId!==n.outletId||d.outletId!==n.outletId||t.productId!==n.productId||(n.integrityStatus&&n.integrityStatus!=='VALID')||![1,2,3,4,5,6].includes(n.nozzleNumber)||n.nozzleNumber>(d.nozzleCapacity||0))return [];
    const x1=from.x+CANVAS_TANK.w/2,y1=from.y+CANVAS_TANK.h;
    const x2=to.x+(n.nozzleNumber%2?0:CANVAS_DU.w),y2=to.y+58+Math.floor((n.nozzleNumber-1)/2)*49;
    // Visual association only, curve independent of physical pipe path.
    const middle=(y1+y2)/2;
    return [{nozzleId:n.id,tankId:t.id,dispenserId:d.id,productCode:t.productCode||n.productCode||'',path:`M ${x1} ${y1} C ${x1} ${middle} ${x2} ${middle} ${x2} ${y2}`}];
  });
}
export function infrastructureReview(tanks:Tank[],dus:Dispenser[],nozzles:Nozzle[]){
  const t=new Map(tanks.map(t=>[t.id,t])),d=new Map(dus.map(d=>[d.id,d]));
  const issues:{level:'error'|'warning';message:string}[]=[];
  for(const n of nozzles){
    const tank=t.get(n.tankId),du=d.get(n.dispenserId),name=`DU ${du?.dispenserNumber??'?'} / N${n.nozzleNumber}`;
    if(!tank||!du||tank.outletId!==n.outletId||du.outletId!==n.outletId||tank.productId!==n.productId||(n.integrityStatus&&n.integrityStatus!=='VALID'))issues.push({level:'error',message:name+' — invalid fuel mapping'});
    else if(n.nozzleNumber<1||n.nozzleNumber>(du.nozzleCapacity||0))issues.push({level:'error',message:name+' — outside configured DU positions'});
    else if(n.status==='ACTIVE'&&(tank.status!=='ACTIVE'||du.status!=='ACTIVE'))issues.push({level:'warning',message:name+' — connected equipment is not active'});
  }
  for(const du of dus){
    const positions=nozzles.filter(n=>n.dispenserId===du.id).map(n=>n.nozzleNumber);
    if(new Set(positions).size!==positions.length)issues.push({level:'error',message:`DU ${du.dispenserNumber} — duplicate nozzle positions`});
    const missing=Array.from({length:du.nozzleCapacity||0},(_,i)=>i+1).filter(n=>!positions.includes(n));
    if(missing.length&&du.status==='ACTIVE')issues.push({level:'warning',message:`DU ${du.dispenserNumber} — unconfigured position(s): ${missing.join(', ')}`});
  }
  return {issues,tankCount:tanks.length,dispenserCount:dus.length,nozzleCount:nozzles.length,capacityLitres:tanks.reduce((s,t)=>s+t.capacityLitres,0)};
}

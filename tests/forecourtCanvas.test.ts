import { describe,it,expect } from 'vitest';
import { autoCanvas,canvasHasOverlap,canvasConnections,canvasSaveSchema,infrastructureReview,bulkDutySchema } from '../src/shared/forecourtCanvas';
import type { Dispenser,Nozzle,Tank } from '../src/shared/types';
const tank={id:'t',tankNumber:1,productId:'ms',productCode:'MS',outletId:'o',capacityLitres:20000,status:'ACTIVE'} as Tank;
const du={id:'d',dispenserNumber:1,outletId:'o',nozzleCapacity:2,status:'ACTIVE'} as Dispenser;
const nozzle={id:'n',nozzleNumber:1,tankId:'t',productId:'ms',dispenserId:'d',outletId:'o',status:'ACTIVE',integrityStatus:'VALID'} as Nozzle;
describe('Forecourt canvas and setup verification',()=>{
  it('keeps existing free positions and places new assets without collisions',()=>{
    const original=autoCanvas([tank],[du]);
    expect(original).toHaveLength(2);expect(canvasHasOverlap(original)).toBe(false);
    const moved=original.map(n=>n.kind==='du'?{...n,x:600,y:40}:n);
    const expanded=autoCanvas([tank,{...tank,id:'t2',tankNumber:2}],[du],moved);
    expect(expanded).toHaveLength(3);expect(expanded.find(n=>n.id==='d')).toEqual(moved[1]);expect(canvasHasOverlap(expanded)).toBe(false);
    expect(canvasHasOverlap([original[0],{...original[1],x:original[0].x,y:original[0].y}])).toBe(true);
  });
  it('draws real tank associations only, not unmatched grades or foreign mappings',()=>{
    const nodes=autoCanvas([tank],[du]);
    expect(canvasConnections([nozzle],[tank],[du],nodes)).toMatchObject([{nozzleId:'n',tankId:'t',dispenserId:'d',productCode:'MS'}]);
    expect(canvasConnections([{...nozzle,productId:'hsd'}],[tank],[du],nodes)).toEqual([]);
    expect(canvasConnections([{...nozzle,outletId:'x'}],[tank],[du],nodes)).toEqual([]);
    expect(canvasConnections([{...nozzle,tankId:'missing'}],[tank],[du],nodes)).toEqual([]);
  });
  it('reports setup gaps and invalid topology without altering equipment',()=>{
    const good=infrastructureReview([tank],[du],[nozzle,{...nozzle,id:'n2',nozzleNumber:2}]);
    expect(good).toEqual({issues:[],tankCount:1,dispenserCount:1,nozzleCount:2,capacityLitres:20000});
    expect(infrastructureReview([tank],[du],[nozzle]).issues[0].message).toContain('unconfigured');
    expect(infrastructureReview([tank],[du],[{...nozzle,tankId:'missing'}]).issues[0].level).toBe('error');
    expect(infrastructureReview([tank],[du],[nozzle,{...nozzle,id:'n2'}]).issues.some(i=>i.message.includes('duplicate'))).toBe(true);
  });
  it('rejects duplicate coordinates keys and malformed bulk payloads',()=>{
    const nodes=autoCanvas([tank],[du]);
    expect(canvasSaveSchema.safeParse({nodes:[nodes[0],nodes[0]],version:0}).success).toBe(false);
    expect(canvasSaveSchema.safeParse({nodes:[{...nodes[0],x:-1}],version:0}).success).toBe(false);
    const input={requestId:crypto.randomUUID(),date:'2026-12-04',shiftTemplateId:'s',rosterAssignmentId:'r',nozzleIds:['n','n'],confirmed:true};
    expect(bulkDutySchema.safeParse(input).success).toBe(false);
    expect(bulkDutySchema.safeParse({...input,nozzleIds:['n'],date:'2026-02-31'}).success).toBe(false);
    expect(bulkDutySchema.safeParse({...input,nozzleIds:['n'],confirmed:false}).success).toBe(false);
  });
});

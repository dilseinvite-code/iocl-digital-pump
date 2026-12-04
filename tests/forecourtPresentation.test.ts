import { describe, expect, it } from 'vitest';
import { missingStockLabel, nozzleDisplayStatus, stockFillPercentage } from '../src/frontend/components/pump/forecourtPresentation';
import type { Dispenser, Nozzle, Tank } from '../src/shared/types';
import type { ForecourtAssignment, ForecourtDuty, ForecourtOperations } from '../src/shared/forecourt';

const nozzle = {id:'n',outletId:'o',dispenserId:'d',tankId:'t',productId:'ms',status:'ACTIVE',integrityStatus:'VALID'} as Nozzle;
const du = {id:'d',outletId:'o',status:'ACTIVE'} as Dispenser;
const tank = {id:'t',outletId:'o',productId:'ms',status:'ACTIVE'} as Tank;
const duty: ForecourtDuty = {assignments:[],roster:[]};
const ops: ForecourtOperations = {shiftStatus:'OPEN',readings:[],stock:[],unavailable:[]};
const assignment = {staffName:'Test Staff',rosterStatus:'SCHEDULED',staffStatus:'ACTIVE'} as ForecourtAssignment;

describe('Digital forecourt presentation safety',()=>{
  it('distinguishes master status, duty, and absence of confirmed live activity',()=>{
    const s=nozzleDisplayStatus(nozzle,du,tank,[],duty,ops,true);
    expect(s).toEqual({equipment:{label:'Active master',tone:'good'},availability:{label:'No outage recorded',tone:'muted'},personnel:{label:'Unassigned',tone:'warning'},mappingValid:true});
    expect(nozzleDisplayStatus(nozzle,du,tank,[],null,null,true).personnel.label).toBe('Duty unknown');
    expect(nozzleDisplayStatus(nozzle,du,tank,[],null,null,false).personnel.label).toBe('Duty restricted');
    expect(nozzleDisplayStatus(nozzle,du,tank,[],duty,{...ops,unavailable:null},true).availability.label).toBe('Availability unknown');
    expect(nozzleDisplayStatus(nozzle,du,tank,[],duty,{...ops,shiftStatus:null},true).availability.label).toBe('Shift not opened');
  });
  it('shows outages independently of existing staff assignments',()=>{
    const s=nozzleDisplayStatus(nozzle,du,tank,[assignment],duty,{...ops,unavailable:[{nozzleId:'n',reason:'Repair'}]},true);
    expect(s.equipment.label).toBe('Active master');
    expect(s.availability.label).toBe('Unavailable in shift');
    expect(s.personnel.label).toBe('Test Staff');
    expect(nozzleDisplayStatus(nozzle,du,tank,[assignment,assignment],duty,ops,true).personnel.label).toBe('Assignment conflict');
    expect(nozzleDisplayStatus(nozzle,du,tank,[{...assignment,staffStatus:'INACTIVE'}],duty,ops,true).personnel.label).toBe('Assignment needs review');
  });
  it('flags invalid links and inactive connected infrastructure',()=>{
    expect(nozzleDisplayStatus(nozzle,du,{...tank,outletId:'other'},[],duty,ops,true).mappingValid).toBe(false);
    expect(nozzleDisplayStatus(nozzle,du,{...tank,productId:'hsd'},[],duty,ops,true).equipment.label).toBe('Mapping warning');
    expect(nozzleDisplayStatus(nozzle,{...du,status:'MAINTENANCE'},tank,[],duty,ops,true).equipment.label).toBe('DU MAINTENANCE');
    expect(nozzleDisplayStatus(nozzle,du,{...tank,status:'INACTIVE'},[],duty,ops,true).equipment.label).toBe('Tank INACTIVE');
    expect(nozzleDisplayStatus(undefined,du,undefined,[],duty,ops,true).equipment.label).toBe('Not configured');
  });
  it('never displays absent, restricted, failed or not requested stock as zero',()=>{
    expect(missingStockLabel(null,true,false)).toBe('Loading recorded stock…');
    expect(missingStockLabel(null,true,false,true)).toBe('Select a date and shift');
    expect(missingStockLabel(null,false,false)).toBe('Stock access restricted');
    expect(missingStockLabel(null,true,true)).toBe('Stock data unavailable');
    expect(missingStockLabel({...ops,stock:null},true,false)).toBe('Stock access restricted');
    expect(missingStockLabel({...ops,shiftStatus:null},true,false)).toBe('Selected shift not opened');
    expect(missingStockLabel(ops,true,false)).toBe('No stock reading in this shift');
    expect(stockFillPercentage(0,20000)).toBe(0);
    expect(stockFillPercentage(10000000,20000)).toBe(50);
    expect(stockFillPercentage(21000000,20000)).toBe(105);
    expect(stockFillPercentage(10,0)).toBeNull();
    expect(stockFillPercentage(-1,20000)).toBeNull();
  });
});

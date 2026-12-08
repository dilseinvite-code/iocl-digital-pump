import {describe, it, expect} from 'vitest';
import type { DailyOperationsShiftWorkspace, ShiftTemplate } from '../src/shared/types';
import { shiftOpeningChoices, shiftTimesOverlap } from '../src/frontend/utils/shiftOpeningChoices';

const tpl = (id:string, startTime:string, endTime:string, status:'ACTIVE'|'INACTIVE'='ACTIVE'): ShiftTemplate =>
  ({id, code:id, name:'General Shift', startTime, endTime, status, sequence:1, createdAt:'', updatedAt:'', createdBy:''});
const recorded = (template:ShiftTemplate, status:'OPEN'|'CLOSED'|'CLOSING'|'LOCKED'='CLOSED'): DailyOperationsShiftWorkspace =>
  ({shift:{id:template.id+'-record',shiftTemplateId:template.id,status,overallClosureStatus:'PENDING'} as DailyOperationsShiftWorkspace['shift'],shiftTemplateName:template.name,shiftTemplateCode:template.code,tanks:[],nozzles:[],receipts:[],reconciliations:[]});

describe('Explicit shift opening choices',()=>{
  const morning=tpl('MORNING','06:00','14:00');
  const evening=tpl('EVENING','14:00','22:00');
  const general=tpl('GENERAL','09:00','18:00');
  const general2=tpl('SHIFT_4','09:00','17:30');
  it('prevents reopening the same template, but permits different templates after readings close even while receipts or finance are pending',()=>{
    const choices=shiftOpeningChoices([morning,evening,general,general2],[recorded(general)]);
    expect(choices.find(c=>c.template.id==='GENERAL')?.canOpen).toBe(false);
    expect(choices.find(c=>c.template.id==='SHIFT_4')?.canOpen).toBe(true);
    expect(choices.find(c=>c.template.id==='SHIFT_4')?.overlaps.map(ws=>ws.shiftTemplateCode)).toEqual(['GENERAL']);
  });
  it('does not warn when sequential schedules touch at a boundary',()=>{
    expect(shiftOpeningChoices([morning,evening],[recorded(morning)])[1].overlaps).toEqual([]);
  });
  it('never offers creation when readings are OPEN or CLOSING',()=>{
    for(const status of ['OPEN','CLOSING'] as const) expect(shiftOpeningChoices([morning,evening],[recorded(morning,status)]).every(c=>!c.canOpen)).toBe(true);
  });
  it('does not offer inactive templates; empty day has no recorded or overlapping shifts',()=>{
    const choices=shiftOpeningChoices([morning,tpl('INACTIVE','10:00','18:00','INACTIVE')],[]);
    expect(choices.map(c=>c.template.id)).toEqual(['MORNING']);
    expect(choices[0].canOpen).toBe(true);
    expect(choices[0].overlaps).toEqual([]);
  });
  it('compares overnight and full-day template intervals without treating adjacent shifts as overlap',()=>{
    expect(shiftTimesOverlap(tpl('NIGHT','22:00','06:00'),evening)).toBe(false);
    expect(shiftTimesOverlap(tpl('NIGHT','22:00','06:00'),tpl('LATE','23:00','05:00'))).toBe(true);
    expect(shiftTimesOverlap(tpl('DAY','06:00','06:00'),general)).toBe(true);
  });
});

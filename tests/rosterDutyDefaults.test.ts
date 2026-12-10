import { describe, it, expect } from 'vitest';
import { getSuggestedDuty } from '../src/shared/dutyRange';

describe('designation based duty defaults',()=>{
  const cases=[
    ['CUSTOMER_ATTENDANT','Customer Attendant','Fuel Dispensing'],
    ['AIR_TOWER_CUSTOMER_ATTENDANT','Air Tower Customer Attendant','Air Pump / Air Tower'],
    ['HOUSEKEEPING','House Keeping','Housekeeping & Cleaning'],
    ['SECURITY_MARSHAL','Security / Marshal','Security / Marshal'],
    ['CASHIER','Cashier','Cash Counter'],
    ['SHIFT_SUPERVISOR','Shift Supervisor','Supervision'],
    ['FORECOURT_SHIFT_SUPERVISOR','Forecourt Shift Supervisor','Supervision'],
    ['COCO_MANAGER','COCO Manager','Supervision'],
    ['PUMP_MANAGER','Pump Manager','Supervision'],
    ['ACCOUNTANT','Accountant','Office & Accounts'],
  ] as const;
  for(const [designationCode,designationName,expected] of cases){
    it('maps '+designationCode+' by code or name',()=>{
      expect(getSuggestedDuty({designationCode})).toBe(expected);
      expect(getSuggestedDuty({designationName})).toBe(expected);
    });
  }
  it('prefers recognized code and falls back to exact normalized name',()=>{
    expect(getSuggestedDuty({designationCode:'AIR_TOWER_CUSTOMER_ATTENDANT',designationName:'Customer Attendant'})).toBe('Air Pump / Air Tower');
    expect(getSuggestedDuty({designationCode:'CUSTOM_123',designationName:' house keeping '})).toBe('Housekeeping & Cleaning');
  });
  it('keeps unknown and missing designations as other duties',()=>{
    expect(getSuggestedDuty({designationCode:'UNKNOWN',designationName:'Assistant'})).toBe('Other Duties');
    expect(getSuggestedDuty()).toBe('Other Duties');
    expect(getSuggestedDuty({designationCode:'constructor'})).toBe('Other Duties');
  });
});

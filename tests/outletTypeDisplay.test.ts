import { describe, expect, it } from 'vitest';
import { outletTypeDisplay } from '../src/shared/outletTypeDisplay';
import { classifyDealerSite } from '../src/shared/dealerMasterImport';
import { filterOutletsForSearch } from '../src/frontend/utils/sectionSearchHelpers';
describe('DODO display compatibility', () => {
  it('changes only the legacy A_SITE display label and preserves COCO/CODO', () => {
    expect(outletTypeDisplay('A_SITE')).toBe('DODO');
    expect(outletTypeDisplay('COCO')).toBe('COCO');
    expect(outletTypeDisplay('CODO')).toBe('CODO');
    expect(outletTypeDisplay(undefined)).toBe('');
  });
  it('recognizes DODO and original A Site labels without changing the stored enum', () => {
    expect(classifyDealerSite('DODO')).toBe('A_SITE');
    expect(classifyDealerSite('RO A Site')).toBe('A_SITE');
    expect(classifyDealerSite('B Site')).toBeNull();
  });
  it('finds legacy outlets by DODO while preserving hidden outlet scope', () => {
    const rows = [{name:'Outlet 1',outletType:'A_SITE'}, {name:'Outlet 2',outletType:'COCO'}, {name:'Hidden',outletType:'A_SITE',directoryHidden:true}];
    expect(filterOutletsForSearch(rows,'DODO',false)).toEqual([rows[0]]);
    expect(filterOutletsForSearch(rows,'DODO',true)).toEqual([rows[0],rows[2]]);
  });
});

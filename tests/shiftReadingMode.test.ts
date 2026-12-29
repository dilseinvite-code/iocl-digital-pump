import { describe, expect, it } from 'vitest';
import type { ShiftTemplate } from '../src/shared/types';
import {
  findBestFullDayTemplate,
  getEffectiveOutletMode,
  getTemplateDurationMinutes,
  isFullDay24hTemplate,
  selectChoicesForMode,
} from '../src/shared/shiftReadingMode';

const makeTemplate = (
  id: string,
  code: string,
  name: string,
  startTime: string,
  endTime: string,
  status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE'
): ShiftTemplate => ({
  id,
  code,
  name,
  startTime,
  endTime,
  sequence: 1,
  status,
  createdAt: '',
  updatedAt: '',
  createdBy: '',
});

describe('Per-outlet shift reading modes (Easy 24h vs Advance Shift-Wise)', () => {
  const morning = makeTemplate('st-1', 'SHIFT_1', 'Shift 1 (Morning)', '06:00', '14:00');
  const evening = makeTemplate('st-2', 'SHIFT_2', 'Shift 2 (Evening)', '14:00', '22:00');
  const night = makeTemplate('st-3', 'SHIFT_3', 'Shift 3 (Night)', '22:00', '06:00');
  const fullDay = makeTemplate('st-24', 'FULL_DAY_24H', 'Full Day (24-Hour)', '00:00', '00:00');
  const fullDaySixAm = makeTemplate('st-24-6', 'DAY_6AM', 'Full Day 6AM', '06:00', '06:00');

  it('detects 24-hour full-day templates accurately without flagging 8-hour shifts', () => {
    expect(getTemplateDurationMinutes(fullDay)).toBe(1440);
    expect(getTemplateDurationMinutes(fullDaySixAm)).toBe(1440);
    expect(isFullDay24hTemplate(fullDay)).toBe(true);
    expect(isFullDay24hTemplate(fullDaySixAm)).toBe(true);
    expect(isFullDay24hTemplate(makeTemplate('x', 'DAY', 'Day Shift', '00:00', '23:59'))).toBe(true);
    expect(isFullDay24hTemplate(morning)).toBe(false);
    expect(isFullDay24hTemplate(makeTemplate('bad', 'FULL_DAY_24H', 'Full Day', '06:00', '14:00'))).toBe(false);
    expect(findBestFullDayTemplate([morning, fullDay], morning.id)?.id).toBe(fullDay.id);
    expect(isFullDay24hTemplate(evening)).toBe(false);
    expect(isFullDay24hTemplate(night)).toBe(false);
  });

  it('defaults outlets to ADVANCE_SHIFTS so existing multi-shift setups remain untouched', () => {
    expect(getEffectiveOutletMode({}, 'ro-1')).toBe('ADVANCE_SHIFTS');
    expect(
      getEffectiveOutletMode(
        {
          'ro-1': {
            outletId: 'ro-1',
            mode: 'EASY_24H',
            fullDayTemplateId: 'st-24',
            updatedAt: '',
            updatedBy: null,
          },
        },
        'ro-1'
      )
    ).toBe('EASY_24H');
  });

  it('prefers the explicitly selected active full-day template when multiple exist', () => {
    const found = findBestFullDayTemplate([morning, fullDay, fullDaySixAm], 'st-24-6');
    expect(found?.id).toBe('st-24-6');
    const fallback = findBestFullDayTemplate(
      [morning, fullDay, makeTemplate('st-old', 'FULL_DAY_OLD', 'Old 24h', '00:00', '00:00', 'INACTIVE')],
      'st-old'
    );
    expect(fallback?.id).toBe('st-24');
  });

  it('shows only the single 24-hour slot in EASY_24H mode and keeps override + fallback safe', () => {
    const allChoices = [morning, evening, night, fullDay].map((template) => ({
      template,
      canOpen: true,
    }));

    const easy = selectChoicesForMode(allChoices, 'EASY_24H', null, false);
    expect(easy.visibleChoices.map((c) => c.template.id)).toEqual(['st-24']);
    expect(easy.missingFullDayTemplate).toBe(false);

    const easyOverride = selectChoicesForMode(allChoices, 'EASY_24H', null, true);
    expect(easyOverride.visibleChoices).toHaveLength(4);

    const advance = selectChoicesForMode(allChoices, 'ADVANCE_SHIFTS', null, false);
    expect(advance.visibleChoices).toHaveLength(4);
    expect(advance.missingFullDayTemplate).toBe(false);

    const noFullDay = selectChoicesForMode(
      [morning, evening].map((template) => ({ template, canOpen: true })),
      'EASY_24H',
      null,
      false
    );
    expect(noFullDay.visibleChoices).toHaveLength(2);
    expect(noFullDay.missingFullDayTemplate).toBe(true);
  });
});

import type { ShiftTemplate } from './types';

export type ShiftReadingMode = 'EASY_24H' | 'ADVANCE_SHIFTS';

export interface OutletShiftModeSetting {
  outletId: string;
  mode: ShiftReadingMode;
  fullDayTemplateId: string | null;
  updatedAt: string;
  updatedBy: string | null;
  historicalFullDayCount?: number;
}

export interface OutletShiftModeResponse {
  settings: Record<string, OutletShiftModeSetting>;
  defaultMode: ShiftReadingMode;
}

export const DEFAULT_SHIFT_READING_MODE: ShiftReadingMode = 'ADVANCE_SHIFTS';

export const RECOMMENDED_FULL_DAY_TEMPLATE = {
  code: 'FULL_DAY_24H',
  name: 'Full Day (24-Hour)',
  startTime: '00:00',
  endTime: '00:00',
  sequence: 1,
  status: 'ACTIVE' as const,
};

function parseMinutes(hhmm: string | undefined | null): number | null {
  if (!hhmm) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h >= 24 || m >= 60) return null;
  return h * 60 + m;
}

export function getTemplateDurationMinutes(
  template: Pick<ShiftTemplate, 'startTime' | 'endTime'>
): number | null {
  const start = parseMinutes(template.startTime);
  const end = parseMinutes(template.endTime);
  if (start === null || end === null) return null;
  if (end === start) return 1440;
  return end > start ? end - start : end + 1440 - start;
}

export function isFullDay24hTemplate(
  template: Pick<ShiftTemplate, 'code' | 'name' | 'startTime' | 'endTime'>
): boolean {
  const duration = getTemplateDurationMinutes(template);
  return duration !== null && duration >= 1439;
}

export function findBestFullDayTemplate(
  templates: ShiftTemplate[],
  preferredTemplateId?: string | null
): ShiftTemplate | null {
  const active = templates.filter((t) => t.status === 'ACTIVE');
  if (preferredTemplateId) {
    const preferred = active.find((t) => t.id === preferredTemplateId);
    if (preferred && isFullDay24hTemplate(preferred)) return preferred;
  }
  return active.find((t) => isFullDay24hTemplate(t)) || null;
}

export function getEffectiveOutletMode(
  settings: Record<string, OutletShiftModeSetting> | null | undefined,
  outletId: string | null | undefined
): ShiftReadingMode {
  if (!outletId || !settings) return DEFAULT_SHIFT_READING_MODE;
  return settings[outletId]?.mode === 'EASY_24H' ? 'EASY_24H' : DEFAULT_SHIFT_READING_MODE;
}

export function getShiftModeLabel(mode: ShiftReadingMode): string {
  return mode === 'EASY_24H'
    ? 'Easy Mode (24-Hour Single Slot)'
    : 'Advance Mode (Shift-Wise Slots)';
}

export function getShiftModeShortLabel(mode: ShiftReadingMode): string {
  return mode === 'EASY_24H' ? 'Easy · 24h' : 'Advance · Slots';
}

export interface ShiftChoiceLike {
  template: ShiftTemplate;
  canOpen: boolean;
}

export function selectChoicesForMode<T extends ShiftChoiceLike>(
  choices: T[],
  mode: ShiftReadingMode,
  preferredFullDayTemplateId?: string | null,
  showAllOverride = false
): {
  visibleChoices: T[];
  fullDayChoice: T | null;
  missingFullDayTemplate: boolean;
} {
  const fullDayTemplate = findBestFullDayTemplate(
    choices.map((c) => c.template),
    preferredFullDayTemplateId
  );
  const fullDayChoice = fullDayTemplate
    ? choices.find((c) => c.template.id === fullDayTemplate.id) || null
    : null;

  if (mode !== 'EASY_24H' || showAllOverride) {
    return {
      visibleChoices: choices,
      fullDayChoice,
      missingFullDayTemplate: mode === 'EASY_24H' && !fullDayChoice,
    };
  }

  if (fullDayChoice) {
    return {
      visibleChoices: [fullDayChoice],
      fullDayChoice,
      missingFullDayTemplate: false,
    };
  }

  // Graceful fallback: never lock operators out if Admin hasn't created the 24h template yet.
  return {
    visibleChoices: choices,
    fullDayChoice: null,
    missingFullDayTemplate: true,
  };
}

/** Only an explicit recorded classification may relabel a historical General Shift. */
export function shiftRecordDisplayName(name: string | undefined, source?: 'LEGACY_GENERAL' | 'FULL_DAY' | null): string {
  return source === 'LEGACY_GENERAL' ? (name || 'General Shift') + ' (24-hour record)' : (name || 'Unknown');
}

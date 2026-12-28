import { apiFetch } from './api';
import {
  DEFAULT_SHIFT_READING_MODE,
  RECOMMENDED_FULL_DAY_TEMPLATE,
  type OutletShiftModeResponse,
  type OutletShiftModeSetting,
  type ShiftReadingMode,
} from '../../shared/shiftReadingMode';
import type { ShiftTemplate } from '../../shared/types';

export async function fetchOutletShiftModes(): Promise<OutletShiftModeResponse> {
  const res = await apiFetch<OutletShiftModeResponse>('/api/v1/outlet-shift-modes', {
    cache: 'no-store',
  });
  if (res.success && res.data && typeof res.data.settings === 'object') {
    return {
      settings: res.data.settings,
      defaultMode: res.data.defaultMode || DEFAULT_SHIFT_READING_MODE,
    };
  }
  throw new Error(res.error?.message || 'Unable to load shift reading modes.');
}

export async function saveOutletShiftMode(
  outletId: string,
  mode: ShiftReadingMode,
  fullDayTemplateId?: string | null
): Promise<OutletShiftModeSetting> {
  const body: { mode: ShiftReadingMode; fullDayTemplateId?: string | null } = { mode };
  if (fullDayTemplateId !== undefined) body.fullDayTemplateId = fullDayTemplateId;

  const res = await apiFetch<OutletShiftModeSetting>(
    `/api/v1/outlets/${encodeURIComponent(outletId)}/shift-mode`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    }
  );
  if (!res.success || !res.data) {
    throw new Error(res.error?.message || 'Could not update shift reading mode.');
  }
  return res.data;
}

export async function saveOutletShiftModesBulk(
  outletIds: string[],
  mode: ShiftReadingMode,
  fullDayTemplateId?: string | null
): Promise<Record<string, OutletShiftModeSetting>> {
  const body: {
    outletIds: string[];
    mode: ShiftReadingMode;
    fullDayTemplateId?: string | null;
  } = { outletIds, mode };
  if (fullDayTemplateId !== undefined) body.fullDayTemplateId = fullDayTemplateId;

  const res = await apiFetch<Record<string, OutletShiftModeSetting>>(
    '/api/v1/outlet-shift-modes/bulk',
    {
      method: 'PUT',
      body: JSON.stringify(body),
    }
  );
  if (!res.success || !res.data) {
    throw new Error(res.error?.message || 'Could not update shift reading modes.');
  }
  return res.data;
}

export async function createFullDay24hTemplate(options?: {
  code?: string;
  name?: string;
  startTime?: string;
  endTime?: string;
}): Promise<ShiftTemplate> {
  const startTime = options?.startTime || RECOMMENDED_FULL_DAY_TEMPLATE.startTime;
  const endTime = options?.endTime || startTime;
  const payload = {
    code: options?.code || RECOMMENDED_FULL_DAY_TEMPLATE.code,
    name: options?.name || RECOMMENDED_FULL_DAY_TEMPLATE.name,
    startTime,
    endTime,
    sequence: RECOMMENDED_FULL_DAY_TEMPLATE.sequence,
    status: 'ACTIVE' as const,
  };
  const res = await apiFetch<ShiftTemplate>('/api/v1/shift-templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.success || !res.data) {
    throw new Error(res.error?.message || 'Failed to create 24-hour shift template.');
  }
  return res.data;
}

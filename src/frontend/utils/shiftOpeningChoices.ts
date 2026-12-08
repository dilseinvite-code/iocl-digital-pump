import type { DailyOperationsShiftWorkspace, ShiftTemplate } from '../../shared/types';

type Schedule = Pick<ShiftTemplate, 'startTime' | 'endTime'>;

function minutes(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const h = Number(match[1]), m = Number(match[2]);
  return h < 24 && m < 60 ? h * 60 + m : null;
}

function interval(schedule: Schedule): [number, number] | null {
  const start = minutes(schedule.startTime), end = minutes(schedule.endTime);
  if (start === null || end === null) return null;
  // Overnight and full-day templates end on the following day.
  return [start, end <= start ? end + 1440 : end];
}

export function shiftTimesOverlap(first: Schedule, second: Schedule): boolean {
  const a = interval(first), b = interval(second);
  return !!a && !!b && a[0] < b[1] && b[0] < a[1];
}

export function shiftOpeningChoices(templates: ShiftTemplate[], shifts: DailyOperationsShiftWorkspace[]) {
  const activeShift = shifts.find(ws => ws.shift.status === 'OPEN' || ws.shift.status === 'CLOSING');
  return templates.filter(t => t.status !== 'INACTIVE').map(template => {
    const existing = shifts.find(ws => ws.shift.shiftTemplateId === template.id);
    const overlaps = shifts.filter(ws => {
      if (ws.shift.shiftTemplateId === template.id) return false;
      const previous = templates.find(t => t.id === ws.shift.shiftTemplateId);
      return previous ? shiftTimesOverlap(template, previous) : false;
    });
    return { template, existing, overlaps, canOpen: !existing && !activeShift };
  });
}

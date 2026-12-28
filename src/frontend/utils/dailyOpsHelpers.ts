import type React from 'react';
import type { DailyOperationsNozzleEntryRow, DailyOperationsTankEntryRow } from '../../shared/types';
import { parseMilliunits } from '../../shared/precision';

export function getOffsetLocalDateIso(dayOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatShortFriendlyDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' });
}

/**
 * Reliable Enter-key navigation inside either the Tank Dip table or Nozzle Meter table.
 * Replaces the broken render-time ref-counter approach where Enter always jumped to index 0.
 */
export function focusNextEnabledInput(
  event: React.KeyboardEvent<HTMLInputElement>,
  containerSelector: string
): boolean {
  const current = event.currentTarget;
  const container = current.closest(containerSelector);
  if (!container) return false;
  const inputs = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="text"]:not(:disabled)')
  );
  const idx = inputs.indexOf(current);
  if (idx === -1) return false;
  const next = inputs[idx + 1];
  if (next) {
    next.focus();
    next.select();
    return true;
  }
  return false;
}

export interface PendingCloseSummary {
  tankOpeningMissing: number;
  tankClosingMissing: number;
  nozzleMissing: number;
  noCalibrationCount: number;
  totalMissing: number;
  labels: string[];
}

export function getPendingReadingsSummary(
  tanks: DailyOperationsTankEntryRow[],
  nozzles: DailyOperationsNozzleEntryRow[]
): PendingCloseSummary {
  const tankOpeningMissing = tanks.filter((t) => !t.openingReading).length;
  const tankClosingMissing = tanks.filter((t) => !t.closingReading).length;
  const noCalibrationCount = tanks.filter((t) => !t.hasCalibrationChart).length;
  const nozzleMissing = nozzles.filter((n) => !n.reading && !n.unavailability).length;

  const labels: string[] = [];
  if (tankOpeningMissing > 0) {
    labels.push(`${tankOpeningMissing} tank opening dip${tankOpeningMissing > 1 ? 's' : ''}`);
  }
  if (tankClosingMissing > 0) {
    labels.push(`${tankClosingMissing} tank closing dip${tankClosingMissing > 1 ? 's' : ''}`);
  }
  if (nozzleMissing > 0) {
    labels.push(`${nozzleMissing} nozzle meter${nozzleMissing > 1 ? 's' : ''}`);
  }
  if (noCalibrationCount > 0) {
    labels.push(`${noCalibrationCount} tank${noCalibrationCount > 1 ? 's' : ''} missing chart`);
  }

  return {
    tankOpeningMissing,
    tankClosingMissing,
    nozzleMissing,
    noCalibrationCount,
    totalMissing: tankOpeningMissing + tankClosingMissing + nozzleMissing,
    labels,
  };
}

export function isClosingLessThanOpening(opening: string, closing: string): boolean {
  if (!opening.trim() || !closing.trim()) return false;
  try {
    return parseMilliunits(closing.trim()) < parseMilliunits(opening.trim());
  } catch {
    return false;
  }
}

export function isTestingExceedingGross(
  opening: string,
  closing: string,
  testing: string
): boolean {
  if (!opening.trim() || !closing.trim()) return false;
  try {
    const op = parseMilliunits(opening.trim());
    const cl = parseMilliunits(closing.trim());
    const tst = parseMilliunits(testing.trim() || '0.000');
    return cl >= op && tst > cl - op;
  } catch {
    return false;
  }
}

export const VARIANCE_REASON_PRESETS = [
  'Meter reset',
  'Calibration check',
  'Prev shift correction',
];

export const UNAVAILABLE_REASON_PRESETS = [
  'Dispenser fault',
  'Under maintenance',
  'Tank empty / dry',
  'Power issue',
];

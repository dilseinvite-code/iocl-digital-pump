import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getShiftCloseErrorGuidance } from '../src/frontend/utils/shiftCloseFeedback';

describe('Stage 01D: safe operator feedback after a close attempt', () => {
  it('warns to refresh when the network outcome is unknown', () => {
    const message = getShiftCloseErrorGuidance({
      code: 'NETWORK_ERROR',
      message: 'Request timed out',
    });
    expect(message).toContain('Request timed out');
    expect(message).toContain('Refresh');
    expect(message).toContain('may be uncertain');
  });

  it('warns to refresh when a shift is already closing or closed', () => {
    const message = getShiftCloseErrorGuidance({
      code: 'SHIFT_CLOSED_OR_CLOSING',
      message: 'Shift is already closing, closed, or locked',
    });
    expect(message).toContain('Refresh');
    expect(message).toContain('CLOSED');
  });

  it('warns to verify an internal server error that may have occurred after finalization', () => {
    const message = getShiftCloseErrorGuidance({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(message).toContain('may be uncertain');
  });

  it('preserves concrete missing-data validation feedback without implying closure', () => {
    const message = getShiftCloseErrorGuidance({
      code: 'INCOMPLETE_TANK_STOCK_DATA',
      message: 'Missing closing tank reading',
    });
    expect(message).toBe('Missing closing tank reading');
    expect(message).not.toContain('may be uncertain');
  });

  it('preserves the required variance reason response', () => {
    expect(getShiftCloseErrorGuidance({
      code: 'VARIANCE_REASON_REQUIRED',
      message: 'Non-zero variance requires a reason',
    })).toBe('Non-zero variance requires a reason');
  });

  it('treats a missing or malformed error response as unverified', () => {
    expect(getShiftCloseErrorGuidance(null)).toContain('Refresh');
    expect(getShiftCloseErrorGuidance({ message: 'Unexpected response.' })).toContain('Refresh');
  });
});

describe('Deferred daily-reading closure feedback', () => {
  it('restores API rejection guidance after refreshing saved shift status', () => {
    const source = readFileSync('src/frontend/pages/DailyOperationsPage.tsx', 'utf8');
    const handler = source.split('const handleCloseOperations = async () => {')[1].split('const handleCloseShift')[0];
    const failure = handler.split('if (!res.success) {')[1].split('return;')[0];
    expect(failure).toContain('getShiftCloseErrorGuidance(res.error)');
    expect(failure.indexOf('await loadBootstrap')).toBeGreaterThanOrEqual(0);
    expect(failure.indexOf('setPageError(guidance)')).toBeGreaterThan(failure.indexOf('await loadBootstrap'));
    expect(failure).toContain('scopeRef.current.outletId === selectedOutletId');
    expect(failure).toContain('scopeRef.current.date === businessDate');
    expect(source).toMatch(/\{pageError && \(\s*<div role="alert"/);
  });

  it('surfaces a required CNG MFM reading without implying that tanker delivery is required', () => {
    expect(getShiftCloseErrorGuidance({
      code: 'INCOMPLETE_CNG_DATA',
      message: 'Complete CNG MFM readings before operational closure.',
    })).toBe('Complete CNG MFM readings before operational closure.');
  });
});

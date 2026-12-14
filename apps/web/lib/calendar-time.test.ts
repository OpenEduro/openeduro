import { describe, expect, it } from 'vitest';
import { instantOf, isWallTime, wallTime } from './calendar';

// ADR 0035: the sale and promo windows are a date and a time where the platform is (invariant 8).
describe('wall time of a platform', () => {
  it('shows an instant as the date and time of the zone, to the minute', () => {
    expect(wallTime(new Date('2026-12-14T22:59:30Z'), 'Europe/Warsaw')).toBe('2026-12-14T23:59');
    expect(wallTime(new Date('2026-07-01T10:00:00Z'), 'Europe/Warsaw')).toBe('2026-07-01T12:00');
    expect(wallTime(new Date('2026-12-14T22:59:30Z'), 'UTC')).toBe('2026-12-14T22:59');
  });

  it('reads a date and time of the zone as the instant, in winter and in summer', () => {
    expect(instantOf('2026-12-14T23:59', 'Europe/Warsaw').toISOString()).toBe(
      '2026-12-14T22:59:00.000Z',
    );
    expect(instantOf('2026-07-01T12:00', 'Europe/Warsaw').toISOString()).toBe(
      '2026-07-01T10:00:00.000Z',
    );
    expect(instantOf('2026-03-29T03:30', 'Europe/Warsaw').toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
  });

  it('round-trips', () => {
    for (const wall of ['2026-01-01T00:00', '2026-10-25T01:15', '2027-02-28T18:45']) {
      expect(wallTime(instantOf(wall, 'Europe/Warsaw'), 'Europe/Warsaw')).toBe(wall);
    }
  });

  it('knows a date and time from anything else', () => {
    expect(isWallTime('2026-12-14T09:05')).toBe(true);
    expect(isWallTime('2026-12-14')).toBe(false);
    expect(isWallTime('2026-02-30T10:00')).toBe(false);
    expect(isWallTime('2026-12-14T24:00')).toBe(false);
    expect(isWallTime('')).toBe(false);
  });
});

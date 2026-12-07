import { describe, expect, it } from 'vitest';
import {
  type LessonRelease,
  HEARTBEAT_MAX_SECONDS,
  WATCH_COMPLETION_RATIO,
  calendarDateIn,
  isOpenOn,
  lessonOpensOn,
  percentOf,
} from '../src/rules';

const WARSAW = 'Europe/Warsaw';
const none: Omit<LessonRelease, 'enrolledAt' | 'timeZone'> = {
  moduleReleaseAfterDays: null,
  lessonReleaseAfterDays: null,
  lessonReleaseOn: null,
};

describe('the calendar date in the platform time zone', () => {
  it.each([
    ['midday', '2026-12-04T12:00:00Z', WARSAW, '2026-12-04'],
    ['just before midnight in Warsaw', '2026-12-04T22:59:59Z', WARSAW, '2026-12-04'],
    ['midnight in Warsaw, still the 4th in UTC', '2026-12-04T23:00:00Z', WARSAW, '2026-12-05'],
    ['the same moment in UTC', '2026-12-04T23:00:00Z', 'UTC', '2026-12-04'],
    ['behind UTC', '2026-12-05T03:00:00Z', 'America/New_York', '2026-12-04'],
    ['midnight in summer time (UTC+2)', '2026-07-01T22:00:00Z', WARSAW, '2026-07-02'],
  ])('%s', (_case, at, timeZone, date) => {
    expect(calendarDateIn(new Date(at), timeZone)).toBe(date);
  });
});

describe('when a lesson opens (drip: days after enrolment or a date)', () => {
  const enrolledAt = new Date('2026-12-04T12:00:00Z');

  it('opens from the start without release rules', () => {
    expect(lessonOpensOn({ enrolledAt, timeZone: WARSAW, ...none })).toBeNull();
  });

  it("counts days from the enrolment's date in the platform time zone", () => {
    expect(
      lessonOpensOn({ enrolledAt, timeZone: WARSAW, ...none, lessonReleaseAfterDays: 3 }),
    ).toBe('2026-12-07');
    expect(
      lessonOpensOn({ enrolledAt, timeZone: WARSAW, ...none, moduleReleaseAfterDays: 7 }),
    ).toBe('2026-12-11');
    expect(
      lessonOpensOn({ enrolledAt, timeZone: WARSAW, ...none, lessonReleaseOn: '2027-01-15' }),
    ).toBe('2027-01-15');
  });

  it("takes the latest of the module's days, the lesson's days and the lesson's date", () => {
    const opens = (rules: Partial<typeof none>) =>
      lessonOpensOn({ enrolledAt, timeZone: WARSAW, ...none, ...rules });

    expect(opens({ moduleReleaseAfterDays: 7, lessonReleaseAfterDays: 3 })).toBe('2026-12-11');
    expect(opens({ moduleReleaseAfterDays: 2, lessonReleaseAfterDays: 10 })).toBe('2026-12-14');
    expect(opens({ moduleReleaseAfterDays: 7, lessonReleaseOn: '2026-12-08' })).toBe('2026-12-11');
    expect(opens({ moduleReleaseAfterDays: 7, lessonReleaseOn: '2026-12-31' })).toBe('2026-12-31');
    // A date before the enrolment is still the lesson's date: it is simply open already.
    expect(opens({ lessonReleaseOn: '2026-01-01' })).toBe('2026-01-01');
  });

  it('starts from the local date of a late-evening enrolment, which UTC still calls the day before', () => {
    // 23:30 in Warsaw on 4 December is 22:30 UTC.
    const late = new Date('2026-12-04T22:30:00Z');

    expect(
      lessonOpensOn({ enrolledAt: late, timeZone: WARSAW, ...none, lessonReleaseAfterDays: 1 }),
    ).toBe('2026-12-05');
    // Just after midnight in Warsaw is already the 5th, while UTC says the 4th.
    const afterMidnight = new Date('2026-12-04T23:30:00Z');
    expect(
      lessonOpensOn({
        enrolledAt: afterMidnight,
        timeZone: WARSAW,
        ...none,
        lessonReleaseAfterDays: 1,
      }),
    ).toBe('2026-12-06');
    expect(
      lessonOpensOn({
        enrolledAt: afterMidnight,
        timeZone: 'UTC',
        ...none,
        lessonReleaseAfterDays: 1,
      }),
    ).toBe('2026-12-05');
  });

  it('counts calendar days across a change of clocks, not 24-hour periods', () => {
    // 23:30 CET on 28 March 2026; the clocks go forward that night, so 24 hours later it is 00:30 on the 30th.
    const spring = new Date('2026-03-28T22:30:00Z');
    // 23:30 CEST on 24 October 2026; the clocks go back that night, so 24 hours later it is 22:30 on the 25th.
    const autumn = new Date('2026-10-24T21:30:00Z');

    expect(
      lessonOpensOn({ enrolledAt: spring, timeZone: WARSAW, ...none, lessonReleaseAfterDays: 1 }),
    ).toBe('2026-03-29');
    expect(
      lessonOpensOn({ enrolledAt: autumn, timeZone: WARSAW, ...none, moduleReleaseAfterDays: 1 }),
    ).toBe('2026-10-25');
  });

  it('crosses months and years', () => {
    expect(
      lessonOpensOn({
        enrolledAt: new Date('2026-12-30T12:00:00Z'),
        timeZone: WARSAW,
        ...none,
        lessonReleaseAfterDays: 3,
      }),
    ).toBe('2027-01-02');
    expect(
      lessonOpensOn({
        enrolledAt: new Date('2028-02-27T12:00:00Z'),
        timeZone: WARSAW,
        ...none,
        lessonReleaseAfterDays: 2,
      }),
    ).toBe('2028-02-29');
  });
});

describe('whether a lesson is open at a moment', () => {
  it('opens at midnight of its date in the platform time zone', () => {
    expect(isOpenOn(null, new Date('2026-12-04T12:00:00Z'), WARSAW)).toBe(true);
    expect(isOpenOn('2026-12-05', new Date('2026-12-04T22:59:59Z'), WARSAW)).toBe(false);
    expect(isOpenOn('2026-12-05', new Date('2026-12-04T23:00:00Z'), WARSAW)).toBe(true);
    expect(isOpenOn('2026-12-05', new Date('2026-12-04T23:00:00Z'), 'UTC')).toBe(false);
    // The night the clocks go forward: midnight of 29 March is 23:00 UTC on the 28th.
    expect(isOpenOn('2026-03-29', new Date('2026-03-28T22:59:59Z'), WARSAW)).toBe(false);
    expect(isOpenOn('2026-03-29', new Date('2026-03-28T23:00:00Z'), WARSAW)).toBe(true);
    // In summer time midnight is 22:00 UTC.
    expect(isOpenOn('2026-07-02', new Date('2026-07-01T22:00:00Z'), WARSAW)).toBe(true);
  });
});

describe('progress rules', () => {
  it('accepts at most 30 seconds per heartbeat and completes a video at 90%', () => {
    expect(HEARTBEAT_MAX_SECONDS).toBe(30);
    expect(WATCH_COMPLETION_RATIO).toBe(0.9);
  });

  it.each([
    [0, 10, 0],
    [3, 10, 30],
    [1, 3, 33],
    [2, 3, 66],
    [199, 200, 99],
    [10, 10, 100],
    [12, 10, 100],
    [5, 0, 0],
  ])('%i of %i is %i%%, never rounded up to a whole course', (part, whole, percent) => {
    expect(percentOf(part, whole)).toBe(percent);
  });
});

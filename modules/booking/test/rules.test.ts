import { describe, expect, it } from 'vitest';
import {
  clientMay,
  freeStarts,
  isCalendarDate,
  isTimeZone,
  localTime,
  momentOf,
  rangeProblem,
  weekdayOf,
  type Availability,
  type MeetingTimes,
} from '../src/rules';

const WARSAW = 'Europe/Warsaw';
const MEETING: MeetingTimes = { minutes: 60, bufferMinutes: 0, noticeHours: 0 };
const at = (iso: string) => new Date(iso);

/** The free times of one platform day, by its clock. */
function timesOn(
  date: string,
  availability: Availability,
  over: Partial<Parameters<typeof freeStarts>[0]> = {},
): string[] {
  const timeZone = over.timeZone ?? WARSAW;
  return freeStarts({
    availability,
    meeting: MEETING,
    busy: [],
    timeZone,
    now: at('2027-01-01T12:00:00Z'),
    ...over,
  })
    .map((start) => localTime(start, timeZone))
    .filter((shown) => shown.date === date)
    .map(
      ({ minutes }) =>
        `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    );
}

describe('local time', () => {
  it('finds the moment a clock shows, in winter and in summer', () => {
    expect(momentOf('2027-01-04', 9 * 60, WARSAW)).toEqual(at('2027-01-04T08:00:00Z'));
    expect(momentOf('2027-07-05', 9 * 60, WARSAW)).toEqual(at('2027-07-05T07:00:00Z'));
    expect(momentOf('2027-01-04', 9 * 60, 'America/New_York')).toEqual(at('2027-01-04T14:00:00Z'));
  });

  it('skips the hour that does not exist when summer time starts', () => {
    expect(momentOf('2027-03-28', 2 * 60 + 30, WARSAW)).toBeNull();
    expect(momentOf('2027-03-28', 3 * 60, WARSAW)).toEqual(at('2027-03-28T01:00:00Z'));
  });

  it('knows days and zones', () => {
    expect(weekdayOf('2027-01-04')).toBe(1);
    expect(weekdayOf('2027-01-03')).toBe(7);
    expect(isCalendarDate('2027-02-28')).toBe(true);
    expect(isCalendarDate('2027-02-30')).toBe(false);
    expect(isCalendarDate('wczoraj')).toBe(false);
    expect(isTimeZone(WARSAW)).toBe(true);
    expect(isTimeZone('Europa/Warszawa')).toBe(false);
  });
});

describe('free times', () => {
  const monday = (...ranges: [string, string][]): Availability => ({
    weekly: ranges.map(([from, to]) => ({ day: 1, from, to })),
    daysOff: [],
  });

  it('start every half an hour while the meeting fits, around a break in the day', () => {
    expect(timesOn('2027-01-04', monday(['09:00', '11:00'], ['13:00', '14:30']))).toEqual([
      '09:00',
      '09:30',
      '10:00',
      '13:00',
      '13:30',
    ]);
  });

  it('leave days off and other weekdays out', () => {
    const open = {
      ...monday(['09:00', '10:00']),
      daysOff: [{ from: '2027-01-02', to: '2027-01-04' }],
    };
    expect(timesOn('2027-01-04', open)).toEqual([]);
    expect(timesOn('2027-01-05', open)).toEqual([]);
    expect(timesOn('2027-01-11', open)).toEqual(['09:00']);
  });

  it('keep the notice and the furthest day', () => {
    const open = monday(['09:00', '12:00']);
    const now = at('2027-01-03T09:00:00Z'); // Sunday 10:00 in Warsaw
    const meeting = { ...MEETING, noticeHours: 24 };
    expect(timesOn('2027-01-04', open, { now, meeting })).toEqual(['10:00', '10:30', '11:00']);
    expect(timesOn('2027-03-01', open, { now })).toHaveLength(5);
    expect(timesOn('2027-03-08', open, { now })).toEqual([]);
  });

  it('keep clear of taken times with the break after either meeting', () => {
    const busy = [{ from: at('2027-01-04T10:00:00Z'), until: at('2027-01-04T11:15:00Z') }]; // 11:00–12:15
    const open = monday(['09:00', '14:00']);
    expect(timesOn('2027-01-04', open, { busy })).toEqual([
      '09:00',
      '09:30',
      '10:00',
      '12:30',
      '13:00',
    ]);
    expect(
      timesOn('2027-01-04', open, { busy, meeting: { ...MEETING, bufferMinutes: 15 } }),
    ).toEqual(['09:00', '09:30', '12:30', '13:00']);
  });

  it('follow the platform clock over a change of time', () => {
    const open: Availability = { weekly: [{ day: 7, from: '01:00', to: '05:00' }], daysOff: [] };
    const now = at('2027-03-20T12:00:00Z');
    expect(timesOn('2027-03-28', open, { now })).toEqual([
      '01:00',
      '01:30',
      '03:00',
      '03:30',
      '04:00',
    ]);
  });
});

describe('open hours', () => {
  it('end after they start and do not overlap within a day', () => {
    const ranges = [
      { day: 1, from: '09:00', to: '12:00' },
      { day: 1, from: '11:00', to: '13:00' },
      { day: 2, from: '11:00', to: '13:00' },
      { day: 2, from: '15:00', to: '15:00' },
      { day: 1, from: '12:00', to: '13:00' },
    ];
    expect(ranges.map((_, index) => rangeProblem(ranges.slice(0, 4), index))).toEqual([
      null,
      'overlap',
      null,
      'end',
      null,
    ]);
    expect(rangeProblem([...ranges.slice(0, 1), ...ranges.slice(4)], 1)).toBeNull();
  });
});

describe('what the client may do', () => {
  const meeting = { startsAt: at('2027-01-10T10:00:00Z'), cancelHours: 24 };
  it('is free until the deadline, then only cancelling without money back', () => {
    expect(clientMay(meeting, at('2027-01-09T10:00:00Z'))).toEqual({
      move: true,
      cancel: true,
      refund: true,
    });
    expect(clientMay(meeting, at('2027-01-09T10:00:01Z'))).toEqual({
      move: false,
      cancel: true,
      refund: false,
    });
    expect(clientMay(meeting, at('2027-01-10T10:00:00Z'))).toEqual({
      move: false,
      cancel: false,
      refund: false,
    });
  });
});

// Rules of bookings (PLAN Phase 5, ADR 0058). Browsers load this file through `@openeduro/booking/rules`, so it stays
// free of server-only imports.

export const MEETING_MINUTES = [30, 45, 60, 90] as const;
export type MeetingMinutes = (typeof MEETING_MINUTES)[number];

/**
 * Where a meeting takes place: behind a link made for it in Google Meet or Zoom (ADR 0059), at an address, or behind
 * the creator's own fixed link (`online`).
 */
export const MEETING_PLACES = ['meet', 'zoom', 'onsite', 'online'] as const;
export type MeetingPlace = (typeof MEETING_PLACES)[number];

/** The services a creator connects, and the place each makes links for. */
export const CALENDAR_SERVICES = ['google', 'zoom'] as const;
export type CalendarService = (typeof CALENDAR_SERVICES)[number];
const PLACE_SERVICE = { meet: 'google', zoom: 'zoom', onsite: null, online: null } as const;
/** What the creator's own Zoom app must be allowed to do. */
export const ZOOM_SCOPES = [
  'meeting:write:meeting:admin',
  'meeting:update:meeting:admin',
  'meeting:delete:meeting:admin',
] as const;
/** The service a place needs; null for none. */
export const serviceOf = (place: MeetingPlace): CalendarService | null => PLACE_SERVICE[place];

/** Zoom's account id, client id and secret are short texts that go into a header or a form. */
export const ZOOM_KEY_MAX = 200;
export const ZOOM_KEY = /^[\x21-\x39\x3b-\x7e]+$/;

export const MEETING_CURRENCIES = ['PLN', 'EUR'] as const;
export type MeetingCurrency = (typeof MEETING_CURRENCIES)[number];

export const MEETING_NAME_MIN = 3;
export const MEETING_NAME_MAX = 80;
export const MEETING_PRICE_MAX = 2_147_483_647;
export const BUFFER_MINUTES_MAX = 120;
export const NOTICE_HOURS_MAX = 720;
export const CANCEL_HOURS_MAX = 168;
export const ADDRESS_MIN = 5;
export const ADDRESS_MAX = 200;
export const LINK_MAX = 500;
export const QUESTION_MAX = 500;
export const ANSWER_MAX = 500;
export const CLIENT_NAME_MIN = 2;
export const CLIENT_NAME_MAX = 80;
export const CLIENT_EMAIL_MAX = 254;
export const CANCEL_REASON_MAX = 300;

/** Meetings start every half an hour from the start of an open range, up to this many days ahead (D1). */
export const SLOT_STEP_MINUTES = 30;
export const HORIZON_DAYS = 60;
/** How long a chosen time waits for the payment (D2), and for the click in the email (D3). */
export const PAYMENT_HOLD_MINUTES = 15;
export const CONFIRM_HOLD_MINUTES = 30;
/** At most this many upcoming free meetings, and times held at once, for one person. */
export const FREE_MEETINGS_MAX = 3;
export const HOLDS_MAX = 3;
/** A reminder goes out this long before the meeting (D6), and the client's answer is deleted this long after (D9). */
export const REMINDER_HOURS = 24;
export const ANSWER_KEPT_DAYS = 30;

export const RANGES_PER_DAY_MAX = 6;
export const DAYS_OFF_MAX = 50;

/** A package holds 1 to 20 meetings of one type (D4). */
export const PACKAGE_MEETINGS_MIN = 1;
export const PACKAGE_MEETINGS_MAX = 20;

export const BOOKING_TABS = ['upcoming', 'past', 'canceled'] as const;
export type BookingTab = (typeof BOOKING_TABS)[number];

/** Hours of one weekday (1 is Monday) by the platform's clock, `HH:MM`. A day may have several. */
export interface OpenRange {
  day: number;
  from: string;
  to: string;
}

/** Days without meetings, `YYYY-MM-DD`, both included. */
export interface DaysOff {
  from: string;
  to: string;
}

export interface Availability {
  weekly: OpenRange[];
  daysOff: DaysOff[];
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const minutesOf = (time: string): number => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Whether `date` is a day of the calendar, `YYYY-MM-DD`. */
export function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date);
}

/** What is wrong with a range: its end is not after its start, or it overlaps an earlier one of the day. */
export function rangeProblem(
  ranges: readonly OpenRange[],
  index: number,
): 'end' | 'overlap' | null {
  const range = ranges[index];
  if (!range) return null;
  if (range.to <= range.from) return 'end';
  const clash = ranges
    .slice(0, index)
    .some((other) => other.day === range.day && range.from < other.to && other.from < range.to);
  return clash ? 'overlap' : null;
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const formats = new Map<string, Intl.DateTimeFormat>();
function clock(timeZone: string): Intl.DateTimeFormat {
  const known = formats.get(timeZone);
  if (known) return known;
  const made = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  formats.set(timeZone, made);
  return made;
}

/** What a clock in the time zone shows at a moment. */
export function localTime(at: Date, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    clock(timeZone)
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** The moment a clock in the time zone shows this day and minute, or null when it skips it (summer time starts). */
export function momentOf(date: string, minutes: number, timeZone: string): Date | null {
  const wall = new Date(`${date}T00:00:00Z`).getTime() + minutes * MINUTE_MS;
  const shiftAt = (instant: number) => {
    const shown = localTime(new Date(instant), timeZone);
    return new Date(`${shown.date}T00:00:00Z`).getTime() + shown.minutes * MINUTE_MS - instant;
  };
  // Twice: the offset at the first guess may not be the one at the moment itself, around a change of the clocks.
  const guess = wall - shiftAt(wall);
  const moment = new Date(wall - shiftAt(guess));
  const shown = localTime(moment, timeZone);
  return shown.date === date && shown.minutes === minutes ? moment : null;
}

export const addDays = (date: string, days: number): string =>
  new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

/** 1 is Monday, 7 is Sunday. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

/** A time already taken, its break included. */
export interface BusyTime {
  from: Date;
  until: Date;
}

export interface MeetingTimes {
  minutes: number;
  bufferMinutes: number;
  noticeHours: number;
}

/**
 * The times a meeting can start at, the earliest first: inside the open hours by the platform's clock, not sooner than
 * the notice, not further than `HORIZON_DAYS`, and clear of every taken time with both breaks (D1).
 */
export function freeStarts({
  availability,
  meeting,
  busy,
  timeZone,
  now,
}: {
  availability: Availability;
  meeting: MeetingTimes;
  busy: readonly BusyTime[];
  timeZone: string;
  now: Date;
}): Date[] {
  const first = now.getTime() + meeting.noticeHours * HOUR_MS;
  const last = now.getTime() + HORIZON_DAYS * DAY_MS;
  const today = localTime(now, timeZone).date;
  const starts: Date[] = [];
  for (let ahead = 0; ahead <= HORIZON_DAYS; ahead += 1) {
    const date = addDays(today, ahead);
    if (availability.daysOff.some(({ from, to }) => from <= date && date <= to)) continue;
    const ranges = availability.weekly.filter(({ day }) => day === weekdayOf(date));
    for (const range of ranges) {
      const end = minutesOf(range.to);
      for (let at = minutesOf(range.from); at + meeting.minutes <= end; at += SLOT_STEP_MINUTES) {
        const start = momentOf(date, at, timeZone);
        if (!start || start.getTime() <= first - 1 || start.getTime() > last) continue;
        const until = start.getTime() + (meeting.minutes + meeting.bufferMinutes) * MINUTE_MS;
        if (busy.some((taken) => start < taken.until && until > taken.from.getTime())) continue;
        starts.push(start);
      }
    }
  }
  return starts.sort((a, b) => a.getTime() - b.getTime());
}

export const endOf = (start: Date, minutes: number): Date =>
  new Date(start.getTime() + minutes * MINUTE_MS);

/** Until when the client moves a meeting, or cancels it and gets the money or the package's meeting back (D5). */
export const freeUntil = (start: Date, cancelHours: number): Date =>
  new Date(start.getTime() - cancelHours * HOUR_MS);

/** A client's own changes are free of charge until then; nobody changes a meeting that has begun. */
export function clientMay(
  meeting: { startsAt: Date; cancelHours: number },
  now: Date,
): { move: boolean; cancel: boolean; refund: boolean } {
  const ahead = now < meeting.startsAt;
  const free = ahead && now <= freeUntil(meeting.startsAt, meeting.cancelHours);
  return { move: free, cancel: ahead, refund: free };
}

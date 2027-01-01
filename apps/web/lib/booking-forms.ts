// Browser-safe: the booking screens import this file, so it takes only types and the rules of the booking module. The
// module checks everything again (AVAILABILITY_SCHEMA, MEETING_TYPE_SCHEMA).
import type { AvailabilityInput, MeetingType, MeetingTypeInput } from '@openeduro/booking';
import {
  ADDRESS_MAX,
  ADDRESS_MIN,
  BOOKING_TABS,
  BUFFER_MINUTES_MAX,
  CANCEL_HOURS_MAX,
  LINK_MAX,
  MEETING_CURRENCIES,
  MEETING_NAME_MAX,
  MEETING_NAME_MIN,
  MEETING_PRICE_MAX,
  NOTICE_HOURS_MAX,
  QUESTION_MAX,
  TIME,
  isCalendarDate,
  rangeProblem,
  serviceOf,
  type Availability,
  type BookingTab,
  type MeetingCurrency,
  type MeetingMinutes,
  type MeetingPlace,
} from '@openeduro/booking/rules';
import { errorNamed, searchTerm } from './course-forms';
import { moneyText, parseMoney } from './price-forms';

// Mockups Bookings and Availability (PLAN Phase 5, ADR 0058): the list's address, and the open hours and the meeting
// types as the creator fills them in. Messages live under `web.bookings`.

export const BOOKINGS_PATH = '/admin/bookings';
export const AVAILABILITY_PATH = `${BOOKINGS_PATH}/availability`;
/** Where clients book (D10), on the platform's own address. */
export const PUBLIC_BOOKING_PATH = '/booking';
export const STUDENT_BOOKINGS_PATH = '/learn/bookings';

export const BOOKING_LIST_PAGE_SIZE = 20;

export interface BookingListState {
  tab: BookingTab;
  query: string;
  page: number;
}

const single = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

export function bookingListParams(
  params: Record<string, string | string[] | undefined>,
): BookingListState {
  const page = Number.parseInt(single(params.page), 10);
  return {
    tab: BOOKING_TABS.find((tab) => tab === single(params.tab)) ?? 'upcoming',
    query: searchTerm(single(params.q)),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

export function bookingListHref(state: BookingListState): string {
  const params = new URLSearchParams();
  if (state.tab !== 'upcoming') params.set('tab', state.tab);
  if (state.query) params.set('q', state.query);
  if (state.page > 1) params.set('page', String(state.page));
  const search = params.toString();
  return search ? `${BOOKINGS_PATH}?${search}` : BOOKINGS_PATH;
}

/** A meeting as lists show it (mockups Bookings, StudentBookings). */
export type BookingBadge =
  'confirmed' | 'paid' | 'awaiting' | 'moved' | 'canceled' | 'held' | 'done';

export function bookingBadge(
  booking: {
    status: 'held' | 'confirmed' | 'canceled' | 'expired';
    awaits: 'payment' | 'email' | null;
    endsAt: Date;
    movedAt: Date | null;
    orderId: string | null;
  },
  now: Date,
): BookingBadge {
  if (booking.status === 'canceled' || booking.status === 'expired') return 'canceled';
  if (booking.status === 'held') return booking.awaits === 'payment' ? 'awaiting' : 'held';
  if (booking.endsAt <= now) return 'done';
  if (booking.movedAt) return 'moved';
  return booking.orderId ? 'paid' : 'confirmed';
}

export const BOOKING_BADGES: Record<BookingBadge, 'success' | 'warning' | 'info' | 'neutral'> = {
  confirmed: 'success',
  paid: 'success',
  awaiting: 'warning',
  held: 'warning',
  moved: 'info',
  canceled: 'neutral',
  done: 'neutral',
};

/** "pon., 15 gru 2026, 10:00" in a time zone. */
export const meetingWhen = (at: Date, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(at);

/** "Europa/Warszawa (UTC+1)": a time zone with its distance from UTC at a moment. */
export function timeZoneLabel(timeZone: string, locale: string, at: Date): string {
  const offset = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'shortOffset' })
    .formatToParts(at)
    .find(({ type }) => type === 'timeZoneName')?.value;
  const name = timeZone.replaceAll('_', ' ');
  return offset ? `${name} (${offset.replace('GMT', 'UTC')})` : name;
}

// ---- Open hours -------------------------------------------------------------------------------------------------

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export interface RangeValues {
  /** Keeps the row's fields while others are added and removed. */
  key: string;
  from: string;
  to: string;
}

export interface AvailabilityValues {
  /** The ranges of every day, Monday first; a day without any is closed. */
  days: RangeValues[][];
  daysOff: RangeValues[];
}

let made = 0;
/** A row added in the browser; the saved ones have keys that the server gives too. */
export const newRange = (from = '', to = ''): RangeValues => ({ key: `range-${++made}`, from, to });

export function availabilityValues({ weekly, daysOff }: Availability): AvailabilityValues {
  return {
    days: WEEKDAYS.map((day) =>
      weekly
        .filter((range) => range.day === day)
        .map(({ from, to }, index) => ({ key: `saved-${day}-${index}`, from, to })),
    ),
    daysOff: daysOff.map(({ from, to }, index) => ({ key: `off-${index}`, from, to })),
  };
}

export type BookingErrorKey =
  | 'required'
  | 'time'
  | 'date'
  | 'timeEnd'
  | 'overlap'
  | 'dateEnd'
  | 'minLength'
  | 'maxLength'
  | 'number'
  | 'integer'
  | 'valueMax'
  | 'price'
  | 'link';
export interface BookingFieldError {
  key: BookingErrorKey;
  values?: Record<string, string | number>;
}
/** Errors by the key of the row and its end: `range-3:from`. */
export type AvailabilityErrors = Record<string, BookingFieldError>;

const missing = (text: string, valid: (text: string) => boolean, key: 'time' | 'date') =>
  text === '' ? ({ key: 'required' } as const) : valid(text) ? null : ({ key } as const);

export function availabilityErrors({ days, daysOff }: AvailabilityValues): AvailabilityErrors {
  const errors: AvailabilityErrors = {};
  const put = (key: string, error: BookingFieldError | null) => {
    if (error) errors[key] = error;
  };
  for (const ranges of days) {
    const typed = ranges.map(({ from, to }) => ({ day: 1, from, to }));
    ranges.forEach(({ key, from, to }, index) => {
      const start = missing(from, (text) => TIME.test(text), 'time');
      const end = missing(to, (text) => TIME.test(text), 'time');
      put(`${key}:from`, start);
      put(`${key}:to`, end);
      if (start || end) return;
      const problem = rangeProblem(typed, index);
      if (problem === 'end') put(`${key}:to`, { key: 'timeEnd', values: { from } });
      if (problem === 'overlap') put(`${key}:from`, { key: 'overlap' });
    });
  }
  for (const { key, from, to } of daysOff) {
    const start = missing(from, isCalendarDate, 'date');
    // One day off needs no end.
    const end = to === '' ? null : missing(to, isCalendarDate, 'date');
    put(`${key}:from`, start);
    put(`${key}:to`, end ?? (!start && to !== '' && to < from ? { key: 'dateEnd' } : null));
  }
  return errors;
}

export const availabilityPayload = (
  { days, daysOff }: AvailabilityValues,
  revision: number,
): AvailabilityInput => ({
  revision,
  weekly: days.flatMap((ranges, index) =>
    ranges.map(({ from, to }) => ({ day: index + 1, from, to })),
  ),
  daysOff: daysOff.map(({ from, to }) => ({ from, to: to || from })),
});

// ---- Meeting types ----------------------------------------------------------------------------------------------

export interface MeetingTypeValues {
  name: string;
  minutes: MeetingMinutes;
  price: string;
  currency: MeetingCurrency;
  bufferMinutes: string;
  noticeHours: string;
  cancelHours: string;
  place: MeetingPlace;
  /** Both are kept while the creator tries the other place. */
  link: string;
  address: string;
  question: string;
}
export type MeetingTypeField = Exclude<keyof MeetingTypeValues, 'minutes' | 'currency' | 'place'>;
export type MeetingTypeErrors = Partial<Record<MeetingTypeField, BookingFieldError>>;

/** A new type starts at `place`: a call the platform makes by itself, when a service for it is connected. */
export function meetingTypeValues(
  type: MeetingType | null,
  currency: string,
  place: MeetingPlace = 'online',
): MeetingTypeValues {
  if (!type) {
    return {
      name: '',
      minutes: 60,
      price: '',
      currency: MEETING_CURRENCIES.find((code) => code === currency) ?? 'PLN',
      bufferMinutes: '15',
      noticeHours: '24',
      cancelHours: '24',
      place,
      link: '',
      address: '',
      question: '',
    };
  }
  return {
    name: type.name,
    minutes: type.minutes,
    price: moneyText(type.price.amount),
    currency: type.price.currency,
    bufferMinutes: String(type.bufferMinutes),
    noticeHours: String(type.noticeHours),
    cancelHours: String(type.cancelHours),
    place: type.place,
    link: type.place === 'online' ? type.placeDetails : '',
    address: type.place === 'onsite' ? type.placeDetails : '',
    question: type.question,
  };
}

function textError(text: string, min: number, max: number): BookingFieldError | undefined {
  const { length } = text.trim();
  if (length === 0 && min > 0) return { key: 'required' };
  if (length < min) return { key: 'minLength', values: { min } };
  return length > max ? { key: 'maxLength', values: { max, count: length } } : undefined;
}

function wholeError(typed: string, max: number): BookingFieldError | undefined {
  const text = typed.trim();
  if (text === '') return { key: 'required' };
  if (!/^\d+$/.test(text)) return { key: /^\d+[.,]\d*$/.test(text) ? 'integer' : 'number' };
  return Number(text) > max ? { key: 'valueMax', values: { max } } : undefined;
}

function linkError(typed: string): BookingFieldError | undefined {
  const text = typed.trim();
  const error = textError(text, 1, LINK_MAX);
  if (error) return error;
  const url = URL.canParse(text) ? new URL(text) : null;
  return url?.protocol === 'https:' && !url.username && !url.password ? undefined : { key: 'link' };
}

function priceError(typed: string): BookingFieldError | undefined {
  if (typed.trim() === '') return { key: 'required' };
  const amount = parseMoney(typed);
  return amount === null || amount > MEETING_PRICE_MAX ? { key: 'price' } : undefined;
}

export function meetingTypeErrors(values: MeetingTypeValues): MeetingTypeErrors {
  const found: Record<MeetingTypeField, BookingFieldError | undefined> = {
    name: textError(values.name, MEETING_NAME_MIN, MEETING_NAME_MAX),
    price: priceError(values.price),
    bufferMinutes: wholeError(values.bufferMinutes, BUFFER_MINUTES_MAX),
    noticeHours: wholeError(values.noticeHours, NOTICE_HOURS_MAX),
    cancelHours: wholeError(values.cancelHours, CANCEL_HOURS_MAX),
    link: values.place === 'online' ? linkError(values.link) : undefined,
    address:
      values.place === 'onsite' ? textError(values.address, ADDRESS_MIN, ADDRESS_MAX) : undefined,
    question: textError(values.question, 0, QUESTION_MAX),
  };
  return Object.fromEntries(Object.entries(found).filter(([, error]) => error));
}

export const meetingTypePayload = (values: MeetingTypeValues): MeetingTypeInput => ({
  name: values.name,
  minutes: values.minutes,
  price: { amount: parseMoney(values.price) ?? 0, currency: values.currency },
  bufferMinutes: Number(values.bufferMinutes.trim()),
  noticeHours: Number(values.noticeHours.trim()),
  cancelHours: Number(values.cancelHours.trim()),
  place: values.place,
  // Google and Zoom give each meeting its own link.
  placeDetails: serviceOf(values.place)
    ? ''
    : values.place === 'online'
      ? values.link
      : values.address,
  question: values.question,
});

// ---- Refusals ---------------------------------------------------------------------------------------------------

export const BOOKING_NOTICES = [
  'notFound',
  'conflict',
  'slotTaken',
  'tooLate',
  'tooMany',
  'noPackage',
  'holdEnded',
  'inUse',
  'tooManyMoves',
  'notConnected',
  'unexpected',
] as const;
export type BookingNotice = (typeof BOOKING_NOTICES)[number];

const NOTICES: Readonly<Record<string, BookingNotice>> = {
  'not-found': 'notFound',
  conflict: 'conflict',
  'slot-taken': 'slotTaken',
  'too-late': 'tooLate',
  'too-many': 'tooMany',
  'no-package': 'noPackage',
  'hold-ended': 'holdEnded',
  // The price changed while the page was open: what it shows is old.
  'wrong-price': 'conflict',
  'in-use': 'inUse',
  'not-connected': 'notConnected',
};

/** What a booking action caught, as its screen says it. */
export const bookingNotice = (error: unknown): BookingNotice =>
  NOTICES[String(errorNamed(error, 'BookingError')?.code)] ?? 'unexpected';

import { z } from 'zod';
import {
  ADDRESS_MAX,
  ADDRESS_MIN,
  ANSWER_MAX,
  BUFFER_MINUTES_MAX,
  CANCEL_HOURS_MAX,
  CANCEL_REASON_MAX,
  CLIENT_EMAIL_MAX,
  CLIENT_NAME_MAX,
  CLIENT_NAME_MIN,
  DAYS_OFF_MAX,
  LINK_MAX,
  MEETING_CURRENCIES,
  MEETING_MINUTES,
  MEETING_NAME_MAX,
  MEETING_NAME_MIN,
  MEETING_PLACES,
  MEETING_PRICE_MAX,
  NOTICE_HOURS_MAX,
  PACKAGE_MEETINGS_MAX,
  PACKAGE_MEETINGS_MIN,
  QUESTION_MAX,
  RANGES_PER_DAY_MAX,
  TIME,
  ZOOM_KEY,
  ZOOM_KEY_MAX,
  isCalendarDate,
  isTimeZone,
  rangeProblem,
  serviceOf,
} from './rules';

// What the module saves, checked whatever the screen checked (invariant 11).

const date = z.string().refine(isCalendarDate);
const time = z.string().regex(TIME);

export const AVAILABILITY_SCHEMA = z
  .object({
    revision: z.number().int().min(0),
    weekly: z
      .array(z.object({ day: z.number().int().min(1).max(7), from: time, to: time }))
      .max(7 * RANGES_PER_DAY_MAX),
    daysOff: z
      .array(z.object({ from: date, to: date }).refine(({ from, to }) => from <= to))
      .max(DAYS_OFF_MAX),
  })
  .refine(({ weekly }) => weekly.every((_, index) => rangeProblem(weekly, index) === null), {
    path: ['weekly'],
  });
export type AvailabilityInput = z.input<typeof AVAILABILITY_SCHEMA>;

const isLink = (value: string) => {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === 'https:' && !url.username && !url.password;
};

export const MEETING_TYPE_SCHEMA = z
  .object({
    name: z.string().trim().min(MEETING_NAME_MIN).max(MEETING_NAME_MAX),
    minutes: z.literal(MEETING_MINUTES),
    price: z.object({
      amount: z.number().int().min(0).max(MEETING_PRICE_MAX),
      currency: z.enum(MEETING_CURRENCIES),
    }),
    bufferMinutes: z.number().int().min(0).max(BUFFER_MINUTES_MAX),
    noticeHours: z.number().int().min(0).max(NOTICE_HOURS_MAX),
    cancelHours: z.number().int().min(0).max(CANCEL_HOURS_MAX),
    place: z.enum(MEETING_PLACES),
    placeDetails: z.string().trim().max(LINK_MAX),
    question: z.string().trim().max(QUESTION_MAX),
  })
  .refine(
    ({ place, placeDetails }) => {
      // Every meeting gets a link of its own.
      if (serviceOf(place)) return placeDetails === '';
      if (place === 'online') return isLink(placeDetails);
      return placeDetails.length >= ADDRESS_MIN && placeDetails.length <= ADDRESS_MAX;
    },
    { path: ['placeDetails'] },
  );
export type MeetingTypeInput = z.input<typeof MEETING_TYPE_SCHEMA>;

export const CLIENT_NAME_SCHEMA = z
  .string()
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(CLIENT_NAME_MIN).max(CLIENT_NAME_MAX));

const timeZone = z.string().max(64).refine(isTimeZone);

export const BOOK_SCHEMA = z
  .object({
    typeId: z.uuid(),
    startsAt: z.date(),
    /**
     * How it becomes certain: `now` (a free meeting of somebody signed in), with a `package`, or held until the
     * `payment` or the click in an `email` (a free meeting of somebody not signed in, D3).
     */
    by: z.enum(['now', 'package', 'payment', 'email']),
    client: z.object({
      userId: z.uuid().nullable(),
      name: CLIENT_NAME_SCHEMA,
      email: z.string().trim().toLowerCase().pipe(z.email().max(CLIENT_EMAIL_MAX)),
      timeZone,
    }),
    answer: z.string().trim().max(ANSWER_MAX).default(''),
    /** The platform's. */
    timeZone,
    now: z.date().default(() => new Date()),
  })
  .refine(({ by, client }) => client.userId !== null || by === 'payment' || by === 'email', {
    path: ['client', 'userId'],
  });
export type BookInput = z.input<typeof BOOK_SCHEMA>;

export const MOVE_SCHEMA = z.object({
  bookingId: z.uuid(),
  startsAt: z.date(),
  by: z.enum(['client', 'team']),
  timeZone,
  now: z.date().default(() => new Date()),
});
export type MoveInput = z.input<typeof MOVE_SCHEMA>;

const CANCELERS = ['client', 'team'] as const;

/**
 * Who or what ended a meeting: its client, the team, a refund of what paid for it, the client's deleted account, or a
 * payment that came after its time went to somebody else (`late`).
 */
export type CanceledBy = (typeof CANCELERS)[number] | 'refund' | 'account' | 'late';

export const CANCEL_SCHEMA = z.object({
  bookingId: z.uuid(),
  by: z.enum(CANCELERS),
  reason: z.string().trim().max(CANCEL_REASON_MAX).default(''),
  now: z.date().default(() => new Date()),
});
export type CancelInput = z.input<typeof CANCEL_SCHEMA>;

export const PACKAGE_SCHEMA = z.object({
  userId: z.uuid(),
  source: z.string().min(1).max(80),
  productId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  typeId: z.uuid(),
  total: z.number().int().min(PACKAGE_MEETINGS_MIN).max(PACKAGE_MEETINGS_MAX),
});
export type PackageInput = z.input<typeof PACKAGE_SCHEMA>;

const zoomKey = z.string().trim().max(ZOOM_KEY_MAX);

/** An empty secret keeps the saved one of the same account and app. */
export const ZOOM_SCHEMA = z.object({
  accountId: zoomKey.regex(ZOOM_KEY),
  clientId: zoomKey.regex(ZOOM_KEY),
  clientSecret: zoomKey.refine((value) => value === '' || ZOOM_KEY.test(value)),
});
export type ZoomInput = z.input<typeof ZOOM_SCHEMA>;

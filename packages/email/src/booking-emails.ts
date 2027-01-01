/** Emails about 1:1 meetings (ADR 0058, mockup EmailBooking): to the client in the brand, and to the team. */
import { createTranslator } from 'use-intl/core';
import type { EmailMessage } from './index';
import type { EmailBlock } from './layout';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };
import {
  INTL_LOCALE,
  message,
  paragraph,
  translator,
  type StudentEmail,
  type StudentEmailBase,
  type StudentLocale,
} from './student-emails';

export interface EmailMeeting {
  title: string;
  minutes: number;
  startsAt: Date;
  endsAt: Date;
  /** The clock the times are told by. */
  timeZone: string;
  place: 'meet' | 'zoom' | 'onsite' | 'online';
  /** The link or the address; empty while Google or Zoom has not made the link (ADR 0059). */
  placeDetails: string;
}

/** The day, the hours and the short form for a subject. */
function timesOf({ startsAt, endsAt, timeZone }: EmailMeeting, locale: StudentLocale) {
  const shown = (at: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(INTL_LOCALE[locale], { ...options, timeZone }).format(at);
  const time = { hour: '2-digit', minute: '2-digit' } as const;
  return {
    date: shown(startsAt, { dateStyle: 'full' }),
    from: shown(startsAt, time),
    to: shown(endsAt, time),
    zone: timeZone,
    short: shown(startsAt, { weekday: 'short', day: '2-digit', month: '2-digit', ...time }),
  };
}

/** A subject is one line, whatever a name holds. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

interface ClientInput extends StudentEmailBase {
  name: string;
  meeting: EmailMeeting;
}

/** What the meeting is and when; where it is only once it is certain. */
function meetingBlocks({ meeting, locale }: ClientInput): EmailBlock[] {
  const t = translator(locale);
  const { date, from, to, zone } = timesOf(meeting, locale);
  const { title, minutes } = meeting;
  return [
    paragraph({ strong: t('booking.meeting', { title, minutes }) }),
    paragraph(t('booking.when', { date, from, to, zone })),
  ];
}

const placeBlock = ({
  meeting: { place, placeDetails: details },
  locale,
}: ClientInput): EmailBlock =>
  paragraph(
    details
      ? translator(locale)(`booking.places.${place}`, { details })
      : translator(locale)('booking.places.later'),
  );

/** A certain meeting: booked, moved to another time or place, its link ready at last, or coming tomorrow. */
export function bookingEmail(
  kind: 'confirmed' | 'time' | 'place' | 'link' | 'reminder',
  input: ClientInput & {
    cancelHours: number;
    /** Which of a package's meetings it is. */
    position: { number: number; total: number } | null;
    /** The client's meetings. */
    url: string;
    calendar: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { title } = input.meeting;
  const when = timesOf(input.meeting, input.locale).short;
  const email = message(t, input, {
    subject: oneLine(t(`booking.${kind}.subject`, { title, when })),
    preheader: t('booking.preheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(t(`booking.${kind}.body`, { platform: input.brand.platform })),
      ...meetingBlocks(input),
      placeBlock(input),
      ...(input.position ? [paragraph(t('booking.position', input.position))] : []),
      paragraph(t('booking.terms', { hours: input.cancelHours })),
      { kind: 'button', label: t('booking.manage'), url: input.url },
    ],
  });
  return { ...email, calendar: input.calendar };
}

export function bookingCanceledEmail(
  input: ClientInput & {
    by: 'client' | 'team' | 'refund' | 'late';
    reason: string;
    /** What happens to what was paid; null for a free meeting. */
    money: 'refunded' | 'returned' | 'kept' | null;
    /** Where another time is booked. */
    url: string;
    /** Takes the meeting out of the calendar; null when it never was in one. */
    calendar: string | null;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { by, reason, money, calendar } = input;
  const { title } = input.meeting;
  const when = timesOf(input.meeting, input.locale).short;
  const { platform } = input.brand;
  const email = message(t, input, {
    subject: oneLine(t('booking.canceled.subject', { title, when })),
    preheader: t('booking.canceled.preheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(t(`booking.canceled.body.${by}`, { platform })),
      ...meetingBlocks(input),
      ...(reason ? [paragraph(t('booking.canceled.reason', { reason }))] : []),
      ...(money ? [paragraph(t(`booking.canceled.${money}`))] : []),
      { kind: 'button', label: t('booking.canceled.again'), url: input.url },
    ],
  });
  return calendar ? { ...email, calendar } : email;
}

/** The link that makes a free meeting certain (D3); the address may be anybody's, so no name is used. */
export function bookingConfirmEmail(
  input: Omit<ClientInput, 'name'> & { url: string },
): StudentEmail {
  const t = translator(input.locale);
  const { title } = input.meeting;
  const when = timesOf(input.meeting, input.locale).short;
  return message(t, input, {
    subject: oneLine(t('booking.confirm.subject', { title, when })),
    preheader: t('booking.confirm.preheader'),
    blocks: [
      paragraph(t('freeClaim.greeting')),
      paragraph(t('booking.confirm.body', { platform: input.brand.platform })),
      ...meetingBlocks({ ...input, name: '' }),
      { kind: 'button', label: t('booking.confirm.button'), url: input.url },
      paragraph(t('booking.confirm.note')),
    ],
  });
}

const MESSAGES = { pl, en } as const;

/** What the client did with a meeting, for the people who run the platform. */
export function teamBookingEmail(
  kind: 'new' | 'moved' | 'canceled',
  input: {
    locale: StudentLocale;
    to: string;
    platform: string;
    /** Null when the person's account is gone. */
    client: { name: string; email: string } | null;
    meeting: EmailMeeting;
    /** Google or Zoom has not made its link. */
    linkMissing: boolean;
    answered: boolean;
    refunded: boolean;
    url: string;
    calendar: string;
  },
): EmailMessage {
  const { locale, to, platform, client, meeting, linkMissing, answered, refunded } = input;
  const { url, calendar } = input;
  const t = createTranslator({ locale, messages: MESSAGES[locale] });
  const person = client ? oneLine(client.name) : t('teamBooking.gone');
  const { date, from, to: until, zone, short } = timesOf(meeting, locale);
  const { title, minutes } = meeting;
  return {
    to,
    subject: oneLine(t(`teamBooking.subject.${kind}`, { person, when: short, platform })),
    text: [
      t(`teamBooking.body.${kind}`, { person }),
      [
        t('booking.meeting', { title, minutes }),
        t('booking.when', { date, from, to: until, zone }),
        ...(client ? [`${person} <${client.email}>`] : []),
      ].join('\n'),
      ...(linkMissing ? [t('teamBooking.linkMissing')] : []),
      ...(answered ? [t('teamBooking.answer')] : []),
      ...(refunded ? [t('teamBooking.refunded')] : []),
      t('teamBooking.open', { url }),
    ].join('\n\n'),
    calendar,
  };
}

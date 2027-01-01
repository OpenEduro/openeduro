import { createHash, randomBytes } from 'node:crypto';
import type { FilterQuery, InferEntity } from '@mikro-orm/core';
import { searchKey } from '@openeduro/courses/rules';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { getAvailability, lockCalendar } from './availability';
import { Booking, BookingPackage, BookingType } from './entity';
import { BookingError, isId } from './errors';
import {
  bookingAnswerEnds,
  bookingCanceled,
  bookingChanged,
  bookingConfirmed,
  bookingHoldEnds,
  bookingReminderDue,
} from './events';
import { calendarBusy } from './connections';
import { usablePackage } from './packages';
import {
  ANSWER_KEPT_DAYS,
  CONFIRM_HOLD_MINUTES,
  FREE_MEETINGS_MAX,
  HOLDS_MAX,
  PAYMENT_HOLD_MINUTES,
  REMINDER_HOURS,
  clientMay,
  endOf,
  freeStarts,
  serviceOf,
  type BookingTab,
  type BusyTime,
  type MeetingCurrency,
  type MeetingPlace,
  type MeetingTimes,
} from './rules';
import {
  BOOK_SCHEMA,
  CANCEL_SCHEMA,
  MOVE_SCHEMA,
  type BookInput,
  type CancelInput,
  type CanceledBy,
  type MoveInput,
} from './schemas';
import { requireType } from './types';

type BookingRow = InferEntity<typeof Booking>;
export type BookingStatus = 'held' | 'confirmed' | 'canceled' | 'expired';

export interface BookingDetail {
  id: string;
  typeId: string;
  typeName: string;
  minutes: number;
  price: { amount: number; currency: MeetingCurrency };
  cancelHours: number;
  place: MeetingPlace;
  placeDetails: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  awaits: 'payment' | 'email' | null;
  heldUntil: Date | null;
  userId: string | null;
  client: { name: string; email: string; timeZone: string };
  question: string;
  answer: string;
  orderId: string | null;
  packageId: string | null;
  /** Which of its package's meetings it is, e.g. 2 of 3; null without one, or when it was given back. */
  position: { number: number; total: number } | null;
  sequence: number;
  movedAt: Date | null;
  canceledAt: Date | null;
  canceledBy: CanceledBy | null;
  cancelReason: string;
  /** The cancellation gives the order's money back. */
  refundDue: boolean;
  createdAt: Date;
  /** It has no link yet, though its people were told of it: the service did not make one. */
  linkMissing: boolean;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** The meetings as screens show them, with their place in a package: by the order of their times. */
async function detailsOf({ em }: TenantContext, rows: BookingRow[]): Promise<BookingDetail[]> {
  const packages = [...new Set(rows.flatMap((row) => row.package?.id ?? []))];
  const used = packages.length
    ? await em.find(
        Booking,
        { package: { $in: packages }, packageUsed: true },
        { fields: ['id', 'package.total'], populate: ['package'], orderBy: { startsAt: 'asc' } },
      )
    : [];
  return rows.map((row) => {
    const mates = used.filter((mate) => mate.package?.id === row.package?.id);
    const index = mates.findIndex(({ id }) => id === row.id);
    return {
      id: row.id,
      typeId: row.type.id,
      typeName: row.typeName,
      minutes: row.minutes,
      price: { amount: row.priceAmount, currency: row.priceCurrency as MeetingCurrency },
      cancelHours: row.cancelHours,
      place: row.place as MeetingPlace,
      placeDetails: row.placeDetails,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      status: row.status as BookingStatus,
      awaits: row.awaits as BookingDetail['awaits'],
      heldUntil: row.heldUntil ?? null,
      userId: row.userId ?? null,
      client: { name: row.clientName, email: row.clientEmail, timeZone: row.clientTimeZone },
      question: row.question,
      answer: row.answer,
      orderId: row.orderId ?? null,
      packageId: row.package?.id ?? null,
      position:
        index < 0 ? null : { number: index + 1, total: mates[index]?.package?.total ?? index + 1 },
      sequence: row.sequence,
      movedAt: row.movedAt ?? null,
      canceledAt: row.canceledAt ?? null,
      canceledBy: (row.canceledBy ?? null) as CanceledBy | null,
      cancelReason: row.cancelReason,
      refundDue: row.refundDue,
      createdAt: row.createdAt,
      linkMissing: row.linkNews === 'link',
    };
  });
}

/** Held times still count: until their end, or while an order may still pay for them. */
const livingHold = (now: Date): FilterQuery<BookingRow> => ({
  status: 'held',
  $or: [{ heldUntil: { $gt: now } }, { orderId: { $ne: null } }],
});

/**
 * Deletes the held times that ended unpaid or unconfirmed before their job came, so that the database, which takes no
 * two meetings at one time, lets the next one in. Under the calendar's lock.
 */
async function clearEndedHolds({ em }: TenantContext, now: Date): Promise<void> {
  await em.nativeDelete(Booking, { status: 'held', heldUntil: { $lte: now }, orderId: null });
}

async function busyTimes({ em }: TenantContext, now: Date, except?: string): Promise<BusyTime[]> {
  const rows = await em.find(
    Booking,
    {
      $and: [
        { busyUntil: { $gt: now } },
        { $or: [{ status: 'confirmed' }, livingHold(now)] },
        ...(except ? [{ id: { $ne: except } }] : []),
      ],
    },
    { fields: ['startsAt', 'busyUntil'] },
  );
  return rows.map(({ startsAt, busyUntil }) => ({ from: startsAt, until: busyUntil }));
}

/**
 * When a meeting can start, the earliest first. `except` is the meeting being moved: its own time is free for it.
 */
export async function freeMeetingStarts(
  context: TenantContext,
  {
    meeting,
    timeZone,
    now = new Date(),
    except,
  }: { meeting: MeetingTimes; timeZone: string; now?: Date; except?: string },
): Promise<Date[]> {
  const availability = await getAvailability(context);
  const own = await busyTimes(context, now, except);
  const busy = [...own, ...(await calendarBusy(context, except))];
  return freeStarts({ availability, meeting, busy, timeZone, now });
}

/** When a meeting can be moved to. The team needs no notice. */
export async function freeMoves(
  context: TenantContext,
  {
    bookingId,
    by,
    timeZone,
    now = new Date(),
  }: { bookingId: string; by: 'client' | 'team'; timeZone: string; now?: Date },
): Promise<Date[]> {
  const row = await requireBooking(context, bookingId);
  const starts = await startsToMove(context, row, { by, timeZone, now });
  // Its own time is free for it, but no move.
  return starts.filter((start) => start.getTime() !== row.startsAt.getTime());
}

async function startsToMove(
  context: TenantContext,
  row: BookingRow,
  { by, timeZone, now }: { by: 'client' | 'team'; timeZone: string; now: Date },
): Promise<Date[]> {
  const type = await requireType(context, row.type.id);
  return freeMeetingStarts(context, {
    meeting: {
      minutes: row.minutes,
      bufferMinutes: row.bufferMinutes,
      noticeHours: by === 'team' ? 0 : type.noticeHours,
    },
    timeZone,
    now,
    except: row.id,
  });
}

const includes = (starts: readonly Date[], at: Date) =>
  starts.some((start) => start.getTime() === at.getTime());

async function requireBooking({ em }: TenantContext, id: string): Promise<BookingRow> {
  const row = isId(id) ? await em.findOne(Booking, { id }, { refresh: true }) : null;
  if (!row) throw new BookingError('not-found');
  return row;
}

/** One person books only so many free meetings, and holds only so many times (D3). */
async function assertRoom(
  { em }: TenantContext,
  { email, by, now }: { email: string; by: BookInput['by']; now: Date },
): Promise<void> {
  if (by === 'payment' || by === 'email') {
    const held = await em.count(Booking, { $and: [{ clientEmail: email }, livingHold(now)] });
    if (held >= HOLDS_MAX) throw new BookingError('too-many');
  }
  // Not for `email`: the answer would tell a stranger that the person is a client. Their click is checked instead.
  if (by === 'now') {
    const free = await em.count(Booking, {
      clientEmail: email,
      status: 'confirmed',
      startsAt: { $gt: now },
      orderId: null,
      package: null,
    });
    if (free >= FREE_MEETINGS_MAX) throw new BookingError('too-many');
  }
}

/** What follows a certain meeting: the news, a reminder a day before, and the end of the client's answer. */
async function emitConfirmed(
  context: TenantContext,
  events: EventBus,
  row: BookingRow,
  now: Date,
): Promise<void> {
  if (serviceOf(row.place as MeetingPlace)) {
    // The news waits for the link (`syncMeeting`).
    row.linkNews = 'confirmed';
    await context.em.flush();
  }
  await events.emit(context, bookingConfirmed, { bookingId: row.id });
  await queueFollowUps(context, events, row, now);
}

async function queueFollowUps(
  context: TenantContext,
  events: EventBus,
  { id: bookingId, startsAt, endsAt, answer }: BookingRow,
  now: Date,
): Promise<void> {
  const remindAt = new Date(startsAt.getTime() - REMINDER_HOURS * HOUR_MS);
  if (remindAt > now) {
    await events.emit(
      context,
      bookingReminderDue,
      { bookingId, startsAt: startsAt.toISOString() },
      { startAfter: remindAt },
    );
  }
  if (answer) {
    await events.emit(
      context,
      bookingAnswerEnds,
      { bookingId },
      { startAfter: new Date(endsAt.getTime() + ANSWER_KEPT_DAYS * DAY_MS) },
    );
  }
}

/**
 * Books a time (D2, D3, D4). `now` and `package` make it certain at once; `payment` and `email` hold it, and `token` is
 * the secret of the address that leads to the payment or confirms it.
 */
export async function book(
  context: TenantContext,
  events: EventBus,
  input: BookInput,
): Promise<{ bookingId: string; token: string | null }> {
  const { typeId, startsAt, by, client, answer, timeZone, now } = BOOK_SCHEMA.parse(input);
  await lockCalendar(context);
  const { em, tenantId } = context;
  const type = await requireType(context, typeId);
  // Whoever has a package books its type even after it was closed for others.
  if (!type.active && by !== 'package') throw new BookingError('not-found');
  if (by !== 'package' && (by === 'payment') !== type.priceAmount > 0) {
    throw new BookingError('wrong-price');
  }
  const pack =
    by === 'package' && client.userId
      ? await usablePackage(context, { userId: client.userId, typeId })
      : null;
  if (by === 'package' && !pack) throw new BookingError('no-package');
  await clearEndedHolds(context, now);
  await assertRoom(context, { email: client.email, by, now });
  const starts = await freeMeetingStarts(context, { meeting: type, timeZone, now });
  if (!includes(starts, startsAt)) throw new BookingError('slot-taken');

  const held = by === 'payment' || by === 'email';
  const token = held ? randomBytes(32).toString('base64url') : null;
  const minutes = by === 'payment' ? PAYMENT_HOLD_MINUTES : CONFIRM_HOLD_MINUTES;
  const heldUntil = held ? endOf(now, minutes) : null;
  const row = em.create(Booking, {
    tenantId,
    type,
    typeName: type.name,
    minutes: type.minutes,
    priceAmount: type.priceAmount,
    priceCurrency: type.priceCurrency,
    bufferMinutes: type.bufferMinutes,
    cancelHours: type.cancelHours,
    place: type.place,
    placeDetails: type.placeDetails,
    question: type.question,
    ...timesOf(startsAt, type),
    status: held ? 'held' : 'confirmed',
    awaits: held ? by : null,
    heldUntil,
    tokenHash: token && hashOf(token),
    userId: client.userId,
    clientName: client.name,
    clientEmail: client.email,
    clientTimeZone: client.timeZone,
    searchKey: searchKey(`${client.name} ${client.email} ${type.name}`).slice(0, 500),
    answer: type.question ? answer : '',
    orderId: null,
    package: pack,
    packageUsed: pack !== null,
    sequence: 0,
    movedAt: null,
    canceledAt: null,
    canceledBy: null,
    cancelReason: '',
    refundDue: false,
    createdAt: now,
    calendarId: null,
    zoomId: null,
    zoomConnectionId: null,
    linkNews: null,
    syncedSequence: null,
    syncTries: 0,
  });
  await em.flush();
  if (heldUntil) {
    await events.emit(context, bookingHoldEnds, { bookingId: row.id }, { startAfter: heldUntil });
  } else await emitConfirmed(context, events, row, now);
  return { bookingId: row.id, token };
}

const timesOf = (startsAt: Date, meeting: { minutes: number; bufferMinutes: number }) => {
  const endsAt = endOf(startsAt, meeting.minutes);
  return { startsAt, endsAt, busyUntil: endOf(endsAt, meeting.bufferMinutes) };
};

/** The meeting behind a payment's or a confirmation's address, whatever became of it. */
export async function bookingByToken(
  context: TenantContext,
  token: string,
): Promise<BookingDetail | null> {
  const row = token
    ? await context.em.findOne(Booking, { tokenHash: hashOf(token) }, { refresh: true })
    : null;
  return row ? ((await detailsOf(context, [row]))[0] ?? null) : null;
}

/** Makes a free meeting certain once its client clicked the link in the email, for the account they now have (D3). */
export async function confirmHeld(
  context: TenantContext,
  events: EventBus,
  { bookingId, userId, now: at }: { bookingId: string; userId: string; now?: Date },
): Promise<void> {
  await lockCalendar(context);
  // The clock after the wait for the lock: the time may have ended meanwhile.
  const now = at ?? new Date();
  const row = await requireBooking(context, bookingId);
  // A second click changes nothing.
  if (row.status === 'confirmed') return;
  if (row.status !== 'held' || row.awaits !== 'email' || !row.heldUntil || row.heldUntil <= now) {
    throw new BookingError('hold-ended');
  }
  // Another confirmation may have used the last of the free meetings meanwhile.
  await assertRoom(context, { email: row.clientEmail, by: 'now', now });
  await settle(context, events, row, userId, now);
}

async function settle(
  context: TenantContext,
  events: EventBus,
  row: BookingRow,
  userId: string | null,
  now: Date,
): Promise<void> {
  context.em.assign(row, { status: 'confirmed', awaits: null, heldUntil: null, userId });
  await context.em.flush();
  await emitConfirmed(context, events, row, now);
}

/**
 * Ties a held time to the order that pays for it. The first order starts the quarter of an hour again, so the whole of
 * it is there for the payment; the next ones do not, or a time could be held for ever. `replaces` is the order the
 * caller gave up: refused with `conflict` when another one took its place, or that one could be paid for nothing.
 */
export async function attachOrder(
  context: TenantContext,
  events: EventBus,
  {
    bookingId,
    orderId,
    replaces,
    now: at,
  }: { bookingId: string; orderId: string; replaces: string | null; now?: Date },
): Promise<void> {
  await lockCalendar(context);
  // The clock after the calls to Stripe and the wait for the lock: the time may be somebody else's by now.
  const now = at ?? new Date();
  const row = await requireBooking(context, bookingId);
  if (row.status !== 'held' || row.awaits !== 'payment' || !row.heldUntil || row.heldUntil <= now) {
    throw new BookingError('hold-ended');
  }
  if ((row.orderId ?? null) !== replaces) throw new BookingError('conflict');
  const first = !row.orderId;
  row.orderId = orderId;
  if (first) row.heldUntil = endOf(now, PAYMENT_HOLD_MINUTES);
  await context.em.flush();
  if (first) {
    await events.emit(context, bookingHoldEnds, { bookingId }, { startAfter: row.heldUntil });
  }
}

/**
 * The order is paid: its meeting is certain. A payment that came after the time was given up takes it back when it is
 * still free; otherwise the meeting is cancelled and the money goes back. Answers whether the order has a meeting.
 */
export async function settlePaidBooking(
  context: TenantContext,
  events: EventBus,
  { orderId, userId, now = new Date() }: { orderId: string; userId: string | null; now?: Date },
): Promise<boolean> {
  await lockCalendar(context);
  const { em } = context;
  const row = await em.findOne(Booking, { orderId }, { refresh: true });
  if (!row) return false;
  if (row.status !== 'held' && row.status !== 'expired') return true;
  // Without an address nobody is there any more: the account was deleted while its payment was on its way.
  if (row.status === 'expired' || !row.clientEmail) {
    const busy = [...(await busyTimes(context, now, row.id)), ...(await calendarBusy(context))];
    const free = busy.every(({ from, until }) => row.startsAt >= until || row.busyUntil <= from);
    if (!free || row.startsAt <= now || !row.clientEmail) {
      row.userId = userId;
      await end(context, events, row, { by: 'late', reason: '', refund: true, now });
      return true;
    }
    await clearEndedHolds(context, now);
  }
  await settle(context, events, row, userId, now);
  return true;
}

/**
 * Gives a held time up: the order that was to pay for it is closed, or there never was one. Answers whether it did; a
 * time whose end was put off, or that became certain, stays.
 */
export async function releaseHold(
  context: TenantContext,
  { bookingId, now = new Date() }: { bookingId: string; now?: Date },
): Promise<boolean> {
  await lockCalendar(context);
  const { em } = context;
  const row = isId(bookingId)
    ? await em.findOne(Booking, { id: bookingId }, { refresh: true })
    : null;
  if (row?.status !== 'held' || !row.heldUntil || row.heldUntil > now) return false;
  if (!row.orderId) {
    await em.nativeDelete(Booking, { id: row.id });
    return true;
  }
  // The row stays for a payment that may still come.
  em.assign(row, { status: 'expired', awaits: null, heldUntil: null, answer: '' });
  await em.flush();
  return true;
}

/** Moves a meeting to another free time: its client until the free change ends, the team until it begins (D5). */
export async function moveBooking(
  context: TenantContext,
  events: EventBus,
  input: MoveInput,
): Promise<void> {
  const { bookingId, startsAt, by, timeZone, now } = MOVE_SCHEMA.parse(input);
  await lockCalendar(context);
  const row = await requireBooking(context, bookingId);
  if (row.status !== 'confirmed') throw new BookingError('not-found');
  if (row.startsAt <= now || (by === 'client' && !clientMay(row, now).move)) {
    throw new BookingError('too-late');
  }
  if (row.startsAt.getTime() === startsAt.getTime()) return;
  const starts = await startsToMove(context, row, { by, timeZone, now });
  if (!includes(starts, startsAt)) throw new BookingError('slot-taken');
  await clearEndedHolds(context, now);
  context.em.assign(row, {
    ...timesOf(startsAt, row),
    sequence: row.sequence + 1,
    movedAt: now,
  });
  await context.em.flush();
  await events.emit(context, bookingChanged, { bookingId, what: 'time', by });
  await queueFollowUps(context, events, row, now);
}

/**
 * Cancels a meeting (D5). The team's cancellation, and the client's in time, give the money or the package's meeting
 * back; the client's later one gives nothing back. Answers what it gives back.
 */
export async function cancelBooking(
  context: TenantContext,
  events: EventBus,
  input: CancelInput,
): Promise<{ refund: boolean; packageReturned: boolean }> {
  const { bookingId, by, reason, now } = CANCEL_SCHEMA.parse(input);
  await lockCalendar(context);
  const row = await requireBooking(context, bookingId);
  if (row.status !== 'confirmed') throw new BookingError('not-found');
  if (row.startsAt <= now) throw new BookingError('too-late');
  const back = by === 'team' || clientMay(row, now).refund;
  return end(context, events, row, { by, reason, refund: back, now });
}

async function end(
  context: TenantContext,
  events: EventBus,
  row: BookingRow,
  { by, reason, refund, now }: { by: CanceledBy; reason: string; refund: boolean; now: Date },
): Promise<{ refund: boolean; packageReturned: boolean }> {
  const result = {
    refund: refund && Boolean(row.orderId),
    packageReturned: refund && row.packageUsed,
  };
  context.em.assign(row, {
    status: 'canceled',
    awaits: null,
    heldUntil: null,
    canceledAt: now,
    canceledBy: by,
    cancelReason: reason,
    refundDue: result.refund,
    packageUsed: row.packageUsed && !result.packageReturned,
    sequence: row.sequence + 1,
  });
  await context.em.flush();
  await events.emit(context, bookingCanceled, { bookingId: row.id });
  return result;
}

/** Cancels the upcoming meetings of somebody who deletes their account, on the terms of a client's cancellation. */
export async function cancelForAccount(
  context: TenantContext,
  events: EventBus,
  { userId, now }: { userId: string; now: Date },
): Promise<void> {
  const rows = await context.em.find(
    Booking,
    { userId, status: 'confirmed', startsAt: { $gt: now } },
    { refresh: true },
  );
  for (const row of rows) {
    await end(context, events, row, {
      by: 'account',
      reason: '',
      refund: clientMay(row, now).refund,
      now,
    });
  }
}

/** The order was refunded: its meeting is cancelled unless it took place. */
export async function cancelRefunded(
  context: TenantContext,
  events: EventBus,
  orderId: string,
  now: Date = new Date(),
): Promise<void> {
  await lockCalendar(context);
  await cancelUnpaid(context, events, { orderId }, 'refund', now);
}

async function cancelUnpaid(
  context: TenantContext,
  events: EventBus,
  paidBy: { orderId: string } | { package: string },
  by: 'refund' | 'team',
  now: Date,
): Promise<void> {
  const rows = await context.em.find(
    Booking,
    { ...paidBy, status: 'confirmed', startsAt: { $gt: now } },
    { refresh: true },
  );
  for (const row of rows) await end(context, events, row, { by, reason: '', refund: false, now });
}

/**
 * Stops the packages of a source, or of every source that starts with it (`access:<id>` and its times): nothing more
 * is booked from them. `cancel` also cancels their upcoming meetings, as
 * refunded or taken back by the team; without it they stay, for a late instalment.
 */
export async function stopPackages(
  context: TenantContext,
  events: EventBus,
  {
    source,
    cancel,
    now = new Date(),
  }: { source: string; cancel: 'refund' | 'team' | null; now?: Date },
): Promise<void> {
  await lockCalendar(context);
  const { em } = context;
  const rows = await em.find(
    BookingPackage,
    { $or: [{ source }, { source: { $like: `${source.replace(/[\\%_]/g, '\\$&')}:%` } }] },
    { refresh: true },
  );
  for (const row of rows) row.revokedAt ??= now;
  await em.flush();
  if (!cancel) return;
  for (const { id } of rows) await cancelUnpaid(context, events, { package: id }, cancel, now);
}

export async function getBooking(
  context: TenantContext,
  id: string,
): Promise<BookingDetail | null> {
  const row = isId(id) ? await context.em.findOne(Booking, { id }, { refresh: true }) : null;
  return row ? ((await detailsOf(context, [row]))[0] ?? null) : null;
}

/** The meeting an order paid for, or was to pay for. */
export async function bookingOfOrder(
  context: TenantContext,
  orderId: string,
): Promise<BookingDetail | null> {
  const row = await context.em.findOne(Booking, { orderId }, { refresh: true });
  return row ? ((await detailsOf(context, [row]))[0] ?? null) : null;
}

const inTab = (tab: BookingTab, now: Date): FilterQuery<BookingRow> => {
  if (tab === 'canceled') return { status: 'canceled' };
  if (tab === 'past') return { status: 'confirmed', endsAt: { $lte: now } };
  return { endsAt: { $gt: now }, $or: [{ status: 'confirmed' }, livingHold(now)] };
};

export const BOOKINGS_PAGE_SIZE_MAX = 100;

/** The team's list (mockup Bookings): one tab, the nearest meetings first, with the count of every tab. */
export async function listBookings(
  context: TenantContext,
  {
    tab,
    search = '',
    page = 1,
    pageSize,
    now = new Date(),
  }: { tab: BookingTab; search?: string; page?: number; pageSize: number; now?: Date },
): Promise<{ items: BookingDetail[]; total: number; counts: Record<BookingTab, number> }> {
  const { em } = context;
  const words = searchKey(search).split(/\s+/).filter(Boolean).slice(0, 10);
  const where: FilterQuery<BookingRow> = {
    $and: [
      inTab(tab, now),
      ...words.map((word) => ({
        searchKey: { $like: `%${word.replace(/[\\%_]/g, '\\$&')}%` },
      })),
    ],
  };
  const limit = Math.min(Math.max(pageSize, 1), BOOKINGS_PAGE_SIZE_MAX);
  const order = tab === 'upcoming' ? 'asc' : 'desc';
  const [rows, total] = await em.findAndCount(Booking, where, {
    orderBy: { startsAt: order, id: order },
    limit,
    offset: (Math.max(page, 1) - 1) * limit,
    refresh: true,
  });
  const counts = {
    upcoming: await em.count(Booking, inTab('upcoming', now)),
    past: await em.count(Booking, inTab('past', now)),
    canceled: await em.count(Booking, inTab('canceled', now)),
  };
  return { items: await detailsOf(context, rows), total, counts };
}

/** The certain meetings that start between two moments, e.g. today's on the dashboard. */
export async function bookingsBetween(
  context: TenantContext,
  from: Date,
  to: Date,
): Promise<BookingDetail[]> {
  const rows = await context.em.find(
    Booking,
    { status: 'confirmed', startsAt: { $gte: from, $lt: to } },
    { orderBy: { startsAt: 'asc' } },
  );
  return detailsOf(context, rows);
}

/** A person's meetings, the latest first; held times are not theirs yet. */
export async function studentBookings(
  context: TenantContext,
  userId: string,
): Promise<BookingDetail[]> {
  const rows = await context.em.find(
    Booking,
    { userId, status: { $in: ['confirmed', 'canceled'] } },
    { orderBy: { startsAt: 'desc', id: 'desc' }, refresh: true },
  );
  return detailsOf(context, rows);
}

/** A person's nearest meeting that has not ended. */
export async function nextBooking(
  context: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<BookingDetail | null> {
  const row = await context.em.findOne(
    Booking,
    { userId, status: 'confirmed', endsAt: { $gt: now } },
    { orderBy: { startsAt: 'asc' } },
  );
  return row ? ((await detailsOf(context, [row]))[0] ?? null) : null;
}

/** Deletes the client's answer once it is 30 days after the meeting (D9); a moved meeting has a later end. */
export async function deleteAnswer(
  { em }: TenantContext,
  bookingId: string,
  now: Date = new Date(),
): Promise<void> {
  await em.nativeUpdate(
    Booking,
    { id: bookingId, endsAt: { $lte: new Date(now.getTime() - ANSWER_KEPT_DAYS * DAY_MS) } },
    { answer: '' },
  );
}

/** Whether anything here can be booked now: the public page and its links depend on it. */
export const takesBookings = async ({ em }: TenantContext): Promise<boolean> =>
  (await em.count(BookingType, { active: true })) > 0;

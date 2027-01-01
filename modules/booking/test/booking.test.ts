import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Booking,
  BookingAvailability,
  BookingConnection,
  BookingError,
  BookingPackage,
  BookingType,
  attachOrder,
  book,
  bookingByToken,
  bookingOfOrder,
  bookingsBetween,
  cancelBooking,
  cancelRefunded,
  confirmHeld,
  createMeetingType,
  deleteAnswer,
  deleteMeetingType,
  deleteStudentBookings,
  exportBookings,
  freeMeetingStarts,
  freeMoves,
  getAvailability,
  getBooking,
  getMeetingType,
  givePackage,
  listBookings,
  meetingTypes,
  moveBooking,
  nextBooking,
  releaseHold,
  saveAvailability,
  setMeetingTypeActive,
  settlePaidBooking,
  stopPackages,
  studentBookings,
  studentPackages,
  takesBookings,
  updateMeetingType,
  type BookInput,
  type MeetingTypeInput,
} from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [BookingAvailability, BookingConnection, BookingType, BookingPackage, Booking],
    extensions: ['btree_gist'],
  });
});

afterAll(async () => {
  await db?.drop();
});

/** A Sunday; the platform is open on Mondays 9:00–12:00 and Tuesdays 9:00–11:00 by the clock of Warsaw. */
const NOW = new Date('2027-01-10T12:00:00Z');
const TIME_ZONE = 'Europe/Warsaw';
const MON_9 = new Date('2027-01-11T08:00:00Z');
const MON_930 = new Date('2027-01-11T08:30:00Z');
const MON_10 = new Date('2027-01-11T09:00:00Z');
const TUE_9 = new Date('2027-01-12T08:00:00Z');
const TUE_10 = new Date('2027-01-12T09:00:00Z');
const MON_9_LATER = new Date('2027-01-18T08:00:00Z');
const at = (time: string) => new Date(time);
const minutes = (from: Date, count: number) => new Date(from.getTime() + count * 60_000);

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'done',
    (error: unknown) => (error instanceof BookingError ? error.code : error),
  );

let announced: { name: string; payload: unknown; startAfter?: Date | undefined }[] = [];
const bus = {
  emit: (_context, event, payload, options) => {
    announced.push({ name: event.name, payload, startAfter: options?.startAfter });
    return Promise.resolve();
  },
} as EventBus;
const names = () => announced.map(({ name }) => name);

beforeEach(() => {
  announced = [];
});

const FREE: MeetingTypeInput = {
  name: 'Rozmowa wstępna',
  minutes: 30,
  price: { amount: 0, currency: 'PLN' },
  bufferMinutes: 0,
  noticeHours: 12,
  cancelHours: 24,
  place: 'online',
  placeDetails: 'https://meet.example.com/anna',
  question: 'O czym chcesz porozmawiać?',
};
const PAID: MeetingTypeInput = {
  ...FREE,
  name: 'Konsultacja 1:1',
  minutes: 60,
  price: { amount: 35_000, currency: 'PLN' },
  bufferMinutes: 30,
};

async function place() {
  const tenant = randomUUID();
  return inTenant(tenant, async (ctx) => {
    await saveAvailability(ctx, {
      revision: 0,
      weekly: [
        { day: 2, from: '09:00', to: '11:00' },
        { day: 1, from: '09:00', to: '12:00' },
      ],
      daysOff: [],
    });
    const free = await createMeetingType(ctx, FREE, NOW);
    const paid = await createMeetingType(ctx, PAID, minutes(NOW, 1));
    return { tenant, free, paid };
  });
}
type Place = Awaited<ReturnType<typeof place>>;

const person = (name = 'Jan Kot') => ({
  userId: randomUUID(),
  name,
  email: `${randomUUID().slice(0, 8)}@example.com`,
  timeZone: 'Europe/London',
});
type Person = ReturnType<typeof person>;

const reserve = (p: Place, input: Partial<BookInput> & Pick<BookInput, 'by'>) =>
  inTenant(p.tenant, (ctx) =>
    book(ctx, bus, {
      typeId: input.by === 'payment' || input.by === 'package' ? p.paid : p.free,
      startsAt: MON_9,
      client: person(),
      answer: 'O pracy',
      timeZone: TIME_ZONE,
      now: NOW,
      ...input,
    }),
  );
const read = async (p: Place, id: string) => {
  const found = await inTenant(p.tenant, (ctx) => getBooking(ctx, id));
  if (!found) throw new Error('No such booking');
  return found;
};
const starts = (p: Place, meeting = PAID, now = NOW) =>
  inTenant(p.tenant, (ctx) => freeMeetingStarts(ctx, { meeting, timeZone: TIME_ZONE, now }));

async function paidBooking(p: Place, client: Person = person(), startsAt = MON_9) {
  const orderId = randomUUID();
  const { bookingId } = await reserve(p, { by: 'payment', client, startsAt });
  await inTenant(p.tenant, async (ctx) => {
    await attachOrder(ctx, bus, { bookingId, orderId, replaces: null, now: NOW });
    await settlePaidBooking(ctx, bus, { orderId, userId: client.userId, now: NOW });
  });
  return { bookingId, orderId };
}

async function withPackage(p: Place, userId: string, total = 2, source = `order:${randomUUID()}`) {
  const productId = randomUUID();
  await inTenant(p.tenant, (ctx) =>
    givePackage(ctx, { userId, source, productId, title: 'Pakiet', typeId: p.paid, total }, NOW),
  );
  return { source, productId };
}

describe('availability', () => {
  it('is empty at first, saves sorted hours and refuses a stale form', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      expect(await getAvailability(ctx)).toEqual({ weekly: [], daysOff: [], revision: 0 });
      const input = {
        weekly: [
          { day: 3, from: '14:00', to: '16:00' },
          { day: 3, from: '09:00', to: '12:00' },
        ],
        daysOff: [{ from: '2027-02-01', to: '2027-02-05' }],
      };
      expect(await saveAvailability(ctx, { revision: 0, ...input })).toBe(1);
      expect((await getAvailability(ctx)).weekly[0]?.from).toBe('09:00');
      expect(await refusal(saveAvailability(ctx, { revision: 0, ...input }))).toBe('conflict');
      expect(await saveAvailability(ctx, { revision: 1, ...input })).toBe(2);
    });
  });

  it('refuses overlapping hours and impossible days', async () => {
    const save = (input: object) =>
      inTenant(randomUUID(), (ctx) =>
        refusal(saveAvailability(ctx, { revision: 0, weekly: [], daysOff: [], ...input })),
      );
    const overlap = [
      { day: 1, from: '09:00', to: '12:00' },
      { day: 1, from: '11:00', to: '13:00' },
    ];
    expect(await save({ weekly: overlap })).toBeInstanceOf(ZodError);
    expect(await save({ weekly: [{ day: 8, from: '09:00', to: '12:00' }] })).toBeInstanceOf(
      ZodError,
    );
    expect(await save({ daysOff: [{ from: '2027-02-30', to: '2027-03-01' }] })).toBeInstanceOf(
      ZodError,
    );
    expect(await save({ daysOff: [{ from: '2027-02-05', to: '2027-02-01' }] })).toBeInstanceOf(
      ZodError,
    );
  });
});

describe('meeting types', () => {
  it('leaves the addresses of the app’s own pages alone', async () => {
    const p = await place();
    await inTenant(p.tenant, async (ctx) => {
      await createMeetingType(ctx, { ...PAID, name: 'Confirm' }, NOW);
      await createMeetingType(ctx, { ...PAID, name: 'Pay' }, NOW);
      const slugs = (await meetingTypes(ctx)).map(({ slug }) => slug);
      expect(slugs).toEqual(expect.arrayContaining(['confirm-2', 'pay-2']));
    });
  });

  it('gives each its own address and keeps it when the name changes', async () => {
    const p = await place();
    await inTenant(p.tenant, async (ctx) => {
      const second = await createMeetingType(ctx, PAID, minutes(NOW, 2));
      const slugs = (await meetingTypes(ctx)).map(({ slug }) => slug);
      expect(slugs).toEqual(['rozmowa-wstepna', 'konsultacja-1-1', 'konsultacja-1-1-2']);
      await updateMeetingType(ctx, bus, second, { ...PAID, name: 'Inna', revision: 1 }, NOW);
      const changed = await getMeetingType(ctx, second);
      expect(changed).toMatchObject({ name: 'Inna', slug: 'konsultacja-1-1-2', revision: 2 });
      expect(
        await refusal(updateMeetingType(ctx, bus, second, { ...PAID, revision: 1 }, NOW)),
      ).toBe('conflict');
    });
  });

  it('wants a safe link online and an address on site', async () => {
    const create = (input: Partial<MeetingTypeInput>) =>
      inTenant(randomUUID(), (ctx) => refusal(createMeetingType(ctx, { ...FREE, ...input })));
    for (const placeDetails of [
      '',
      'http://meet.example.com',
      'javascript:alert(1)',
      'https://a:b@example.com',
    ]) {
      expect(await create({ placeDetails })).toBeInstanceOf(ZodError);
    }
    expect(await create({ place: 'onsite', placeDetails: 'ul.' })).toBeInstanceOf(ZodError);
    expect(await create({ place: 'onsite', placeDetails: 'ul. Długa 1, Kraków' })).toBe('done');
  });

  it('closes for others, and is deleted only when nobody ever booked it', async () => {
    const p = await place();
    await reserve(p, { by: 'now' });
    await inTenant(p.tenant, async (ctx) => {
      expect(await refusal(deleteMeetingType(ctx, p.free))).toBe('in-use');
      await deleteMeetingType(ctx, p.paid);
      expect(await getMeetingType(ctx, p.paid)).toBeNull();
      await setMeetingTypeActive(ctx, p.free, false);
      expect(await meetingTypes(ctx, { active: true })).toEqual([]);
      expect(await takesBookings(ctx)).toBe(false);
      expect(await refusal(deleteMeetingType(ctx, 'nope'))).toBe('not-found');
    });
    expect(await refusal(reserve(p, { by: 'now', startsAt: TUE_9 }))).toBe('not-found');
  });

  it('brings a new link to the upcoming meetings and tells only about those', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'now' });
    announced = [];
    const placeDetails = 'https://meet.example.com/new';
    await inTenant(p.tenant, async (ctx) => {
      await updateMeetingType(ctx, bus, p.free, { ...FREE, minutes: 60, revision: 1 }, NOW);
      expect(announced).toEqual([]);
      await updateMeetingType(ctx, bus, p.free, { ...FREE, placeDetails, revision: 2 }, NOW);
    });
    expect(announced).toMatchObject([
      { name: 'booking.changed', payload: { bookingId, what: 'place', by: 'team' } },
    ]);
    expect(await read(p, bookingId)).toMatchObject({ placeDetails, minutes: 30, sequence: 1 });
  });
});

describe('booking', () => {
  it('makes a free meeting certain at once and queues what follows it', async () => {
    const p = await place();
    const client = person();
    const { bookingId, token } = await reserve(p, { by: 'now', client, startsAt: TUE_9 });
    expect(token).toBeNull();
    expect(await read(p, bookingId)).toMatchObject({
      status: 'confirmed',
      typeName: 'Rozmowa wstępna',
      startsAt: TUE_9,
      endsAt: minutes(TUE_9, 30),
      answer: 'O pracy',
      client: { name: 'Jan Kot', timeZone: 'Europe/London' },
      position: null,
    });
    expect(announced).toEqual([
      { name: 'booking.confirmed', payload: { bookingId }, startAfter: undefined },
      {
        name: 'booking.reminder-due',
        payload: { bookingId, startsAt: TUE_9.toISOString() },
        startAfter: MON_9,
      },
      {
        name: 'booking.answer-ends',
        payload: { bookingId },
        startAfter: at('2027-02-11T08:30:00Z'),
      },
    ]);
  });

  it('sends no reminder when the meeting is less than a day away', async () => {
    const p = await place();
    await reserve(p, { by: 'now', answer: '' });
    expect(names()).toEqual(['booking.confirmed']);
  });

  it('never gives one time, or its break, to two people', async () => {
    const p = await place();
    await reserve(p, { by: 'payment' });
    // 9:00–10:00 and the break to 10:30.
    expect((await starts(p, FREE)).slice(0, 2)).toEqual([at('2027-01-11T09:30:00Z'), MON_11()]);
    for (const startsAt of [MON_9, MON_930, MON_10]) {
      expect(await refusal(reserve(p, { by: 'now', startsAt }))).toBe('slot-taken');
    }
    const race = await Promise.all(
      [1, 2, 3].map(() => refusal(reserve(p, { by: 'now', startsAt: TUE_9 }))),
    );
    expect(race.sort()).toEqual(['done', 'slot-taken', 'slot-taken']);
  });
  const MON_11 = () => at('2027-01-11T10:00:00Z');

  it('refuses times outside the open hours and the notice', async () => {
    const p = await place();
    for (const startsAt of [at('2027-01-11T12:00:00Z'), at('2027-01-13T08:00:00Z')]) {
      expect(await refusal(reserve(p, { by: 'now', startsAt }))).toBe('slot-taken');
    }
    const late = at('2027-01-10T21:00:00Z');
    expect(await refusal(reserve(p, { by: 'now', now: late }))).toBe('slot-taken');
  });

  it('keeps paid meetings paid and free ones free', async () => {
    const p = await place();
    expect(await refusal(reserve(p, { by: 'now', typeId: p.paid }))).toBe('wrong-price');
    expect(await refusal(reserve(p, { by: 'email', typeId: p.paid }))).toBe('wrong-price');
    expect(await refusal(reserve(p, { by: 'payment', typeId: p.free }))).toBe('wrong-price');
    const nobody = { ...person(), userId: null };
    expect(await refusal(reserve(p, { by: 'now', client: nobody }))).toBeInstanceOf(ZodError);
  });

  it('is alone at its time, which the database guards too', async () => {
    const p = await place();
    await reserve(p, { by: 'now' });
    const { bookingId } = await reserve(p, { by: 'now', startsAt: TUE_9 });
    const clash = inTenant(p.tenant, ({ em }) =>
      em.nativeUpdate(
        Booking,
        { id: bookingId },
        { startsAt: MON_9, endsAt: MON_930, busyUntil: MON_930 },
      ),
    );
    await expect(clash).rejects.toThrow(/booking_one_at_a_time/);
  });

  it('lets one person have three upcoming free meetings and hold three times', async () => {
    const p = await place();
    const client = person();
    for (const startsAt of [MON_9, MON_930, MON_10]) {
      await reserve(p, { by: 'now', client, startsAt });
    }
    expect(await refusal(reserve(p, { by: 'now', client, startsAt: TUE_9 }))).toBe('too-many');
    // Somebody without an account gets no such answer: it would say that the person is a client.
    const later = at('2027-01-25T08:00:00Z');
    const { bookingId } = await reserve(p, { by: 'email', client, startsAt: later });
    const confirmed = inTenant(p.tenant, (ctx) =>
      confirmHeld(ctx, bus, { bookingId, userId: client.userId, now: NOW }),
    );
    expect(await refusal(confirmed)).toBe('too-many');
    const other = person();
    for (const startsAt of [TUE_9, TUE_10, MON_9_LATER]) {
      await reserve(p, { by: 'email', client: other, startsAt });
    }
    const fourth = at('2027-01-19T08:00:00Z');
    expect(await refusal(reserve(p, { by: 'email', client: other, startsAt: fourth }))).toBe(
      'too-many',
    );
  });
});

describe('a held time', () => {
  it('waits half an hour for the click in the email', async () => {
    const p = await place();
    const userId = randomUUID();
    const client = { ...person(), userId: null };
    const { bookingId, token } = await reserve(p, { by: 'email', client });
    expect(announced).toMatchObject([{ name: 'booking.hold-ends', startAfter: minutes(NOW, 30) }]);
    const found = await inTenant(p.tenant, (ctx) => bookingByToken(ctx, token ?? ''));
    expect(found).toMatchObject({ id: bookingId, status: 'held', awaits: 'email' });
    expect(await inTenant(p.tenant, (ctx) => bookingByToken(ctx, 'wrong'))).toBeNull();
    const confirm = (now: Date) =>
      inTenant(p.tenant, (ctx) => refusal(confirmHeld(ctx, bus, { bookingId, userId, now })));
    expect(await confirm(minutes(NOW, 30))).toBe('hold-ended');
    expect(await confirm(minutes(NOW, 29))).toBe('done');
    expect(await read(p, bookingId)).toMatchObject({ status: 'confirmed', userId });
    announced = [];
    expect(await confirm(minutes(NOW, 40))).toBe('done');
    expect(announced).toEqual([]);
  });

  it('is free again once it ends, and its row goes when nothing was to pay for it', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'payment' });
    const release = (now: Date) =>
      inTenant(p.tenant, (ctx) => releaseHold(ctx, { bookingId, now }));
    expect(await release(minutes(NOW, 14))).toBe(false);
    expect((await starts(p, PAID, minutes(NOW, 16)))[0]).toEqual(MON_9);
    expect(await release(minutes(NOW, 15))).toBe(true);
    expect(await inTenant(p.tenant, (ctx) => getBooking(ctx, bookingId))).toBeNull();
    expect(await release(minutes(NOW, 15))).toBe(false);
  });

  it('gives its time up to the next one even before its job comes', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'email' });
    await reserve(p, { by: 'now', now: minutes(NOW, 31) });
    expect(await inTenant(p.tenant, (ctx) => getBooking(ctx, bookingId))).toBeNull();
  });

  it('stays taken while its order may still be paid, and the first order gives it a quarter more', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'payment' });
    const attach = (orderId: string, replaces: string | null, now: Date) =>
      inTenant(p.tenant, (ctx) =>
        refusal(attachOrder(ctx, bus, { bookingId, orderId, replaces, now })),
      );
    const first = randomUUID();
    const orderId = randomUUID();
    expect(await attach(first, null, minutes(NOW, 10))).toBe('done');
    // A second tab that saw no order, so it gave none up: the first one could still be paid.
    expect(await attach(randomUUID(), null, minutes(NOW, 11))).toBe('conflict');
    expect(await attach(orderId, first, minutes(NOW, 20))).toBe('done');
    expect((await read(p, bookingId)).heldUntil).toEqual(minutes(NOW, 25));
    expect(names()).toEqual(['booking.hold-ends', 'booking.hold-ends']);
    expect(await attach(randomUUID(), orderId, minutes(NOW, 25))).toBe('hold-ended');
    expect((await starts(p, PAID, minutes(NOW, 60)))[0]).not.toEqual(MON_9);
    await inTenant(p.tenant, async (ctx) => {
      await settlePaidBooking(ctx, bus, { orderId, userId: null, now: minutes(NOW, 60) });
      expect(await bookingOfOrder(ctx, orderId)).toMatchObject({ status: 'confirmed' });
      // Told twice, it stays as it is.
      await settlePaidBooking(ctx, bus, { orderId, userId: null, now: minutes(NOW, 61) });
    });
    expect(names().filter((name) => name === 'booking.confirmed')).toHaveLength(1);
  });

  it.each([
    ['takes the time back when it is free', false, { status: 'confirmed', refundDue: false }],
    [
      'gives the money back when it is not',
      true,
      { status: 'canceled', canceledBy: 'late', refundDue: true },
    ],
  ])('a payment that comes too late %s', async (_, taken, expected) => {
    const p = await place();
    const orderId = randomUUID();
    const { bookingId } = await reserve(p, { by: 'payment' });
    const now = minutes(NOW, 20);
    await inTenant(p.tenant, async (ctx) => {
      await attachOrder(ctx, bus, { bookingId, orderId, replaces: null, now: NOW });
      expect(await releaseHold(ctx, { bookingId, now })).toBe(true);
    });
    expect((await read(p, bookingId)).status).toBe('expired');
    if (taken) await reserve(p, { by: 'now', startsAt: MON_930, now });
    await inTenant(p.tenant, (ctx) =>
      settlePaidBooking(ctx, bus, { orderId, userId: randomUUID(), now }),
    );
    expect(await read(p, bookingId)).toMatchObject(expected);
  });
});

describe('a payment of somebody who deleted the account meanwhile', () => {
  it('goes back', async () => {
    const p = await place();
    const client = person();
    const orderId = randomUUID();
    const { bookingId } = await reserve(p, { by: 'payment', client });
    await inTenant(p.tenant, async (ctx) => {
      await attachOrder(ctx, bus, { bookingId, orderId, replaces: null, now: NOW });
      await deleteStudentBookings(ctx, bus, { ...client, now: NOW });
      await settlePaidBooking(ctx, bus, { orderId, userId: null, now: NOW });
    });
    expect(await read(p, bookingId)).toMatchObject({ status: 'canceled', refundDue: true });
  });
});

describe('changes', () => {
  it('moves a meeting, with its break, and counts the change', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'now', startsAt: TUE_9 });
    announced = [];
    await inTenant(p.tenant, async (ctx) => {
      const options = { bookingId, by: 'client' as const, timeZone: TIME_ZONE, now: NOW };
      const moves = await freeMoves(ctx, options);
      expect(moves).toContainEqual(MON_9_LATER);
      expect(moves).not.toContainEqual(TUE_9);
      await moveBooking(ctx, bus, { ...options, startsAt: TUE_9 });
      expect(announced).toEqual([]);
      await moveBooking(ctx, bus, { ...options, startsAt: MON_9_LATER });
    });
    expect(await read(p, bookingId)).toMatchObject({
      startsAt: MON_9_LATER,
      endsAt: minutes(MON_9_LATER, 30),
      sequence: 1,
      movedAt: NOW,
    });
    expect(names()).toEqual(['booking.changed', 'booking.reminder-due', 'booking.answer-ends']);
    expect(await starts(p, FREE)).toContainEqual(TUE_9);
  });

  it('is open to the client only in time, and to the team until it begins, without notice', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'now' });
    await reserve(p, { by: 'now', startsAt: TUE_9 });
    const move = (by: 'client' | 'team', startsAt: Date, now: Date) =>
      inTenant(p.tenant, (ctx) =>
        refusal(moveBooking(ctx, bus, { bookingId, startsAt, by, timeZone: TIME_ZONE, now })),
      );
    expect(await move('client', TUE_10, NOW)).toBe('too-late');
    expect(await move('team', TUE_9, NOW)).toBe('slot-taken');
    expect(await move('team', MON_930, at('2027-01-11T07:30:00Z'))).toBe('done');
    expect(await move('team', TUE_10, at('2027-01-11T08:30:00Z'))).toBe('too-late');
  });

  it('gives the money back for a cancellation in time, and not for a late one', async () => {
    const p = await place();
    const inTime = await paidBooking(p, person(), TUE_9);
    const late = await paidBooking(p, person(), MON_9);
    const byTeam = await paidBooking(p, person(), at('2027-01-11T10:00:00Z'));
    const cancel = (bookingId: string, by: 'client' | 'team') =>
      inTenant(p.tenant, (ctx) =>
        cancelBooking(ctx, bus, { bookingId, by, reason: 'Choroba', now: NOW }),
      );
    expect(await cancel(inTime.bookingId, 'client')).toEqual({
      refund: true,
      packageReturned: false,
    });
    expect(await cancel(late.bookingId, 'client')).toEqual({
      refund: false,
      packageReturned: false,
    });
    expect(await cancel(byTeam.bookingId, 'team')).toEqual({
      refund: true,
      packageReturned: false,
    });
    expect(await read(p, byTeam.bookingId)).toMatchObject({
      status: 'canceled',
      canceledBy: 'team',
      cancelReason: 'Choroba',
      refundDue: true,
    });
    expect(await refusal(cancel(late.bookingId, 'team'))).toBe('not-found');
    expect((await starts(p))[0]).toEqual(MON_9);
  });

  it('refuses to cancel a meeting that has begun', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'now' });
    const work = inTenant(p.tenant, (ctx) =>
      cancelBooking(ctx, bus, { bookingId, by: 'team', now: MON_9 }),
    );
    expect(await refusal(work)).toBe('too-late');
  });

  it('cancels what a refunded order paid for', async () => {
    const p = await place();
    const { bookingId, orderId } = await paidBooking(p);
    await inTenant(p.tenant, (ctx) => cancelRefunded(ctx, bus, orderId, NOW));
    expect(await read(p, bookingId)).toMatchObject({
      status: 'canceled',
      canceledBy: 'refund',
      refundDue: false,
    });
  });
});

describe('packages', () => {
  it('pay for meetings of their type until they run out, closed types too', async () => {
    const p = await place();
    const client = person();
    await withPackage(p, client.userId);
    await inTenant(p.tenant, (ctx) => setMeetingTypeActive(ctx, p.paid, false));
    const later = await reserve(p, { by: 'package', client, startsAt: TUE_9 });
    const sooner = await reserve(p, { by: 'package', client, startsAt: MON_9 });
    expect((await read(p, sooner.bookingId)).position).toEqual({ number: 1, total: 2 });
    expect((await read(p, later.bookingId)).position).toEqual({ number: 2, total: 2 });
    const third = { by: 'package' as const, client, startsAt: MON_9_LATER };
    expect(await refusal(reserve(p, third))).toBe('no-package');
    expect(await refusal(reserve(p, { ...third, client: person() }))).toBe('no-package');
    // In time: the meeting goes back to the package. Late: it does not.
    await inTenant(p.tenant, async (ctx) => {
      const late = { bookingId: sooner.bookingId, by: 'client' as const, now: NOW };
      expect((await cancelBooking(ctx, bus, late)).packageReturned).toBe(false);
      const inTime = { ...late, bookingId: later.bookingId };
      expect((await cancelBooking(ctx, bus, inTime)).packageReturned).toBe(true);
      expect(await studentPackages(ctx, client.userId)).toMatchObject([
        { title: 'Pakiet', total: 2, used: 1, type: { id: p.paid } },
      ]);
    });
    expect(await refusal(reserve(p, third))).toBe('done');
  });

  it('are given once for a source, stop, and come back', async () => {
    const p = await place();
    const client = person();
    const { source } = await withPackage(p, client.userId);
    const { bookingId } = await reserve(p, { by: 'package', client });
    const stop = (cancel: 'refund' | 'team' | null) =>
      inTenant(p.tenant, (ctx) => stopPackages(ctx, bus, { source, cancel, now: NOW }));
    await stop(null);
    expect((await read(p, bookingId)).status).toBe('confirmed');
    const again = { by: 'package' as const, client, startsAt: TUE_9 };
    expect(await refusal(reserve(p, again))).toBe('no-package');
    await inTenant(p.tenant, async (ctx) => {
      const [row] = await ctx.em.find(BookingPackage, { source });
      const input = { userId: client.userId, source, title: 'Pakiet', typeId: p.paid, total: 2 };
      await givePackage(ctx, { ...input, productId: row?.productId ?? '' }, NOW);
      expect(await studentPackages(ctx, client.userId)).toHaveLength(1);
    });
    await stop('team');
    expect(await read(p, bookingId)).toMatchObject({ status: 'canceled', canceledBy: 'team' });
  });
});

describe('lists', () => {
  it('split meetings by tab, search them and count every tab', async () => {
    const p = await place();
    const jan = person('Jan Łoś');
    await reserve(p, { by: 'now', client: jan, startsAt: TUE_9 });
    await reserve(p, { by: 'now', client: person('Ola Sowa') });
    await reserve(p, { by: 'payment', startsAt: MON_9_LATER });
    const { bookingId } = await reserve(p, { by: 'now', client: jan, startsAt: TUE_10 });
    await inTenant(p.tenant, async (ctx) => {
      await cancelBooking(ctx, bus, { bookingId, by: 'team', now: NOW });
      const list = (input: object) =>
        listBookings(ctx, { tab: 'upcoming', pageSize: 10, now: NOW, ...input });
      const all = await list({});
      expect(all.counts).toEqual({ upcoming: 3, past: 0, canceled: 1 });
      expect(all.items.map(({ startsAt }) => startsAt)).toEqual([MON_9, TUE_9, MON_9_LATER]);
      expect((await list({ search: 'los rozmowa' })).items).toMatchObject([
        { client: { name: 'Jan Łoś' } },
      ]);
      expect((await list({ search: '%' })).total).toBe(0);
      expect((await list({ page: 2, pageSize: 2 })).items).toHaveLength(1);
      expect((await list({ tab: 'canceled' })).items).toHaveLength(1);
      // The held time has ended, and the first meeting took place.
      const next = { now: minutes(MON_9, 30) };
      expect((await list({ tab: 'past', ...next })).counts).toEqual({
        upcoming: 1,
        past: 1,
        canceled: 1,
      });
      expect(await bookingsBetween(ctx, MON_9, TUE_9)).toHaveLength(1);
      expect(await studentBookings(ctx, jan.userId)).toHaveLength(2);
      expect(await nextBooking(ctx, jan.userId, NOW)).toMatchObject({ startsAt: TUE_9 });
      expect(await nextBooking(ctx, randomUUID(), NOW)).toBeNull();
    });
  });
});

describe('personal data', () => {
  it('deletes the answer 30 days after the meeting, not sooner', async () => {
    const p = await place();
    const { bookingId } = await reserve(p, { by: 'now' });
    const due = at('2027-02-10T08:30:00Z');
    await inTenant(p.tenant, (ctx) => deleteAnswer(ctx, bookingId, minutes(due, -1)));
    expect((await read(p, bookingId)).answer).toBe('O pracy');
    await inTenant(p.tenant, (ctx) => deleteAnswer(ctx, bookingId, due));
    expect((await read(p, bookingId)).answer).toBe('');
  });

  it('exports meetings and packages, of all or of one person', async () => {
    const p = await place();
    const client = person();
    await withPackage(p, client.userId);
    await reserve(p, { by: 'package', client });
    await reserve(p, { by: 'now', startsAt: TUE_9 });
    await reserve(p, { by: 'email', startsAt: TUE_10 });
    await inTenant(p.tenant, async (ctx) => {
      expect((await exportBookings(ctx)).bookings).toHaveLength(2);
      const own = await exportBookings(ctx, { userId: client.userId });
      expect(own.bookings).toMatchObject([
        { meeting: 'Konsultacja 1:1', clientEmail: client.email, package: 'Pakiet' },
      ]);
      expect(own.packages).toMatchObject([{ title: 'Pakiet', total: 2 }]);
    });
  });

  it('cancels upcoming meetings with the account and leaves nothing about the person', async () => {
    const p = await place();
    const client = person();
    await withPackage(p, client.userId);
    const past = await reserve(p, { by: 'package', client });
    const coming = await paidBooking(p, client, MON_9_LATER);
    const held = await reserve(p, {
      by: 'email',
      client: { ...client, userId: null },
      startsAt: TUE_9,
    });
    const other = await reserve(p, { by: 'now', startsAt: TUE_10 });
    const now = at('2027-01-11T12:00:00Z');
    await inTenant(p.tenant, async (ctx) => {
      await deleteStudentBookings(ctx, bus, { userId: client.userId, email: client.email, now });
      expect(await exportBookings(ctx, { userId: client.userId })).toEqual({
        bookings: [],
        packages: [],
      });
      expect(await getBooking(ctx, held.bookingId)).toBeNull();
    });
    const nobody = { userId: null, client: { name: '', email: '' }, answer: '', packageId: null };
    expect(await read(p, past.bookingId)).toMatchObject({ ...nobody, status: 'confirmed' });
    expect(await read(p, coming.bookingId)).toMatchObject({
      ...nobody,
      status: 'canceled',
      canceledBy: 'account',
      refundDue: true,
    });
    expect((await read(p, other.bookingId)).client.name).toBe('Jan Kot');
  });
});

describe('tenant isolation', () => {
  it('keeps every table to its platform', async () => {
    const { tenant: owner, free } = await place();
    await expectTenantIsolation({
      orm: db.orm,
      entity: BookingAvailability,
      makeData: () => ({ weekly: [], daysOff: [], revision: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: BookingType,
      makeData: () => ({
        name: 'Rozmowa',
        slug: 'rozmowa',
        minutes: 30,
        priceAmount: 0,
        priceCurrency: 'PLN',
        bufferMinutes: 0,
        noticeHours: 0,
        cancelHours: 24,
        place: 'online',
        placeDetails: 'https://example.com',
        question: '',
        active: true,
        revision: 1,
        createdAt: NOW,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: BookingPackage,
      owner,
      makeData: () => ({
        userId: randomUUID(),
        source: 'order:1',
        productId: randomUUID(),
        title: 'Pakiet',
        type: free,
        total: 3,
        revokedAt: null,
        createdAt: NOW,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Booking,
      owner,
      makeData: () => ({
        type: free,
        typeName: 'Rozmowa',
        minutes: 30,
        priceAmount: 0,
        priceCurrency: 'PLN',
        bufferMinutes: 0,
        cancelHours: 24,
        place: 'online',
        placeDetails: 'https://example.com',
        question: '',
        startsAt: MON_9,
        endsAt: MON_930,
        busyUntil: MON_930,
        status: 'confirmed',
        awaits: null,
        heldUntil: null,
        tokenHash: null,
        userId: null,
        clientName: 'Jan Kot',
        clientEmail: 'jan@example.com',
        clientTimeZone: TIME_ZONE,
        searchKey: 'jan kot',
        answer: '',
        orderId: null,
        package: null,
        packageUsed: false,
        sequence: 0,
        movedAt: null,
        canceledAt: null,
        canceledBy: null,
        cancelReason: '',
        refundDue: false,
        createdAt: NOW,
        calendarId: null,
        zoomId: null,
        zoomConnectionId: null,
        linkNews: null,
        syncedSequence: null,
        syncTries: 0,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: BookingConnection,
      makeData: () => ({
        service: 'google' as const,
        account: 'anna@example.com',
        credentials: 'sealed',
        connectedAt: NOW,
        brokenAt: null,
        busy: [],
        busyReadAt: null,
        busyAskedAt: null,
        silentSince: null,
      }),
    });
  });
});

import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Booking,
  BookingAvailability,
  BookingConnection,
  BookingError,
  BookingPackage,
  BookingType,
  ServiceError,
  ZOOM_SCOPES,
  attachOrder,
  book,
  calendarClientsFromEnv,
  cancelBooking,
  connectGoogle,
  connectZoom,
  createMeetingType,
  deleteStudentBookings,
  disconnectService,
  freeMeetingStarts,
  freeMoves,
  getBooking,
  googleAuthorization,
  meetingConnections,
  moveBooking,
  refreshBusyTimes,
  releaseHold,
  saveAvailability,
  settlePaidBooking,
  syncMeeting,
  updateMeetingType,
  type CalendarDeps,
  type MeetingPlace,
  type MeetingTypeInput,
} from '../src/index';
import { FAKE_ZOOM, createFakeServices, type FakeServices } from '../src/testing';

// Google Calendar, Meet and Zoom behind meetings (ADR 0059), against the in-memory services.

let db: TestDatabase;
let fake: FakeServices;
let deps: CalendarDeps;
const box = createSecretBox(randomBytes(32));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [BookingAvailability, BookingConnection, BookingType, BookingPackage, Booking],
    extensions: ['btree_gist'],
  });
});
afterAll(async () => {
  await db?.drop();
});

/** A Sunday; the platform is open on Mondays 9:00–12:00 by the clock of Warsaw. */
const NOW = new Date('2027-01-10T12:00:00Z');
const TIME_ZONE = 'Europe/Warsaw';
const REDIRECT = 'https://app.example.com/api/google-calendar';
const MON_9 = new Date('2027-01-11T08:00:00Z');
const MON_930 = new Date('2027-01-11T08:30:00Z');
const MON_10 = new Date('2027-01-11T09:00:00Z');
const MON_11 = new Date('2027-01-11T10:00:00Z');
const later = (minutes: number, from = NOW) => new Date(from.getTime() + minutes * 60_000);

let announced: { name: string; payload: unknown; startAfter?: Date | undefined }[] = [];
const bus = {
  emit: (_context, event, payload, options) => {
    announced.push({ name: event.name, payload, startAfter: options?.startAfter });
    return Promise.resolve();
  },
} as EventBus;
const told = () =>
  announced.filter(({ name }) => name === 'booking.linked').map(({ payload }) => payload);
const due = () => announced.filter(({ name }) => name === 'booking.sync-due');

beforeEach(() => {
  announced = [];
  fake = createFakeServices();
  deps = { box, google: fake.google, zoom: fake.zoom, origin: 'https://app.example.com' };
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const transactions =
  (tenantId: string) =>
  <T>(work: (ctx: TenantContext) => Promise<T>) =>
    inTenant(tenantId, work);
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'done',
    (error: unknown) =>
      error instanceof BookingError || error instanceof ServiceError ? error.code : error,
  );

const TYPE: MeetingTypeInput = {
  name: 'Rozmowa',
  minutes: 60,
  price: { amount: 0, currency: 'PLN' },
  bufferMinutes: 0,
  noticeHours: 0,
  cancelHours: 1,
  place: 'online',
  placeDetails: 'https://meet.example.com/anna',
  question: '',
};

/** Google's redirect back, as the browser would follow it. */
async function google(tenant: string, { now = NOW }: { now?: Date } = {}): Promise<void> {
  const { url, state, verifier } = googleAuthorization(deps, { redirectUri: REDIRECT });
  const answer = await fake.handle(new Request(url));
  const back = new URL(answer.headers.get('location') ?? '');
  expect(back.searchParams.get('state')).toBe(state);
  const code = back.searchParams.get('code') ?? '';
  const grant = { code, verifier, redirectUri: REDIRECT, now };
  await connectGoogle(transactions(tenant), deps, bus, grant);
}
const zoom = (tenant: string, input = FAKE_ZOOM) =>
  connectZoom(transactions(tenant), deps, bus, { ...input, now: NOW });

async function platform(...services: ('google' | 'zoom')[]) {
  const tenant = randomUUID();
  await inTenant(tenant, (ctx) =>
    saveAvailability(ctx, {
      revision: 0,
      weekly: [{ day: 1, from: '09:00', to: '12:00' }],
      daysOff: [],
    }),
  );
  if (services.includes('google')) await google(tenant);
  if (services.includes('zoom')) await zoom(tenant);
  return tenant;
}
const typeOf = (place: MeetingPlace): MeetingTypeInput =>
  place === 'online' ? TYPE : { ...TYPE, place, placeDetails: '' };

async function booked(tenant: string, place: MeetingPlace, startsAt = MON_9) {
  const client = {
    userId: randomUUID(),
    name: 'Jan Kot',
    email: `${randomUUID().slice(0, 8)}@example.com`,
    timeZone: TIME_ZONE,
  };
  const made = await inTenant(tenant, async (ctx) => {
    const typeId = await createMeetingType(ctx, typeOf(place), NOW);
    const input = { typeId, startsAt, by: 'now', client, timeZone: TIME_ZONE, now: NOW } as const;
    return { typeId, client, ...(await book(ctx, bus, input)) };
  });
  announced = [];
  return made;
}
const sync = (tenant: string, bookingId: string, now = NOW) =>
  inTenant(tenant, (ctx) => syncMeeting(ctx, deps, bus, { bookingId, now }));
const read = async (tenant: string, id: string) => {
  const found = await inTenant(tenant, (ctx) => getBooking(ctx, id));
  if (!found) throw new Error('No such booking');
  return found;
};
const move = (tenant: string, bookingId: string, startsAt: Date) =>
  inTenant(tenant, (ctx) =>
    moveBooking(ctx, bus, { bookingId, startsAt, by: 'team', timeZone: TIME_ZONE, now: NOW }),
  );
const starts = (tenant: string) =>
  inTenant(tenant, (ctx) =>
    freeMeetingStarts(ctx, {
      meeting: { minutes: 30, bufferMinutes: 0, noticeHours: 0 },
      timeZone: TIME_ZONE,
      now: NOW,
    }),
  ).then((all) => all.filter((each) => each < later(60 * 48)));
const connections = (tenant: string) => inTenant(tenant, (ctx) => meetingConnections(ctx, NOW));

describe('connecting Google', () => {
  it('asks for a lasting permission for busy times and own events only', () => {
    const { url } = googleAuthorization(deps, { redirectUri: REDIRECT });
    const query = new URL(url).searchParams;
    expect(url).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    expect(query.get('scope')?.split(' ').toSorted()).toEqual([
      'email',
      'https://www.googleapis.com/auth/calendar.events.owned',
      'https://www.googleapis.com/auth/calendar.freebusy',
      'openid',
    ]);
    expect(query.get('access_type')).toBe('offline');
    expect(query.get('code_challenge_method')).toBe('S256');
  });

  it('saves the account with its permission sealed', async () => {
    const tenant = await platform('google');
    expect(await connections(tenant)).toMatchObject({
      google: { account: 'anna@example.com', broken: false, silentSince: null },
      zoom: null,
      waiting: 0,
    });
    const row = await inTenant(tenant, ({ em }) => em.findOneOrFail(BookingConnection, {}));
    expect(row.credentials).not.toContain('refresh');
  });

  it('refuses a permission with a part left out, a used code and a switched-off API', async () => {
    const tenant = await platform();
    fake.account('anna@example.com', ['openid', 'email']);
    expect(await refusal(google(tenant))).toBe('missing-scopes');
    fake = createFakeServices();
    deps = { ...deps, google: fake.google };
    const body = { error: { errors: [{ reason: 'accessNotConfigured' }] } };
    fake.failNext('/calendar', { status: 403, body });
    expect(await refusal(google(tenant))).toBe('api-disabled');
    const { verifier } = googleAuthorization(deps, { redirectUri: REDIRECT });
    const grant = { code: 'used', verifier, redirectUri: REDIRECT };
    expect(await refusal(connectGoogle(transactions(tenant), deps, bus, grant))).toBe(
      'invalid-credentials',
    );
    expect((await connections(tenant)).google).toBeNull();
  });

  it('keeps the calendar when the same account comes again, and lets another one go', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'online');
    await sync(tenant, bookingId);
    await google(tenant);
    await sync(tenant, bookingId);
    expect(fake.events()).toHaveLength(1);

    fake.account('office@example.com');
    announced = [];
    await google(tenant);
    expect(due()).toHaveLength(1);
    await sync(tenant, bookingId);
    expect(fake.events().map(({ account }) => account)).toEqual([
      'anna@example.com',
      'office@example.com',
    ]);
    expect(fake.requests).toContain('POST /revoke');
  });

  it('is not there on an installation without its own Google app', async () => {
    const without = calendarClientsFromEnv({ BETTER_AUTH_URL: 'https://app.example.com/' });
    expect(without).toMatchObject({ google: null, origin: 'https://app.example.com' });
    expect(() => googleAuthorization({ ...deps, google: null }, { redirectUri: REDIRECT })).toThrow(
      BookingError,
    );
    expect(() => calendarClientsFromEnv({ ZOOM_API_URL: 'https://evil.example.com' })).toThrow(
      /local stub/,
    );
  });
});

describe('connecting Zoom', () => {
  it('takes keys that work, and keeps the secret for the same app only', async () => {
    const tenant = await platform('zoom');
    expect((await connections(tenant)).zoom).toMatchObject({ account: FAKE_ZOOM.accountId });
    await zoom(tenant, { ...FAKE_ZOOM, clientSecret: '' });
    expect(await refusal(zoom(tenant, { ...FAKE_ZOOM, clientId: 'x', clientSecret: '' }))).toBe(
      'secret-required',
    );
    expect(await refusal(zoom(tenant, { ...FAKE_ZOOM, clientSecret: 'wrong' }))).toBe(
      'invalid-credentials',
    );
    fake.zoomScopes(['meeting:write:meeting:admin']);
    expect(await refusal(zoom(tenant))).toBe('missing-scopes');
    fake.zoomScopes(['meeting:write:admin']);
    expect(await refusal(zoom(tenant))).toBe('done');
  });
});

describe('places with links', () => {
  it('need their service, which then stays while a type uses it', async () => {
    const tenant = await platform();
    const create = (place: MeetingPlace) =>
      inTenant(tenant, (ctx) => createMeetingType(ctx, typeOf(place), NOW));
    expect(await refusal(create('meet'))).toBe('not-connected');
    await google(tenant);
    expect(await refusal(create('zoom'))).toBe('not-connected');
    const id = await create('meet');
    const disconnect = () => disconnectService(transactions(tenant), deps, 'google');
    expect(await refusal(disconnect())).toBe('in-use');
    await inTenant(tenant, (ctx) => updateMeetingType(ctx, bus, id, { ...TYPE, revision: 1 }));
    expect(await refusal(disconnect())).toBe('done');
    expect((await connections(tenant)).google).toBeNull();
    expect(fake.requests.at(-1)).toBe('POST /revoke');
  });
});

describe('busy times', () => {
  const refresh = (tenant: string, now: Date, fresh = false) =>
    refreshBusyTimes(transactions(tenant), deps, { now, fresh });
  const asked = () => fake.requests.filter((each) => each.endsWith('/freeBusy')).length;

  it('close what the calendar takes, and are read once a minute', async () => {
    const tenant = await platform('google');
    fake.addBusy('anna@example.com', MON_930, MON_10);
    const before = asked();
    await Promise.all([refresh(tenant, NOW), refresh(tenant, NOW), refresh(tenant, NOW)]);
    await refresh(tenant, later(0.5));
    expect(asked()).toBe(before + 1);
    const free = await starts(tenant);
    expect(free).toContainEqual(MON_9);
    expect(free).not.toContainEqual(MON_930);
    expect(free).toContainEqual(MON_10);
    await refresh(tenant, later(0.5), true);
    expect(asked()).toBe(before + 2);
  });

  it('stand as last read while Google does not answer, and the creator is told', async () => {
    const tenant = await platform('google');
    fake.addBusy('anna@example.com', MON_9, MON_930);
    await refresh(tenant, NOW);
    fake.failNext('/calendar/v3/freeBusy', 'network');
    await refresh(tenant, later(5));
    expect(await starts(tenant)).not.toContainEqual(MON_9);
    expect((await connections(tenant)).google?.silentSince).toEqual(later(5));
    await refresh(tenant, later(10));
    expect((await connections(tenant)).google?.silentSince).toBeNull();
  });

  it('are asked for by a booking even while a visitor’s question waits', async () => {
    const tenant = await platform('google');
    fake.addBusy('anna@example.com', MON_9, MON_930);
    const busy = fake.google;
    const asking = Promise.withResolvers<undefined>();
    const answered = Promise.withResolvers<undefined>();
    const slow = {
      ...busy,
      busy: async (...args: Parameters<typeof busy.busy>) => {
        asking.resolve(undefined);
        await answered.promise;
        return busy.busy(...args);
      },
    };
    const visitor = refreshBusyTimes(transactions(tenant), { ...deps, google: slow }, { now: NOW });
    await asking.promise;
    await refresh(tenant, NOW, true);
    expect(await starts(tenant)).not.toContainEqual(MON_9);
    answered.resolve(undefined);
    await visitor;
  });

  it('keep the calendar connected when Google refuses for another reason than the permission', async () => {
    const tenant = await platform('google');
    const refused = (reason: string) => ({
      status: 403,
      body: { error: { errors: [{ reason }] } },
    });
    fake.failNext('/calendar/v3/freeBusy', refused('dailyLimitExceeded'), refused('forbidden'));
    await refresh(tenant, later(5));
    await refresh(tenant, later(10));
    expect((await connections(tenant)).google).toMatchObject({
      broken: false,
      silentSince: later(5),
    });
    fake.failNext('/calendar/v3/freeBusy', refused('insufficientPermissions'));
    await refresh(tenant, later(15));
    expect((await connections(tenant)).google?.broken).toBe(true);
  });

  it('say that the permission was taken back', async () => {
    const tenant = await platform('google');
    fake.takeBack('anna@example.com');
    await refresh(tenant, later(5));
    expect((await connections(tenant)).google?.broken).toBe(true);
    const before = fake.requests.length;
    await refresh(tenant, later(10));
    expect(fake.requests).toHaveLength(before);
  });

  it('give the money back for a late payment whose time they took meanwhile', async () => {
    const tenant = await platform('google');
    const orderId = randomUUID();
    const client = { userId: null, name: 'Jan Kot', email: 'jan@example.com', timeZone: TIME_ZONE };
    const bookingId = await inTenant(tenant, async (ctx) => {
      const price = { amount: 10_000, currency: 'PLN' as const };
      const typeId = await createMeetingType(ctx, { ...TYPE, price }, NOW);
      const input = {
        typeId,
        startsAt: MON_9,
        by: 'payment',
        client,
        timeZone: TIME_ZONE,
      } as const;
      const held = await book(ctx, bus, { ...input, now: NOW });
      await attachOrder(ctx, bus, {
        bookingId: held.bookingId,
        orderId,
        replaces: null,
        now: NOW,
      });
      await releaseHold(ctx, { bookingId: held.bookingId, now: later(60) });
      return held.bookingId;
    });
    fake.addBusy('anna@example.com', MON_930, MON_10);
    await refresh(tenant, later(60));
    await inTenant(tenant, (ctx) =>
      settlePaidBooking(ctx, bus, { orderId, userId: randomUUID(), now: later(61) }),
    );
    expect(await read(tenant, bookingId)).toMatchObject({ canceledBy: 'late', refundDue: true });
  });

  it('let a meeting move over its own event', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'online');
    await sync(tenant, bookingId);
    await refresh(tenant, later(1));
    const moves = await inTenant(tenant, (ctx) =>
      freeMoves(ctx, { bookingId, by: 'team', timeZone: TIME_ZONE, now: NOW }),
    );
    expect(moves).toContainEqual(MON_930);
  });
});

describe('a meeting in the services', () => {
  it('on site or behind a fixed link gets an event with its client and place', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'online');
    await sync(tenant, bookingId);
    await sync(tenant, bookingId);
    expect(fake.events()).toMatchObject([
      {
        id: bookingId.replaceAll('-', ''),
        summary: 'Rozmowa: Jan Kot',
        description: 'https://app.example.com/admin/bookings',
        location: TYPE.placeDetails,
        start: MON_9.toISOString(),
        end: MON_10.toISOString(),
        meet: null,
      },
    ]);
    expect(fake.requests.filter((each) => each.includes('/events'))).toHaveLength(1);
    expect(told()).toEqual([]);
  });

  it('gets a Meet link, which lets its news out and stays when it moves', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'meet');
    expect((await read(tenant, bookingId)).placeDetails).toBe('');
    await sync(tenant, bookingId);
    const { placeDetails: link } = await read(tenant, bookingId);
    expect(link).toMatch(/^https:\/\/meet\.google\.com\//);
    expect(told()).toEqual([{ bookingId, what: 'confirmed' }]);

    await move(tenant, bookingId, MON_11);
    await sync(tenant, bookingId);
    expect((await read(tenant, bookingId)).placeDetails).toBe(link);
    expect(fake.events()).toMatchObject([{ start: MON_11.toISOString(), meet: link }]);
    expect(told()).toHaveLength(1);
  });

  it('gets a Zoom meeting, moved and deleted with it', async () => {
    const tenant = await platform('google', 'zoom');
    const { bookingId } = await booked(tenant, 'zoom');
    await sync(tenant, bookingId);
    const [meeting] = fake.meetings();
    expect(meeting).toMatchObject({ topic: 'Rozmowa', start: '2027-01-11T08:00:00Z', minutes: 60 });
    const { placeDetails } = await read(tenant, bookingId);
    expect(placeDetails).toContain(`zoom.us/j/${meeting?.id}`);
    expect(fake.events()).toMatchObject([{ location: placeDetails, meet: null }]);

    await move(tenant, bookingId, MON_11);
    await sync(tenant, bookingId);
    expect(fake.meetings()).toMatchObject([{ id: meeting?.id, start: '2027-01-11T10:00:00Z' }]);

    const cancel = { bookingId, by: 'team', now: NOW } as const;
    await inTenant(tenant, (ctx) => cancelBooking(ctx, bus, cancel));
    await sync(tenant, bookingId);
    expect(fake.meetings()).toEqual([]);
    expect(fake.events()).toMatchObject([{ status: 'cancelled' }]);
  });

  it('gets a new Zoom meeting, and tells its link, when the old one was deleted there', async () => {
    const tenant = await platform('zoom');
    const { bookingId } = await booked(tenant, 'zoom');
    await sync(tenant, bookingId);
    const before = await read(tenant, bookingId);
    fake.removeMeeting(fake.meetings()[0]?.id ?? '');
    await move(tenant, bookingId, MON_11);
    announced = [];
    await sync(tenant, bookingId);
    expect((await read(tenant, bookingId)).placeDetails).not.toBe(before.placeDetails);
    expect(told()).toEqual([{ bookingId, what: 'link' }]);
  });

  it('is told without a link when the service stays silent, and with it later', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'meet');
    fake.failNext('/calendar/v3/calendars', 'network', { status: 503 }, { status: 429 });
    await sync(tenant, bookingId);
    expect(told()).toEqual([]);
    expect(due()).toMatchObject([{ startAfter: later(0.5) }]);
    expect((await connections(tenant)).waiting).toBe(1);
    await sync(tenant, bookingId, later(1));
    expect(told()).toEqual([{ bookingId, what: 'confirmed' }]);
    expect((await read(tenant, bookingId)).linkMissing).toBe(true);
    await sync(tenant, bookingId, later(2));
    expect(told()).toHaveLength(1);
    await sync(tenant, bookingId, later(8));
    expect(told()).toEqual([
      { bookingId, what: 'confirmed' },
      { bookingId, what: 'link' },
    ]);
    expect((await read(tenant, bookingId)).linkMissing).toBe(false);
    expect((await connections(tenant)).waiting).toBe(0);
  });

  it('has one event even when the answer to adding it was lost', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'meet');
    fake.failNext('/calendar/v3/calendars', 'lost');
    await sync(tenant, bookingId);
    await sync(tenant, bookingId, later(1));
    expect(fake.events()).toHaveLength(1);
    expect((await read(tenant, bookingId)).placeDetails).toBe(fake.events()[0]?.meet);
  });

  it('waits for the creator when the permission is gone, then gets its link', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'meet');
    fake.takeBack('anna@example.com');
    await sync(tenant, bookingId);
    expect(told()).toEqual([{ bookingId, what: 'confirmed' }]);
    expect(due()).toEqual([]);
    expect(await connections(tenant)).toMatchObject({ google: { broken: true }, waiting: 1 });
    await google(tenant);
    expect(due()).toHaveLength(1);
    await sync(tenant, bookingId);
    expect(told().at(-1)).toEqual({ bookingId, what: 'link' });
  });

  it('follows its type to another place', async () => {
    const tenant = await platform('google', 'zoom');
    const { bookingId, typeId } = await booked(tenant, 'zoom');
    await sync(tenant, bookingId);
    const change = (input: MeetingTypeInput, revision: number) =>
      inTenant(tenant, (ctx) => updateMeetingType(ctx, bus, typeId, { ...input, revision }, NOW));
    await change(typeOf('meet'), 1);
    announced = [];
    await sync(tenant, bookingId);
    expect(fake.meetings()).toEqual([]);
    expect(told()).toEqual([{ bookingId, what: 'place' }]);
    const { placeDetails } = await read(tenant, bookingId);
    expect(placeDetails).toMatch(/meet\.google/);

    await change(TYPE, 2);
    await sync(tenant, bookingId);
    expect(fake.events()).toMatchObject([{ meet: null, location: TYPE.placeDetails }]);
    expect(told()).toHaveLength(1);
  });

  it('loses the name of a client whose account is gone', async () => {
    const tenant = await platform('google');
    const { bookingId, client } = await booked(tenant, 'online');
    await sync(tenant, bookingId);
    const after = later(60 * 48);
    await inTenant(tenant, (ctx) =>
      deleteStudentBookings(ctx, bus, { userId: client.userId, email: client.email, now: after }),
    );
    expect(due()).toMatchObject([{ payload: { bookingId } }]);
    await sync(tenant, bookingId, after);
    expect(fake.events()).toMatchObject([{ summary: 'Rozmowa', status: 'confirmed' }]);
  });

  /** Does something else while Google takes the event. */
  const during = (work: () => Promise<unknown>): CalendarDeps => ({
    ...deps,
    google: {
      ...fake.google,
      putEvent: async (...args) => {
        const made = await fake.google.putEvent(...args);
        await work();
        return made;
      },
    },
  });

  it('loses the name also when the account goes while the event is being added', async () => {
    const tenant = await platform('google');
    const { bookingId, client } = await booked(tenant, 'online');
    const after = later(60 * 48);
    const slow = during(() =>
      inTenant(tenant, (ctx) =>
        deleteStudentBookings(ctx, bus, { userId: client.userId, email: client.email, now: after }),
      ),
    );
    await inTenant(tenant, (ctx) => syncMeeting(ctx, slow, bus, { bookingId, now: NOW }));
    expect(due()).toMatchObject([{ payload: { bookingId } }]);
    await sync(tenant, bookingId, after);
    expect(fake.events()).toMatchObject([{ summary: 'Rozmowa' }]);
  });

  it('goes to an account connected while the old one was being asked', async () => {
    const tenant = await platform('google');
    const { bookingId } = await booked(tenant, 'online');
    const slow = during(async () => {
      fake.account('praca@example.com');
      await google(tenant);
    });
    await inTenant(tenant, (ctx) => syncMeeting(ctx, slow, bus, { bookingId, now: NOW }));
    await sync(tenant, bookingId);
    expect(fake.events().map(({ account }) => account)).toContain('praca@example.com');
  });

  it('gets a Zoom link after its type left Zoom and came back while the keys did not work', async () => {
    const tenant = await platform('zoom');
    const { bookingId, typeId } = await booked(tenant, 'zoom');
    await sync(tenant, bookingId);
    fake.zoomScopes(null);
    const change = (input: MeetingTypeInput, revision: number) =>
      inTenant(tenant, (ctx) => updateMeetingType(ctx, bus, typeId, { ...input, revision }, NOW));
    await change(TYPE, 1);
    await sync(tenant, bookingId);
    await change(typeOf('zoom'), 2);
    await sync(tenant, bookingId);
    fake.zoomScopes(ZOOM_SCOPES);
    await zoom(tenant);
    await sync(tenant, bookingId);
    expect((await read(tenant, bookingId)).placeDetails).toMatch(/zoom\.us/);
    expect(fake.meetings()).toHaveLength(1);
  });

  it('is left alone on a platform without services', async () => {
    const tenant = await platform();
    const { bookingId } = await booked(tenant, 'online');
    await sync(tenant, bookingId);
    await sync(tenant, 'not-an-id');
    await sync(tenant, randomUUID());
    expect(announced).toEqual([]);
    expect(fake.requests).toEqual([]);
  });
});

import { createHash, randomBytes } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, SecretBox, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { lockCalendar } from './availability';
import { Booking, BookingConnection, BookingType } from './entity';
import { BookingError } from './errors';
import { bookingSyncDue } from './events';
import {
  HORIZON_DAYS,
  serviceOf,
  type BusyTime,
  type CalendarService,
  type MeetingPlace,
} from './rules';
import { ZOOM_SCHEMA, type ZoomInput } from './schemas';
import type { CalendarDeps, TenantTransactions } from './services';
import { ServiceError } from './services/http';
import type { ZoomKeys } from './services/zoom';

// Google and Zoom connected by the creator (ADR 0059). Owners and admins only; the caller checks.

type ConnectionRow = InferEntity<typeof BookingConnection>;

const GOOGLE_SECRET = z.object({ refreshToken: z.string().min(1) });
const ZOOM_SECRET = z.object({
  accountId: z.string(),
  clientId: z.string(),
  clientSecret: z.string(),
});

/** Bound to the platform and the service, so a row copied elsewhere does not open. */
const sealContext = (tenantId: string, service: CalendarService) =>
  `booking-connection:${tenantId}:${service}`;

/** What a row holds, or null when it no longer opens (e.g. ENCRYPTION_KEY changed): it is connected again. */
function opened<T extends z.ZodType>(
  box: SecretBox,
  row: ConnectionRow,
  schema: T,
): z.output<T> | null {
  try {
    return schema.parse(
      JSON.parse(box.open(row.credentials, sealContext(row.tenantId, row.service))),
    );
  } catch {
    return null;
  }
}

const rowOf = ({ em }: TenantContext, service: CalendarService) =>
  em.findOne(BookingConnection, { service }, { refresh: true });

/** Google's permission with its connection, while it works. */
export async function openGoogle(
  context: TenantContext,
  { box, google }: CalendarDeps,
): Promise<{
  id: string;
  since: Date;
  refreshToken: string;
  client: NonNullable<CalendarDeps['google']>;
} | null> {
  const row = google && (await rowOf(context, 'google'));
  const secret = row && !row.brokenAt && opened(box, row, GOOGLE_SECRET);
  return secret ? { id: row.id, since: row.connectedAt, client: google, ...secret } : null;
}

/** Zoom's keys with their connection, while they work. */
export async function openZoom(
  context: TenantContext,
  { box }: CalendarDeps,
): Promise<{ id: string; since: Date; keys: ZoomKeys } | null> {
  const row = await rowOf(context, 'zoom');
  const keys = row && !row.brokenAt && opened(box, row, ZOOM_SECRET);
  return keys ? { id: row.id, since: row.connectedAt, keys } : null;
}

/**
 * The service no longer takes the keys: the settings say so, and nothing is asked until it is connected again. `since`
 * tells these keys from newer ones, saved while the old ones were being refused.
 */
export async function markBroken(
  { em }: TenantContext,
  { id, since }: { id: string; since: Date },
  now: Date,
): Promise<void> {
  await em.nativeUpdate(
    BookingConnection,
    { id, connectedAt: since, brokenAt: null },
    { brokenAt: now },
  );
}

/** Refuses a place whose service is not connected. */
export async function requireService(context: TenantContext, place: MeetingPlace): Promise<void> {
  const service = serviceOf(place);
  if (service && !(await rowOf(context, service))) throw new BookingError('not-connected');
}

// --- Busy times -------------------------------------------------------------------------------------------------------

/** A visitor sees busy times at most this old; a booking asks again. */
const BUSY_KEPT_MS = 60_000;
/** Google is asked at most this often, however many visitors come. */
const BUSY_PAUSE_MS = 10_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Reads when the creator's Google calendar is busy, before free times are shown or taken. Never fails: when Google does
 * not answer, the times last read stand and the creator is warned (D8). Call it with no transaction open.
 */
export async function refreshBusyTimes(
  transactions: TenantTransactions,
  deps: CalendarDeps,
  { fresh = false, now = new Date() }: { /** For a booking. */ fresh?: boolean; now?: Date } = {},
): Promise<void> {
  const connection = await transactions(async (context) => {
    const row = await rowOf(context, 'google');
    if (!row || row.brokenAt) return null;
    const kept = fresh ? BUSY_PAUSE_MS : BUSY_KEPT_MS;
    if (row.busyReadAt && now.getTime() - row.busyReadAt.getTime() < kept) return null;
    const pause = new Date(now.getTime() - BUSY_PAUSE_MS);
    // One visitor asks and the others take what is there, except a booking: it waits for an answer of its own.
    const asks = await context.em.nativeUpdate(
      BookingConnection,
      {
        id: row.id,
        ...(fresh ? {} : { $or: [{ busyAskedAt: null }, { busyAskedAt: { $lte: pause } }] }),
      },
      { busyAskedAt: now },
    );
    return asks ? openGoogle(context, deps) : null;
  });
  if (!connection) return;
  const { id, client, refreshToken } = connection;
  try {
    const until = new Date(now.getTime() + (HORIZON_DAYS + 1) * DAY_MS);
    const busy = (await client.busy(refreshToken, now, until)).map((time) => ({
      from: time.from.toISOString(),
      until: time.until.toISOString(),
    }));
    await transactions(({ em }) =>
      em.nativeUpdate(BookingConnection, { id }, { busy, busyReadAt: now, silentSince: null }),
    );
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    await transactions(async (context) => {
      if (error.code === 'invalid-credentials') await markBroken(context, connection, now);
      else {
        await context.em.nativeUpdate(
          BookingConnection,
          { id, silentSince: null },
          { silentSince: now },
        );
      }
    });
  }
}

/** The busy times are read again before the next visitor sees them: an event was added, moved or taken out. */
export async function forgetBusyTimes({ em }: TenantContext, id: string): Promise<void> {
  await em.nativeUpdate(BookingConnection, { id }, { busyReadAt: null, busyAskedAt: null });
}

/**
 * When Google's calendar is busy, as last read. `except` is a meeting being moved: the calendar has its event too, and
 * its own time is free for it.
 */
export async function calendarBusy(context: TenantContext, except?: string): Promise<BusyTime[]> {
  const row = await rowOf(context, 'google');
  const busy = (row?.busy ?? []).map(({ from, until }) => ({
    from: new Date(from),
    until: new Date(until),
  }));
  if (!except || busy.length === 0) return busy;
  const own = await context.em.findOne(Booking, { id: except }, { refresh: true });
  if (!own || own.calendarId !== row?.id) return busy;
  return busy.flatMap(({ from, until }) =>
    from < own.endsAt && until > own.startsAt
      ? [
          { from, until: own.startsAt },
          { from: own.endsAt, until },
        ].filter((rest) => rest.from < rest.until)
      : [{ from, until }],
  );
}

// --- Connecting -------------------------------------------------------------------------------------------------------

/**
 * The way to Google's consent screen. `state` and `verifier` are kept for the same browser until it comes back: the
 * first proves that it is the one that left, the second that the code is its own (PKCE).
 */
export function googleAuthorization(
  { google }: CalendarDeps,
  { redirectUri }: { redirectUri: string },
): { url: string; state: string; verifier: string } {
  if (!google) throw new BookingError('not-connected');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { url: google.authorizationUrl({ state, challenge, redirectUri }), state, verifier };
}

/** Connects the calendar of whoever gave the permission, and puts the upcoming meetings in it. */
export async function connectGoogle(
  transactions: TenantTransactions,
  deps: CalendarDeps,
  events: EventBus,
  grant: { code: string; verifier: string; redirectUri: string; now?: Date },
): Promise<void> {
  const { google } = deps;
  if (!google) throw new BookingError('not-connected');
  const now = grant.now ?? new Date();
  const { refreshToken, email } = await google.authorize(grant);
  // Shows at once whether the Calendar API is on, before anything depends on it.
  await google.busy(refreshToken, now, new Date(now.getTime() + DAY_MS));
  const before = await transactions(async (context) => {
    const row = await rowOf(context, 'google');
    const secret = row && opened(deps.box, row, GOOGLE_SECRET);
    await save(
      context,
      deps.box,
      events,
      { service: 'google', account: email, now },
      { refreshToken },
    );
    return secret && row.account !== email ? secret.refreshToken : null;
  });
  // Only another account's: taking back one permission of an account takes back all of them.
  if (before) await google.revoke(before).catch(ignoreServiceError);
}

/** Connects Zoom with the keys of the creator's own app, once Zoom takes them. */
export async function connectZoom(
  transactions: TenantTransactions,
  deps: CalendarDeps,
  events: EventBus,
  { now = new Date(), ...input }: ZoomInput & { now?: Date },
): Promise<void> {
  const keys = ZOOM_SCHEMA.parse(input);
  if (!keys.clientSecret) {
    const saved = await transactions(async (context) => {
      const row = await rowOf(context, 'zoom');
      return row && opened(deps.box, row, ZOOM_SECRET);
    });
    // Never sent along with another account or app than it was given for.
    if (saved?.accountId !== keys.accountId || saved.clientId !== keys.clientId) {
      throw new BookingError('secret-required');
    }
    keys.clientSecret = saved.clientSecret;
  }
  await deps.zoom.check(keys);
  await transactions((context) =>
    save(context, deps.box, events, { service: 'zoom', account: keys.accountId, now }, keys),
  );
}

/** The services have to be told whatever they know. A new number, so a job already under way does not hide it. */
export function askAgain(booking: InferEntity<typeof Booking>): void {
  Object.assign(booking, {
    sequence: booking.sequence + 1,
    syncedSequence: null,
    syncTries: 0,
  });
}

async function save(
  context: TenantContext,
  box: SecretBox,
  events: EventBus,
  { service, account, now }: { service: CalendarService; account: string; now: Date },
  secret: object,
): Promise<void> {
  await lockCalendar(context);
  const { em, tenantId } = context;
  const before = await rowOf(context, service);
  const fields = {
    credentials: box.seal(JSON.stringify(secret), sealContext(tenantId, service)),
    connectedAt: now,
    brokenAt: null,
    busy: before?.account === account ? before.busy : [],
    busyReadAt: null,
    busyAskedAt: null,
    silentSince: null,
  };
  if (before?.account === account) em.assign(before, fields);
  else {
    if (before) em.remove(before);
    await em.flush();
    em.create(BookingConnection, { tenantId, service, account, ...fields });
  }
  await em.flush();
  // What was booked before gets its event or its missing link now.
  const upcoming = await em.find(
    Booking,
    { status: 'confirmed', endsAt: { $gt: now } },
    { refresh: true, orderBy: { startsAt: 'asc' } },
  );
  for (const booking of upcoming) askAgain(booking);
  await em.flush();
  for (const { id: bookingId } of upcoming)
    await events.emit(context, bookingSyncDue, { bookingId });
}

/**
 * Forgets a service and its keys. Events and meetings already there stay, and so do their links. Refused with `in-use`
 * while a meeting type makes its links there: its next meetings would have none.
 */
export async function disconnectService(
  transactions: TenantTransactions,
  deps: CalendarDeps,
  service: CalendarService,
): Promise<void> {
  const before = await transactions(async (context) => {
    await lockCalendar(context);
    const place = service === 'google' ? 'meet' : 'zoom';
    if ((await context.em.count(BookingType, { place })) > 0) throw new BookingError('in-use');
    const row = await rowOf(context, service);
    if (!row) return null;
    const secret = service === 'google' ? opened(deps.box, row, GOOGLE_SECRET) : null;
    context.em.remove(row);
    await context.em.flush();
    return secret;
  });
  if (before) await deps.google?.revoke(before.refreshToken).catch(ignoreServiceError);
}

function ignoreServiceError(error: unknown): void {
  if (!(error instanceof ServiceError)) throw error;
}

export interface MeetingConnection {
  /** Google's email address, or Zoom's account id. */
  account: string;
  connectedAt: Date;
  /** The service no longer takes the keys. */
  broken: boolean;
  /** Google has not answered since then, so the busy times may be out of date. */
  silentSince: Date | null;
}

/** The settings' view: never the keys. `waiting` counts the upcoming meetings a service has not taken yet. */
export async function meetingConnections(
  { em }: TenantContext,
  now: Date = new Date(),
): Promise<Record<CalendarService, MeetingConnection | null> & { waiting: number }> {
  const rows = await em.find(BookingConnection, {}, { refresh: true });
  const viewOf = (service: CalendarService): MeetingConnection | null => {
    const row = rows.find((each) => each.service === service);
    if (!row) return null;
    return {
      account: row.account,
      connectedAt: row.connectedAt,
      broken: Boolean(row.brokenAt),
      silentSince: row.silentSince ?? null,
    };
  };
  const waiting = await em.count(Booking, {
    status: 'confirmed',
    endsAt: { $gt: now },
    $or: [{ syncTries: { $gt: 0 } }, { linkNews: 'link' }],
  });
  return { google: viewOf('google'), zoom: viewOf('zoom'), waiting };
}

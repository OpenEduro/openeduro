import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { forgetBusyTimes, markBroken, openGoogle, openZoom } from './connections';
import { lockCalendar } from './availability';
import { Booking } from './entity';
import { isId } from './errors';
import { bookingLinked, bookingSyncDue } from './events';
import type { CalendarDeps } from './services';
import { ServiceError } from './services/http';

type BookingRow = InferEntity<typeof Booking>;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** When a service that did not take a meeting is asked again; the last one repeats. */
const RETRY_MS = [30 * SECOND_MS, MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS, 60 * MINUTE_MS];
/** So many times without a link, and the client hears of the meeting without one. */
const WAITS_FOR_LINK = 2;
/** A cancelled meeting is given up after about a day. */
const TRIES_MAX = 28;

/** An event's id takes only 0-9 and a-v, which a UUID without its dashes is. */
const eventId = (bookingId: string) => bookingId.replaceAll('-', '');

const SEEN = [
  'id',
  'typeName',
  'minutes',
  'clientName',
  'place',
  'placeDetails',
  'startsAt',
  'endsAt',
  'status',
  'sequence',
  'calendarId',
  'zoomId',
  'zoomConnectionId',
  'linkNews',
  'syncedSequence',
  'syncTries',
] as const;
/** The meeting as it was before the services were asked, with what they answered since. */
type Seen = Pick<BookingRow, (typeof SEEN)[number]>;
const seenOf = (row: BookingRow) =>
  Object.fromEntries(SEEN.map((field) => [field, row[field]])) as unknown as Seen;

const nameOf = ({ typeName, clientName }: Seen) =>
  clientName ? `${typeName}: ${clientName}` : typeName;

/**
 * Makes Google's calendar and Zoom what the meeting is now (ADR 0059): added, moved, renamed or taken out, with a link
 * when its place needs one. Safe to repeat, and run one at a time for a meeting. A service that does not answer never
 * stops the meeting: it is asked again later, and the client is told without the link if that takes long.
 */
export async function syncMeeting(
  context: TenantContext,
  deps: CalendarDeps,
  events: EventBus,
  { bookingId, now = new Date() }: { bookingId: string; now?: Date },
): Promise<void> {
  if (!isId(bookingId)) return;
  const { em } = context;
  const find = () => em.findOne(Booking, { id: bookingId }, { refresh: true });
  // Two jobs of one meeting would add it twice at Zoom.
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [`sync:${bookingId}`]);
  const before = await find();
  if (!before || before.status === 'held' || before.status === 'expired') return;
  const seen = seenOf(before);

  // Nothing is written or locked while the services answer, or nobody could book meanwhile. Zoom goes first: its link
  // goes into the event.
  const work: Work = { context, deps, seen, now, after: [] };
  const answers = [await inZoom(work), await inGoogle(work)];
  const later = answers.includes('later');
  const goesOn = seen.status === 'confirmed' && seen.startsAt > now;
  const again = later && (goesOn || seen.syncTries < TRIES_MAX);

  await lockCalendar(context);
  // Only now: whoever connects a service takes the same lock before they write its row.
  for (const write of work.after) await write();
  const row = await find();
  if (!row) return;
  const { calendarId, zoomId, zoomConnectionId, placeDetails, linkNews, syncedSequence } = seen;
  em.assign(row, {
    calendarId,
    zoomId,
    zoomConnectionId,
    syncTries: again ? seen.syncTries + 1 : 0,
    // Moved or cancelled meanwhile, it has another job, which finds this one behind.
    syncedSequence: later ? syncedSequence : seen.sequence,
    ...(row.place === seen.place && row.status === seen.status ? { placeDetails, linkNews } : {}),
  });
  await em.flush();
  if (row.status === 'confirmed') await tell(context, events, row, again);
  if (!again) return;
  const wait = RETRY_MS[Math.min(row.syncTries, RETRY_MS.length) - 1] ?? 0;
  const startAfter = new Date(now.getTime() + wait);
  await events.emit(context, bookingSyncDue, { bookingId }, { startAfter });
}

/** Lets the news out that waited for the link, or for the service long enough. */
async function tell(
  context: TenantContext,
  events: EventBus,
  row: BookingRow,
  again: boolean,
): Promise<void> {
  const what = row.linkNews as 'confirmed' | 'place' | 'link' | null;
  if (!what) return;
  const ready = row.placeDetails !== '';
  if (!ready && (what === 'link' || (again && row.syncTries < WAITS_FOR_LINK))) return;
  row.linkNews = ready ? null : 'link';
  await context.em.flush();
  await events.emit(context, bookingLinked, { bookingId: row.id, what });
}

interface Work {
  context: TenantContext;
  deps: CalendarDeps;
  seen: Seen;
  now: Date;
  /** What to write about the connections once the calendar is locked. */
  after: (() => Promise<void>)[];
}

/** `later`: the service did not take it and is asked again. */
type Outcome = 'done' | 'later';

/** Keys that no longer work wait for the creator; anything else is asked again. */
function failed(
  { context, now, after }: Work,
  connection: { id: string; since: Date },
  error: unknown,
): Outcome {
  if (!(error instanceof ServiceError)) throw error;
  // The code only: what was sent holds personal data (invariant 11).
  console.warn(`Meeting not brought up to date: ${error.message}`);
  if (error.code !== 'invalid-credentials') return 'later';
  after.push(() => markBroken(context, connection, now));
  return 'done';
}

const upToDate = (seen: Seen) => seen.syncedSequence === seen.sequence;

async function inZoom(work: Work): Promise<Outcome> {
  const { context, deps, seen, now } = work;
  const { zoomId, status, place, startsAt } = seen;
  const needed = status === 'confirmed' && place === 'zoom';
  if (startsAt <= now || (!needed && !zoomId)) return 'done';
  const zoom = await openZoom(context, deps);
  if (!zoom) return 'done';
  const { id: zoomConnectionId, keys } = zoom;
  const ours = zoomId && seen.zoomConnectionId === zoomConnectionId ? zoomId : null;
  const meeting = { topic: seen.typeName, startsAt, minutes: seen.minutes };
  try {
    if (!needed) {
      if (ours) await deps.zoom.remove(keys, ours);
      Object.assign(seen, { zoomId: null, zoomConnectionId: null });
      return 'done';
    }
    if (ours && !seen.placeDetails) {
      // Its type left Zoom and came back before Zoom heard of it: the link is gone, so a new meeting takes its place.
      await deps.zoom.remove(keys, ours);
    } else if (ours && (upToDate(seen) || (await deps.zoom.update(keys, ours, meeting)))) {
      return 'done';
    }
    // A link of an account connected before still opens its meeting.
    if (seen.placeDetails && !ours) return 'done';
    const { id, link } = await deps.zoom.create(keys, meeting);
    // Deleted at Zoom by hand: whoever has the old link is told the new one.
    if (seen.placeDetails) seen.linkNews ??= 'link';
    Object.assign(seen, { zoomId: id, zoomConnectionId, placeDetails: link });
    return 'done';
  } catch (error) {
    return failed(work, zoom, error);
  }
}

async function inGoogle(work: Work): Promise<Outcome> {
  const { context, deps, seen, now } = work;
  const certain = seen.status === 'confirmed';
  const needsLink = certain && seen.place === 'meet' && !seen.placeDetails;
  // A past meeting is only renamed, when its client's account is gone.
  if (seen.endsAt <= now && (!seen.calendarId || upToDate(seen))) return 'done';
  const google = await openGoogle(context, deps);
  if (!google) return 'done';
  const { client, refreshToken } = google;
  const known = seen.calendarId === google.id;
  const id = eventId(seen.id);
  try {
    if (certain) {
      if (known && upToDate(seen) && !needsLink) return 'done';
      const keeps = seen.place === 'meet' && known;
      const event = {
        id,
        title: nameOf(seen),
        description: `${deps.origin}/admin/bookings`,
        location: seen.placeDetails,
        startsAt: seen.startsAt,
        endsAt: seen.endsAt,
        meet: needsLink
          ? { create: `${id}-${seen.sequence}-${seen.syncTries}` }
          : keeps
            ? ('keep' as const)
            : ('none' as const),
      };
      const { link } = await client.putEvent(refreshToken, event, { known });
      seen.calendarId = google.id;
      if (needsLink && link) seen.placeDetails = link;
    } else {
      if (!known) return 'done';
      await client.deleteEvent(refreshToken, id);
      seen.calendarId = null;
    }
    work.after.push(() => forgetBusyTimes(context, google.id));
    // Google may make the link a moment after the event.
    return needsLink && !seen.placeDetails ? 'later' : 'done';
  } catch (error) {
    return failed(work, google, error);
  }
}

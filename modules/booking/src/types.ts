import type { InferEntity } from '@mikro-orm/core';
import { courseSlug } from '@openeduro/courses/rules';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { lockCalendar } from './availability';
import { requireService } from './connections';
import { Booking, BookingPackage, BookingType } from './entity';
import { BookingError, isId } from './errors';
import { bookingChanged } from './events';
import { serviceOf, type MeetingCurrency, type MeetingMinutes, type MeetingPlace } from './rules';
import { MEETING_TYPE_SCHEMA, type MeetingTypeInput } from './schemas';

export type TypeRow = InferEntity<typeof BookingType>;

export interface MeetingType {
  id: string;
  name: string;
  slug: string;
  minutes: MeetingMinutes;
  price: { amount: number; currency: MeetingCurrency };
  bufferMinutes: number;
  noticeHours: number;
  cancelHours: number;
  place: MeetingPlace;
  placeDetails: string;
  question: string;
  active: boolean;
  revision: number;
}

export const typeOf = (row: TypeRow): MeetingType => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  minutes: row.minutes as MeetingMinutes,
  price: { amount: row.priceAmount, currency: row.priceCurrency as MeetingCurrency },
  bufferMinutes: row.bufferMinutes,
  noticeHours: row.noticeHours,
  cancelHours: row.cancelHours,
  place: row.place as MeetingPlace,
  placeDetails: row.placeDetails,
  question: row.question,
  active: row.active,
  revision: row.revision,
});

/** The platform's meeting types, the oldest first. */
export async function meetingTypes(
  { em }: TenantContext,
  { active }: { active?: boolean } = {},
): Promise<MeetingType[]> {
  const rows = await em.find(BookingType, active === undefined ? {} : { active }, {
    orderBy: { createdAt: 'asc', id: 'asc' },
  });
  return rows.map(typeOf);
}

export async function getMeetingType(
  { em }: TenantContext,
  id: string,
): Promise<MeetingType | null> {
  const row = isId(id) ? await em.findOne(BookingType, { id }) : null;
  return row && typeOf(row);
}

export async function requireType({ em }: TenantContext, id: string): Promise<TypeRow> {
  const row = isId(id) ? await em.findOne(BookingType, { id }, { refresh: true }) : null;
  if (!row) throw new BookingError('not-found');
  return row;
}

/** Addresses under `/booking` that belong to the app's own pages. */
const RESERVED_SLUGS = ['confirm', 'pay'];

/** An address of the name that no other type has: `konsultacja`, `konsultacja-2`, … */
async function freeSlug({ em }: TenantContext, name: string): Promise<string> {
  const base = courseSlug(name).slice(0, 90) || 'meeting';
  const rows = await em.find(BookingType, { slug: { $like: `${base}%` } }, { fields: ['slug'] });
  const taken = new Set([...RESERVED_SLUGS, ...rows.map(({ slug }) => slug)]);
  if (!taken.has(base)) return base;
  for (let number = 2; ; number += 1) {
    if (!taken.has(`${base}-${number}`)) return `${base}-${number}`;
  }
}

const fieldsOf = ({ price, ...data }: ReturnType<typeof MEETING_TYPE_SCHEMA.parse>) => ({
  ...data,
  priceAmount: price.amount,
  priceCurrency: price.currency,
});

export async function createMeetingType(
  context: TenantContext,
  input: MeetingTypeInput,
  now: Date = new Date(),
): Promise<string> {
  const data = MEETING_TYPE_SCHEMA.parse(input);
  // Two new types of one name would take the same address.
  await lockCalendar(context);
  await requireService(context, data.place);
  const { em, tenantId } = context;
  const row = em.create(BookingType, {
    tenantId,
    ...fieldsOf(data),
    slug: await freeSlug(context, data.name),
    active: true,
    revision: 1,
    createdAt: now,
  });
  await em.flush();
  return row.id;
}

/**
 * Saves a type. Meetings already booked keep their length, price and terms; only a new link or address reaches the
 * upcoming ones, and their clients are told (D7).
 */
export async function updateMeetingType(
  context: TenantContext,
  events: EventBus,
  id: string,
  { revision, ...input }: MeetingTypeInput & { revision: number },
  now: Date = new Date(),
): Promise<void> {
  const data = MEETING_TYPE_SCHEMA.parse(input);
  await lockCalendar(context);
  const row = await requireType(context, id);
  if (row.revision !== revision) throw new BookingError('conflict');
  const moved = row.place !== data.place || row.placeDetails !== data.placeDetails;
  // A type keeps its place while the service is away, e.g. to change its price.
  if (row.place !== data.place) await requireService(context, data.place);
  const { em } = context;
  em.assign(row, { ...fieldsOf(data), revision: revision + 1 });
  await em.flush();
  if (!moved) return;
  const upcoming = await em.find(
    Booking,
    { type: row.id, status: { $in: ['confirmed', 'held'] }, startsAt: { $gt: now } },
    { refresh: true },
  );
  for (const booking of upcoming) {
    booking.place = data.place;
    booking.placeDetails = data.placeDetails;
    if (booking.status !== 'confirmed') continue;
    booking.sequence += 1;
    // Whoever has not heard of the meeting yet hears of it as it is now.
    booking.linkNews =
      booking.linkNews === 'confirmed' ? 'confirmed' : serviceOf(data.place) && 'place';
  }
  await em.flush();
  for (const { id: bookingId } of upcoming.filter(({ status }) => status === 'confirmed')) {
    await events.emit(context, bookingChanged, { bookingId, what: 'place', by: 'team' });
  }
}

/** Opens a type for booking, or closes it: those who have a package still book it. */
export async function setMeetingTypeActive(
  context: TenantContext,
  id: string,
  active: boolean,
): Promise<void> {
  const row = await requireType(context, id);
  row.active = active;
  await context.em.flush();
}

/** Deletes a type nobody ever booked (`in-use`). The caller makes sure that no product sells it. */
export async function deleteMeetingType(context: TenantContext, id: string): Promise<void> {
  await lockCalendar(context);
  const row = await requireType(context, id);
  const { em } = context;
  const used =
    (await em.count(Booking, { type: row.id })) +
    (await em.count(BookingPackage, { type: row.id }));
  if (used > 0) throw new BookingError('in-use');
  em.remove(row);
  await em.flush();
}

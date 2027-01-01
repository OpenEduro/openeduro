import type { TenantContext } from '@openeduro/platform';
import { BookingAvailability } from './entity';
import { BookingError } from './errors';
import type { Availability } from './rules';
import { AVAILABILITY_SCHEMA, type AvailabilityInput } from './schemas';

/**
 * Whatever takes, moves or frees a time runs one after another until its transaction ends: two people never get the
 * same time (D2).
 */
export async function lockCalendar({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [`booking:${tenantId}`]);
}

/** The platform's open hours and days off, with the count of saves; nothing is open before the first save. */
export async function getAvailability({
  em,
}: TenantContext): Promise<Availability & { revision: number }> {
  const row = await em.findOne(BookingAvailability, {});
  return {
    weekly: row?.weekly ?? [],
    daysOff: row?.daysOff ?? [],
    revision: row?.revision ?? 0,
  };
}

/** Saves the hours and answers with their new revision. Meetings already booked stay. */
export async function saveAvailability(
  context: TenantContext,
  input: AvailabilityInput,
): Promise<number> {
  const { revision, ...data } = AVAILABILITY_SCHEMA.parse(input);
  const weekly = data.weekly.sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
  const daysOff = data.daysOff.sort((a, b) => a.from.localeCompare(b.from));
  await lockCalendar(context);
  const { em, tenantId } = context;
  const row = await em.findOne(BookingAvailability, {}, { refresh: true });
  if ((row?.revision ?? 0) !== revision) throw new BookingError('conflict');
  const next = revision + 1;
  if (row) em.assign(row, { weekly, daysOff, revision: next });
  else em.create(BookingAvailability, { tenantId, weekly, daysOff, revision: next });
  await em.flush();
  return next;
}

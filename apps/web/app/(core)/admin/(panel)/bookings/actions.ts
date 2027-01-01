'use server';

import { removeMeetingType } from '@openeduro/app';
import {
  cancelBooking,
  createMeetingType,
  freeMoves,
  moveBooking,
  saveAvailability,
  setMeetingTypeActive,
  updateMeetingType,
} from '@openeduro/booking';
import {
  CANCEL_REASON_MAX,
  DAYS_OFF_MAX,
  MEETING_CURRENCIES,
  MEETING_MINUTES,
  MEETING_PLACES,
  RANGES_PER_DAY_MAX,
} from '@openeduro/booking/rules';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  AVAILABILITY_PATH,
  BOOKINGS_PATH,
  availabilityErrors,
  availabilityPayload,
  bookingNotice,
  meetingTypeErrors,
  meetingTypePayload,
  type BookingNotice,
} from '../../../../../lib/booking-forms';
import { getBus } from '../../../../../lib/bus';
import { readCalendar } from '../../../../../lib/calendars';
import { getOrm } from '../../../../../lib/db';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../lib/platform';

// Server actions of the booking screens (PLAN Phase 5, mockups Bookings and Availability, ADR 0058): they check who asks
// and the shape of what the client sent and call the booking module in the tenant's transaction. The platform's owners
// and admins only: meetings carry their clients' names and answers, and a cancellation gives money back.

export type BookingActionResult<Value = null> =
  { ok: true; value: Value } | { ok: false; notice: BookingNotice };

const UNEXPECTED = { ok: false, notice: 'unexpected' } as const;
const ID = z.uuid();
const TEXT = z.string().max(600);
const RANGE = z.object({
  key: z.string().max(40),
  from: z.string().max(10),
  to: z.string().max(10),
});
const AVAILABILITY = z.object({
  days: z.array(z.array(RANGE).max(RANGES_PER_DAY_MAX)).length(7),
  daysOff: z.array(RANGE).max(DAYS_OFF_MAX),
});
const REVISION = z.number().int().min(0);
const TYPE = z.object({
  name: TEXT,
  minutes: z.literal(MEETING_MINUTES),
  price: TEXT,
  currency: z.enum(MEETING_CURRENCIES),
  bufferMinutes: TEXT,
  noticeHours: TEXT,
  cancelHours: TEXT,
  place: z.enum(MEETING_PLACES),
  link: TEXT,
  address: TEXT,
  question: TEXT,
});

async function inBookings<Value>(
  tenantId: string,
  work: (context: TenantContext, bus: EventBus) => Promise<Value>,
): Promise<BookingActionResult<Value>> {
  try {
    const bus = await getBus();
    const value = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }, bus));
    revalidatePath(BOOKINGS_PATH);
    revalidatePath(AVAILABILITY_PATH);
    return { ok: true, value };
  } catch (error) {
    const notice = bookingNotice(error);
    if (notice === 'unexpected') {
      console.error('A bookings action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

/** "Zapisz zmiany" of the open hours; answers with their new revision. */
export async function saveAvailabilityAction(
  values: unknown,
  revision: unknown,
): Promise<BookingActionResult<number>> {
  const tenantId = await managedPlatform();
  const input = AVAILABILITY.safeParse(values);
  const at = REVISION.safeParse(revision);
  if (!tenantId || !input.success || !at.success) return UNEXPECTED;
  if (Object.keys(availabilityErrors(input.data)).length > 0) return UNEXPECTED;
  return inBookings(tenantId, (context) =>
    saveAvailability(context, availabilityPayload(input.data, at.data)),
  );
}

/** A new meeting type, or the changes of one; `saved` names the type and the revision the dialog showed. */
export async function saveMeetingTypeAction(
  values: unknown,
  saved: unknown,
): Promise<BookingActionResult> {
  const tenantId = await managedPlatform();
  const input = TYPE.safeParse(values);
  const type = z.object({ id: ID, revision: REVISION }).nullable().safeParse(saved);
  if (!tenantId || !input.success || !type.success) return UNEXPECTED;
  if (Object.keys(meetingTypeErrors(input.data)).length > 0) return UNEXPECTED;
  const payload = meetingTypePayload(input.data);
  const { data } = type;
  return inBookings(tenantId, async (context, bus) => {
    if (data) {
      await updateMeetingType(context, bus, data.id, { ...payload, revision: data.revision });
    } else await createMeetingType(context, payload);
    return null;
  });
}

/** Opens a type for booking, or closes it. */
export async function setMeetingTypeActiveAction(
  typeId: unknown,
  active: unknown,
): Promise<BookingActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(typeId);
  const next = z.boolean().safeParse(active);
  if (!tenantId || !id.success || !next.success) return UNEXPECTED;
  return inBookings(tenantId, async (context) => {
    await setMeetingTypeActive(context, id.data, next.data);
    return null;
  });
}

/** Deletes a type nobody booked and no product sells. */
export async function deleteMeetingTypeAction(typeId: unknown): Promise<BookingActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(typeId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inBookings(tenantId, async (context) => {
    await removeMeetingType(context, id.data);
    return null;
  });
}

/** The free times a meeting can be moved to, for the "Przełóż" dialog. */
export async function bookingMovesAction(
  bookingId: unknown,
): Promise<BookingActionResult<string[]>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(bookingId);
  if (!tenantId || !id.success) return UNEXPECTED;
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  try {
    await readCalendar(tenantId);
    const starts = await withTenant(await getOrm(), tenantId, (em) =>
      freeMoves({ em, tenantId }, { bookingId: id.data, by: 'team', timeZone }),
    );
    return { ok: true, value: starts.map((start) => start.toISOString()) };
  } catch (error) {
    return { ok: false, notice: bookingNotice(error) };
  }
}

export async function moveBookingAction(
  bookingId: unknown,
  startsAt: unknown,
): Promise<BookingActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(bookingId);
  const start = z.iso.datetime().safeParse(startsAt);
  if (!tenantId || !id.success || !start.success) return UNEXPECTED;
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  await readCalendar(tenantId, { fresh: true });
  return inBookings(tenantId, async (context, bus) => {
    await moveBooking(context, bus, {
      bookingId: id.data,
      startsAt: new Date(start.data),
      by: 'team',
      timeZone,
    });
    return null;
  });
}

/** Cancels a meeting: its payment goes back by itself, or the package gets the meeting back (D5). */
export async function cancelBookingAction(
  bookingId: unknown,
  reason: unknown,
): Promise<BookingActionResult<{ refund: boolean; packageReturned: boolean }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(bookingId);
  const why = z.string().max(CANCEL_REASON_MAX).safeParse(reason);
  if (!tenantId || !id.success || !why.success) return UNEXPECTED;
  return inBookings(tenantId, (context, bus) =>
    cancelBooking(context, bus, { bookingId: id.data, by: 'team', reason: why.data }),
  );
}

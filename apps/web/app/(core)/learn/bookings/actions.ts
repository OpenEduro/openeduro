'use server';

import {
  cancelBooking,
  freeMoves,
  getBooking,
  moveBooking,
  type BookingDetail,
} from '@openeduro/booking';
import { CANCEL_REASON_MAX } from '@openeduro/booking/rules';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  STUDENT_BOOKINGS_PATH,
  bookingNotice,
  type BookingNotice,
} from '../../../../lib/booking-forms';
import { getBus } from '../../../../lib/bus';
import { readCalendar } from '../../../../lib/calendars';
import { takeClaim } from '../../../../lib/claim-limit';
import { getOrm } from '../../../../lib/db';
import { currentLearner } from '../../../../lib/learning';

// Server actions of "Spotkania" (mockup StudentBookings, ADR 0058, D5): only the signed-in person's own meetings.

/** Moves one person makes per window. */
const MOVES_PER_WINDOW = 10;

type Result<Value> = { ok: true; value: Value } | { ok: false; notice: BookingNotice };

async function withOwn<Value>(
  bookingId: unknown,
  work: (
    context: TenantContext,
    bus: EventBus,
    own: { booking: BookingDetail; timeZone: string },
  ) => Promise<Value>,
  /** Reads the creator's calendar first, before any transaction (ADR 0059). */
  calendar?: { fresh: boolean },
): Promise<Result<Value>> {
  const id = z.uuid().safeParse(bookingId);
  const learner = await currentLearner();
  if (!id.success || !learner) return { ok: false, notice: 'notFound' };
  const tenantId = learner.area.platform.id;
  try {
    const bus = await getBus();
    if (calendar) await readCalendar(tenantId, calendar);
    const value = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const booking = await getBooking(context, id.data);
      // Somebody else's meeting answers like none at all.
      if (booking?.userId !== learner.user.id) return null;
      return { done: await work(context, bus, { booking, timeZone: learner.area.timeZone }) };
    });
    return value ? { ok: true, value: value.done } : { ok: false, notice: 'notFound' };
  } catch (error) {
    const notice = bookingNotice(error);
    if (notice === 'unexpected') {
      console.error('Changing a meeting failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

export async function myMovesAction(bookingId: unknown): Promise<Result<string[]>> {
  return withOwn(
    bookingId,
    async (context, _bus, { booking, timeZone }) => {
      const starts = await freeMoves(context, { bookingId: booking.id, by: 'client', timeZone });
      return starts.map((start) => start.toISOString());
    },
    { fresh: false },
  );
}

export async function moveMineAction(bookingId: unknown, startsAt: unknown): Promise<Result<null>> {
  const start = z.iso.datetime().safeParse(startsAt);
  if (!start.success) return { ok: false, notice: 'unexpected' };
  const learner = await currentLearner();
  // Each move writes to both sides.
  if (learner && !takeClaim(`booking-move:${learner.user.id}`, Date.now(), MOVES_PER_WINDOW)) {
    return { ok: false, notice: 'tooManyMoves' };
  }
  const result = await withOwn(
    bookingId,
    async (context, bus, { booking, timeZone }) => {
      await moveBooking(context, bus, {
        bookingId: booking.id,
        startsAt: new Date(start.data),
        by: 'client',
        timeZone,
      });
      return null;
    },
    { fresh: true },
  );
  if (result.ok) revalidatePath(STUDENT_BOOKINGS_PATH);
  return result;
}

export async function cancelMineAction(
  bookingId: unknown,
  reason: unknown,
): Promise<Result<{ refund: boolean; packageReturned: boolean }>> {
  const why = z.string().max(CANCEL_REASON_MAX).safeParse(reason);
  if (!why.success) return { ok: false, notice: 'unexpected' };
  const result = await withOwn(bookingId, (context, bus, { booking }) =>
    cancelBooking(context, bus, { bookingId: booking.id, by: 'client', reason: why.data }),
  );
  if (result.ok) revalidatePath(STUDENT_BOOKINGS_PATH);
  return result;
}

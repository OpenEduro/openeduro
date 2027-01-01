'use server';

import { bookingByToken, confirmHeld } from '@openeduro/booking';
import { confirmHeldConsents } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { z } from 'zod';
import { getAuth } from '../../../../../lib/auth';
import { bookingNotice } from '../../../../../lib/booking-forms';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import { studentPlatform } from '../../../../../lib/student-platform';

/**
 * "Potwierdzam" of a free meeting (D3): a button, not the link itself, so mail scanners that open links confirm
 * nothing. The link proves the email is theirs: it gets an account, and the meeting is certain.
 */
export async function confirmBookingAction(
  token: unknown,
): Promise<'confirmed' | 'invalid' | 'tooMany' | 'unexpected'> {
  const value = z.string().min(16).max(200).safeParse(token);
  const area = await studentPlatform();
  if (!value.success || area.closed) return 'invalid';
  const tenantId = area.platform.id;
  const orm = await getOrm();
  try {
    const booking = await withTenant(orm, tenantId, (em) =>
      bookingByToken({ em, tenantId }, value.data),
    );
    if (booking?.status === 'confirmed') return 'confirmed';
    if (booking?.status !== 'held' || booking.awaits !== 'email') return 'invalid';
    if (!booking.heldUntil || booking.heldUntil <= new Date()) return 'invalid';
    const { userId } = await getAuth().ensureStudent(tenantId, booking.client.email);
    await getAuth().nameNewStudent(userId, booking.client.name);
    const bus = await getBus();
    await withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      await confirmHeld(context, bus, { bookingId: booking.id, userId });
      await confirmHeldConsents(context, bus, { token: value.data, userId });
    });
    return 'confirmed';
  } catch (error) {
    const notice = bookingNotice(error);
    if (notice === 'holdEnded') return 'invalid';
    if (notice === 'tooMany') return 'tooMany';
    console.error('Confirming a meeting failed:', error instanceof Error ? error.name : 'unknown');
    return 'unexpected';
  }
}

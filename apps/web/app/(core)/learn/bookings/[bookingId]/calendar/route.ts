import { bookingCalendar } from '@openeduro/app';
import { getBooking } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { STUDENT_BOOKINGS_PATH } from '../../../../../../lib/booking-forms';
import { getOrm } from '../../../../../../lib/db';
import { currentLearner } from '../../../../../../lib/learning';

export const dynamic = 'force-dynamic';

/** "Dodaj do kalendarza": the signed-in person's own certain meeting as an `.ics` file. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ bookingId: string }> },
): Promise<Response> {
  const learner = await currentLearner();
  const id = z.uuid().safeParse((await params).bookingId);
  if (!learner || !id.success) return new Response(null, { status: 404 });
  const { platform } = learner.area;
  const booking = await withTenant(await getOrm(), platform.id, (em) =>
    getBooking({ em, tenantId: platform.id }, id.data),
  );
  if (booking?.userId !== learner.user.id || booking.status !== 'confirmed') {
    return new Response(null, { status: 404 });
  }
  const file = bookingCalendar(booking, {
    title: `${booking.typeName} · ${platform.name}`,
    url: `${getAuth().studentAreaOrigin(platform)}${STUDENT_BOOKINGS_PATH}`,
  });
  return new Response(file, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="meeting.ics"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

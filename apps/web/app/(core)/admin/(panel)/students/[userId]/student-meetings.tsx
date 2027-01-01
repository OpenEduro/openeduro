import { Badge, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { BOOKING_BADGES, bookingBadge, meetingWhen } from '../../../../../../lib/booking-forms';
import { meetingsOf } from '../../../../../../lib/meetings';

/** Meetings shown; the rest are in "Rezerwacje". */
const SHOWN = 10;

/** "Spotkania" of a student (ADR 0058): what is left in their packages and their latest meetings; nothing without either. */
export async function StudentMeetings({
  tenantId,
  userId,
  timeZone,
}: {
  tenantId: string;
  userId: string;
  timeZone: string;
}) {
  const { bookings, packages } = await meetingsOf(tenantId, userId);
  if (bookings.length + packages.length === 0) return null;
  const t = await getTranslations('web.bookings');
  const locale = await getLocale();
  const now = new Date();
  return (
    <Card aria-labelledby="student-meetings">
      <CardHeader>
        <CardTitle id="student-meetings">
          {t('student.title', { count: bookings.length })}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {packages.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm">
            {packages.map((each) => (
              <li key={each.id}>
                {t('student.package', { title: each.title, left: each.left, total: each.total })}
              </li>
            ))}
          </ul>
        ) : null}
        {bookings.length > 0 ? (
          <ul className="divide-y divide-border">
            {bookings.slice(0, SHOWN).map((booking) => {
              const badge = bookingBadge(booking, now);
              return (
                <li
                  key={booking.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm first:pt-0 last:pb-0"
                >
                  <span className="font-semibold tabular-nums">
                    {meetingWhen(booking.startsAt, locale, timeZone)}
                  </span>
                  <span className="min-w-0 flex-1 basis-40 break-words">{booking.typeName}</span>
                  <Badge variant={BOOKING_BADGES[badge]}>{t(`badges.${badge}`)}</Badge>
                </li>
              );
            })}
          </ul>
        ) : null}
        {bookings.length > SHOWN ? (
          <p className="text-sm text-text-secondary">{t('student.more', { shown: SHOWN })}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

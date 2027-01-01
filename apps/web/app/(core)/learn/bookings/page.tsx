import { clientMay } from '@openeduro/booking';
import { Button, EmptyState, Link } from '@openeduro/ui';
import { CalendarClock } from 'lucide-react';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  PUBLIC_BOOKING_PATH,
  STUDENT_BOOKINGS_PATH,
  bookingBadge,
  meetingWhen,
  timeZoneLabel,
} from '../../../../lib/booking-forms';
import { learnerVisit } from '../../../../lib/learning';
import { meetingsOf, platformTakesBookings } from '../../../../lib/meetings';
import { PlatformClosed, PlatformNoAccess } from '../platform-frame';
import { StudentShell } from '../student-shell';
import { MeetingList } from './meeting-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.meetings');
  return { title: t('title') };
}

/**
 * Mockup StudentBookings (PLAN Phase 5, ADR 0058): the student's own meetings, what is left in their packages, and the
 * way to book, move or cancel. Times are told by the clock the student chose when they booked last.
 */
export default async function StudentBookingsPage() {
  const visit = await learnerVisit(STUDENT_BOOKINGS_PATH);
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { area, user } = visit.learner;
  const tenantId = area.platform.id;
  const { bookings, packages, timeZone: own } = await meetingsOf(tenantId, user.id);
  const open = await platformTakesBookings(tenantId);
  const t = await getTranslations('web.learn.meetings');
  const locale = await getLocale();
  const now = new Date();
  const timeZone = own ?? area.timeZone;
  const unused = packages.filter(({ left }) => left > 0);
  return (
    <StudentShell area={area} user={user} section="meetings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-text-secondary">
            {t('timeZone', { timeZone: timeZoneLabel(timeZone, locale, now) })}
          </p>
        </div>
        {open && bookings.length > 0 ? (
          <Button asChild>
            <Link href={PUBLIC_BOOKING_PATH}>{t('book')}</Link>
          </Button>
        ) : null}
      </div>
      {unused.length > 0 ? (
        <section aria-labelledby="meeting-packages" className="flex flex-col gap-3">
          <h2 id="meeting-packages" className="text-lg font-medium">
            {t('packages')}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {unused.map((each) => (
              <li
                key={each.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium break-words">{each.title}</span>
                  <span className="text-sm text-text-secondary">
                    {t('left', { left: each.left, total: each.total })}
                  </span>
                </span>
                <Button asChild size="sm">
                  <Link
                    href={`${PUBLIC_BOOKING_PATH}/${each.type.slug}`}
                    aria-label={t('bookFrom', { title: each.title })}
                  >
                    {t('book')}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {bookings.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={
            open ? (
              <Button asChild>
                <Link href={PUBLIC_BOOKING_PATH}>{t('book')}</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <MeetingList
          timeZone={timeZone}
          rows={bookings.map((booking) => {
            const may = clientMay(booking, now);
            const certain = booking.status === 'confirmed';
            return {
              id: booking.id,
              when: meetingWhen(booking.startsAt, locale, timeZone),
              name: booking.typeName,
              minutes: booking.minutes,
              position: booking.position,
              place: booking.place,
              // A cancelled or past meeting leads nowhere any more.
              placeDetails: certain && booking.endsAt > now ? booking.placeDetails : null,
              badge: bookingBadge(booking, now),
              upcoming: certain && booking.endsAt > now,
              canMove: certain && may.move,
              canCancel: certain && may.cancel,
              back: !may.refund
                ? booking.orderId || booking.packageId
                  ? ('kept' as const)
                  : ('free' as const)
                : booking.packageId
                  ? ('package' as const)
                  : booking.orderId
                    ? ('refund' as const)
                    : ('free' as const),
              cancelHours: booking.cancelHours,
            };
          })}
        />
      )}
    </StudentShell>
  );
}

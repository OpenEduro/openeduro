import { Button, Link } from '@openeduro/ui';
import { CalendarClock } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  PUBLIC_BOOKING_PATH,
  STUDENT_BOOKINGS_PATH,
  meetingWhen,
  timeZoneLabel,
} from '../../../lib/booking-forms';
import { meetingsOf } from '../../../lib/meetings';

const card = 'flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4';

/** On the student's home (ADR 0058): the next meeting, and the packages that still hold some. Nothing without either. */
export async function MyMeetings({ tenantId, userId }: { tenantId: string; userId: string }) {
  const { bookings, packages, timeZone } = await meetingsOf(tenantId, userId);
  const now = new Date();
  const next = bookings.findLast(({ status, endsAt }) => status === 'confirmed' && endsAt > now);
  const unused = packages.filter(({ left }) => left > 0);
  if (!next && unused.length === 0) return null;
  const t = await getTranslations('web.learn.meetings');
  const locale = await getLocale();
  const zone = timeZone ?? 'UTC';
  return (
    <section aria-labelledby="my-meetings" className="flex flex-col gap-4">
      <h2 id="my-meetings" className="text-lg font-medium">
        {t('title')}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {next ? (
          <li className={card}>
            <CalendarClock aria-hidden="true" className="size-5 text-primary" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm text-text-secondary">{t('next')}</span>
              <span className="font-medium tabular-nums">
                {meetingWhen(next.startsAt, locale, zone)}
              </span>
              <span className="text-sm break-words">{next.typeName}</span>
              <span className="text-sm text-text-secondary">
                {t('timeZone', { timeZone: timeZoneLabel(zone, locale, next.startsAt) })}
              </span>
            </span>
            <Button asChild size="sm" variant="outline">
              <Link href={STUDENT_BOOKINGS_PATH}>{t('details')}</Link>
            </Button>
          </li>
        ) : null}
        {unused.map((each) => (
          <li key={each.id} className={card}>
            <span className="flex min-w-0 flex-1 flex-col">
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
  );
}

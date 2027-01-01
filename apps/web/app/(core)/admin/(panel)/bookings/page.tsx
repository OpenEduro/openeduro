import { listBookings, meetingTypes } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../lib/auth';
import {
  BOOKING_LIST_PAGE_SIZE,
  PUBLIC_BOOKING_PATH,
  bookingListParams,
  type BookingListState,
} from '../../../../../lib/booking-forms';
import { pageCount } from '../../../../../lib/course-forms';
import { getOrm } from '../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../lib/platform';
import { platformOrigin } from '../courses/platform-host';
import { BookingList } from './booking-list';
import { bookingRow } from './booking-row';
import { BookingsHeader, SetAvailability } from './bookings-nav';
import { CopyLink } from './copy-link';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.bookings');
  return { title: t('title') };
}

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function listPage(context: TenantContext, { tab, query: search, page }: BookingListState) {
  const options = { tab, search, pageSize: BOOKING_LIST_PAGE_SIZE };
  const first = await listBookings(context, { ...options, page });
  const last = pageCount(first.total, BOOKING_LIST_PAGE_SIZE);
  if (page <= last) return { ...first, page };
  return { ...(await listBookings(context, { ...options, page: last })), page: last };
}

/**
 * Mockup Bookings (PLAN Phase 5, ADR 0058), "Ludzie › Rezerwacje": the upcoming, past and cancelled meetings with the
 * search and pages in the address, by the platform's clock. Owners and admins only, as it names clients.
 */
export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const state = bookingListParams(await searchParams);
  const { types, ...list } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      ...(await listPage(context, state)),
      types: await meetingTypes(context, { active: true }),
    };
  });
  const t = await getTranslations('web.bookings');
  const locale = await getLocale();
  const timeZone = platformTimeZone(profile);
  const now = new Date();
  return (
    <div className="flex flex-col gap-6">
      <BookingsHeader
        section="bookings"
        subtitle={t('timeZone', { timeZone })}
        action={
          types.length > 0 ? (
            <CopyLink
              link={`${await platformOrigin(tenantId)}${PUBLIC_BOOKING_PATH}`}
              label={t('link.copy')}
            />
          ) : undefined
        }
      />
      <BookingList
        rows={list.items.map((booking) => bookingRow(booking, { locale, timeZone, now }))}
        total={list.total}
        counts={list.counts}
        state={{ ...state, page: list.page }}
        timeZone={timeZone}
        setUp={types.length === 0 ? <SetAvailability /> : null}
      />
    </div>
  );
}

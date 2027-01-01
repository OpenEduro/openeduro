import { getAvailability, meetingTypes } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../../lib/auth';
import { PUBLIC_BOOKING_PATH } from '../../../../../../lib/booking-forms';
import { getOrm } from '../../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { formatMoney } from '../../../../../../lib/price-forms';
import { platformOrigin } from '../../courses/platform-host';
import { BookingsHeader } from '../bookings-nav';
import { AvailabilityForm } from './availability-form';
import { MeetingTypes } from './meeting-types';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.bookings');
  return { title: t('sections.availability') };
}

/**
 * Mockup Availability (PLAN Phase 5, ADR 0058): the week's open hours and days off of the platform's one calendar, and
 * the meeting types clients choose from. Owners and admins only.
 */
export default async function AvailabilityPage() {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const { availability, types } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      availability: await getAvailability(context),
      types: await meetingTypes(context),
    };
  });
  const t = await getTranslations('web.bookings');
  const locale = await getLocale();
  const { revision, ...hours } = availability;
  return (
    <div className="flex flex-col gap-6">
      <BookingsHeader section="availability" subtitle={t('availability.subtitle')} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <AvailabilityForm saved={hours} revision={revision} timeZone={platformTimeZone(profile)} />
        <MeetingTypes
          types={types.map((type) => ({
            ...type,
            priceText:
              type.price.amount > 0
                ? formatMoney(type.price.amount, type.price.currency, locale)
                : null,
          }))}
          currency={profile.currency ?? 'PLN'}
          link={`${await platformOrigin(tenantId)}${PUBLIC_BOOKING_PATH}`}
        />
      </div>
    </div>
  );
}

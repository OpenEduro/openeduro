import {
  getAvailability,
  meetingConnections,
  meetingTypes,
  type MeetingConnection,
} from '@openeduro/booking';
import { CALENDAR_SERVICES } from '@openeduro/booking/rules';
import { withTenant } from '@openeduro/db';
import { Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import { CircleAlert, CircleCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../../lib/auth';
import { PUBLIC_BOOKING_PATH } from '../../../../../../lib/booking-forms';
import { getOrm } from '../../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { formatMoney } from '../../../../../../lib/price-forms';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';
import { platformOrigin } from '../../courses/platform-host';
import { BookingsHeader } from '../bookings-nav';
import { AvailabilityForm } from './availability-form';
import { MeetingTypes } from './meeting-types';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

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
  const { availability, types, connections } = await withTenant(
    await getOrm(),
    tenantId,
    async (em) => {
      const context = { em, tenantId };
      return {
        availability: await getAvailability(context),
        types: await meetingTypes(context),
        connections: await meetingConnections(context),
      };
    },
  );
  const t = await getTranslations('web.bookings');
  const locale = await getLocale();
  const { revision, ...hours } = availability;
  return (
    <div className="flex flex-col gap-6">
      <BookingsHeader section="availability" subtitle={t('availability.subtitle')} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <AvailabilityForm saved={hours} revision={revision} timeZone={platformTimeZone(profile)} />
        <div className="flex flex-col gap-6">
          <MeetingTypes
            types={types.map((type) => ({
              ...type,
              priceText:
                type.price.amount > 0
                  ? formatMoney(type.price.amount, type.price.currency, locale)
                  : null,
            }))}
            currency={profile.currency ?? 'PLN'}
            services={CALENDAR_SERVICES.filter((service) => connections[service]?.broken === false)}
            link={`${await platformOrigin(tenantId)}${PUBLIC_BOOKING_PATH}`}
          />
          <CalendarCard google={connections.google} />
        </div>
      </div>
    </div>
  );
}

/** "Kalendarz": whether the creator's own calendar closes times here; connecting it is in the settings. */
async function CalendarCard({ google }: { google: MeetingConnection | null }) {
  const t = await getTranslations('web.bookings.calendar');
  const trouble = google !== null && (google.broken || google.silentSince !== null);
  return (
    <Card aria-labelledby="calendar-title">
      <CardHeader>
        <CardTitle id="calendar-title">{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {google ? (
          <p className="flex items-start gap-2 font-medium break-words">
            {trouble ? (
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger-foreground" />
            ) : (
              <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
            )}
            {t(trouble ? 'trouble' : 'connected', { account: google.account })}
          </p>
        ) : null}
        <p className="text-text-secondary">
          {t(!google ? 'none' : trouble ? 'troubleHint' : 'connectedHint')}
        </p>
        <Link
          href={INTEGRATIONS_SETTINGS_PATH}
          className={`self-start rounded-sm font-medium text-primary underline ${focusRing}`}
        >
          {t(google ? 'manage' : 'connect')}
        </Link>
      </CardContent>
    </Card>
  );
}

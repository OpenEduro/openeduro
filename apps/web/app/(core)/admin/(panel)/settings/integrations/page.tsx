import { meetingConnections, type MeetingConnection } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { getMailingSettings } from '@openeduro/mailing';
import { Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { googleResult } from '../../../../../../lib/calendar-forms';
import { getCalendarDeps } from '../../../../../../lib/calendars';
import { getOrm } from '../../../../../../lib/db';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';
import { CalendarServices, type ServiceView } from './calendar-services';
import { MailingService } from './mailing-service';

/** Focusable: the focus goes there once the service is disconnected. */
const MAILING_HEADING_ID = 'mailing-title';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.integrations');
  return { title: t('title') };
}

/** Mockup `SettingsIntegrations`, its "Mailing" (ADR 0049) and its calendar and meetings (ADR 0059); webhooks are a later phase. */
export default async function IntegrationsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const tenantId = await managedPlatform();
  if (!tenantId) notFound();
  const t = await getTranslations('web.settings.integrations');
  const [{ settings, meetings }, profile] = await Promise.all([
    withTenant(await getOrm(), tenantId, async (em) => ({
      settings: await getMailingSettings({ em, tenantId }),
      meetings: await meetingConnections({ em, tenantId }),
    })),
    platformProfile(tenantId),
  ]);
  const { connection, ...people } = settings;
  const timeZone = platformTimeZone(profile);
  const locale = await getLocale();
  const at = (moment: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(moment);
  const view = (service: MeetingConnection | null): ServiceView | null =>
    service && {
      account: service.account,
      connectedAt: at(service.connectedAt, { dateStyle: 'medium' }),
      broken: service.broken,
      silentSince:
        service.silentSince && at(service.silentSince, { dateStyle: 'medium', timeStyle: 'short' }),
    };
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      <Card aria-labelledby={MAILING_HEADING_ID}>
        <CardHeader>
          <CardTitle id={MAILING_HEADING_ID} tabIndex={-1} className="outline-none">
            {t('mailing.title')}
          </CardTitle>
          <p className="text-sm text-text-secondary">{t('mailing.description')}</p>
        </CardHeader>
        <CardContent>
          <MailingService
            headingId={MAILING_HEADING_ID}
            connection={
              connection && { ...connection, verifiedAt: connection.verifiedAt.toISOString() }
            }
            people={people}
            timeZone={timeZone}
          />
        </CardContent>
      </Card>
      <Card aria-labelledby="calendar-services">
        <CardHeader>
          <CardTitle id="calendar-services">{t('calendar.title')}</CardTitle>
          <p className="text-sm text-text-secondary">{t('calendar.description')}</p>
        </CardHeader>
        <CardContent>
          <CalendarServices
            google={view(meetings.google)}
            zoom={view(meetings.zoom)}
            waiting={meetings.waiting}
            googleAvailable={getCalendarDeps().google !== null}
            result={googleResult((await searchParams).google)}
          />
        </CardContent>
      </Card>
    </>
  );
}

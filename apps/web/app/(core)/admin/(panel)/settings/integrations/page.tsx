import { withTenant } from '@openeduro/db';
import { getMailingSettings } from '@openeduro/mailing';
import { Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getOrm } from '../../../../../../lib/db';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';
import { MailingService } from './mailing-service';

/** Focusable: the focus goes there once the service is disconnected. */
const MAILING_HEADING_ID = 'mailing-title';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.integrations');
  return { title: t('title') };
}

/** Mockup `SettingsIntegrations`, its "Mailing" (PLAN 4b, ADR 0048); calendars and webhooks are later phases. */
export default async function IntegrationsSettingsPage() {
  const tenantId = await managedPlatform();
  if (!tenantId) notFound();
  const t = await getTranslations('web.settings.integrations');
  const [settings, profile] = await Promise.all([
    withTenant(await getOrm(), tenantId, (em) => getMailingSettings({ em, tenantId })),
    platformProfile(tenantId),
  ]);
  const { connection, ...people } = settings;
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
            timeZone={platformTimeZone(profile)}
          />
        </CardContent>
      </Card>
    </>
  );
}

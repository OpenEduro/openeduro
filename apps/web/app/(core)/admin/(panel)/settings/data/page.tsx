import { Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../lib/auth';
import { requirePlatform } from '../../../../../../lib/platform';
import { DeletionForm } from './deletion-form';
import { ExportButton } from './export-button';
import { ScheduledDeletion } from './scheduled-deletion';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.privacy');
  return { title: t('title') };
}

/**
 * Mockup `DataPrivacy` (PLAN 1.7): the data export and the account deletion. While the deletion is scheduled the
 * rest of the panel is closed and this page offers the export and the cancellation (ADR 0015).
 */
export default async function DataPrivacyPage() {
  const { tenantId, profile } = await requirePlatform({ whileDeleting: true });
  const t = await getTranslations('web.privacy');
  const requestHeaders = await headers();
  const auth = getAuth();
  const canExport = await auth.canManageOrganization(requestHeaders);
  const isOwner = await auth.canDeleteOrganization(requestHeaders);
  const organization = await auth.api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      {profile.deletionDueAt ? (
        <ScheduledDeletion dueAt={profile.deletionDueAt.toISOString()} canCancel={isOwner} />
      ) : null}
      {canExport ? (
        <Card aria-labelledby="export-title">
          <CardHeader>
            <CardTitle id="export-title">{t('export.title')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-4">
            <p className="text-sm text-text-secondary">{t('export.description')}</p>
            <ExportButton />
          </CardContent>
        </Card>
      ) : null}
      {isOwner && !profile.deletionDueAt && organization ? (
        <DeletionForm platformName={organization.name} />
      ) : null}
    </>
  );
}

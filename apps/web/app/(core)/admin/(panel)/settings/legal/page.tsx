import { legalSettings } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { listPublishedPages } from '@openeduro/pages';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getOrm } from '../../../../../../lib/db';
import { managedPlatform } from '../../../../../../lib/platform';
import { LegalSettingsForm } from './legal-settings-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.legal');
  return { title: t('title') };
}

/** "Regulamin i zgody" (PLAN 3, ADR 0042; new, no mockup): the documents buyers accept, for owners and admins. */
export default async function LegalSettingsPage() {
  const tenantId = await managedPlatform();
  if (!tenantId) notFound();
  const t = await getTranslations('web.settings.legal');
  const { addresses, unpublished, pages } = await withTenant(
    await getOrm(),
    tenantId,
    async (em) => {
      const context = { em, tenantId };
      return { ...(await legalSettings(context)), pages: await listPublishedPages(context) };
    },
  );
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      <LegalSettingsForm
        saved={{ terms: addresses.terms ?? '', privacy: addresses.privacy ?? '' }}
        unpublished={unpublished}
        pages={pages.map(({ path }) => path)}
      />
    </>
  );
}

import { withTenant } from '@openeduro/db';
import { importRefusals, importStatus } from '@openeduro/students';
import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { accessOptions } from '../../../../../../lib/access-options';
import { getAuth } from '../../../../../../lib/auth';
import { getOrm } from '../../../../../../lib/db';
import { PEOPLE_PATH } from '../../../../../../lib/people';
import { requirePlatform } from '../../../../../../lib/platform';
import { ImportForm } from './import-form';
import { ImportReport } from './import-report';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.people.importer');
  return { title: t('title') };
}

/**
 * "Import CSV" of mockup Students (ADR 0038): the file with its preview, or the last import's progress and report until
 * the creator closes it. Owners and admins only.
 */
export default async function StudentImportPage() {
  const { tenantId } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const { status, refusals } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const last = await importStatus(context);
    return { status: last, refusals: last?.refused ? await importRefusals(context) : [] };
  });
  const t = await getTranslations('web.people');
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('detail.breadcrumbs')}
          backLabel={t('detail.back')}
          items={[{ label: t('title'), href: PEOPLE_PATH }, { label: t('importer.title') }]}
        />
        <h1 className="text-2xl font-semibold">{t('importer.title')}</h1>
      </div>
      {status ? (
        <ImportReport status={status} refusals={refusals} />
      ) : (
        <ImportForm options={await accessOptions(tenantId)} />
      )}
    </div>
  );
}

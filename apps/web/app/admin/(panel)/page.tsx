import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../lib/auth';
import { requirePlatform } from '../../../lib/platform';
import { SetupList } from './setup-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.shell');
  return { title: t('nav.dashboard') };
}

/** The dashboard: the greeting and the setup list (1.6b); KPIs and lists arrive in PLAN item 1.7. */
export default async function DashboardPage() {
  const { session, tenantId } = await requirePlatform();
  const t = await getTranslations('web.dashboard');
  const firstName = session.user.name.split(/\s+/)[0] ?? '';
  // The setup list leads to settings only owners and admins can change.
  const canManage = await getAuth().canManageOrganization(await headers());
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{t('greeting', { name: firstName })}</h1>
      {canManage ? <SetupList tenantId={tenantId} /> : null}
    </div>
  );
}

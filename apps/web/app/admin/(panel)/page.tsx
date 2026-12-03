import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requirePlatform } from '../../../lib/platform';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.shell');
  return { title: t('nav.dashboard') };
}

/** The dashboard. Only the greeting for now: the setup checklist, KPIs and lists arrive in PLAN item 1.7. */
export default async function DashboardPage() {
  const { session } = await requirePlatform();
  const t = await getTranslations('web.dashboard');
  const firstName = session.user.name.split(/\s+/)[0] ?? '';
  return <h1 className="text-2xl font-semibold">{t('greeting', { name: firstName })}</h1>;
}

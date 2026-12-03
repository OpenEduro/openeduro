import { Card, CardContent, CardHeader, CardTitle, EmptyState } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../lib/auth';
import { requirePlatform } from '../../../lib/platform';
import { SetupList } from './setup-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.shell');
  return { title: t('nav.dashboard') };
}

const LISTS = ['todo', 'orders', 'courses'] as const;

/**
 * Mockup `Main` (PLAN 1.7): the greeting with today's date and the platform, the setup list, the KPI tiles and the
 * three lists. Orders, students and courses arrive with their modules; until then the tiles show zero and the lists
 * their empty states, without links to sections that do not exist yet.
 */
export default async function DashboardPage() {
  const { session, tenantId, profile } = await requirePlatform();
  const t = await getTranslations('web.dashboard');
  const tHome = await getTranslations('web.dashboardHome');
  const format = await getFormatter();
  const locale = await getLocale();
  const requestHeaders = await headers();
  const organization = await getAuth().api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  const firstName = session.user.name.split(/\s+/)[0] ?? '';
  const today = format.dateTime(new Date(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(profile.timeZone ? { timeZone: profile.timeZone } : {}),
  });
  const date = `${today.charAt(0).toLocaleUpperCase(locale)}${today.slice(1)}`;
  // The setup list leads to settings only owners and admins can change.
  const canManage = await getAuth().canManageOrganization(requestHeaders);
  const kpis = [
    {
      id: 'revenue',
      value: format.number(0, { style: 'currency', currency: profile.currency ?? 'PLN' }),
    },
    { id: 'orders', value: format.number(0) },
    { id: 'students', value: format.number(0) },
    { id: 'completion', value: tHome('kpis.none') },
  ] as const;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('greeting', { name: firstName })}</h1>
        <p className="text-text-secondary">
          {organization ? tHome('header', { date, platform: organization.name }) : date}
        </p>
      </div>
      {canManage ? <SetupList tenantId={tenantId} /> : null}
      <section aria-labelledby="kpis-title">
        <h2 id="kpis-title" className="sr-only">
          {tHome('kpis.title')}
        </h2>
        <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((kpi) => (
            <div key={kpi.id} className="rounded-lg border border-border bg-surface p-4">
              <dt className="text-sm text-text-secondary">{tHome(`kpis.${kpi.id}`)}</dt>
              <dd className="mt-1 text-2xl font-semibold">{kpi.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="grid gap-4 lg:grid-cols-3">
        {LISTS.map((list) => (
          <Card key={list} aria-labelledby={`${list}-title`}>
            <CardHeader>
              <CardTitle id={`${list}-title`}>{tHome(`${list}.title`)}</CardTitle>
            </CardHeader>
            <CardContent>
              <EmptyState
                headingLevel={3}
                title={tHome(`${list}.empty`)}
                description={tHome(`${list}.emptyDescription`)}
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

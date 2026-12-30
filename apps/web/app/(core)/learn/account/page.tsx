import { accountDeletionRefusal } from '@openeduro/app';
import { marketingConsents } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { STUDENT_ROLE } from '@openeduro/auth';
import { PANEL_LOCALES } from '@openeduro/auth/rules';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getAuth } from '../../../../lib/auth';
import { getOrm } from '../../../../lib/db';
import { learnerVisit } from '../../../../lib/learning';
import { firstParam, type SearchParams } from '../../(auth)/auth-page';
import { PlatformClosed, PlatformNoAccess } from '../platform-frame';
import { StudentShell } from '../student-shell';
import { DeleteAccount } from './delete-account';
import { MarketingConsent } from './marketing-consent';
import { StudentAccountForm } from './student-account-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.settings');
  return { title: t('title') };
}

/**
 * Mockup StudentAccount (PLAN 3, ADR 0041): the profile and the password, a copy of the student's data and the deletion
 * of the account. The team's accounts have the panel's screen. The notification switches wait for their emails.
 */
export default async function StudentAccountPage({ searchParams }: { searchParams: SearchParams }) {
  const visit = await learnerVisit('/learn/account');
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { area, user, role } = visit.learner;
  const t = await getTranslations('web.learn.settings');
  const title = <h1 className="text-2xl font-semibold">{t('title')}</h1>;
  const tenantId = area.platform.id;
  const marketing = await withTenant(await getOrm(), tenantId, (em) =>
    marketingConsents({ em, tenantId }, [user.id]),
  );
  const marketingCard = (
    <MarketingConsent given={marketing.has(user.id)} platform={area.platform.name} />
  );
  if (role !== STUDENT_ROLE) {
    return (
      <StudentShell area={area} user={user} section="account">
        {title}
        <p className="text-text-secondary">{t('team')}</p>
        <Button asChild variant="outline" className="self-start">
          <a
            href={`${new URL(process.env.BETTER_AUTH_URL ?? '/', 'http://localhost').origin}/admin/account`}
          >
            {t('toPanel')}
          </a>
        </Button>
        {marketingCard}
      </StudentShell>
    );
  }
  const query = await searchParams;
  // Better Auth sends a link that failed (too old, another person's) to the same address, with the reason.
  const emailLink =
    firstParam(query.email) !== 'changed' ? null : firstParam(query.error) ? 'failed' : 'changed';
  const auth = getAuth();
  const locale = await getLocale();
  const refusal = await accountDeletionRefusal(
    { auth, orm: await getOrm() },
    area.platform.id,
    user.id,
  );
  return (
    <StudentShell area={area} user={user} section="account">
      {title}
      <StudentAccountForm
        initial={{
          name: user.name,
          email: user.email,
          locale: PANEL_LOCALES.find((each) => each === locale) ?? 'pl',
        }}
        hasPassword={await auth.hasPassword(user.id)}
        emailLink={emailLink}
      />
      {marketingCard}
      <Card>
        <CardHeader>
          <CardTitle>{t('data')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{t('download')}</p>
            <Button asChild variant="outline">
              <a href="/learn/account/data" download>
                {t('downloadAction')}
              </a>
            </Button>
          </div>
          <DeleteAccount unpaidPlan={refusal === 'unpaid-plan'} email={user.email} />
        </CardContent>
      </Card>
    </StudentShell>
  );
}

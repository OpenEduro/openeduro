import { listCourses, type CourseSummary } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../lib/auth';
import { courseBadge } from '../../../../lib/course-forms';
import { getOrm } from '../../../../lib/db';
import { requirePlatform } from '../../../../lib/platform';
import { SetupList } from './setup-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.shell');
  return { title: t('nav.dashboard') };
}

const LISTS = ['todo', 'orders'] as const;

/** Courses shown on the dashboard; "Wszystkie" opens the rest. */
const DASHBOARD_COURSES = 3;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Mockup `Main` (PLAN 1.7): the greeting with today's date and the platform, the setup list, the KPI tiles and the
 * three lists. Orders and students arrive with their modules; until then the tiles show zero and those lists their
 * empty states, without links to sections that do not exist yet. "Twoje kursy" lists the first courses (PLAN 2.1).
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
  const courses = await withTenant(await getOrm(), tenantId, (em) =>
    listCourses({ em, tenantId }, { page: 1, pageSize: DASHBOARD_COURSES }),
  );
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
        <CoursesCard courses={courses.courses} total={courses.total} />
      </div>
    </div>
  );
}

async function CoursesCard({
  courses,
  total,
}: {
  courses: readonly CourseSummary[];
  total: number;
}) {
  const tHome = await getTranslations('web.dashboardHome.courses');
  const tCourses = await getTranslations('web.courses');
  return (
    <Card aria-labelledby="courses-title">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle id="courses-title">{tHome('title')}</CardTitle>
        {total > 0 ? (
          <Link
            href="/admin/courses"
            className={`rounded-sm text-sm font-medium text-primary hover:underline ${focusRing}`}
          >
            {tHome('all', { count: total })}
          </Link>
        ) : null}
      </CardHeader>
      <CardContent>
        {courses.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {courses.map((course) => (
              <li key={course.id}>
                <Link
                  href={`/admin/courses/${course.id}`}
                  className={`flex flex-col rounded-md p-2 hover:bg-surface-muted ${focusRing}`}
                >
                  <span className="font-medium">{course.title}</span>
                  <span className="text-sm text-text-secondary">
                    {tHome('meta', {
                      status: tCourses(`status.${courseBadge(course.status, course.visibility)}`),
                      lessons: tCourses('list.lessons', { count: course.lessonCount }),
                    })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            headingLevel={3}
            title={tHome('empty')}
            description={tHome('emptyDescription')}
            action={
              <Button asChild size="sm">
                <Link href="/admin/courses/new">{tHome('create')}</Link>
              </Button>
            }
          />
        )}
      </CardContent>
    </Card>
  );
}

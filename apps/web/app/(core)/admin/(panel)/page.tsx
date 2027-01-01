import { waitingWork } from '@openeduro/assignments';
import { bookingsBetween, type BookingDetail } from '@openeduro/booking';
import { listCourses, type CourseSummary } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { waitingCounts } from '@openeduro/quizzes';
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../lib/auth';
import { BOOKINGS_PATH } from '../../../../lib/booking-forms';
import { calendarDay, endOfDay, previousDay } from '../../../../lib/calendar';
import { courseBadge } from '../../../../lib/course-forms';
import { getOrm } from '../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../lib/platform';
import { gradingHref, type GradingKind } from '../../../../lib/quiz-forms';
import { SetupList } from './setup-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.shell');
  return { title: t('nav.dashboard') };
}

/** Courses shown on the dashboard; "Wszystkie" opens the rest. */
const DASHBOARD_COURSES = 3;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Mockup `Main` (PLAN 1.7): the greeting with today's date and the platform, the setup list, the KPI tiles and the
 * three lists. Orders and students arrive with their modules; until then the tiles show zero and that list its
 * empty state, without links to sections that do not exist yet. "Do zrobienia" lists the courses with
 * assignments and quizzes to grade (ADR 0055, 0056). "Twoje kursy" lists the first courses (PLAN 2.1).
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
  const timeZone = platformTimeZone(profile);
  const day = calendarDay(new Date(), timeZone);
  const dayEnd = new Date(endOfDay(day, timeZone).getTime() + 1);
  const dayStart = new Date(endOfDay(previousDay(day), timeZone).getTime() + 1);
  const { courses, toGrade, meetings } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      courses: await listCourses(context, { page: 1, pageSize: DASHBOARD_COURSES }),
      toGrade: [
        ...ofKind('assignments', await waitingWork(context)),
        ...ofKind('quizzes', await waitingCounts(context)),
      ],
      // Meetings name their clients: for owners and admins, like the list itself (ADR 0058).
      meetings: canManage ? await bookingsBetween(context, dayStart, dayEnd) : [],
    };
  });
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
      {meetings.length > 0 ? <MeetingsToday meetings={meetings} timeZone={timeZone} /> : null}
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
        <TodoCard courses={toGrade} />
        <Card aria-labelledby="orders-title">
          <CardHeader>
            <CardTitle id="orders-title">{tHome('orders.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <EmptyState
              headingLevel={3}
              title={tHome('orders.empty')}
              description={tHome('orders.emptyDescription')}
            />
          </CardContent>
        </Card>
        <CoursesCard courses={courses.courses} total={courses.total} />
      </div>
    </div>
  );
}

/** "Spotkania dziś" (ADR 0058): only on a day that has some, the next ones in order. */
async function MeetingsToday({
  meetings,
  timeZone,
}: {
  meetings: readonly BookingDetail[];
  timeZone: string;
}) {
  const t = await getTranslations('web.dashboardHome.meetings');
  const format = await getFormatter();
  const time = (at: Date) => format.dateTime(at, { hour: '2-digit', minute: '2-digit', timeZone });
  return (
    <Card aria-labelledby="meetings-title">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle id="meetings-title">{t('title')}</CardTitle>
        <Link
          href={BOOKINGS_PATH}
          className={`rounded-sm text-sm font-medium text-primary hover:underline ${focusRing}`}
        >
          {t('all')}
        </Link>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {meetings.map((meeting) => (
            <li key={meeting.id} className="flex flex-col rounded-md border border-border p-3">
              <span className="font-semibold tabular-nums">
                {t('hours', { from: time(meeting.startsAt), to: time(meeting.endsAt) })}
              </span>
              <span className="text-sm break-words">{meeting.client.name}</span>
              <span className="text-sm break-words text-text-secondary">{meeting.typeName}</span>
              {meeting.place !== 'onsite' && meeting.placeDetails ? (
                <a
                  href={meeting.placeDetails}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`self-start rounded-sm text-sm font-medium text-primary underline ${focusRing}`}
                  aria-label={t('joinWith', { client: meeting.client.name })}
                >
                  {t('join')}
                </a>
              ) : (
                <span className="text-sm break-words">{meeting.placeDetails || t('noLink')}</span>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

interface WorkToGrade {
  kind: GradingKind;
  courseId: string;
  title: string;
  count: number;
}

const ofKind = (kind: GradingKind, rows: readonly Omit<WorkToGrade, 'kind'>[]): WorkToGrade[] =>
  rows.map((row) => ({ ...row, kind }));

/** "Do zrobienia": the assignments and quizzes that wait for a grade, by course. */
async function TodoCard({ courses }: { courses: readonly WorkToGrade[] }) {
  const t = await getTranslations('web.dashboardHome.todo');
  return (
    <Card aria-labelledby="todo-title">
      <CardHeader>
        <CardTitle id="todo-title">{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {courses.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {courses.map(({ kind, courseId, title, count }) => (
              <li key={`${kind}:${courseId}`}>
                <Link
                  href={gradingHref(courseId, { kind })}
                  className={`flex flex-col rounded-md p-2 hover:bg-surface-muted ${focusRing}`}
                >
                  <span className="font-medium">{t(kind, { count })}</span>
                  <span className="text-sm text-text-secondary">{title}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState headingLevel={3} title={t('empty')} description={t('emptyDescription')} />
        )}
      </CardContent>
    </Card>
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

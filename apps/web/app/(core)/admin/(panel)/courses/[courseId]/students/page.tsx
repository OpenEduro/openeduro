import { withTenant } from '@openeduro/db';
import { courseStudents, type CourseStudentsOptions } from '@openeduro/enrolments';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../../lib/auth';
import { calendarDay } from '../../../../../../../lib/calendar';
import { pageCount, searchTerm } from '../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../lib/db';
import { PEOPLE_PATH } from '../../../../../../../lib/people';
import { platformProfile, platformTimeZone } from '../../../../../../../lib/platform';
import { STUDENTS_PAGE_SIZE, studentFilter } from '../../../../../../../lib/student-forms';
import { loadCourse } from '../course';
import { CourseStudents, type StudentRow } from './course-students';

type Params = Promise<{ courseId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('students')} · ${course.title}` };
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Mockup `CourseStudents`, tab "Kursanci" (PLAN 2.3a): the course's students with search (name or email, through the
 * accounts), status chips and pages, read on the server; the dialog adds a student by email. Names stay in the
 * `auth` schema, enrolments in the enrolments module (ADR 0028).
 * For owners and admins the names link to StudentDetail (ADR 0038).
 */
export default async function CourseStudentsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const search = await searchParams;
  const query = searchTerm(single(search.q));
  const status = studentFilter(single(search.status));
  const requested = Number.parseInt(single(search.page), 10);
  const auth = getAuth();
  const now = new Date();
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  // A search runs over the platform's people; the course's list keeps those found.
  const userIds = query
    ? (await auth.studentsOf(tenantId, { query })).map((person) => person.userId)
    : undefined;
  const options: Omit<CourseStudentsOptions, 'page'> = {
    pageSize: STUDENTS_PAGE_SIZE,
    now,
    ...(userIds ? { userIds } : {}),
    ...(status ? { status } : {}),
  };
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const first = Number.isSafeInteger(requested) && requested > 1 ? requested : 1;
    let found = await courseStudents(context, course.id, { ...options, page: first });
    // A page past the end (an old link) shows the last one.
    const last = pageCount(found.total, STUDENTS_PAGE_SIZE);
    const page = Math.min(first, last);
    if (page !== first) found = await courseStudents(context, course.id, { ...options, page });
    // Without a search or a filter, the list itself tells whether the course has students (the empty state).
    const courseTotal =
      query || status
        ? (await courseStudents(context, course.id, { page: 1, pageSize: 1, now })).total
        : found.total;
    return { ...found, page, courseTotal };
  });
  const people = new Map(
    (await auth.studentsOf(tenantId, { userIds: list.items.map((item) => item.userId) })).map(
      (person) => [person.userId, person],
    ),
  );
  // Someone of the team who also learns has no student page, and members of the team may not open one.
  const linked = (await auth.canManageOrganization(await headers()))
    ? (
        await auth.studentPage(tenantId, {
          onlyUserIds: list.items.map((item) => item.userId),
          page: 1,
          pageSize: STUDENTS_PAGE_SIZE,
        })
      ).students.map((student) => student.userId)
    : [];
  const rows: StudentRow[] = list.items.map((item) => ({
    id: item.enrolmentId,
    href: linked.includes(item.userId) ? `${PEOPLE_PATH}/${item.userId}` : null,
    name: people.get(item.userId)?.name ?? '',
    email: people.get(item.userId)?.email ?? '',
    progress: item.progress,
    status: item.status,
    accessUntil: item.accessUntil?.toISOString() ?? null,
    lastActivityAt: item.lastActivityAt?.toISOString() ?? null,
  }));
  return (
    <CourseStudents
      course={course}
      rows={rows}
      total={list.total}
      courseTotal={list.courseTotal}
      page={list.page}
      query={query}
      status={status ?? null}
      now={now.toISOString()}
      timeZone={timeZone}
      today={calendarDay(now, timeZone)}
    />
  );
}

import { withTenant } from '@openeduro/db';
import { getAttempt, listAttempts } from '@openeduro/quizzes';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../../lib/auth';
import { pageCount } from '../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../lib/db';
import { platformProfile, platformTimeZone } from '../../../../../../../lib/platform';
import { gradingState } from '../../../../../../../lib/quiz-forms';
import { loadCourse } from '../course';
import { CourseGrading } from './course-grading';

type Params = Promise<{ courseId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAGE_SIZE = 10;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('grading')} · ${course.title}` };
}

/**
 * Mockup `Grading`, tab "Oceny" (ADR 0055): the attempts that wait for a grade, or all of them, beside the chosen one
 * with its answers. The list, its page and the attempt live in the address.
 */
export default async function CourseGradingPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const requested = gradingState(await searchParams);
  const lessons = course.modules.flatMap((module) => module.lessons);
  const titles = Object.fromEntries(
    lessons.filter(({ kind }) => kind === 'quiz').map(({ id, title }) => [id, title]),
  );
  const { list, page, waiting, attempt } = await withTenant(
    await getOrm(),
    tenantId,
    async (em) => {
      const context = { em, tenantId };
      const read = (page: number, all = requested.all, pageSize = PAGE_SIZE) =>
        listAttempts(context, { courseId: course.id, waiting: !all, page, pageSize });
      let found = await read(requested.page);
      // A page past the end (its last attempt was graded) shows the last one.
      const shown = Math.min(requested.page, pageCount(found.total, PAGE_SIZE));
      if (shown !== requested.page) found = await read(shown);
      const id = requested.attemptId ?? found.attempts[0]?.id;
      const chosen = id ? await getAttempt(context, id) : null;
      return {
        list: found,
        page: shown,
        waiting: requested.all ? (await read(1, false, 1)).total : found.total,
        // Of this course only, and of a quiz still in its program.
        attempt: chosen && titles[chosen.lessonId] ? chosen : null,
      };
    },
  );
  const auth = getAuth();
  const userIds = [...list.attempts, ...(attempt ? [attempt] : [])].map(({ userId }) => userId);
  const people = userIds.length > 0 ? await auth.studentsOf(tenantId, { userIds }) : [];
  return (
    <CourseGrading
      course={course}
      titles={titles}
      names={Object.fromEntries(people.map(({ userId, name, email }) => [userId, name || email]))}
      attempts={list.attempts}
      total={list.total}
      waiting={waiting}
      all={requested.all}
      page={page}
      pages={pageCount(list.total, PAGE_SIZE)}
      attempt={attempt}
      canGrade={await auth.canManageOrganization(await headers())}
      now={new Date()}
      timeZone={platformTimeZone(await platformProfile(tenantId))}
    />
  );
}

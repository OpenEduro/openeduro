import { getSubmission, listSubmissions, waitingWork } from '@openeduro/assignments';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { getAttempt, listAttempts, waitingCounts } from '@openeduro/quizzes';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../../lib/auth';
import { pageCount } from '../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../lib/db';
import { platformProfile, platformTimeZone } from '../../../../../../../lib/platform';
import { gradingState, type GradingKind } from '../../../../../../../lib/quiz-forms';
import { submissionView } from '../../../../../../../lib/work-files';
import { loadCourse } from '../course';
import { CourseGrading, type Graded } from './course-grading';

type Params = Promise<{ courseId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAGE_SIZE = 10;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('grading')} · ${course.title}` };
}

const KIND_OF = { assignment: 'assignments', quiz: 'quizzes' } as const;

interface Listed {
  graded: Graded;
  total: number;
  page: number;
  waiting: number;
}

/** A page of the list, or its last one when the asked one is past the end (its last row was graded). */
async function readPage<T>(
  asked: number,
  read: (page: number) => Promise<{ rows: T[]; total: number }>,
): Promise<{ rows: T[]; total: number; page: number }> {
  const found = await read(asked);
  const page = Math.min(asked, pageCount(found.total, PAGE_SIZE));
  return page === asked ? { ...found, page } : { ...(await read(page)), page };
}

/** The list of one kind, with the chosen row or the first one; `known` are the lessons still in the program. */
async function readGraded(
  context: TenantContext,
  kind: GradingKind,
  {
    courseId,
    all,
    page: asked,
    chosenId,
    known,
  }: {
    courseId: string;
    all: boolean;
    page: number;
    chosenId: string | null;
    known: (row: { lessonId: string }) => boolean;
  },
): Promise<Listed> {
  const query = { courseId, pageSize: PAGE_SIZE };
  const one = { courseId, waiting: true, page: 1, pageSize: 1 };
  if (kind === 'quizzes') {
    const { rows, total, page } = await readPage(asked, async (page) => {
      const found = await listAttempts(context, { ...query, waiting: !all, page });
      return { rows: found.attempts, total: found.total };
    });
    const id = chosenId ?? rows[0]?.id;
    const chosen = id ? await getAttempt(context, id) : null;
    return {
      graded: { kind, rows, chosen: chosen && known(chosen) ? chosen : null },
      total,
      page,
      waiting: all ? (await listAttempts(context, one)).total : total,
    };
  }
  const { rows, total, page } = await readPage(asked, async (page) => {
    const found = await listSubmissions(context, { ...query, waiting: !all, page });
    return { rows: found.submissions, total: found.total };
  });
  const id = chosenId ?? rows[0]?.id;
  const chosen = id ? await getSubmission(context, id) : null;
  return {
    graded: {
      kind,
      rows,
      chosen: chosen && known(chosen) ? await submissionView(context, chosen) : null,
    },
    total,
    page,
    waiting: all ? (await listSubmissions(context, one)).total : total,
  };
}

/** Without a kind in the address: assignments first, unless only quizzes wait. */
async function firstKind(
  context: TenantContext,
  courseId: string,
  kinds: readonly GradingKind[],
): Promise<GradingKind> {
  if (kinds.length < 2) return kinds[0] ?? 'assignments';
  const waits = (rows: readonly { courseId: string }[]) =>
    rows.some((row) => row.courseId === courseId);
  if (waits(await waitingWork(context))) return 'assignments';
  return waits(await waitingCounts(context)) ? 'quizzes' : 'assignments';
}

/**
 * Mockup `Grading`, tab "Oceny" (ADR 0055, 0056): the work for assignments or the attempts at quizzes that wait for a
 * grade, or all of them, beside the chosen one. What is listed, its page and the choice live in the address.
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
  const tasks = lessons.flatMap(({ id, title, kind }) =>
    kind === 'quiz' || kind === 'assignment' ? [{ id, title, kind: KIND_OF[kind] }] : [],
  );
  const titles = Object.fromEntries(tasks.map(({ id, title }) => [id, title]));
  const kinds = (['assignments', 'quizzes'] as const).filter((kind) =>
    tasks.some((task) => task.kind === kind),
  );
  const { graded, total, page, waiting } = await withTenant(
    await getOrm(),
    tenantId,
    async (em) => {
      const context = { em, tenantId };
      const kind =
        kinds.find((each) => each === requested.kind) ??
        (await firstKind(context, course.id, kinds));
      return readGraded(context, kind, {
        courseId: course.id,
        all: requested.all,
        page: requested.page,
        chosenId: requested.attemptId,
        known: ({ lessonId }) => titles[lessonId] !== undefined,
      });
    },
  );
  const auth = getAuth();
  const userIds = [...graded.rows, ...(graded.chosen ? [graded.chosen] : [])].map(
    ({ userId }) => userId,
  );
  const people = userIds.length > 0 ? await auth.studentsOf(tenantId, { userIds }) : [];
  return (
    <CourseGrading
      course={course}
      titles={titles}
      names={Object.fromEntries(people.map(({ userId, name, email }) => [userId, name || email]))}
      kinds={kinds}
      graded={graded}
      total={total}
      waiting={waiting}
      all={requested.all}
      page={page}
      pages={pageCount(total, PAGE_SIZE)}
      canGrade={await auth.canManageOrganization(await headers())}
      now={new Date()}
      timeZone={platformTimeZone(await platformProfile(tenantId))}
    />
  );
}

import { raw, type InferEntity } from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { Enrolment, LessonProgress } from './entity';
import { percentOf } from './rules';

type ProgressRow = InferEntity<typeof LessonProgress>;

/**
 * A course is completed when every lesson of its current program (at least one) is completed, from the moment the
 * last of them was: lessons added later make it incomplete again, deleted ones stop counting, without the student
 * doing anything (ADR 0029).
 */
export interface ProgramCompletion {
  /** Lessons of the program the student completed. */
  count: number;
  completedAt: Date | null;
}

/** The ids of the lessons of the course's current program; none when the platform has no such course. */
export async function programLessonIds(
  context: TenantContext,
  courseId: string,
): Promise<string[]> {
  const course = await getCourse(context, courseId);
  return (course?.modules ?? []).flatMap((module) => module.lessons.map((lesson) => lesson.id));
}

/** When each lesson of `rows` was completed, by lesson id. */
export function completionDates(rows: readonly ProgressRow[]): Map<string, Date> {
  return new Map(
    rows.flatMap((row) => (row.completedAt ? [[row.lessonId, row.completedAt] as const] : [])),
  );
}

/** How far a student is in a program, from when they completed which lesson. */
export function programCompletion(
  lessonIds: readonly string[],
  completed: ReadonlyMap<string, Date> = new Map(),
): ProgramCompletion {
  const dates = lessonIds.flatMap((id) => {
    const date = completed.get(id);
    return date ? [date] : [];
  });
  const whole = lessonIds.length > 0 && dates.length === lessonIds.length;
  return {
    count: dates.length,
    completedAt: whole ? new Date(Math.max(...dates.map((date) => date.getTime()))) : null,
  };
}

/** The completed lessons of each of these enrolments, in one query. */
export async function completedLessons(
  { em }: TenantContext,
  enrolmentIds: readonly string[],
): Promise<Map<string, Map<string, Date>>> {
  if (enrolmentIds.length === 0) return new Map();
  const rows = await em.find(LessonProgress, {
    enrolment: { $in: [...enrolmentIds] },
    completedAt: { $ne: null },
  });
  return new Map(
    [...Map.groupBy(rows, (row) => row.enrolment.id)].map(([id, each]) => [
      id,
      completionDates(each),
    ]),
  );
}

/** How many of `lessonIds` each enrolment completed, counted by the database; enrolments with none are left out. */
export async function completedCounts(
  { em }: TenantContext,
  enrolmentIds: readonly string[],
  lessonIds: readonly string[],
): Promise<Map<string, number>> {
  if (enrolmentIds.length === 0 || lessonIds.length === 0) return new Map();
  const rows = await em
    .createQueryBuilder(LessonProgress, 'progress')
    .select(['progress.enrolment', raw('count(*)::int as completed')])
    .where({
      enrolment: { $in: [...enrolmentIds] },
      lessonId: { $in: [...lessonIds] },
      completedAt: { $ne: null },
    })
    .groupBy('progress.enrolment')
    .execute<{ enrolment: string; completed: number }[]>();
  return new Map(rows.map((row) => [row.enrolment, row.completed]));
}

/** What a student has learned in a course, also after their access ended. */
export interface Learned {
  /** Percent of the lessons of the current program completed, 0–100 rounded down. */
  percent: number;
  /** The lessons completed, those no longer in the program included. */
  lessonIds: ReadonlySet<string>;
}

/** How far the user is in the course's current program; nothing learned without an enrolment. */
export async function learnedIn(
  context: TenantContext,
  userId: string,
  courseId: string,
): Promise<Learned> {
  const enrolment = await context.em.findOne(Enrolment, { courseId, userId });
  if (!enrolment) return { percent: 0, lessonIds: new Set() };
  const program = await programLessonIds(context, courseId);
  const completed = (await completedLessons(context, [enrolment.id])).get(enrolment.id);
  return {
    percent: percentOf(programCompletion(program, completed).count, program.length),
    lessonIds: new Set(completed?.keys()),
  };
}

/** When the user completed the course's current program (the prerequisite of another course); null while they have not. */
export async function courseCompletedAt(
  context: TenantContext,
  userId: string,
  courseId: string,
): Promise<Date | null> {
  const enrolment = await context.em.findOne(Enrolment, { courseId, userId });
  if (!enrolment) return null;
  const lessonIds = await programLessonIds(context, courseId);
  const completed = await completedLessons(context, [enrolment.id]);
  return programCompletion(lessonIds, completed.get(enrolment.id)).completedAt;
}

/** Everybody who completed the course's current program and when, the first ones first, whether or not they still have access. */
export async function courseCompletions(
  context: TenantContext,
  courseId: string,
): Promise<{ userId: string; completedAt: Date }[]> {
  const lessonIds = await programLessonIds(context, courseId);
  const enrolments = await context.em.find(Enrolment, { courseId });
  const counts = await completedCounts(
    context,
    enrolments.map(({ id }) => id),
    lessonIds,
  );
  const done = enrolments.filter(({ id }) => counts.get(id) === lessonIds.length);
  const completed = await completedLessons(
    context,
    done.map(({ id }) => id),
  );
  return done
    .flatMap(({ id, userId }) => {
      const { completedAt } = programCompletion(lessonIds, completed.get(id));
      return completedAt ? [{ userId, completedAt }] : [];
    })
    .sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
}

import type { InferEntity } from '@mikro-orm/core';
import { getCourse, getLesson, type CourseDetail, type NamedLesson } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { Quiz } from './entity';
import { QuizError, isId } from './errors';
import { shownCount, type Question, type QuizSettings } from './rules';
import { SAVE_QUIZ_SCHEMA, type SaveQuizInput } from './schemas';

type QuizRow = InferEntity<typeof Quiz>;

/** A quiz as its creator edits it, with the right answers. */
export interface QuizDetail {
  courseId: string;
  lessonId: string;
  settings: QuizSettings;
  questions: Question[];
  revision: number;
}

export const settingsOf = (row: QuizRow): QuizSettings => ({
  pass: row.pass,
  minutes: row.minutes,
  attempts: row.attempts,
  draw: row.draw ?? null,
  shuffle: row.shuffle,
  notify: row.notify,
});

const detailOf = (row: QuizRow): QuizDetail => ({
  courseId: row.courseId,
  lessonId: row.lessonId,
  settings: settingsOf(row),
  questions: row.questions,
  revision: row.revision,
});

/** The quiz a lesson stands for; null while it has no questions. */
export async function getQuiz({ em }: TenantContext, lessonId: string): Promise<QuizDetail | null> {
  const row = isId(lessonId) ? await em.findOne(Quiz, { lessonId }) : null;
  return row && detailOf(row);
}

/** Saves the whole quiz and answers with its new revision. Attempts under way keep the questions they have. */
export async function saveQuiz(
  context: TenantContext,
  lessonId: string,
  input: SaveQuizInput,
): Promise<number> {
  const { revision, settings, questions } = SAVE_QUIZ_SCHEMA.parse(input);
  const lesson = await getLesson(context, lessonId);
  if (lesson?.kind !== 'quiz') throw new QuizError('not-found');
  const { em, tenantId } = context;
  // Two first saves at once would both create the quiz.
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `quiz:${tenantId}:${lessonId}`,
  ]);
  const row = await em.findOne(Quiz, { lessonId }, { refresh: true });
  if ((row?.revision ?? 0) !== revision) throw new QuizError('conflict');
  const next = revision + 1;
  if (row) em.assign(row, { ...settings, questions, revision: next });
  else {
    em.create(Quiz, {
      tenantId,
      courseId: lesson.courseId,
      lessonId,
      ...settings,
      questions,
      revision: next,
    });
  }
  await em.flush();
  return next;
}

/** How many questions each of these quizzes asks, by lesson; those without questions are left out. */
export async function questionCounts(
  { em }: TenantContext,
  lessonIds: readonly string[],
): Promise<Map<string, number>> {
  if (lessonIds.length === 0) return new Map();
  const rows = await em.find(Quiz, { lessonId: { $in: [...lessonIds] } });
  return new Map(
    rows.map((row) => [row.lessonId, shownCount(row.questions.length, row.draw ?? null)]),
  );
}

const quizLessons = (course: CourseDetail) =>
  course.modules.flatMap(({ lessons }) => lessons).filter(({ kind }) => kind === 'quiz');

/** The quizzes of the course without questions, in program order: it is not published with one (D8). */
export async function emptyQuizzes(
  context: TenantContext,
  courseId: string,
): Promise<NamedLesson[]> {
  const course = await getCourse(context, courseId);
  const lessons = course ? quizLessons(course) : [];
  const counts = await questionCounts(
    context,
    lessons.map(({ id }) => id),
  );
  return lessons.filter(({ id }) => !counts.has(id)).map(({ id, title }) => ({ id, title }));
}

/**
 * Gives a new copy of a course (courses' `createCourse`) the questions of its source, without anybody's results. The
 * copy has the same program, so its quizzes match the source's one by one.
 */
export async function copyQuizzes(
  context: TenantContext,
  { sourceId, copyId }: { sourceId: string; copyId: string },
): Promise<void> {
  const [source, copy] = [await getCourse(context, sourceId), await getCourse(context, copyId)];
  if (!source || !copy) throw new QuizError('not-found');
  const copies = quizLessons(copy);
  const { em, tenantId } = context;
  for (const [index, { id }] of quizLessons(source).entries()) {
    const row = await em.findOne(Quiz, { lessonId: id });
    const target = copies[index];
    if (!row || !target) continue;
    em.create(Quiz, {
      tenantId,
      courseId: copy.id,
      lessonId: target.id,
      ...settingsOf(row),
      questions: row.questions,
      revision: 1,
    });
  }
  await em.flush();
}

/** Every quiz of the platform, for the export of data (ADR 0015). */
export async function exportQuizzes({ em }: TenantContext): Promise<QuizDetail[]> {
  return (await em.find(Quiz, {}, { orderBy: { courseId: 'asc', id: 'asc' } })).map(detailOf);
}

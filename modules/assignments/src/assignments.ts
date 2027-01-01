import type { InferEntity } from '@mikro-orm/core';
import { getCourse, getLesson, type CourseDetail, type NamedLesson } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { Assignment } from './entity';
import { AssignmentError, isId } from './errors';
import type { AssignmentSettings } from './rules';
import { SAVE_ASSIGNMENT_SCHEMA, type SaveAssignmentInput } from './schemas';

export type AssignmentRow = InferEntity<typeof Assignment>;

/** An assignment as its creator edits it. */
export interface AssignmentDetail {
  courseId: string;
  lessonId: string;
  settings: AssignmentSettings;
  revision: number;
}

export const settingsOf = (row: AssignmentRow): AssignmentSettings => ({
  instructions: row.instructions,
  forms: row.forms,
  formats: row.formats,
  megabytes: row.megabytes,
  points: row.points,
  pass: row.pass,
  dueDays: row.dueDays ?? null,
  attempts: row.attempts,
  notify: row.notify,
});

const detailOf = (row: AssignmentRow): AssignmentDetail => ({
  courseId: row.courseId,
  lessonId: row.lessonId,
  settings: settingsOf(row),
  revision: row.revision,
});

/** The assignment a lesson stands for; null while it has no instructions. */
export async function getAssignment(
  { em }: TenantContext,
  lessonId: string,
): Promise<AssignmentDetail | null> {
  const row = isId(lessonId) ? await em.findOne(Assignment, { lessonId }) : null;
  return row && detailOf(row);
}

/** Saves the whole assignment and answers with its new revision. Work already sent keeps its points and threshold. */
export async function saveAssignment(
  context: TenantContext,
  lessonId: string,
  input: SaveAssignmentInput,
): Promise<number> {
  const { revision, ...settings } = SAVE_ASSIGNMENT_SCHEMA.parse(input);
  const lesson = await getLesson(context, lessonId);
  if (lesson?.kind !== 'assignment') throw new AssignmentError('not-found');
  const { em, tenantId } = context;
  // Two first saves at once would both create the assignment.
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `assignment:${tenantId}:${lessonId}`,
  ]);
  const row = await em.findOne(Assignment, { lessonId }, { refresh: true });
  if ((row?.revision ?? 0) !== revision) throw new AssignmentError('conflict');
  const next = revision + 1;
  if (row) em.assign(row, { ...settings, revision: next });
  else {
    const { courseId } = lesson;
    em.create(Assignment, { tenantId, courseId, lessonId, ...settings, revision: next });
  }
  await em.flush();
  return next;
}

/** The assignments in the course's program now, in its order: those that left it are not listed. */
export const assignmentLessons = (course: CourseDetail | null) =>
  (course?.modules ?? [])
    .flatMap(({ lessons }) => lessons)
    .filter(({ kind }) => kind === 'assignment');

/** The assignments of the course without instructions: it is not published with one (D10). */
export async function emptyAssignments(
  context: TenantContext,
  courseId: string,
): Promise<NamedLesson[]> {
  const lessons = assignmentLessons(await getCourse(context, courseId));
  if (lessons.length === 0) return [];
  const rows = await context.em.find(
    Assignment,
    { lessonId: { $in: lessons.map(({ id }) => id) } },
    { fields: ['lessonId'] },
  );
  const written = new Set(rows.map(({ lessonId }) => lessonId));
  return lessons.filter(({ id }) => !written.has(id)).map(({ id, title }) => ({ id, title }));
}

/**
 * Gives a new copy of a course (courses' `createCourse`) the assignments of its source, without anybody's work. The
 * copy has the same program, so its assignments match the source's one by one.
 */
export async function copyAssignments(
  context: TenantContext,
  { sourceId, copyId }: { sourceId: string; copyId: string },
): Promise<void> {
  const [source, copy] = [await getCourse(context, sourceId), await getCourse(context, copyId)];
  if (!source || !copy) throw new AssignmentError('not-found');
  const copies = assignmentLessons(copy);
  const { em, tenantId } = context;
  for (const [index, { id }] of assignmentLessons(source).entries()) {
    const row = await em.findOne(Assignment, { lessonId: id });
    const target = copies[index];
    if (!row || !target) continue;
    em.create(Assignment, {
      tenantId,
      courseId: copy.id,
      lessonId: target.id,
      ...settingsOf(row),
      revision: 1,
    });
  }
  await em.flush();
}

/** Every assignment of the platform, for the export of data (ADR 0015). */
export async function exportAssignments({ em }: TenantContext): Promise<AssignmentDetail[]> {
  return (await em.find(Assignment, {}, { orderBy: { courseId: 'asc', id: 'asc' } })).map(detailOf);
}

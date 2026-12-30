import type { InferEntity } from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { LessonComment } from './entity';
import { CommentError } from './errors';
import { COMMENTS_PAGE_SIZE_MAX, COMMENTS_PER_MINUTE, COMMENT_BODY_SCHEMA } from './rules';

type CommentRow = InferEntity<typeof LessonComment>;

/** A comment as the lesson shows it; the author's name comes from the accounts. */
export interface CommentSummary {
  id: string;
  userId: string;
  body: string;
  createdAt: Date;
}

export interface ExportedComment extends CommentSummary {
  courseId: string;
  lessonId: string;
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID names no row. */
const isId = (value: string): boolean => UUID.safeParse(value).success;

const NEW_COMMENT_SCHEMA = z.object({
  courseId: z.string(),
  lessonId: z.string(),
  userId: z.uuid(),
  body: z.string(),
  now: z.date().optional(),
});
export type NewCommentInput = z.input<typeof NEW_COMMENT_SCHEMA>;

const LIST_SCHEMA = z.object({
  limit: z.number().int().min(1).max(COMMENTS_PAGE_SIZE_MAX),
  /** The last comment shown (its `createdAt` and `id`): the page continues with the older ones. */
  before: z.object({ createdAt: z.date(), id: z.uuid() }).optional(),
});
export type ListCommentsOptions = z.input<typeof LIST_SCHEMA>;

const DELETE_SCHEMA = z.object({
  commentId: z.string(),
  userId: z.uuid(),
  moderator: z.boolean(),
});
export type DeleteCommentInput = z.input<typeof DELETE_SCHEMA>;

const summaryOf = (row: CommentRow): CommentSummary => ({
  id: row.id,
  userId: row.userId,
  body: row.body,
  createdAt: row.createdAt,
});

const MINUTE_MS = 60_000;

/**
 * Refuses a comment beyond {@link COMMENTS_PER_MINUTE} of one person on the platform within the minute before `now`.
 * One person's comments are added one after another until their transactions end, so two at once cannot both take
 * the last place.
 */
async function assertCommentAllowed(
  { em, tenantId }: TenantContext,
  userId: string,
  now: Date,
): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `comments-user:${tenantId}:${userId}`,
  ]);
  const recent = await em.count(LessonComment, {
    userId,
    createdAt: { $gt: new Date(now.getTime() - MINUTE_MS) },
  });
  if (recent >= COMMENTS_PER_MINUTE) throw new CommentError('too-many');
}

/**
 * Adds a student's comment under a lesson of the course. A lesson that is not the course's is `not-found`, a text out
 * of the rules `invalid`, more than {@link COMMENTS_PER_MINUTE} a minute per person `too-many`. The caller checks
 * first that the user may open the lesson (enrolments' `lessonAvailability`, or the course's creators) and takes
 * `userId` from the session: this module knows nothing of access.
 */
export async function addComment(context: TenantContext, input: NewCommentInput): Promise<string> {
  const { courseId, lessonId, userId, body, now = new Date() } = NEW_COMMENT_SCHEMA.parse(input);
  const text = COMMENT_BODY_SCHEMA.safeParse(body);
  if (!text.success) throw new CommentError('invalid');
  const course = await getCourse(context, courseId);
  const inCourse = course?.modules.some((module) =>
    module.lessons.some((lesson) => lesson.id === lessonId),
  );
  if (!course || !inCourse) throw new CommentError('not-found');
  await assertCommentAllowed(context, userId, now);
  const comment = context.em.create(LessonComment, {
    tenantId: context.tenantId,
    courseId: course.id,
    lessonId,
    userId,
    body: text.data,
    createdAt: now,
  });
  await context.em.flush();
  return comment.id;
}

/**
 * A page of a lesson's comments, newest first (by time, then id, so comments of the same moment keep one order);
 * `before` continues below the last one shown.
 */
export async function listComments(
  { em }: TenantContext,
  lessonId: string,
  options: ListCommentsOptions,
): Promise<{ items: CommentSummary[]; total: number }> {
  const { limit, before } = LIST_SCHEMA.parse(options);
  if (!isId(lessonId)) return { items: [], total: 0 };
  const older = before
    ? {
        $or: [
          { createdAt: { $lt: before.createdAt } },
          { createdAt: before.createdAt, id: { $lt: before.id } },
        ],
      }
    : {};
  const rows = await em.find(
    LessonComment,
    { lessonId, ...older },
    { orderBy: { createdAt: 'desc', id: 'desc' }, limit },
  );
  return { items: rows.map(summaryOf), total: await em.count(LessonComment, { lessonId }) };
}

/**
 * Deletes a comment: its author may delete it, and so may a moderator; anyone else is `forbidden`. The caller takes
 * `userId` from the session and decides `moderator` from the session's role on the platform (owner or admin), never
 * from the request.
 */
export async function deleteComment(
  { em }: TenantContext,
  input: DeleteCommentInput,
): Promise<void> {
  const { commentId, userId, moderator } = DELETE_SCHEMA.parse(input);
  const comment = isId(commentId) ? await em.findOne(LessonComment, { id: commentId }) : null;
  if (!comment) throw new CommentError('not-found');
  if (!moderator && comment.userId !== userId) throw new CommentError('forbidden');
  em.remove(comment);
  await em.flush();
}

/** Every comment of the platform (or of one person), oldest first, for the data exports (ADR 0015, 0041). */
export async function exportComments(
  { em }: TenantContext,
  { userId }: { userId?: string } = {},
): Promise<ExportedComment[]> {
  const rows = await em.find(LessonComment, userId === undefined ? {} : { userId }, {
    orderBy: { createdAt: 'asc', id: 'asc' },
  });
  return rows.map((row) => ({ ...summaryOf(row), courseId: row.courseId, lessonId: row.lessonId }));
}

/** Deletes every comment of a student who deletes their account (ADR 0041). */
export async function deleteStudentComments({ em }: TenantContext, userId: string): Promise<void> {
  await em.nativeDelete(LessonComment, { userId: UUID.parse(userId) });
}

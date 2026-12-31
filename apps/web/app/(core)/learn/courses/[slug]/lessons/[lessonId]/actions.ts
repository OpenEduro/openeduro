'use server';

import { CommentError, addComment, deleteComment, listComments } from '@openeduro/comments';
import { COMMENT_MAX } from '@openeduro/comments/rules';
import { withTenant } from '@openeduro/db';
import { EnrolmentError, completeLesson, uncompleteLesson } from '@openeduro/enrolments';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import {
  COMMENTS_PAGE_SIZE,
  commentViews,
  currentLearner,
  mayOpenLesson,
  type CommentView,
  type Learner,
} from '../../../../../../../lib/learning';
import { commentError, type CommentErrorKey } from '../../../../../../../lib/learning-view';
import {
  reportWatch,
  type WatchReportInput,
  type WatchView,
} from '../../../../../../../lib/watch-report';

// The lesson's actions in the student area (PLAN 2.3b, ADR 0029). Each one asks who calls it first and checks the
// lesson may be opened by them; the user, the platform, its time zone, the video's length and the right to moderate
// come from the session and the modules, never from the request.

/** Ids from the page: anything longer names nothing. */
const id = z.string().min(1).max(64);
const LESSON = { courseId: id, lessonId: id };

/** Runs `work` in the learner's platform. */
async function inPlatform<T>(
  learner: Learner,
  work: (context: TenantContext) => Promise<T>,
): Promise<T> {
  const tenantId = learner.area.platform.id;
  return withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
}

/** The player's report while the lesson is open (`reportWatch`; the beacon's route takes the last one). */
export async function reportWatchAction(input: WatchReportInput): Promise<WatchView | null> {
  return reportWatch(input);
}

const COMPLETION_SCHEMA = z.object({ ...LESSON, completed: z.boolean() });

export type CompletionResult = { ok: true } | { ok: false };

/** "Oznacz jako ukończoną" and back, for lessons completed with the button. */
export async function setLessonCompletedAction(
  input: z.input<typeof COMPLETION_SCHEMA>,
): Promise<CompletionResult> {
  const parsed = COMPLETION_SCHEMA.safeParse(input);
  if (!parsed.success) return { ok: false };
  const { courseId, lessonId, completed } = parsed.data;
  const learner = await currentLearner();
  if (!learner || learner.preview) return { ok: false };
  const step = {
    userId: learner.user.id,
    courseId,
    lessonId,
    timeZone: learner.area.timeZone,
  };
  const events = await getBus();
  try {
    await inPlatform(learner, (context) =>
      completed ? completeLesson(context, events, step) : uncompleteLesson(context, step),
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof EnrolmentError) return { ok: false };
    throw error;
  }
}

const NEW_COMMENT_SCHEMA = z.object({ ...LESSON, body: z.string().max(COMMENT_MAX * 4) });

export type PostCommentResult =
  | { ok: true; comment: CommentView }
  | { ok: false; error: CommentErrorKey | 'tooMany'; count: number }
  | { ok: false; notice: 'unavailable' };

/** "Opublikuj": a comment of someone who may open the lesson (a manager writes as the course's author). */
export async function postCommentAction(
  input: z.input<typeof NEW_COMMENT_SCHEMA>,
): Promise<PostCommentResult> {
  const learner = await currentLearner();
  const parsed = NEW_COMMENT_SCHEMA.safeParse(input);
  if (!learner || !parsed.success) return { ok: false, notice: 'unavailable' };
  const { courseId, lessonId, body } = parsed.data;
  const problem = commentError(body);
  if (problem) return { ok: false, error: problem.key, count: problem.count };
  const now = new Date();
  try {
    const commentId = await inPlatform(learner, async (context) => {
      if (!(await mayOpenLesson(context, learner, courseId, lessonId))) return null;
      return addComment(context, { courseId, lessonId, userId: learner.user.id, body, now });
    });
    if (!commentId) return { ok: false, notice: 'unavailable' };
    const [comment] = await commentViews(learner, [
      { id: commentId, userId: learner.user.id, body: body.trim(), createdAt: now },
    ]);
    return comment ? { ok: true, comment } : { ok: false, notice: 'unavailable' };
  } catch (error) {
    if (error instanceof CommentError && error.code === 'too-many') {
      return { ok: false, error: 'tooMany', count: 0 };
    }
    if (error instanceof CommentError) return { ok: false, notice: 'unavailable' };
    throw error;
  }
}

const DELETE_SCHEMA = z.object({ commentId: id });

/**
 * "Usuń": the author deletes their comment, also once their access ended; the platform's owners and admins delete
 * anyone's. The comments module checks who may.
 */
export async function deleteCommentAction(
  input: z.input<typeof DELETE_SCHEMA>,
): Promise<{ ok: boolean }> {
  const parsed = DELETE_SCHEMA.safeParse(input);
  const learner = await currentLearner();
  if (!learner || !parsed.success) return { ok: false };
  try {
    await inPlatform(learner, (context) =>
      deleteComment(context, {
        commentId: parsed.data.commentId,
        userId: learner.user.id,
        moderator: learner.preview,
      }),
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof CommentError) return { ok: false };
    throw error;
  }
}

const OLDER_SCHEMA = z.object({
  ...LESSON,
  before: z.object({ createdAt: z.date(), id: z.uuid() }),
});

/** "Pokaż starsze": the next page of the lesson's comments, after the last one shown. */
export async function olderCommentsAction(
  input: z.input<typeof OLDER_SCHEMA>,
): Promise<{ items: CommentView[]; total: number } | null> {
  const parsed = OLDER_SCHEMA.safeParse(input);
  const learner = await currentLearner();
  if (!learner || !parsed.success) return null;
  const { courseId, lessonId, before } = parsed.data;
  const page = await inPlatform(learner, async (context) => {
    if (!(await mayOpenLesson(context, learner, courseId, lessonId))) return null;
    return listComments(context, lessonId, { limit: COMMENTS_PAGE_SIZE, before });
  });
  if (!page) return null;
  return { items: await commentViews(learner, page.items), total: page.total };
}

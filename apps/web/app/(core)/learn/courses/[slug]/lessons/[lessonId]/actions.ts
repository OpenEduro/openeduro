'use server';

import { CommentError, addComment, deleteComment, listComments } from '@openeduro/comments';
import { COMMENT_MAX } from '@openeduro/comments/rules';
import { getLesson } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  EnrolmentError,
  completeLesson,
  recordWatch,
  uncompleteLesson,
} from '@openeduro/enrolments';
import type { TenantContext } from '@openeduro/platform';
import { getVideo, recordStoragePlayback } from '@openeduro/video';
import { z } from 'zod';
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

const WATCH_SCHEMA = z.object({
  ...LESSON,
  positionSeconds: z.number().finite().min(0),
  deltaSeconds: z.number().finite().min(0),
});

export interface WatchView {
  watchedPercent: number;
  completed: boolean;
}

/**
 * The player's report: the seconds played since the last one and where it is. The enrolments module counts them
 * within real time; the seconds it counted are the storage's watch time (Bunny counts its own). A preview records
 * nothing; null when nothing was recorded.
 */
export async function reportWatchAction(
  input: z.input<typeof WATCH_SCHEMA>,
): Promise<WatchView | null> {
  const parsed = WATCH_SCHEMA.safeParse(input);
  if (!parsed.success) return null;
  const { courseId, lessonId, positionSeconds, deltaSeconds } = parsed.data;
  const learner = await currentLearner();
  if (!learner || learner.preview) return null;
  try {
    return await inPlatform(learner, async (context) => {
      const lesson = await getLesson(context, lessonId);
      if (!lesson || lesson.courseId !== courseId || !lesson.videoId) return null;
      const video = await getVideo(context, lesson.videoId);
      if (!video?.durationSeconds) return null;
      const result = await recordWatch(context, {
        userId: learner.user.id,
        courseId,
        lessonId,
        timeZone: learner.area.timeZone,
        positionSeconds,
        deltaSeconds,
        durationSeconds: video.durationSeconds,
      });
      if (video.provider === 'storage' && result.countedSeconds > 0) {
        await recordStoragePlayback(context, { videoId: video.id, seconds: result.countedSeconds });
      }
      return { watchedPercent: result.watchedPercent, completed: result.completed };
    });
  } catch (error) {
    if (error instanceof EnrolmentError) return null;
    throw error;
  }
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
  try {
    await inPlatform(learner, (context) =>
      completed ? completeLesson(context, step) : uncompleteLesson(context, step),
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
  | { ok: false; error: CommentErrorKey; count: number }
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
    if (error instanceof CommentError) return { ok: false, notice: 'unavailable' };
    throw error;
  }
}

const DELETE_SCHEMA = z.object({ ...LESSON, commentId: id });

/** "Usuń": the author deletes their comment; the platform's owners and admins delete anyone's. */
export async function deleteCommentAction(
  input: z.input<typeof DELETE_SCHEMA>,
): Promise<{ ok: boolean }> {
  const parsed = DELETE_SCHEMA.safeParse(input);
  const learner = await currentLearner();
  if (!learner || !parsed.success) return { ok: false };
  const { courseId, lessonId, commentId } = parsed.data;
  try {
    return await inPlatform(learner, async (context) => {
      if (!(await mayOpenLesson(context, learner, courseId, lessonId))) return { ok: false };
      await deleteComment(context, {
        commentId,
        userId: learner.user.id,
        moderator: learner.preview,
      });
      return { ok: true };
    });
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

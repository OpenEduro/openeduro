import { LockMode } from '@mikro-orm/core';
import { FileError, discardFile, requireReadyFile } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { VideoError, discardVideo, requireVideo } from '@openeduro/video';
import type { LessonRow } from './courses';
import { Course, CourseLesson, CourseLessonFile, CourseLessonImage } from './entity';
import { CourseError, assertId } from './errors';
import { LESSON_FILES_MAX } from './rules';

/** A lesson's video, audio and files to download, by their modules' ids (ADR 0025). */
export interface LessonMedia {
  videoId: string | null;
  audioFileId: string | null;
  fileIds: string[];
}

/** Media of lessons about to be deleted or replaced, to discard once no lesson uses them. */
interface Released {
  videoIds: readonly string[];
  fileIds: readonly string[];
}

/**
 * Media changes of one platform run one after another until their transactions end. A copy of a course shares its
 * media across courses, so counting a video's lessons before discarding it, and attaching it to a lesson, must never
 * interleave: either could otherwise discard a video a lesson still uses, or keep one nothing uses. Take it before
 * any lesson row (deleting lessons and modules too), so that no two transactions wait for each other.
 */
export async function lockMedia({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `courses-media:${tenantId}`,
  ]);
}

/**
 * The lesson, locked for this transaction and read again from the database. Media changes take `lockMedia` first and
 * the lesson's row after it, as deleting a lesson or module does, so a lesson deleted meanwhile is not found.
 */
async function requireLessonRow({ em }: TenantContext, id: string): Promise<LessonRow> {
  assertId(id);
  const lesson = await em.findOne(
    CourseLesson,
    { id },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (!lesson) throw new CourseError('not-found');
  return lesson;
}

const filesOf = ({ em }: TenantContext, lessonIds: readonly string[]) =>
  lessonIds.length === 0
    ? Promise.resolve([])
    : em.find(
        CourseLessonFile,
        { lesson: { $in: [...lessonIds] } },
        { orderBy: { position: 'asc', id: 'asc' } },
      );

/** Another module's refusal (no such ready video or file here) becomes the lesson's `invalid-media`. */
async function asLessonMedia<T>(check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (error) {
    if (error instanceof FileError || error instanceof VideoError) {
      throw new CourseError('invalid-media');
    }
    throw error;
  }
}

export async function lessonMedia(context: TenantContext, lesson: LessonRow): Promise<LessonMedia> {
  return {
    videoId: lesson.videoId ?? null,
    audioFileId: lesson.audioFileId ?? null,
    fileIds: (await filesOf(context, [lesson.id])).map((file) => file.fileId),
  };
}

/** The images of the lessons' content (ADR 0031). */
export const imagesOf = ({ em }: TenantContext, lessonIds: readonly string[]) =>
  lessonIds.length === 0
    ? Promise.resolve([])
    : em.find(CourseLessonImage, { lesson: { $in: [...lessonIds] } }, { orderBy: { id: 'asc' } });

/** The media of `lessons`, collected before they are deleted (their files' and images' rows go with them). */
export async function mediaOf(
  context: TenantContext,
  lessons: readonly LessonRow[],
): Promise<Released> {
  const ids = lessons.map((lesson) => lesson.id);
  const files = await filesOf(context, ids);
  const images = await imagesOf(context, ids);
  return {
    videoIds: lessons.flatMap((lesson) => (lesson.videoId ? [lesson.videoId] : [])),
    fileIds: [
      ...lessons.flatMap((lesson) => (lesson.audioFileId ? [lesson.audioFileId] : [])),
      ...files.map((file) => file.fileId),
      ...images.map((image) => image.fileId),
    ],
  };
}

/**
 * Discards the media no lesson uses any more. A copy of a course shares its media, so the last lesson that uses a
 * video, file or image takes it with it. Call it after the lessons' changes are flushed.
 */
export async function releaseMedia(
  context: TenantContext,
  events: EventBus,
  { videoIds, fileIds }: Released,
): Promise<void> {
  if (videoIds.length === 0 && fileIds.length === 0) return;
  await lockMedia(context);
  const { em } = context;
  for (const videoId of new Set(videoIds)) {
    if ((await em.count(CourseLesson, { videoId })) > 0) continue;
    await discardVideo(context, events, videoId).catch((error: unknown) => {
      // Already discarded or never there: nothing left to release.
      if (!(error instanceof VideoError && error.code === 'not-found')) throw error;
    });
  }
  for (const fileId of new Set(fileIds)) {
    const used =
      (await em.count(CourseLesson, { audioFileId: fileId })) +
      (await em.count(CourseLessonFile, { fileId })) +
      (await em.count(CourseLessonImage, { fileId })) +
      (await em.count(Course, { coverFileId: fileId }));
    if (used > 0) continue;
    await discardFile(context, events, fileId).catch((error: unknown) => {
      if (!(error instanceof FileError && error.code === 'not-found')) throw error;
    });
  }
}

/**
 * Sets the lesson's video (any of the platform's videos, also one still uploading), or removes it with null. The
 * replaced video is discarded when no other lesson uses it.
 */
export async function setLessonVideo(
  context: TenantContext,
  events: EventBus,
  lessonId: string,
  videoId: string | null,
): Promise<void> {
  await lockMedia(context);
  const lesson = await requireLessonRow(context, lessonId);
  if (videoId) await asLessonMedia(() => requireVideo(context, videoId));
  const previous = lesson.videoId ?? null;
  if (previous === videoId) return;
  lesson.videoId = videoId;
  await context.em.flush();
  if (previous) await releaseMedia(context, events, { videoIds: [previous], fileIds: [] });
}

/** Sets the lesson's audio (an uploaded MP3), or removes it with null; the replaced one is released. */
export async function setLessonAudio(
  context: TenantContext,
  events: EventBus,
  lessonId: string,
  fileId: string | null,
): Promise<void> {
  await lockMedia(context);
  const lesson = await requireLessonRow(context, lessonId);
  if (fileId) await asLessonMedia(() => requireReadyFile(context, fileId, 'audio'));
  const previous = lesson.audioFileId ?? null;
  if (previous === fileId) return;
  lesson.audioFileId = fileId;
  await context.em.flush();
  if (previous) await releaseMedia(context, events, { videoIds: [], fileIds: [previous] });
}

/** Adds an uploaded file to download at the end of the lesson's files; adding it twice changes nothing. */
export async function addLessonFile(
  context: TenantContext,
  lessonId: string,
  fileId: string,
): Promise<void> {
  await lockMedia(context);
  const lesson = await requireLessonRow(context, lessonId);
  await asLessonMedia(() => requireReadyFile(context, fileId, 'attachment'));
  const files = await filesOf(context, [lesson.id]);
  if (files.some((file) => file.fileId === fileId)) return;
  if (files.length >= LESSON_FILES_MAX) throw new CourseError('too-many-files');
  context.em.create(CourseLessonFile, {
    tenantId: context.tenantId,
    lesson,
    fileId,
    position: (files.at(-1)?.position ?? -1) + 1,
  });
  await context.em.flush();
}

/** Removes a file to download from the lesson; it is discarded when no other lesson uses it. */
export async function removeLessonFile(
  context: TenantContext,
  events: EventBus,
  lessonId: string,
  fileId: string,
): Promise<void> {
  await lockMedia(context);
  const lesson = await requireLessonRow(context, lessonId);
  const files = await filesOf(context, [lesson.id]);
  const removed = files.find((file) => file.fileId === fileId);
  if (!removed) return;
  context.em.remove(removed);
  files
    .filter((file) => file !== removed)
    .forEach((file, index) => {
      file.position = index;
    });
  await context.em.flush();
  await releaseMedia(context, events, { videoIds: [], fileIds: [fileId] });
}

'use server';

import {
  CourseError,
  LESSON_FILES_MAX,
  addLessonFile,
  getLesson,
  removeLessonFile,
  setLessonAudio,
  setLessonVideo,
  type LessonDetail,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  abortUpload,
  completeUpload,
  listUploadParts,
  signUploadPart,
  startUpload,
  type StoredPart,
  type UploadTarget,
} from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import {
  completeVideoUpload,
  getVideo,
  refreshVideo,
  resumeVideoUpload,
  startVideoUpload,
  type VideoStatus,
  type VideoUpload,
} from '@openeduro/video';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../../lib/db';
import { getStorage, getVideoDeps, usage } from '../../../../../../../../lib/media';
import { mediaNotice, type MediaResult } from '../../../../../../../../lib/media-forms';
import { managedPlatform } from '../../../../../../../../lib/platform';

// Server actions of the lesson editor's video, audio and files to download (PLAN 2.2, mockup LessonEditor). They check
// who asks and the shape of what the client sent, call the courses, files and video modules in the tenant's
// transaction and answer in a form the editor can show. The browser sends the bytes itself, with signed requests.

const ID = z.string().max(100);
const PICKED = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });
const PART = z.object({ partNumber: z.number().int(), size: z.number().int() });
const COMPLETED_VIDEO = z.object({
  parts: z
    .array(z.object({ partNumber: z.number().int(), etag: z.string().max(200) }))
    .max(10_000)
    .optional(),
  durationSeconds: z.number().nonnegative().optional(),
});
/** Files uploaded in one request; videos have their own actions. */
const LESSON_FILE_PURPOSE = z.enum(['audio', 'attachment']);

const UNEXPECTED: MediaResult<never> = { ok: false, notice: 'unexpected' };

const ok = <T>(value: T): MediaResult<T> => ({ ok: true, value });

/**
 * Runs `work` for the platform in one tenant transaction. A refusal of a module becomes its notice; anything
 * unexpected is logged by its kind only (CLAUDE.md invariant 11). `work` answers a refusal it must commit (e.g. a
 * refused upload, which the files module deletes) instead of throwing it.
 */
async function inTenant<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<MediaResult<T>>,
): Promise<MediaResult<T>> {
  try {
    return await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const notice = mediaNotice(error);
    if (notice === 'unexpected') {
      console.error(
        'A lesson media action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, notice };
  }
}

/**
 * Like `inTenant`, for the platform's lesson. With `refresh`, its editor shows the change once the transaction
 * committed (a function decides afterwards).
 */
async function inLesson<T>(
  lessonId: unknown,
  work: (context: TenantContext, lesson: LessonDetail) => Promise<MediaResult<T>>,
  { refresh }: { refresh: boolean | (() => boolean) },
): Promise<MediaResult<T>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(lessonId);
  if (!tenantId || !id.success) return UNEXPECTED;
  const editor: { path?: string } = {};
  const result = await inTenant(tenantId, async (context) => {
    const lesson = await getLesson(context, id.data);
    if (!lesson) throw new CourseError('not-found');
    editor.path = `/admin/courses/${lesson.courseId}/lessons/${lesson.id}`;
    return work(context, lesson);
  });
  if (editor.path && (typeof refresh === 'function' ? refresh() : refresh)) {
    revalidatePath(editor.path);
  }
  return result;
}

/** The lesson's own video: another id is not found, so a lesson cannot reach another lesson's upload. */
function requireLessonVideo(lesson: LessonDetail, videoId: unknown): string {
  const id = ID.safeParse(videoId);
  if (!id.success || lesson.media.videoId !== id.data) throw new CourseError('not-found');
  return id.data;
}

/**
 * Dropping a video file (mockup LessonEditor, "Wideo"): the video starts at the platform's provider and replaces the
 * lesson's video in the same transaction, so the replaced one is discarded only if the new one exists.
 */
export async function startLessonVideoAction(
  lessonId: unknown,
  picked: unknown,
): Promise<MediaResult<{ videoId: string; upload: VideoUpload }>> {
  const input = PICKED.safeParse(picked);
  if (!input.success) return UNEXPECTED;
  const events = await getBus();
  return inLesson(
    lessonId,
    async (context, lesson) => {
      const started = await startVideoUpload(context, getVideoDeps(), usage, input.data);
      await setLessonVideo(context, events, lesson.id, started.videoId);
      return ok(started);
    },
    { refresh: true },
  );
}

/** The same file picked again for the lesson's unfinished video: a new ticket, so the upload resumes. */
export async function resumeLessonVideoAction(
  lessonId: unknown,
  videoId: unknown,
): Promise<MediaResult<VideoUpload>> {
  return inLesson(
    lessonId,
    async (context, lesson) =>
      ok(await resumeVideoUpload(context, getVideoDeps(), requireLessonVideo(lesson, videoId))),
    { refresh: false },
  );
}

/** The browser sent the whole video: a stored one is ready at once, a Bunny one starts processing. */
export async function completeLessonVideoAction(
  lessonId: unknown,
  videoId: unknown,
  completed: unknown,
): Promise<MediaResult> {
  const input = COMPLETED_VIDEO.safeParse(completed);
  if (!input.success) return UNEXPECTED;
  return inLesson(
    lessonId,
    async (context, lesson) => {
      const id = requireLessonVideo(lesson, videoId);
      await completeVideoUpload(context, getVideoDeps(), id, input.data);
      return ok(null);
    },
    { refresh: true },
  );
}

/**
 * "Anuluj wysyłanie": the video being sent leaves the lesson and is discarded, with what its provider received of it.
 * The video it replaced was already discarded when the upload started.
 */
export async function cancelLessonVideoAction(
  lessonId: unknown,
  videoId: unknown,
): Promise<MediaResult> {
  const events = await getBus();
  return inLesson(
    lessonId,
    async (context, lesson) => {
      requireLessonVideo(lesson, videoId);
      await setLessonVideo(context, events, lesson.id, null);
      return ok(null);
    },
    { refresh: true },
  );
}

/**
 * Asked every few seconds while the lesson's video is processing: its state, from Bunny when needed. The editor is
 * refreshed only when the state changed, so its players keep their place.
 */
export async function refreshLessonVideoAction(
  lessonId: unknown,
  videoId: unknown,
): Promise<MediaResult<VideoStatus>> {
  const state = { changed: false };
  return inLesson(
    lessonId,
    async (context, lesson) => {
      const id = requireLessonVideo(lesson, videoId);
      const before = (await getVideo(context, id))?.status;
      const after = (await refreshVideo(context, getVideoDeps(), id)).status;
      state.changed = before !== after;
      return ok(after);
    },
    { refresh: () => state.changed },
  );
}

/** Signs one part of a video sent to the platform's storage, for its fixed size. */
export async function signUploadPartAction(
  fileId: unknown,
  part: unknown,
): Promise<MediaResult<UploadTarget>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(fileId);
  const input = PART.safeParse(part);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  return inTenant(tenantId, async (context) =>
    ok(await signUploadPart(context, getStorage(), id.data, input.data)),
  );
}

/** The parts storage already has of an unfinished upload, so picking the file again resumes it. */
export async function listUploadPartsAction(fileId: unknown): Promise<MediaResult<StoredPart[]>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(fileId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inTenant(tenantId, async (context) =>
    ok(await listUploadParts(context, getStorage(), id.data)),
  );
}

/** A transfer that failed: what storage received of it is deleted. */
export async function abortUploadAction(fileId: unknown): Promise<MediaResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(fileId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inTenant(tenantId, async (context) => {
    await abortUpload(context, getStorage(), id.data);
    return ok(null);
  });
}

/** "Wgraj nagranie" and "+ Dodaj plik": the signed request the browser sends the file with. */
export async function startLessonFileAction(
  lessonId: unknown,
  purpose: unknown,
  picked: unknown,
): Promise<MediaResult<{ fileId: string; target: UploadTarget }>> {
  const kind = LESSON_FILE_PURPOSE.safeParse(purpose);
  const input = PICKED.safeParse(picked);
  if (!kind.success || !input.success) return UNEXPECTED;
  return inLesson(
    lessonId,
    async (context, lesson) => {
      // Refused before the upload rather than after it.
      if (kind.data === 'attachment' && lesson.media.fileIds.length >= LESSON_FILES_MAX) {
        throw new CourseError('too-many-files');
      }
      const plan = await startUpload(context, getStorage(), usage, {
        purpose: kind.data,
        ...input.data,
      });
      if (plan.method !== 'single') return UNEXPECTED;
      return ok({ fileId: plan.fileId, target: plan.target });
    },
    { refresh: false },
  );
}

/** The file arrived: once the files module accepts it, it becomes the lesson's audio or one of its files. */
export async function completeLessonFileAction(
  lessonId: unknown,
  purpose: unknown,
  fileId: unknown,
): Promise<MediaResult> {
  const kind = LESSON_FILE_PURPOSE.safeParse(purpose);
  const id = ID.safeParse(fileId);
  if (!kind.success || !id.success) return UNEXPECTED;
  const events = await getBus();
  return inLesson(
    lessonId,
    async (context, lesson) => {
      const completed = await completeUpload(context, getStorage(), id.data);
      // The refused file is already deleted: answer, so that the transaction commits.
      if (!completed.ok) return { ok: false, notice: 'invalidFile' };
      if (kind.data === 'audio') await setLessonAudio(context, events, lesson.id, id.data);
      else await addLessonFile(context, lesson.id, id.data);
      return ok(null);
    },
    { refresh: true },
  );
}

/** "Usuń" under the lesson's audio. */
export async function removeLessonAudioAction(lessonId: unknown): Promise<MediaResult> {
  const events = await getBus();
  return inLesson(
    lessonId,
    async (context, lesson) => {
      await setLessonAudio(context, events, lesson.id, null);
      return ok(null);
    },
    { refresh: true },
  );
}

/** "Usuń" next to a file to download. */
export async function removeLessonFileAction(
  lessonId: unknown,
  fileId: unknown,
): Promise<MediaResult> {
  const id = ID.safeParse(fileId);
  if (!id.success) return UNEXPECTED;
  const events = await getBus();
  return inLesson(
    lessonId,
    async (context, lesson) => {
      await removeLessonFile(context, events, lesson.id, id.data);
      return ok(null);
    },
    { refresh: true },
  );
}

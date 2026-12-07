'use server';

import {
  CourseError,
  SAVE_LESSON_CONTENT_SCHEMA,
  attachLessonImage,
  getLessonContent,
  saveLessonContent,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  abortUpload,
  completeUpload,
  getFile,
  startUpload,
  type UploadTarget,
} from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { courseFailure, type CourseFailure } from '../../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../../lib/db';
import { getStorage, usage } from '../../../../../../../../lib/media';
import { mediaNotice, type MediaResult } from '../../../../../../../../lib/media-forms';
import { managedPlatform } from '../../../../../../../../lib/platform';

// Server actions of the lesson content editor (PLAN 2.3c, ADR 0031): they check who asks (the course screens' owners
// and admins) and the shape of what the client sent, call the courses and files modules in the tenant's transaction
// and answer in a form the editor can show. No business rules live here; nothing is revalidated, so the editor keeps
// its own state while it saves.

export type ContentActionResult<T> = { ok: true; value: T } | { ok: false; failure: CourseFailure };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const ID = z.uuid();
const PICKED = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });

const UNEXPECTED: ContentActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * Runs `work` for the platform in one tenant transaction. A refusal of the module becomes its view; anything
 * unexpected is logged by its kind only (CLAUDE.md invariant 11).
 */
async function inContent<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<T>,
): Promise<ContentActionResult<T>> {
  try {
    return {
      ok: true,
      value: await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId })),
    };
  } catch (error) {
    const failure = courseFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error(
        'A lesson content action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, failure };
  }
}

/**
 * A save of another shape than the schema's is refused like a document the module refuses: the autosave would only
 * send the same again, so it keeps it no more (`builder-autosave`), unlike a generic failure it retries.
 */
const INVALID_SAVE: ContentActionResult<never> = {
  ok: false,
  failure: { kind: 'refused', refusal: 'invalidDocument' },
};

/** The editor's autosave: the document with the revision the editor loaded, checked by the courses module. */
export async function saveLessonContentAction(
  lessonId: unknown,
  revision: unknown,
  document: unknown,
): Promise<ContentActionResult<{ revision: number; savedAt: string }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(lessonId);
  if (!tenantId || !id.success) return UNEXPECTED;
  const input = SAVE_LESSON_CONTENT_SCHEMA.safeParse({ revision, document });
  if (!input.success) return INVALID_SAVE;
  return inContent(tenantId, async (context) => {
    const saved = await saveLessonContent(context, id.data, input.data);
    return { revision: saved.revision, savedAt: saved.savedAt.toISOString() };
  });
}

/**
 * The content and its revision as the server has them: the editor asks after a save whose answer was lost, to tell
 * whether that save arrived.
 */
export async function lessonContentAction(
  lessonId: unknown,
): Promise<ContentActionResult<{ revision: number; document: unknown }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(lessonId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inContent(tenantId, async (context) => {
    const content = await getLessonContent(context, id.data);
    if (!content) throw new CourseError('not-found');
    return { revision: content.revision, document: content.document };
  });
}

// ---- Images ----------------------------------------------------------------------------------------------------

const MEDIA_UNEXPECTED: MediaResult<never> = { ok: false, notice: 'unexpected' };

async function inImages<T>(
  work: (context: TenantContext) => Promise<MediaResult<T>>,
): Promise<MediaResult<T>> {
  const tenantId = await managedPlatform();
  if (!tenantId) return MEDIA_UNEXPECTED;
  try {
    return await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const notice = mediaNotice(error);
    if (notice === 'unexpected') {
      console.error(
        'A lesson image action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, notice };
  }
}

/**
 * "Wybierz obraz" in an image's field: the signed request the browser sends the image with. A lesson's image has its
 * own purpose, so `/media` never serves it (ADR 0031).
 */
export async function startLessonImageAction(
  picked: unknown,
): Promise<MediaResult<{ fileId: string; target: UploadTarget }>> {
  const input = PICKED.safeParse(picked);
  if (!input.success) return MEDIA_UNEXPECTED;
  return inImages(async (context) => {
    const plan = await startUpload(context, getStorage(), usage, {
      purpose: 'lesson-image',
      ...input.data,
    });
    if (plan.method !== 'single') return MEDIA_UNEXPECTED;
    return { ok: true, value: { fileId: plan.fileId, target: plan.target } };
  });
}

/** The image arrived: once the files module accepts it, it becomes one of the lesson's images, with its size. */
export async function completeLessonImageAction(
  lessonId: unknown,
  fileId: unknown,
): Promise<MediaResult<{ fileId: string; width: number; height: number }>> {
  const lesson = ID.safeParse(lessonId);
  const file = ID.safeParse(fileId);
  if (!lesson.success || !file.success) return MEDIA_UNEXPECTED;
  // One transaction: an image that cannot become the lesson's (the lesson is gone) is not left ready and unowned.
  return inImages(async (context) => {
    // Only a lesson image's upload is completed here, never another file of the platform.
    if ((await getFile(context, file.data))?.purpose !== 'lesson-image') return MEDIA_UNEXPECTED;
    const result = await completeUpload(context, getStorage(), file.data);
    // The refused file is already deleted: answer, so that the transaction commits.
    if (!result.ok) return { ok: false, notice: 'invalidFile' };
    return { ok: true, value: await attachLessonImage(context, lesson.data, file.data) };
  });
}

/** A cancelled or failed transfer: storage keeps nothing of it. */
export async function abortLessonImageAction(fileId: unknown): Promise<MediaResult> {
  const file = ID.safeParse(fileId);
  if (!file.success) return MEDIA_UNEXPECTED;
  return inImages(async (context) => {
    // Only a lesson image's upload is aborted here.
    if ((await getFile(context, file.data))?.purpose !== 'lesson-image') return MEDIA_UNEXPECTED;
    await abortUpload(context, getStorage(), file.data);
    return { ok: true, value: null };
  });
}

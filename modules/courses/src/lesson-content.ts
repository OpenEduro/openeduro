import { LockMode } from '@mikro-orm/core';
import { readyImages } from '@openeduro/files';
import {
  documentImages,
  withImageSizes,
  type PageDocument,
} from '@openeduro/page-document/document';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import type { LessonRow } from './courses';
import { CourseLesson, CourseLessonImage } from './entity';
import { CourseError, assertId } from './errors';
import { checkLessonDocument } from './lesson-document';
import { lockMedia } from './media';
import { SAVE_LESSON_CONTENT_SCHEMA, type SaveLessonContentInput } from './schemas';

/** A lesson's content as the editor loads it and the student area renders it (ADR 0031). */
export interface LessonContent {
  /** The content's save count; the editor sends it back, so a save from a stale editor is refused. */
  revision: number;
  /** The builder document; null until the first save. */
  document: PageDocument | null;
  /** Its stylesheet, compiled when it was saved (ADR 0026); empty without content. */
  css: string;
  savedAt: Date | null;
}

const UUID = z.uuid();

/** The lesson, locked for this transaction when its content is about to change; `not-found` for any other id. */
async function requireLesson(
  { em }: TenantContext,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<LessonRow> {
  assertId(id);
  const lesson = await em.findOne(
    CourseLesson,
    { id },
    lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : {},
  );
  if (!lesson) throw new CourseError('not-found');
  return lesson;
}

/** The lesson's content, or null when the platform has no such lesson. */
export async function getLessonContent(
  { em }: TenantContext,
  id: string,
): Promise<LessonContent | null> {
  if (!UUID.safeParse(id).success) return null;
  const lesson = await em.findOne(
    CourseLesson,
    { id },
    { populate: ['content', 'contentCss'], refresh: true },
  );
  if (!lesson) return null;
  return {
    revision: lesson.contentRevision,
    document: lesson.content ?? null,
    css: lesson.contentCss ?? '',
    savedAt: lesson.contentSavedAt ?? null,
  };
}

/** The document with its images at their files' sizes; `invalid-image` for an image not uploaded for this lesson. */
async function withCheckedImages(
  context: TenantContext,
  lessonId: string,
  document: PageDocument,
): Promise<PageDocument> {
  const ids = documentImages(document);
  if (ids.length === 0) return document;
  const own = await context.em.count(CourseLessonImage, { lesson: lessonId, fileId: { $in: ids } });
  const files = await readyImages(context, ids, 'lesson-image');
  if (own !== ids.length || files.length !== ids.length) throw new CourseError('invalid-image');
  return withImageSizes(
    document,
    new Map(files.map(({ id, width, height }) => [id, { width: width ?? 1, height: height ?? 1 }])),
  );
}

/**
 * Saves the lesson's content from the editor (autosave); it is live at once, as the course's own state decides who
 * sees it. Refused when it was loaded before the latest save (`conflict`, e.g. another tab), when the document fails
 * the lesson's check (`invalid-document`), or for an image that is not one of the lesson's (`invalid-image`).
 */
export async function saveLessonContent(
  context: TenantContext,
  id: string,
  input: SaveLessonContentInput,
): Promise<{ revision: number; savedAt: Date }> {
  const data = SAVE_LESSON_CONTENT_SCHEMA.parse(input);
  const lesson = await requireLesson(context, id, { lock: true });
  if (lesson.contentRevision !== data.revision) throw new CourseError('conflict');
  const check = checkLessonDocument(data.document);
  if (!check.ok) throw new CourseError('invalid-document', { problems: check.problems });
  const document = await withCheckedImages(context, lesson.id, check.document);
  const savedAt = new Date();
  lesson.content = document;
  lesson.contentCss = compilePageCss(document);
  lesson.contentRevision += 1;
  lesson.contentSavedAt = savedAt;
  await context.em.flush();
  return { revision: lesson.contentRevision, savedAt };
}

/**
 * Makes an uploaded lesson image one of the lesson's: only such images may be shown in its content, and only to those
 * who may open the lesson. Its size, as the files module measured it, is returned for the editor.
 */
export async function attachLessonImage(
  context: TenantContext,
  id: string,
  fileId: string,
): Promise<{ fileId: string; width: number; height: number }> {
  // Media first, then the lesson (the order of every media change): a media change discarding the file, or a
  // deletion of the lesson, waits for this one or has already ended, and a deleted lesson is not found.
  await lockMedia(context);
  const lesson = await requireLesson(context, id, { lock: true });
  const [file] = await readyImages(context, [fileId], 'lesson-image');
  if (!file?.width || !file.height) throw new CourseError('invalid-image');
  const { em, tenantId } = context;
  if ((await em.count(CourseLessonImage, { lesson: lesson.id, fileId: file.id })) === 0) {
    em.create(CourseLessonImage, { tenantId, lesson, fileId: file.id });
    await em.flush();
  }
  return { fileId: file.id, width: file.width, height: file.height };
}

/** Whether the file is one of the lesson's images; false for any id that names none on this platform. */
export async function isLessonImage(
  { em }: TenantContext,
  lessonId: string,
  fileId: string,
): Promise<boolean> {
  if (!UUID.safeParse(lessonId).success || !UUID.safeParse(fileId).success) return false;
  return (await em.count(CourseLessonImage, { lesson: lessonId, fileId })) > 0;
}

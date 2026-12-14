import { FileError, requireReadyFile } from '@openeduro/files';
import { sanitizeRichTextHtml } from '@openeduro/page-document/rich-text';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { lockPrerequisites, requireCourse } from './courses';
import { Course, CourseLesson, CourseModule } from './entity';
import { CourseError } from './errors';
import { lockMedia, mediaOf, releaseMedia } from './media';
import { COURSE_LONG_DESCRIPTION_MAX_LENGTH } from './rules';

// A course in the products panel as a workspace (ADR 0035): cover, long description, archive and delete.

const LONG_DESCRIPTION_SCHEMA = z.string().max(COURSE_LONG_DESCRIPTION_MAX_LENGTH);

/**
 * Sets the course's cover to a ready image of the platform (`invalid-media`), or removes it with null. The cover it
 * replaces is discarded once no course or lesson uses it (copies share it).
 */
export async function setCourseCover(
  context: TenantContext,
  events: EventBus,
  id: string,
  fileId: string | null,
): Promise<void> {
  await lockMedia(context);
  const course = await requireCourse(context, id);
  if (fileId !== null) {
    await requireReadyFile(context, fileId, 'image').catch((error: unknown) => {
      if (error instanceof FileError) throw new CourseError('invalid-media');
      throw error;
    });
  }
  const previous = course.coverFileId ?? null;
  if (previous === fileId) return;
  course.coverFileId = fileId;
  await context.em.flush();
  if (previous) await releaseMedia(context, events, { videoIds: [], fileIds: [previous] });
}

/** Saves the long description through the rich text allowlist with headings (ADR 0022, 0035); empty is none. */
export async function setCourseLongDescription(
  context: TenantContext,
  id: string,
  html: string,
): Promise<void> {
  const text = LONG_DESCRIPTION_SCHEMA.parse(html);
  const course = await requireCourse(context, id);
  course.longDescription = text.trim()
    ? sanitizeRichTextHtml(text, { headings: true }) || null
    : null;
  await context.em.flush();
}

/** Archives a course: it is sold no more and leaves the list's default view; students keep their access. */
export async function archiveCourse(
  context: TenantContext,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  const course = await requireCourse(context, id);
  course.archivedAt ??= now;
  await context.em.flush();
}

/** Brings an archived course back as it was. */
export async function restoreCourse(context: TenantContext, id: string): Promise<void> {
  const course = await requireCourse(context, id);
  course.archivedAt = null;
  await context.em.flush();
}

/**
 * Deletes a course with its program, and discards the media no other course uses. A course another one requires is
 * refused (`is-prerequisite`). Students, orders, bundles, coupons and offers that name it are checked by the app first
 * (ADR 0035): the comments and progress of its lessons exist only with its students.
 */
export async function deleteCourse(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  // Prerequisite changes wait for this delete, so none can name the course once it is gone; then media, as every
  // media change (media.ts).
  await lockPrerequisites(context);
  await lockMedia(context);
  const course = await requireCourse(context, id);
  const { em } = context;
  if ((await em.count(Course, { prerequisiteCourseId: course.id })) > 0) {
    throw new CourseError('is-prerequisite');
  }
  const modules = await em.find(CourseModule, { course: course.id });
  const lessons = await em.find(CourseLesson, { module: { $in: modules.map((row) => row.id) } });
  const released = await mediaOf(context, lessons);
  em.remove([...lessons, ...modules, course]);
  await em.flush();
  await releaseMedia(context, events, {
    videoIds: released.videoIds,
    fileIds: [...released.fileIds, ...(course.coverFileId ? [course.coverFileId] : [])],
  });
}

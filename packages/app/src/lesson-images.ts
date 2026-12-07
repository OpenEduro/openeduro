import { getLesson, isLessonImage } from '@openeduro/courses';
import { EnrolmentError, lessonAvailability } from '@openeduro/enrolments';
import { FileError, fileUrl, type FileStorage } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';

/**
 * Who asks for a lesson's image (ADR 0031): a member of the platform's panel (its owner, admins and members, who see
 * every lesson in the editor and its preview), or a student of the platform, in the platform's time zone.
 */
export type LessonImageViewer =
  { kind: 'panel' } | { kind: 'student'; userId: string; timeZone: string };

/** The signed link is followed at once by the redirect; every view of the lesson asks for a new one. */
export const LESSON_IMAGE_URL_SECONDS = 5 * 60;

/** Whether the student may open the lesson now, by the same rules as the lesson page (ADR 0029). */
async function studentMayOpen(
  context: TenantContext,
  { userId, timeZone }: { userId: string; timeZone: string },
  lessonId: string,
): Promise<boolean> {
  const lesson = await getLesson(context, lessonId);
  if (!lesson) return false;
  try {
    const availability = await lessonAvailability(context, {
      userId,
      courseId: lesson.courseId,
      lessonId: lesson.id,
      timeZone,
    });
    return availability.state === 'available';
  } catch (error) {
    if (error instanceof EnrolmentError) return false;
    throw error;
  }
}

/**
 * A short-lived signed link to one of a lesson's images (CLAUDE.md invariant 11, ADR 0031), or null: for an image
 * that is not the lesson's, a file that is no longer ready, or a viewer who may not open the lesson now. A student
 * needs access to the lesson (enrolment, a published course, access not ended, the prerequisite completed, the lesson
 * released); a panel member previews any lesson of the platform. Null tells nothing of what exists.
 */
export async function lessonImageUrl(
  context: TenantContext,
  storage: FileStorage,
  viewer: LessonImageViewer,
  lessonId: string,
  fileId: string,
): Promise<string | null> {
  if (!(await isLessonImage(context, lessonId, fileId))) return null;
  if (viewer.kind === 'student' && !(await studentMayOpen(context, viewer, lessonId))) return null;
  try {
    return await fileUrl(context, storage, fileId, { expiresInSeconds: LESSON_IMAGE_URL_SECONDS });
  } catch (error) {
    if (error instanceof FileError) return null;
    throw error;
  }
}

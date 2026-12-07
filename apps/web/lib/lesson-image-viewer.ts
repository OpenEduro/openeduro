import type { LessonImageViewer } from '@openeduro/app';
import { STUDENT_ROLE } from '@openeduro/auth';

// Who asks for a lesson's image at `/learn/media/<lesson>/<file>` (PLAN 2.3c, ADR 0031), and for which platform. The
// courses and enrolments modules then decide whether the image is the lesson's and the lesson open to them.

export interface LessonImagePlatforms {
  /** The platform the request's address serves (the student area, the lesson's preview); null when none. */
  hostPlatformId: string | null;
  /** The platform active on the session: the panel's, whose lesson editor shows the image. */
  panelPlatformId: string | null;
}

/**
 * The platform of the request's address when it serves one, else the session's panel platform: the lesson editor
 * runs on the app's own address, which serves no single platform in an installation of several.
 */
export function lessonImagePlatform({
  hostPlatformId,
  panelPlatformId,
}: LessonImagePlatforms): string | null {
  return hostPlatformId ?? panelPlatformId;
}

/**
 * A student is checked against the lesson; anyone else with a role on the platform can open the panel and its lesson
 * editor (ADR 0028), so they preview it. Nobody, while the platform is closed for its deletion (ADR 0015).
 */
export function lessonImageViewer(
  role: string | null,
  userId: string,
  platform: { closed: boolean; timeZone: string },
): LessonImageViewer | null {
  if (!role || platform.closed) return null;
  return role === STUDENT_ROLE
    ? { kind: 'student', userId, timeZone: platform.timeZone }
    : { kind: 'panel' };
}

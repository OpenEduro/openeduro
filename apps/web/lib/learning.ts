import type { CommentSummary } from '@openeduro/comments';
import {
  COURSE_SLUG,
  getCourse,
  listCourses,
  type CourseDetail,
  type LessonSummary,
} from '@openeduro/courses';
import {
  EnrolmentError,
  lessonAvailability,
  studentCourses,
  type StudentCourse,
} from '@openeduro/enrolments';
import type { TenantContext } from '@openeduro/platform';
import { getVideo } from '@openeduro/video';
import { redirect } from 'next/navigation';
import { getAuth } from './auth';
import { isManagerRole, lessonPlace, studentLoginUrl } from './learning-view';
import { studentVisitor, type StudentPlatform } from './student-platform';

// What the student area's course and lesson pages and their actions ask before they show or change anything
// (PLAN 2.3b, ADR 0029): who learns here, which course an address names and whether a lesson may be opened. The
// modules decide; these only put their answers together for the screens.

/** Someone with a place on the platform, in its student area. */
export interface Learner {
  area: StudentPlatform;
  user: { id: string; name: string; email: string };
  role: string;
  /**
   * An owner or admin of the platform: they preview every course and lesson as students see them, record no
   * progress, and moderate comments.
   */
  preview: boolean;
}

export type LearnerVisit =
  | { status: 'closed'; area: StudentPlatform }
  | { status: 'outsider'; area: StudentPlatform; email: string }
  | { status: 'learner'; learner: Learner };

/**
 * Who opens a page of the student area. Without a session they sign in first and come back to `path`; a closed
 * platform and an account with no place on it are for the page to show.
 */
export async function learnerVisit(path: string): Promise<LearnerVisit> {
  const visit = await studentVisitor();
  if (visit.status === 'closed') return { status: 'closed', area: visit.area };
  if (visit.status === 'signed-out') redirect(studentLoginUrl(path));
  const { user } = visit.session;
  if (!visit.role) return { status: 'outsider', area: visit.area, email: user.email };
  return {
    status: 'learner',
    learner: {
      area: visit.area,
      user: { id: user.id, name: user.name, email: user.email },
      role: visit.role,
      preview: isManagerRole(visit.role),
    },
  };
}

/** Who calls an action of the student area, or null: actions answer nothing to anyone else. */
export async function currentLearner(): Promise<Learner | null> {
  const visit = await studentVisitor();
  if (visit.status !== 'signed-in' || !visit.role) return null;
  const { user } = visit.session;
  return {
    area: visit.area,
    user: { id: user.id, name: user.name, email: user.email },
    role: visit.role,
    preview: isManagerRole(visit.role),
  };
}

/** Courses read per page while looking for an address. */
const COURSES_PER_READ = 100;

/** The platform's course with this address (`/learn/courses/<slug>`), or null. */
export async function courseBySlug(
  context: TenantContext,
  slug: string,
): Promise<CourseDetail | null> {
  if (!COURSE_SLUG.test(slug)) return null;
  for (let page = 1; ; page += 1) {
    const { courses, total } = await listCourses(context, { page, pageSize: COURSES_PER_READ });
    const found = courses.find((course) => course.slug === slug);
    if (found) return getCourse(context, found.id);
    if (page * COURSES_PER_READ >= total) return null;
  }
}

/**
 * A course as a learner may see it: open, with the student's enrolment (none in a preview), or not theirs: not
 * enrolled, not published (a student never sees a draft, not even its title), or with access that ended.
 */
export type LearnerCourse =
  | { kind: 'open'; course: CourseDetail; enrolment: StudentCourse | null }
  | { kind: 'no-access'; expiredAt: Date | null };

export async function learnerCourse(
  context: TenantContext,
  learner: Learner,
  slug: string,
): Promise<LearnerCourse> {
  const course = await courseBySlug(context, slug);
  if (learner.preview) {
    return course
      ? { kind: 'open', course, enrolment: null }
      : { kind: 'no-access', expiredAt: null };
  }
  const enrolment = course
    ? (await studentCourses(context, learner.user.id)).find((each) => each.courseId === course.id)
    : undefined;
  if (!course || !enrolment || course.status !== 'published') {
    return { kind: 'no-access', expiredAt: null };
  }
  if (!enrolment.hasAccess) return { kind: 'no-access', expiredAt: enrolment.accessUntil };
  return { kind: 'open', course, enrolment };
}

/** The course a course requires first, and whether the learner may open its page (to complete it). */
export interface PrerequisiteView {
  title: string;
  /** The course's address in the student area when the student has it; null otherwise. */
  slug: string | null;
}

export async function prerequisiteView(
  context: TenantContext,
  learner: Learner,
  courseId: string,
): Promise<PrerequisiteView | null> {
  const course = await getCourse(context, courseId);
  if (!course) return null;
  const mine = learner.preview
    ? true
    : (await studentCourses(context, learner.user.id)).some(
        (each) => each.courseId === course.id && each.hasAccess,
      ) && course.status === 'published';
  return { title: course.title, slug: mine ? course.slug : null };
}

/**
 * The lengths of these lessons' videos, by video id, from the video module (never from the browser): what the
 * progress of a video lesson is counted against.
 */
export async function videoDurations(
  context: TenantContext,
  lessons: readonly LessonSummary[],
): Promise<Record<string, number>> {
  const durations: Record<string, number> = {};
  // One after another: the queries share the transaction's connection.
  for (const { kind, videoId } of lessons) {
    if (kind !== 'video' || !videoId || videoId in durations) continue;
    const seconds = (await getVideo(context, videoId))?.durationSeconds;
    if (seconds) durations[videoId] = seconds;
  }
  return durations;
}

/**
 * Whether the learner may open the lesson of the course now: a student by the enrolments module's rules (access,
 * prerequisite, release), a manager in a preview whenever it is a lesson of a course of the platform.
 */
export async function mayOpenLesson(
  context: TenantContext,
  learner: Learner,
  courseId: string,
  lessonId: string,
): Promise<boolean> {
  if (learner.preview) {
    const course = await getCourse(context, courseId);
    return Boolean(course && lessonPlace(course, lessonId));
  }
  try {
    const availability = await lessonAvailability(context, {
      userId: learner.user.id,
      courseId,
      lessonId,
      timeZone: learner.area.timeZone,
    });
    return availability.state === 'available';
  } catch (error) {
    if (error instanceof EnrolmentError) return false;
    throw error;
  }
}

/** Comments on one page of a lesson ("Pokaż starsze" loads the next one). */
export const COMMENTS_PAGE_SIZE = 20;

/** A comment as the lesson shows it to this learner. */
export interface CommentView {
  id: string;
  body: string;
  createdAt: Date;
  /** The author's name; null when the account no longer exists. */
  author: string | null;
  /** Written by the platform's owner or admin: "· autorka". */
  byManager: boolean;
  /** Its author, and the platform's managers, may delete it. */
  mayDelete: boolean;
}

/** The comments with their authors' names and roles, which live with the accounts (ADR 0029). */
export async function commentViews(
  learner: Learner,
  comments: readonly CommentSummary[],
): Promise<CommentView[]> {
  const auth = getAuth();
  const tenantId = learner.area.platform.id;
  const userIds = [...new Set(comments.map((comment) => comment.userId))];
  const [people, roles] = await Promise.all([
    userIds.length > 0 ? auth.studentsOf(tenantId, { userIds }) : Promise.resolve([]),
    Promise.all(userIds.map(async (id) => [id, await auth.memberRole(tenantId, id)] as const)),
  ]);
  const names = new Map(people.map((person) => [person.userId, person.name]));
  const managers = new Set(roles.filter(([, role]) => isManagerRole(role)).map(([id]) => id));
  return comments.map((comment) => ({
    id: comment.id,
    body: comment.body,
    createdAt: comment.createdAt,
    author: names.get(comment.userId) ?? null,
    byManager: managers.has(comment.userId),
    mayDelete: learner.preview || comment.userId === learner.user.id,
  }));
}

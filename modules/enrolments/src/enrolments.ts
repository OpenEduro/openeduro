import {
  UniqueConstraintViolationException,
  raw,
  type FilterQuery,
  type InferEntity,
} from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Enrolment, LessonProgress } from './entity';
import { EnrolmentError } from './errors';
import { studentEnrolled } from './events';
import {
  ENROLMENT_SOURCES,
  hasAccess,
  inactiveBefore,
  percentOf,
  studentStatus,
  type EnrolmentSource,
  type StudentStatus,
} from './rules';
import {
  COURSE_STUDENTS_SCHEMA,
  ENROL_SCHEMA,
  type CourseStudentsOptions,
  type EnrolInput,
} from './schemas';

type EnrolmentRow = InferEntity<typeof Enrolment>;
type Where = FilterQuery<EnrolmentRow>;

export interface EnrolmentSummary {
  id: string;
  courseId: string;
  userId: string;
  source: EnrolmentSource;
  enrolledAt: Date;
  accessUntil: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  lastActivityAt: Date | null;
}

/** A row of a course's students (mockup CourseStudents); names and emails come from the accounts. */
export interface CourseStudent {
  enrolmentId: string;
  userId: string;
  enrolledAt: Date;
  accessUntil: Date | null;
  lastActivityAt: Date | null;
  /** Percent of the lessons of the course's current program completed, 0–100 rounded down. */
  progress: number;
  status: StudentStatus;
}

/** One of a student's courses (mockup StudentHome). */
export interface StudentCourse {
  enrolmentId: string;
  courseId: string;
  accessUntil: Date | null;
  hasAccess: boolean;
  /** Percent of the lessons of the course's current program completed, 0–100 rounded down. */
  percent: number;
  completedAt: Date | null;
}

/** A student's progress in one lesson, for the data export. */
export interface ExportedLessonProgress {
  lessonId: string;
  watchedSeconds: number;
  positionSeconds: number;
  completedAt: Date | null;
  updatedAt: Date;
}

export interface ExportedEnrolment extends EnrolmentSummary {
  status: StudentStatus;
  lessons: ExportedLessonProgress[];
}

const UUID = z.uuid();

/** An id from a URL or a session: anything but a UUID names no row. */
const isId = (value: string): boolean => UUID.safeParse(value).success;

/** A stored source if it is a known one; rows are only written by this module, so the fallback is moot. */
const sourceOf = (value: string): EnrolmentSource =>
  ENROLMENT_SOURCES.find((source) => source === value) ?? 'manual';

function summaryOf(row: EnrolmentRow): EnrolmentSummary {
  return {
    id: row.id,
    courseId: row.courseId,
    userId: row.userId,
    source: sourceOf(row.source),
    enrolledAt: row.enrolledAt,
    accessUntil: row.accessUntil ?? null,
    startedAt: row.startedAt ?? null,
    completedAt: row.completedAt ?? null,
    lastActivityAt: row.lastActivityAt ?? null,
  };
}

const statusOf = (row: EnrolmentRow, now: Date): StudentStatus =>
  studentStatus(summaryOf(row), now);

/** Enrolments whose access lasts at `now`. */
const lasting = (now: Date): Where => ({
  $or: [{ accessUntil: null }, { accessUntil: { $gt: now } }],
});

/** The enrolments `studentStatus` calls `status` at `now`, as a query. */
function withStatus(status: StudentStatus, now: Date): Where {
  if (status === 'expired') return { accessUntil: { $lte: now } };
  if (status === 'completed') return { $and: [lasting(now), { completedAt: { $ne: null } }] };
  if (status === 'not-started') {
    return { $and: [lasting(now), { completedAt: null, startedAt: null }] };
  }
  // A started student's last activity is the start when nothing was recorded since.
  const cutoff = inactiveBefore(now);
  const lastActivity =
    status === 'inactive'
      ? [{ lastActivityAt: { $lt: cutoff } }, { lastActivityAt: null, startedAt: { $lt: cutoff } }]
      : [
          { lastActivityAt: { $gte: cutoff } },
          { lastActivityAt: null, startedAt: { $gte: cutoff } },
        ];
  return {
    $and: [lasting(now), { completedAt: null, startedAt: { $ne: null } }, { $or: lastActivity }],
  };
}

/** The ids of the lessons of the course's current program; none when the platform has no such course. */
async function lessonIdsOf(context: TenantContext, courseId: string): Promise<string[]> {
  const course = await getCourse(context, courseId);
  return (course?.modules ?? []).flatMap((module) => module.lessons.map((lesson) => lesson.id));
}

/** How many of `lessonIds` each enrolment completed; enrolments with none are left out. */
async function completedCounts(
  { em }: TenantContext,
  enrolmentIds: readonly string[],
  lessonIds: readonly string[],
): Promise<Map<string, number>> {
  if (enrolmentIds.length === 0 || lessonIds.length === 0) return new Map();
  const rows = await em
    .createQueryBuilder(LessonProgress, 'progress')
    .select(['progress.enrolment', raw('count(*)::int as completed')])
    .where({
      enrolment: { $in: [...enrolmentIds] },
      lessonId: { $in: [...lessonIds] },
      completedAt: { $ne: null },
    })
    .groupBy('progress.enrolment')
    .execute<{ enrolment: string; completed: number }[]>();
  return new Map(rows.map((row) => [row.enrolment, row.completed]));
}

/**
 * Additions to one course run one after another until their transactions end: two of them could otherwise both
 * see the last free seat.
 */
async function lockCourse({ em, tenantId }: TenantContext, courseId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `enrolments-course:${tenantId}:${courseId}`,
  ]);
}

/**
 * Adds a student to a course of the platform (`manual`) and announces it in the same transaction. The end of access
 * is the caller's (null is without an end): courses that sell apply the course's access days (Phase 3). The
 * prerequisite course gates the student's access in the student area, not here. The caller makes the user a
 * student of the platform first: accounts live in the `auth` schema, which this module never reads.
 */
export async function enrolStudent(
  context: TenantContext,
  events: EventBus,
  input: EnrolInput,
): Promise<string> {
  const { courseId, userId, accessUntil, welcome, now = new Date() } = ENROL_SCHEMA.parse(input);
  if (!hasAccess(accessUntil, now)) throw new EnrolmentError('invalid-access');
  const course = await getCourse(context, courseId);
  if (!course) throw new EnrolmentError('not-found');
  await lockCourse(context, course.id);
  const { em, tenantId } = context;
  if ((await em.count(Enrolment, { courseId: course.id, userId })) > 0) {
    throw new EnrolmentError('already-enrolled');
  }
  if (course.capacity !== null) {
    const taken = await em.count(Enrolment, { $and: [{ courseId: course.id }, lasting(now)] });
    if (taken >= course.capacity) throw new EnrolmentError('course-full');
  }
  const enrolment = em.create(Enrolment, {
    tenantId,
    courseId: course.id,
    userId,
    accessUntil,
    source: 'manual',
    enrolledAt: now,
    startedAt: null,
    completedAt: null,
    lastActivityAt: null,
  });
  try {
    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) {
      throw new EnrolmentError('already-enrolled');
    }
    throw error;
  }
  await events.emit(context, studentEnrolled, { enrolmentId: enrolment.id, welcome });
  return enrolment.id;
}

/**
 * A page of a course's students, newest first. `userIds` keeps the students a search over the accounts found;
 * `status` keeps those with that status at `now`.
 */
export async function courseStudents(
  context: TenantContext,
  courseId: string,
  options: CourseStudentsOptions,
): Promise<{ items: CourseStudent[]; total: number }> {
  const {
    userIds,
    status,
    page,
    pageSize,
    now = new Date(),
  } = COURSE_STUDENTS_SCHEMA.parse(options);
  if (!isId(courseId) || userIds?.length === 0) return { items: [], total: 0 };
  const where: Where = {
    $and: [
      { courseId },
      ...(userIds ? [{ userId: { $in: [...userIds] } }] : []),
      ...(status ? [withStatus(status, now)] : []),
    ],
  };
  const [rows, total] = await context.em.findAndCount(Enrolment, where, {
    orderBy: { enrolledAt: 'desc', id: 'desc' },
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const lessonIds = rows.length > 0 ? await lessonIdsOf(context, courseId) : [];
  const completed = await completedCounts(
    context,
    rows.map((row) => row.id),
    lessonIds,
  );
  return {
    total,
    items: rows.map((row) => ({
      enrolmentId: row.id,
      userId: row.userId,
      enrolledAt: row.enrolledAt,
      accessUntil: row.accessUntil ?? null,
      lastActivityAt: row.lastActivityAt ?? null,
      progress: percentOf(completed.get(row.id) ?? 0, lessonIds.length),
      status: statusOf(row, now),
    })),
  };
}

/**
 * The student's courses on the platform, newest first, with whether access lasts at `now` and how much of each
 * course's current program they completed.
 */
export async function studentCourses(
  context: TenantContext,
  userId: string,
  { now = new Date() }: { now?: Date } = {},
): Promise<StudentCourse[]> {
  if (!isId(userId)) return [];
  const rows = await context.em.find(
    Enrolment,
    { userId },
    { orderBy: { enrolledAt: 'desc', id: 'desc' } },
  );
  const courses: StudentCourse[] = [];
  for (const row of rows) {
    const lessonIds = await lessonIdsOf(context, row.courseId);
    const completed = await completedCounts(context, [row.id], lessonIds);
    courses.push({
      enrolmentId: row.id,
      courseId: row.courseId,
      accessUntil: row.accessUntil ?? null,
      hasAccess: hasAccess(row.accessUntil ?? null, now),
      percent: percentOf(completed.get(row.id) ?? 0, lessonIds.length),
      completedAt: row.completedAt ?? null,
    });
  }
  return courses;
}

/** Whether the student may open the course at `now`: enrolled, with access that did not end. */
export async function hasCourseAccess(
  { em }: TenantContext,
  userId: string,
  courseId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isId(userId) || !isId(courseId)) return false;
  return (await em.count(Enrolment, { $and: [{ userId, courseId }, lasting(now)] })) > 0;
}

/** The enrolment, or null when the platform has no such enrolment. */
export async function getEnrolment(
  { em }: TenantContext,
  id: string,
): Promise<EnrolmentSummary | null> {
  if (!isId(id)) return null;
  const row = await em.findOne(Enrolment, { id });
  return row ? summaryOf(row) : null;
}

/**
 * Every enrolment of the platform with its dates, current status and progress in each lesson, for the data export
 * (ADR 0015).
 */
export async function exportEnrolments({ em }: TenantContext): Promise<ExportedEnrolment[]> {
  const now = new Date();
  const rows = await em.find(Enrolment, {}, { orderBy: { enrolledAt: 'asc', id: 'asc' } });
  const progress = await em.find(LessonProgress, {}, { orderBy: { updatedAt: 'asc', id: 'asc' } });
  const lessonsOf = Map.groupBy(progress, (row) => row.enrolment.id);
  return rows.map((row) => ({
    ...summaryOf(row),
    status: statusOf(row, now),
    lessons: (lessonsOf.get(row.id) ?? []).map((lesson) => ({
      lessonId: lesson.lessonId,
      watchedSeconds: lesson.watchedSeconds,
      positionSeconds: lesson.positionSeconds,
      completedAt: lesson.completedAt ?? null,
      updatedAt: lesson.updatedAt,
    })),
  }));
}

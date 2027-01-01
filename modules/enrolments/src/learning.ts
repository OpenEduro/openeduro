import { LockMode, type InferEntity } from '@mikro-orm/core';
import {
  getCourse,
  type CourseDetail,
  type LessonSummary,
  type ModuleDetail,
} from '@openeduro/courses';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { recordActivity } from './activity';
import { completionDates, courseCompletedAt, programCompletion } from './completion';
import { Enrolment, LessonProgress } from './entity';
import { EnrolmentError } from './errors';
import { lessonCompleted } from './events';
import {
  HEARTBEAT_MIN_SECONDS,
  WATCH_COMPLETION_RATIO,
  calendarDateIn,
  countedSeconds,
  hasAccess,
  isOpenOn,
  lessonOpensOn,
  percentOf,
} from './rules';
import {
  COURSE_PROGRESS_SCHEMA,
  LESSON_STEP_SCHEMA,
  PASS_LESSON_SCHEMA,
  WATCH_SCHEMA,
  type CourseProgressInput,
  type LessonStepInput,
  type PassLessonInput,
  type WatchInput,
} from './schemas';

type EnrolmentRow = InferEntity<typeof Enrolment>;
type ProgressRow = InferEntity<typeof LessonProgress>;

/**
 * Whether a student may open a lesson (mockup Lesson and its variants):
 * - `available`;
 * - `locked` until `opensOn` (`YYYY-MM-DD` in the platform's time zone; drip);
 * - `no-access`: not enrolled, the course is not published, or access ended at `expiredAt`;
 * - `prerequisite`: the student has not completed the course `courseId` yet.
 */
export type LessonAvailability =
  | { state: 'available' }
  | { state: 'locked'; opensOn: string }
  | { state: 'no-access'; expiredAt: Date | null }
  | { state: 'prerequisite'; courseId: string };

type CourseRefusal = Extract<LessonAvailability, { state: 'no-access' | 'prerequisite' }>;

/** A lesson of the student's course page (mockup StudentCourse). */
export interface LessonProgressSummary {
  lessonId: string;
  completed: boolean;
  /** 0–100 of the video watched, for video lessons whose length the caller passed; null otherwise. */
  watchedPercent: number | null;
  /** Where the player resumes, in seconds. */
  positionSeconds: number;
  availability: LessonAvailability;
}

/** A student's progress in a course (mockups StudentHome and StudentCourse). */
export interface CourseProgress {
  /** Every lesson of the course's current program, in order. */
  lessons: LessonProgressSummary[];
  completedCount: number;
  total: number;
  /** 0–100, rounded down. */
  percent: number;
  /** The first lesson in program order that is open and not completed. */
  nextLessonId: string | null;
  /** "Kontynuuj": the open lesson the student last worked on and did not complete, else the next one. */
  resumeLessonId: string | null;
  /** When nothing is left to take now: the earliest date a locked lesson opens. */
  opensOn: string | null;
}

export interface WatchResult {
  watchedPercent: number;
  completed: boolean;
  /** The seconds this heartbeat counted: what the caller passes on to the video module's watch time. */
  countedSeconds: number;
  /**
   * The report came within HEARTBEAT_MIN_SECONDS of the last saved one and was not saved: the caller sends its
   * seconds again with the next report, so none are lost.
   */
  skipped: boolean;
}

interface Placed {
  module: ModuleDetail;
  lesson: LessonSummary;
}

/** The course's lessons in program order, with their modules. */
const programOf = (course: CourseDetail): Placed[] =>
  course.modules.flatMap((module) => module.lessons.map((lesson) => ({ module, lesson })));

async function requireCourse(context: TenantContext, courseId: string): Promise<CourseDetail> {
  const course = await getCourse(context, courseId);
  if (!course) throw new EnrolmentError('not-found');
  return course;
}

function requireLesson(course: CourseDetail, lessonId: string): Placed {
  const placed = programOf(course).find(({ lesson }) => lesson.id === lessonId);
  if (!placed) throw new EnrolmentError('not-found');
  return placed;
}

/**
 * The student's enrolment in the course. `lock` holds it until the transaction ends: every progress step of one
 * enrolment runs after the previous one committed, so heartbeats at once add up and the course's completion sees
 * every completed lesson.
 */
function enrolmentIn(
  { em }: TenantContext,
  userId: string,
  courseId: string,
  lock: boolean,
): Promise<EnrolmentRow | null> {
  return em.findOne(
    Enrolment,
    { courseId, userId },
    lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : {},
  );
}

/**
 * Why the student may open none of the course's lessons at `now`; null when the course is open to them. The
 * prerequisite counts as completed by its current program, so a lesson added to it locks this course again.
 */
async function courseRefusal(
  context: TenantContext,
  course: CourseDetail,
  enrolment: EnrolmentRow | null,
  now: Date,
): Promise<CourseRefusal | null> {
  if (!enrolment || course.status !== 'published') return { state: 'no-access', expiredAt: null };
  const accessUntil = enrolment.accessUntil ?? null;
  if (!hasAccess(accessUntil, now)) return { state: 'no-access', expiredAt: accessUntil };
  const prerequisite = course.prerequisiteCourseId;
  if (prerequisite && !(await courseCompletedAt(context, enrolment.userId, prerequisite))) {
    return { state: 'prerequisite', courseId: prerequisite };
  }
  return null;
}

function lessonState(
  refusal: CourseRefusal | null,
  enrolment: EnrolmentRow | null,
  { module, lesson }: Placed,
  timeZone: string,
  now: Date,
): LessonAvailability {
  if (refusal || !enrolment) return refusal ?? { state: 'no-access', expiredAt: null };
  const opensOn = lessonOpensOn({
    enrolledAt: enrolment.enrolledAt,
    moduleReleaseAfterDays: module.releaseAfterDays,
    lessonReleaseAfterDays: lesson.releaseAfterDays,
    lessonReleaseOn: lesson.releaseOn,
    timeZone,
  });
  return opensOn !== null && !isOpenOn(opensOn, now, timeZone)
    ? { state: 'locked', opensOn }
    : { state: 'available' };
}

/** Whether the student may open the lesson at `now`; a lesson that is not the course's is `not-found`. */
export async function lessonAvailability(
  context: TenantContext,
  input: LessonStepInput,
): Promise<LessonAvailability> {
  const {
    userId,
    courseId,
    lessonId,
    timeZone,
    now = new Date(),
  } = LESSON_STEP_SCHEMA.parse(input);
  const course = await requireCourse(context, courseId);
  const placed = requireLesson(course, lessonId);
  const enrolment = await enrolmentIn(context, userId, course.id, false);
  const refusal = await courseRefusal(context, course, enrolment, now);
  return lessonState(refusal, enrolment, placed, timeZone, now);
}

/**
 * The day (`YYYY-MM-DD` in the platform's time zone) the lesson opened for a student who may open it: the latest of
 * their enrolment, its release and the day they completed the course required before; null when they may not open it.
 */
export async function lessonOpenedOn(
  context: TenantContext,
  input: LessonStepInput,
): Promise<string | null> {
  const { state } = await lessonAvailability(context, input);
  if (state !== 'available') return null;
  const { userId, courseId, lessonId, timeZone } = LESSON_STEP_SCHEMA.parse(input);
  const course = await requireCourse(context, courseId);
  const { module, lesson } = requireLesson(course, lessonId);
  const enrolment = await enrolmentIn(context, userId, course.id, false);
  if (!enrolment) return null;
  const { enrolledAt } = enrolment;
  const required = course.prerequisiteCourseId
    ? await courseCompletedAt(context, userId, course.prerequisiteCourseId)
    : null;
  const opensOn = lessonOpensOn({
    enrolledAt,
    moduleReleaseAfterDays: module.releaseAfterDays,
    lessonReleaseAfterDays: lesson.releaseAfterDays,
    lessonReleaseOn: lesson.releaseOn,
    timeZone,
  });
  const days = [calendarDateIn(enrolledAt, timeZone), opensOn ?? ''];
  if (required) days.push(calendarDateIn(required, timeZone));
  // `YYYY-MM-DD` sorts as text.
  return days.sort().at(-1) ?? null;
}

/** The video's length in seconds when the caller knows it; the module never reads the video module's tables. */
function durationOf({ kind, videoId }: LessonSummary, durations: Record<string, number>) {
  const seconds = kind === 'video' && videoId ? durations[videoId] : undefined;
  return seconds && seconds > 0 ? seconds : null;
}

/** The student's progress in the course at `now`, for the course page and the home page's "Kontynuuj". */
export async function courseProgress(
  context: TenantContext,
  input: CourseProgressInput,
): Promise<CourseProgress> {
  const {
    userId,
    courseId,
    timeZone,
    durations = {},
    now = new Date(),
  } = COURSE_PROGRESS_SCHEMA.parse(input);
  const course = await requireCourse(context, courseId);
  const enrolment = await enrolmentIn(context, userId, course.id, false);
  const refusal = await courseRefusal(context, course, enrolment, now);
  const rows = enrolment ? await context.em.find(LessonProgress, { enrolment: enrolment.id }) : [];
  const rowOf = new Map(rows.map((row) => [row.lessonId, row]));
  const lessons = programOf(course).map((placed): LessonProgressSummary => {
    const row = rowOf.get(placed.lesson.id);
    const duration = durationOf(placed.lesson, durations);
    return {
      lessonId: placed.lesson.id,
      completed: Boolean(row?.completedAt),
      watchedPercent: duration === null ? null : percentOf(row?.watchedSeconds ?? 0, duration),
      positionSeconds: row?.positionSeconds ?? 0,
      availability: lessonState(refusal, enrolment, placed, timeZone, now),
    };
  });
  const open = lessons.filter((each) => each.availability.state === 'available' && !each.completed);
  const nextLessonId = open[0]?.lessonId ?? null;
  const openIds = new Set(open.map((each) => each.lessonId));
  const [lastWorkedOn] = rows
    .filter((row) => openIds.has(row.lessonId))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const opensOn = lessons
    .flatMap(({ availability }) => (availability.state === 'locked' ? [availability.opensOn] : []))
    .sort()[0];
  const completedCount = lessons.filter((each) => each.completed).length;
  return {
    lessons,
    completedCount,
    total: lessons.length,
    percent: percentOf(completedCount, lessons.length),
    nextLessonId,
    resumeLessonId: lastWorkedOn?.lessonId ?? nextLessonId,
    opensOn: nextLessonId === null ? (opensOn ?? null) : null,
  };
}

interface Step {
  course: CourseDetail;
  placed: Placed;
  enrolment: EnrolmentRow;
  /** Every progress row of the enrolment, `row` included. */
  rows: ProgressRow[];
  row: ProgressRow;
  /** Whether the lesson had no progress row before this step. */
  isNew: boolean;
  now: Date;
}

/** Every progress row of the enrolment with the lesson's own, new when it has none (saved with the next flush). */
async function progressRow(
  { em, tenantId }: TenantContext,
  enrolment: EnrolmentRow,
  lessonId: string,
  now: Date,
): Promise<Pick<Step, 'rows' | 'row' | 'isNew'>> {
  const rows = await em.find(LessonProgress, { enrolment: enrolment.id });
  const existing = rows.find((row) => row.lessonId === lessonId);
  if (existing) return { rows, row: existing, isNew: false };
  const row = em.create(LessonProgress, {
    tenantId,
    enrolment,
    lessonId,
    watchedSeconds: 0,
    positionSeconds: 0,
    completedAt: null,
    updatedAt: now,
  });
  return { rows: [...rows, row], row, isNew: true };
}

/**
 * Starts a student's step in a lesson they may open now, with the enrolment locked and the lesson's progress row
 * (new rows are saved by {@link finishStep}). `check` refuses the lesson before anything is locked.
 */
async function startStep(
  context: TenantContext,
  { userId, courseId, lessonId, timeZone, now }: Omit<LessonStepInput, 'now'> & { now: Date },
  check: (placed: Placed) => void = () => {},
): Promise<Step> {
  const course = await requireCourse(context, courseId);
  const placed = requireLesson(course, lessonId);
  check(placed);
  const enrolment = await enrolmentIn(context, userId, course.id, true);
  const refusal = await courseRefusal(context, course, enrolment, now);
  const state = lessonState(refusal, enrolment, placed, timeZone, now);
  if (!enrolment || state.state !== 'available') throw new EnrolmentError('not-available');
  return {
    course,
    placed,
    enrolment,
    now,
    ...(await progressRow(context, enrolment, lessonId, now)),
  };
}

/** Saves the rows with whether the course is completed by them. */
async function saveCompletion(
  { em }: TenantContext,
  { course, enrolment, rows }: Pick<Step, 'course' | 'enrolment' | 'rows'>,
): Promise<void> {
  const lessonIds = programOf(course).map(({ lesson }) => lesson.id);
  enrolment.completedAt = programCompletion(lessonIds, completionDates(rows)).completedAt;
  await em.flush();
}

/**
 * Saves a step: the lesson's last change, the enrolment's start (once) and last activity, the course's completion
 * (see `programCompletion`) and the active month.
 */
async function finishStep(context: TenantContext, step: Step): Promise<void> {
  const { enrolment, row, now } = step;
  row.updatedAt = now;
  enrolment.startedAt ??= now;
  enrolment.lastActivityAt = now;
  await saveCompletion(context, step);
  await recordActivity(context, enrolment.userId, now);
}

/** Completes the step's lesson, unless it is completed already; {@link finishStep} saves it. */
async function complete(
  context: TenantContext,
  events: EventBus,
  step: Pick<Step, 'row' | 'enrolment' | 'placed' | 'now'>,
): Promise<void> {
  if (step.row.completedAt) return;
  step.row.completedAt = step.now;
  await events.emit(context, lessonCompleted, {
    enrolmentId: step.enrolment.id,
    lessonId: step.placed.lesson.id,
  });
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * A heartbeat of the player in a lesson the student may open now: counts the seconds watched since the previous one
 * (`countedSeconds`: at most 30, and no more than twice the time that passed, so 2x playback counts in full and a
 * burst of reports next to nothing), adds them up to the video's length and keeps the position. A lesson completed by watching completes once
 * {@link WATCH_COMPLETION_RATIO} of the video was watched, and stays completed.
 *
 * A report within {@link HEARTBEAT_MIN_SECONDS} of the lesson's last saved one is answered with the current state
 * and saves nothing (`countedSeconds` 0, `skipped` true): the caller adds its seconds to the next report and sends
 * its position again then.
 *
 * `durationSeconds` must be the video module's stored length, read on the server (`getVideo`), never a value from
 * the request. The result's `countedSeconds` is what the caller passes to the video module's
 * `recordStoragePlayback`.
 */
export async function recordWatch(
  context: TenantContext,
  events: EventBus,
  input: WatchInput,
): Promise<WatchResult> {
  const { positionSeconds, deltaSeconds, durationSeconds, ...lesson } = WATCH_SCHEMA.parse(input);
  const step = await startStep(context, { ...lesson, now: lesson.now ?? new Date() });
  const { row, placed, now } = step;
  const elapsed = step.isNew ? null : (now.getTime() - row.updatedAt.getTime()) / 1000;
  if (elapsed !== null && elapsed < HEARTBEAT_MIN_SECONDS) {
    return {
      watchedPercent: percentOf(row.watchedSeconds, durationSeconds),
      completed: Boolean(row.completedAt),
      countedSeconds: 0,
      skipped: true,
    };
  }
  const counted = countedSeconds(deltaSeconds, elapsed);
  row.watchedSeconds = Math.min(row.watchedSeconds + counted, durationSeconds);
  row.positionSeconds = Math.round(clamp(positionSeconds, 0, durationSeconds));
  const watchedEnough = row.watchedSeconds / durationSeconds >= WATCH_COMPLETION_RATIO;
  if (placed.lesson.completion === 'watch' && watchedEnough) {
    await complete(context, events, step);
  }
  await finishStep(context, step);
  return {
    watchedPercent: percentOf(row.watchedSeconds, durationSeconds),
    completed: Boolean(row.completedAt),
    countedSeconds: counted,
    skipped: false,
  };
}

function manualOnly({ lesson }: Placed): void {
  if (lesson.completion !== 'button') throw new EnrolmentError('not-manual');
}

/** "Ukończ": completes a lesson completed with the button, which the student may open now. */
export async function completeLesson(
  context: TenantContext,
  events: EventBus,
  input: LessonStepInput,
): Promise<void> {
  const { now = new Date(), ...lesson } = LESSON_STEP_SCHEMA.parse(input);
  const step = await startStep(context, { ...lesson, now }, manualOnly);
  await complete(context, events, step);
  await finishStep(context, step);
}

/** Takes back "Ukończ" on a lesson completed with the button; the course is no longer completed then. */
export async function uncompleteLesson(
  context: TenantContext,
  input: LessonStepInput,
): Promise<void> {
  const { now = new Date(), ...lesson } = LESSON_STEP_SCHEMA.parse(input);
  const step = await startStep(context, { ...lesson, now }, manualOnly);
  step.row.completedAt = null;
  await finishStep(context, step);
}

/** The student works on a lesson they may open now, e.g. starts its quiz: "Kontynuuj" leads back to it. */
export async function workOnLesson(context: TenantContext, input: LessonStepInput): Promise<void> {
  const { now = new Date(), ...lesson } = LESSON_STEP_SCHEMA.parse(input);
  await finishStep(context, await startStep(context, { ...lesson, now }));
}

/**
 * Completes a quiz or an assignment of the program that the student passed (ADR 0055, 0056). Whether they may open it now is not asked: an
 * answer can be graded after their access ended, and what they passed is theirs. It is not their activity either.
 * Without an enrolment, or once it left the program, nothing happens.
 */
export async function passLesson(
  context: TenantContext,
  events: EventBus,
  input: PassLessonInput,
): Promise<void> {
  const { userId, courseId, lessonId, now = new Date() } = PASS_LESSON_SCHEMA.parse(input);
  const course = await getCourse(context, courseId);
  if (!course) return;
  const placed = programOf(course).find(({ lesson }) => lesson.id === lessonId);
  if (placed?.lesson.completion !== 'pass') return;
  const enrolment = await enrolmentIn(context, userId, courseId, true);
  if (!enrolment) return;
  const progress = await progressRow(context, enrolment, lessonId, now);
  await complete(context, events, { ...progress, enrolment, placed, now });
  await saveCompletion(context, { ...progress, course, enrolment });
}

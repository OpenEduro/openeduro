import { randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  completionsFor,
  createCourse,
  deleteLesson,
  publishCourse,
  saveLessonContent,
  updateCourseSettings,
  updateLesson,
  type LessonCompletion,
  type LessonKind,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Enrolment,
  EnrolmentError,
  HEARTBEAT_MIN_SECONDS,
  LessonProgress,
  calendarDateIn,
  MAX_PLAYBACK_RATE,
  StudentActivity,
  activeStudents,
  completeLesson,
  courseCompletedAt,
  courseCompletions,
  courseProgress,
  enrolStudent,
  getEnrolment,
  isEnrolled,
  learnedIn,
  passLesson,
  lessonAvailability,
  lessonOpenedOn,
  lessonCompleted,
  recordWatch,
  studentCourses,
  uncompleteLesson,
  workOnLesson,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      Course,
      CourseModule,
      CourseLesson,
      CourseLessonFile,
      CourseLessonImage,
      Enrolment,
      StudentActivity,
      LessonProgress,
    ],
  });
});

afterAll(async () => {
  await db?.drop();
});

const WARSAW = 'Europe/Warsaw';
const NOW = new Date('2026-12-04T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const days = (count: number, from: Date = NOW) => new Date(from.getTime() + count * DAY);
const seconds = (count: number, from: Date = NOW) => new Date(from.getTime() + count * 1000);

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** What was announced, all tests together: look only for a student's own. */
const announced: { name: string; payload: unknown }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload) => {
    announced.push({ name: event.name, payload });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
/** The lessons announced as completed by the student, in order. */
const completionsOf = (s: { enrolmentId: string }) =>
  announced.flatMap(({ name, payload }) => {
    const told = payload as { enrolmentId: string; lessonId: string };
    return name === lessonCompleted.name && told.enrolmentId === s.enrolmentId
      ? [told.lessonId]
      : [];
  });

const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

interface LessonSpec {
  kind?: LessonKind;
  completion?: LessonCompletion;
  days?: number;
  date?: string;
}

interface ModuleSpec {
  days?: number;
  lessons: LessonSpec[];
}

/** A course of `tenantId` with this program, published unless said otherwise; lessons are listed in order. */
async function courseWith(
  tenantId: string,
  modules: ModuleSpec[],
  { publish = true, prerequisite = null }: { publish?: boolean; prerequisite?: string | null } = {},
): Promise<{ courseId: string; lessons: string[] }> {
  const slug = `kurs-${randomUUID().slice(0, 8)}`;
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug,
      language: 'pl',
      start: 'empty',
    });
    if (prerequisite) {
      await updateCourseSettings(ctx, courseId, {
        slug,
        visibility: 'private',
        access: 'lifetime',
        prerequisiteCourseId: prerequisite,
        capacity: null,
      });
    }
    const lessons: string[] = [];
    for (const [index, spec] of modules.entries()) {
      const moduleId = await addModule(
        ctx,
        courseId,
        spec.days === undefined
          ? { title: `Moduł ${index + 1}`, release: 'immediately' }
          : { title: `Moduł ${index + 1}`, release: 'days', days: spec.days },
      );
      for (const lesson of spec.lessons) {
        const kind = lesson.kind ?? 'video';
        const title = `Lekcja ${lessons.length + 1}`;
        const id = await addLesson(ctx, moduleId, { title, kind });
        const fields = {
          title,
          kind,
          completion: lesson.completion ?? completionsFor(kind)[0] ?? 'button',
          freePreview: false,
        } as const;
        await updateLesson(
          ctx,
          id,
          lesson.days !== undefined
            ? { ...fields, release: 'days', days: lesson.days }
            : lesson.date !== undefined
              ? { ...fields, release: 'date', date: lesson.date }
              : { ...fields, release: 'immediately' },
        );
        // A text lesson needs its content before the course is published (PLAN 2.3c).
        if (kind === 'text') {
          await saveLessonContent(ctx, id, {
            revision: 0,
            document: {
              root: { props: {} },
              content: [{ type: 'Text', props: { id: 'T-1', text: '<p>Krok 1</p>' } }],
            },
          });
        }
        lessons.push(id);
      }
    }
    if (publish) await publishCourse(ctx, courseId);
    return { courseId, lessons };
  });
}

const enrol = (
  tenantId: string,
  courseId: string,
  {
    userId = randomUUID(),
    accessUntil = null,
    now = NOW,
  }: { userId?: string; accessUntil?: Date | null; now?: Date } = {},
) =>
  inTenant(tenantId, (ctx) =>
    enrolStudent(ctx, bus, { courseId, userId, accessUntil, welcome: false, now }),
  );

interface Student {
  tenant: string;
  userId: string;
  courseId: string;
  lessons: string[];
  enrolmentId: string;
}

/** A student enrolled at `now` in a new course with this program. */
async function student(
  modules: ModuleSpec[],
  options: { now?: Date; accessUntil?: Date | null; publish?: boolean; tenant?: string } = {},
): Promise<Student> {
  const tenant = options.tenant ?? randomUUID();
  const { courseId, lessons } = await courseWith(tenant, modules, {
    publish: options.publish ?? true,
  });
  const userId = randomUUID();
  const enrolmentId = await enrol(tenant, courseId, {
    userId,
    now: options.now ?? NOW,
    accessUntil: options.accessUntil ?? null,
  });
  return { tenant, userId, courseId, lessons, enrolmentId };
}

const availability = (s: Student, lessonId: string, now: Date = NOW, timeZone = WARSAW) =>
  inTenant(s.tenant, (ctx) =>
    lessonAvailability(ctx, { userId: s.userId, courseId: s.courseId, lessonId, timeZone, now }),
  );

const watch = (
  s: Student,
  lessonId: string,
  {
    delta = 15,
    position = 0,
    duration = 100,
    now = NOW,
  }: { delta?: number; position?: number; duration?: number; now?: Date } = {},
) =>
  inTenant(s.tenant, (ctx) =>
    recordWatch(ctx, bus, {
      userId: s.userId,
      courseId: s.courseId,
      lessonId,
      timeZone: WARSAW,
      positionSeconds: position,
      deltaSeconds: delta,
      durationSeconds: duration,
      now,
    }),
  );

const complete = (s: Student, lessonId: string, now: Date = NOW) =>
  inTenant(s.tenant, (ctx) =>
    completeLesson(ctx, bus, {
      userId: s.userId,
      courseId: s.courseId,
      lessonId,
      timeZone: WARSAW,
      now,
    }),
  );

const uncomplete = (s: Student, lessonId: string, now: Date = NOW) =>
  inTenant(s.tenant, (ctx) =>
    uncompleteLesson(ctx, {
      userId: s.userId,
      courseId: s.courseId,
      lessonId,
      timeZone: WARSAW,
      now,
    }),
  );

const progressOf = (
  s: Student,
  { now = NOW, durations = {} }: { now?: Date; durations?: Record<string, number> } = {},
) =>
  inTenant(s.tenant, (ctx) =>
    courseProgress(ctx, {
      userId: s.userId,
      courseId: s.courseId,
      timeZone: WARSAW,
      durations,
      now,
    }),
  );

const progressRows = (s: Student) =>
  inTenant(s.tenant, (ctx) => ctx.em.find(LessonProgress, { enrolment: s.enrolmentId }));

const enrolmentOf = (s: Student) => inTenant(s.tenant, (ctx) => getEnrolment(ctx, s.enrolmentId));

describe('whether a student may open a lesson (mockup Lesson: drip, no access, prerequisite)', () => {
  it('opens a lesson without release rules to a student of a published course', async () => {
    const s = await student([{ lessons: [{}] }]);

    expect(await availability(s, s.lessons[0] ?? '')).toEqual({ state: 'available' });
  });

  it("refuses a lesson that is not the course's as not found", async () => {
    const s = await student([{ lessons: [{}] }]);
    const other = await courseWith(s.tenant, [{ lessons: [{}] }]);
    const foreign = await courseWith(randomUUID(), [{ lessons: [{}] }]);

    for (const lessonId of [other.lessons[0] ?? '', foreign.lessons[0] ?? '', randomUUID(), 'x']) {
      const refused = await refusal(availability(s, lessonId));
      expect(refused).toBeInstanceOf(EnrolmentError);
      expect(refused).toMatchObject({ code: 'not-found' });
    }
    const noCourse = await refusal(
      inTenant(s.tenant, (ctx) =>
        lessonAvailability(ctx, {
          userId: s.userId,
          courseId: foreign.courseId,
          lessonId: foreign.lessons[0] ?? '',
          timeZone: WARSAW,
          now: NOW,
        }),
      ),
    );
    expect(noCourse).toMatchObject({ code: 'not-found' });
  });

  it('gives no access without an enrolment, after access ended, and in a course that is not published', async () => {
    const s = await student([{ lessons: [{}] }], { accessUntil: days(5) });
    const draft = await student([{ lessons: [{}] }], { publish: false });
    const lessonId = s.lessons[0] ?? '';

    expect(await availability({ ...s, userId: randomUUID() }, lessonId)).toEqual({
      state: 'no-access',
      expiredAt: null,
    });
    expect(await availability(s, lessonId, days(4))).toEqual({ state: 'available' });
    expect(await availability(s, lessonId, days(5))).toEqual({
      state: 'no-access',
      expiredAt: days(5),
    });
    expect(await availability(draft, draft.lessons[0] ?? '')).toEqual({
      state: 'no-access',
      expiredAt: null,
    });
  });

  it('waits for the prerequisite course until the student completed it', async () => {
    const tenant = randomUUID();
    const first = await student([{ lessons: [{ kind: 'text' }] }], { tenant });
    const { courseId, lessons } = await courseWith(tenant, [{ lessons: [{}] }], {
      prerequisite: first.courseId,
    });
    const enrolmentId = await enrol(tenant, courseId, { userId: first.userId });
    const second: Student = { tenant, userId: first.userId, courseId, lessons, enrolmentId };
    const stranger: Student = { ...second, userId: randomUUID() };
    await enrol(tenant, courseId, { userId: stranger.userId });

    expect(await availability(second, lessons[0] ?? '')).toEqual({
      state: 'prerequisite',
      courseId: first.courseId,
    });
    expect(await availability(stranger, lessons[0] ?? '')).toEqual({
      state: 'prerequisite',
      courseId: first.courseId,
    });
    await complete(first, first.lessons[0] ?? '');
    expect(await availability(second, lessons[0] ?? '')).toEqual({ state: 'available' });
  });

  it('locks a dripped lesson until midnight of its day in the platform time zone', async () => {
    // Enrolled at 23:30 in Warsaw on 4 December (22:30 UTC).
    const s = await student(
      [{ lessons: [{}, { days: 3 }, { date: '2027-01-15' }] }, { days: 7, lessons: [{ days: 2 }] }],
      { now: new Date('2026-12-04T22:30:00Z') },
    );
    const [open, threeDays, onDate, inModule] = s.lessons.map((id) => id);

    expect(await availability(s, open ?? '')).toEqual({ state: 'available' });
    expect(await availability(s, threeDays ?? '')).toEqual({
      state: 'locked',
      opensOn: '2026-12-07',
    });
    expect(await availability(s, onDate ?? '')).toEqual({ state: 'locked', opensOn: '2027-01-15' });
    expect(await availability(s, inModule ?? '')).toEqual({
      state: 'locked',
      opensOn: '2026-12-11',
    });
    // Midnight of 7 December in Warsaw is 23:00 UTC on the 6th.
    expect(await availability(s, threeDays ?? '', new Date('2026-12-06T22:59:59Z'))).toMatchObject({
      state: 'locked',
    });
    expect(await availability(s, threeDays ?? '', new Date('2026-12-06T23:00:00Z'))).toEqual({
      state: 'available',
    });
    expect(await availability(s, threeDays ?? '', new Date('2026-12-06T23:00:00Z'), 'UTC')).toEqual(
      { state: 'locked', opensOn: '2026-12-07' },
    );
  });

  it('tells the day a lesson opened: the latest of enrolment, release and the course required before', async () => {
    const opened = (s: Student, lessonId: string, now: Date) =>
      inTenant(s.tenant, (ctx) =>
        lessonOpenedOn(ctx, {
          userId: s.userId,
          courseId: s.courseId,
          lessonId,
          timeZone: WARSAW,
          now,
        }),
      );
    const day = (count: number) => calendarDateIn(days(count), WARSAW);
    const first = await student([{ lessons: [{ kind: 'text' }, { kind: 'text', days: 5 }] }]);
    const [atOnce = '', dripped = ''] = first.lessons;
    expect(await opened(first, atOnce, days(9))).toBe(day(0));
    expect(await opened(first, dripped, days(9))).toBe(day(5));
    expect(await opened(first, dripped, days(1))).toBeNull();
    expect(await opened({ ...first, userId: randomUUID() }, atOnce, days(9))).toBeNull();

    const next = await courseWith(first.tenant, [{ lessons: [{ kind: 'text' }] }], {
      prerequisite: first.courseId,
    });
    await enrol(first.tenant, next.courseId, { userId: first.userId, now: NOW, accessUntil: null });
    const second = { ...first, courseId: next.courseId, lessons: next.lessons };
    expect(await opened(second, next.lessons[0] ?? '', days(9))).toBeNull();
    await complete(first, atOnce, days(6));
    await complete(first, dripped, days(7));
    expect(await opened(second, next.lessons[0] ?? '', days(9))).toBe(day(7));
  });

  it('checks access before the prerequisite and the prerequisite before the drip', async () => {
    const tenant = randomUUID();
    const first = await courseWith(tenant, [{ lessons: [{}] }]);
    const { courseId, lessons } = await courseWith(tenant, [{ lessons: [{ days: 3 }] }], {
      prerequisite: first.courseId,
    });
    const userId = randomUUID();
    const enrolmentId = await enrol(tenant, courseId, { userId, accessUntil: days(1) });
    const s: Student = { tenant, userId, courseId, lessons, enrolmentId };

    expect(await availability(s, lessons[0] ?? '')).toEqual({
      state: 'prerequisite',
      courseId: first.courseId,
    });
    expect(await availability(s, lessons[0] ?? '', days(2))).toEqual({
      state: 'no-access',
      expiredAt: days(1),
    });
  });
});

describe('watching a video lesson (heartbeats of the player)', () => {
  it('adds the watched seconds and keeps the position, capped at the video', async () => {
    const s = await student([{ lessons: [{}] }]);
    const lessonId = s.lessons[0] ?? '';

    expect(await watch(s, lessonId, { delta: 15, position: 15 })).toEqual({
      watchedPercent: 15,
      completed: false,
      countedSeconds: 15,
      skipped: false,
    });
    // A heartbeat adds at most 30 seconds, never less than nothing.
    expect(await watch(s, lessonId, { delta: 600, position: 45, now: seconds(40) })).toEqual({
      watchedPercent: 45,
      completed: false,
      countedSeconds: 30,
      skipped: false,
    });
    expect(await watch(s, lessonId, { delta: -50, position: -3, now: seconds(55) })).toEqual({
      watchedPercent: 45,
      completed: false,
      countedSeconds: 0,
      skipped: false,
    });
    const [row] = await progressRows(s);
    expect(row).toMatchObject({ lessonId, watchedSeconds: 45, positionSeconds: 0 });

    await watch(s, lessonId, { delta: 30, position: 500, duration: 60, now: seconds(90) });
    const [capped] = await progressRows(s);
    expect(capped).toMatchObject({ watchedSeconds: 60, positionSeconds: 60 });
  });

  it('counts no more than the time that passed since the previous report', async () => {
    const s = await student([{ lessons: [{}] }]);
    const lessonId = s.lessons[0] ?? '';
    const report = (delta: number, at: number) =>
      watch(s, lessonId, { delta, duration: 600, now: seconds(at) });

    // The first report counts what it says, up to 30 seconds.
    expect(await report(30, 0)).toMatchObject({ countedSeconds: 30 });
    // Twenty reports within the next second count nothing and write nothing: no ten-minute lesson completes that way.
    for (let beat = 1; beat <= 20; beat++) {
      expect(await report(30, beat * 0.05)).toEqual({
        watchedPercent: 5,
        completed: false,
        countedSeconds: 0,
        skipped: true,
      });
    }
    expect(await progressRows(s)).toEqual([
      expect.objectContaining({ watchedSeconds: 30, updatedAt: seconds(0) }),
    ]);
    expect(await enrolmentOf(s)).toMatchObject({ lastActivityAt: seconds(0) });
    // Within 5 seconds of the last saved report nothing is saved; the time is counted by the next report instead.
    expect(await report(30, 4.9)).toMatchObject({ countedSeconds: 0, skipped: true });
    // A report counts at most twice the time since the previous saved one (2x playback), plus a little slack.
    expect(await report(30, 5)).toMatchObject({ countedSeconds: 15, skipped: false });
    expect(await report(15, 20)).toMatchObject({ countedSeconds: 15 });
    expect(await report(15, 20)).toMatchObject({ countedSeconds: 0, watchedPercent: 10 });
  });

  it('completes a lesson watched at double speed, and counts a faster one only up to that', async () => {
    const double = await student([{ lessons: [{}] }]);
    const triple = await student([{ lessons: [{}] }]);
    const report = (s: Student, delta: number, at: number) =>
      watch(s, s.lessons[0] ?? '', { delta, duration: 600, now: seconds(at) });

    expect(MAX_PLAYBACK_RATE).toBe(2);
    expect(HEARTBEAT_MIN_SECONDS).toBe(5);
    // At 2x a report every 15 seconds says 30 seconds of video: a ten-minute video completes in about five minutes.
    const results = [];
    for (let beat = 0; beat < 18; beat++) results.push(await report(double, 30, beat * 15));
    expect(results.map((result) => result.countedSeconds)).toEqual(Array(18).fill(30));
    expect(results.at(-1)).toMatchObject({ watchedPercent: 90, completed: true });
    // At 3x a report every 10 seconds says 30 seconds: only 25 of them count (2 x 10 + 5).
    await report(triple, 30, 0);
    for (let beat = 1; beat <= 5; beat++) {
      expect(await report(triple, 30, beat * 10)).toMatchObject({ countedSeconds: 25 });
    }
    expect((await progressRows(triple))[0]?.watchedSeconds).toBe(155);
  });

  it('refuses a video longer than the video module takes, or a position beyond it', async () => {
    const s = await student([{ lessons: [{}] }]);
    const tooLong = 72 * 60 * 60 + 1;

    await expect(watch(s, s.lessons[0] ?? '', { duration: tooLong })).rejects.toBeInstanceOf(
      ZodError,
    );
    await expect(watch(s, s.lessons[0] ?? '', { position: tooLong })).rejects.toBeInstanceOf(
      ZodError,
    );
    expect(await progressRows(s)).toEqual([]);
  });

  it('completes a lesson completed by watching at 90% of its video, and keeps it completed', async () => {
    const s = await student([{ lessons: [{}, {}] }]);
    const lessonId = s.lessons[0] ?? '';

    for (const [beat, delta] of [30, 30, 29].entries()) {
      await watch(s, lessonId, { delta, now: seconds(beat * 30) });
    }
    expect(await watch(s, lessonId, { delta: 0, now: seconds(70) })).toEqual({
      watchedPercent: 89,
      completed: false,
      countedSeconds: 0,
      skipped: false,
    });
    expect(await watch(s, lessonId, { delta: 1, now: seconds(80) })).toEqual({
      watchedPercent: 90,
      completed: true,
      countedSeconds: 1,
      skipped: false,
    });
    expect(await watch(s, lessonId, { delta: 5, now: seconds(90) })).toEqual({
      watchedPercent: 95,
      completed: true,
      countedSeconds: 5,
      skipped: false,
    });
    const [row] = await progressRows(s);
    expect(row?.completedAt).toEqual(seconds(80));
  });

  it('never completes a lesson completed with the button by watching', async () => {
    const s = await student([{ lessons: [{ completion: 'button' }] }]);

    for (let beat = 0; beat < 4; beat++) {
      await watch(s, s.lessons[0] ?? '', { delta: 30, now: seconds(beat * 30) });
    }

    // Watching again still counts as watch time, while the share watched stays whole.
    expect(await watch(s, s.lessons[0] ?? '', { delta: 30, now: seconds(120) })).toEqual({
      watchedPercent: 100,
      completed: false,
      countedSeconds: 30,
      skipped: false,
    });
  });

  it('records nothing for a lesson the student may not open', async () => {
    const locked = await student([{ lessons: [{ days: 3 }] }]);
    const ended = await student([{ lessons: [{}] }], { accessUntil: days(1) });

    const tooEarly = await refusal(watch(locked, locked.lessons[0] ?? ''));
    const tooLate = await refusal(watch(ended, ended.lessons[0] ?? '', { now: days(2) }));
    const stranger = await refusal(
      watch({ ...ended, userId: randomUUID() }, ended.lessons[0] ?? ''),
    );

    for (const refused of [tooEarly, tooLate, stranger]) {
      expect(refused).toBeInstanceOf(EnrolmentError);
      expect(refused).toMatchObject({ code: 'not-available' });
    }
    expect(await progressRows(locked)).toEqual([]);
    expect(await progressRows(ended)).toEqual([]);
    expect(await enrolmentOf(locked)).toMatchObject({ startedAt: null, lastActivityAt: null });
  });

  it('marks the course started once and the last activity on every heartbeat, and the month active', async () => {
    const s = await student([{ lessons: [{}] }]);

    await watch(s, s.lessons[0] ?? '', { now: seconds(10) });
    await watch(s, s.lessons[0] ?? '', { now: seconds(25) });

    expect(await enrolmentOf(s)).toMatchObject({
      startedAt: seconds(10),
      lastActivityAt: seconds(25),
      completedAt: null,
    });
    expect(await inTenant(s.tenant, (ctx) => activeStudents(ctx, '2026-12'))).toBe(1);
  });

  it('counts the same stretch of time once when reports arrive at once (e.g. two tabs)', async () => {
    const s = await student([{ lessons: [{}] }]);
    await watch(s, s.lessons[0] ?? '', { delta: 10, duration: 1000 });

    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        watch(s, s.lessons[0] ?? '', { delta: 15, duration: 1000, now: seconds(15) }),
      ),
    );

    expect(results.map((result) => result.countedSeconds).sort()).toEqual([0, 0, 0, 0, 0, 15]);
    expect(results.filter((result) => result.skipped)).toHaveLength(5);
    expect((await progressRows(s))[0]?.watchedSeconds).toBe(25);
  });
});

describe('completing a lesson with the button ("Ukończ")', () => {
  it('completes and uncompletes a lesson completed with the button', async () => {
    const s = await student([{ lessons: [{ kind: 'text' }, { kind: 'text' }] }]);
    const lessonId = s.lessons[0] ?? '';

    await complete(s, lessonId, seconds(5));
    await complete(s, lessonId, seconds(9));
    expect(await progressRows(s)).toEqual([
      expect.objectContaining({ lessonId, completedAt: seconds(5) }),
    ]);
    expect(await enrolmentOf(s)).toMatchObject({
      startedAt: seconds(5),
      lastActivityAt: seconds(9),
    });

    await uncomplete(s, lessonId, seconds(20));
    expect(await progressRows(s)).toEqual([
      expect.objectContaining({ lessonId, completedAt: null }),
    ]);
    expect(await enrolmentOf(s)).toMatchObject({ lastActivityAt: seconds(20) });
  });

  it('refuses a lesson completed by watching, and a lesson the student may not open', async () => {
    const s = await student([{ lessons: [{}, { kind: 'text', days: 2 }] }]);
    const [video, dripped] = s.lessons;

    const byWatching = await refusal(complete(s, video ?? ''));
    const undoWatching = await refusal(uncomplete(s, video ?? ''));
    const tooEarly = await refusal(complete(s, dripped ?? ''));
    const notFound = await refusal(complete(s, randomUUID()));

    expect(byWatching).toMatchObject({ code: 'not-manual' });
    expect(undoWatching).toMatchObject({ code: 'not-manual' });
    expect(tooEarly).toMatchObject({ code: 'not-available' });
    expect(notFound).toMatchObject({ code: 'not-found' });
    expect(await progressRows(s)).toEqual([]);
  });

  it('completes the course once every lesson of its current program is completed', async () => {
    const s = await student([{ lessons: [{}, { kind: 'text' }] }]);
    const [video, text] = s.lessons;

    await complete(s, text ?? '', seconds(1));
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: null });
    for (const beat of [1, 2, 3])
      await watch(s, video ?? '', { delta: 30, now: seconds(beat * 30) });
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: seconds(90) });
    // Watching it again keeps the day it was completed.
    await watch(s, video ?? '', { delta: 10, now: seconds(200) });
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: seconds(90) });

    await uncomplete(s, text ?? '', seconds(300));
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: null });
    await complete(s, text ?? '', seconds(400));
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: seconds(400) });

    // A lesson added later makes the course incomplete again at the next step.
    await inTenant(s.tenant, async (ctx) => {
      const [module] = await ctx.em.find(CourseModule, { course: s.courseId });
      await addLesson(ctx, module?.id ?? '', { title: 'Nowa lekcja', kind: 'text' });
    });
    await complete(s, text ?? '', seconds(500));
    expect(await enrolmentOf(s)).toMatchObject({ completedAt: null });
  });

  it('completes the course when its last two lessons are completed at once', async () => {
    const s = await student([{ lessons: [{ kind: 'text' }, { kind: 'text' }] }]);

    await Promise.all(s.lessons.map((lessonId) => complete(s, lessonId)));

    expect(await enrolmentOf(s)).toMatchObject({ completedAt: NOW });
  });
});

describe('a quiz of the program (ADR 0055)', () => {
  const pass = (s: Student, lessonId: string, now: Date = NOW, tenant = s.tenant) =>
    inTenant(tenant, (ctx) =>
      passLesson(ctx, bus, { userId: s.userId, courseId: s.courseId, lessonId, now }),
    );
  const twoLessons: ModuleSpec[] = [{ lessons: [{ completion: 'button' }, { kind: 'quiz' }] }];

  it('is completed by passing it, never with the button, and is told once', async () => {
    const s = await student(twoLessons);
    const [first = '', quiz = ''] = s.lessons;
    expect(await refusal(complete(s, quiz))).toMatchObject({ code: 'not-manual' });
    await complete(s, first);
    await pass(s, quiz, seconds(60));
    await pass(s, quiz, seconds(90));
    expect((await progressOf(s)).percent).toBe(100);
    expect((await enrolmentOf(s))?.completedAt).toEqual(seconds(60));
    expect(completionsOf(s)).toEqual([first, quiz]);
  });

  it('counts when it is graded after the access ended, without making the student active', async () => {
    const s = await student(twoLessons, { accessUntil: days(1) });
    const quiz = s.lessons[1] ?? '';
    await pass(s, quiz, days(3));
    expect((await progressRows(s)).map(({ completedAt }) => completedAt)).toEqual([days(3)]);
    expect((await enrolmentOf(s))?.lastActivityAt).toBeNull();
  });

  it('changes nothing for another lesson, a stranger or another platform', async () => {
    const s = await student(twoLessons);
    const [first = '', quiz = ''] = s.lessons;
    await pass(s, first);
    await pass({ ...s, userId: randomUUID() }, quiz);
    await pass(s, quiz, NOW, randomUUID());
    await pass(s, randomUUID());
    expect(await progressRows(s)).toEqual([]);
  });

  it('is what "Kontynuuj" leads to once it was started, if it is open', async () => {
    const s = await student([{ lessons: [{}, { kind: 'quiz' }, { kind: 'quiz', days: 5 }] }]);
    const [, open = '', locked = ''] = s.lessons;
    const work = (lessonId: string) =>
      inTenant(s.tenant, (ctx) =>
        workOnLesson(ctx, {
          userId: s.userId,
          courseId: s.courseId,
          lessonId,
          timeZone: WARSAW,
          now: NOW,
        }),
      );
    await work(open);
    expect((await progressOf(s)).resumeLessonId).toBe(open);
    expect((await enrolmentOf(s))?.startedAt).toEqual(NOW);
    expect(await refusal(work(locked))).toMatchObject({ code: 'not-available' });
  });
});

describe('what others learn about the progress (ADR 0053)', () => {
  it('announces a lesson once each time it is completed, whichever way', async () => {
    const s = await student([{ lessons: [{ completion: 'button' }, { completion: 'watch' }] }]);
    const [button = '', video = ''] = s.lessons;

    await complete(s, button);
    await complete(s, button);
    expect(completionsOf(s)).toEqual([button]);
    await uncomplete(s, button);
    expect(completionsOf(s)).toEqual([button]);
    await complete(s, button);
    expect(completionsOf(s)).toEqual([button, button]);

    await watch(s, video, { delta: 30, duration: 60 });
    expect(completionsOf(s)).toHaveLength(2);
    await watch(s, video, { delta: 30, duration: 60, now: seconds(30) });
    await watch(s, video, { delta: 30, duration: 60, now: seconds(60) });
    expect(completionsOf(s)).toEqual([button, button, video]);
  });

  it('tells how much of the course and which lessons a student completed', async () => {
    const lessons = [1, 2, 3].map(() => ({ completion: 'button' as const }));
    const s = await student([{ lessons }]);
    const [first = '', second = ''] = s.lessons;
    const learned = (tenant: string, userId = s.userId) =>
      inTenant(tenant, (ctx) => learnedIn(ctx, userId, s.courseId));

    expect(await learned(s.tenant)).toEqual({ percent: 0, lessonIds: new Set() });
    await complete(s, first);
    await complete(s, second);

    expect(await learned(s.tenant)).toEqual({
      percent: 66,
      lessonIds: new Set([first, second]),
    });
    for (const nobody of [learned(randomUUID()), learned(s.tenant, randomUUID())]) {
      expect(await nobody).toEqual({ percent: 0, lessonIds: new Set() });
    }
  });
});

describe("a course's completion follows its current program", () => {
  const coursesOf = (tenant: string, userId: string) =>
    inTenant(tenant, (ctx) => studentCourses(ctx, userId, { now: NOW }));

  it('is completed no more once a lesson is added, and locks the course that requires it again', async () => {
    const tenant = randomUUID();
    const first = await student([{ lessons: [{ kind: 'text' }] }], { tenant });
    const { courseId, lessons } = await courseWith(tenant, [{ lessons: [{}] }], {
      prerequisite: first.courseId,
    });
    const enrolmentId = await enrol(tenant, courseId, { userId: first.userId });
    const second: Student = { tenant, userId: first.userId, courseId, lessons, enrolmentId };
    await complete(first, first.lessons[0] ?? '', seconds(5));
    const firstCourse = async () =>
      (await coursesOf(tenant, first.userId)).find((each) => each.courseId === first.courseId);

    expect(await firstCourse()).toMatchObject({ percent: 100, completedAt: seconds(5) });
    expect(await availability(second, lessons[0] ?? '')).toEqual({ state: 'available' });

    // The creator adds a lesson; the student does nothing.
    await inTenant(tenant, async (ctx) => {
      const [module] = await ctx.em.find(CourseModule, { course: first.courseId });
      await addLesson(ctx, module?.id ?? '', { title: 'Nowa lekcja', kind: 'text' });
    });

    expect(await firstCourse()).toMatchObject({ percent: 50, completedAt: null });
    expect(await availability(second, lessons[0] ?? '')).toEqual({
      state: 'prerequisite',
      courseId: first.courseId,
    });
  });

  it('is completed once the lessons left are all completed, from the last completion', async () => {
    const tenant = randomUUID();
    const first = await student([{ lessons: [{ kind: 'text' }, { kind: 'text' }] }], { tenant });
    const { courseId, lessons } = await courseWith(tenant, [{ lessons: [{}] }], {
      prerequisite: first.courseId,
    });
    const enrolmentId = await enrol(tenant, courseId, { userId: first.userId });
    const second: Student = { tenant, userId: first.userId, courseId, lessons, enrolmentId };
    await complete(first, first.lessons[0] ?? '', seconds(5));

    await inTenant(tenant, (ctx) => deleteLesson(ctx, bus, first.lessons[1] ?? ''));

    expect(
      (await coursesOf(tenant, first.userId)).find((each) => each.courseId === first.courseId),
    ).toMatchObject({ percent: 100, completedAt: seconds(5) });
    expect(await availability(second, lessons[0] ?? '')).toEqual({ state: 'available' });
  });
});

describe('everybody who completed a course (ADR 0057)', () => {
  it('is listed with when, also after the access ended, and not before the last lesson', async () => {
    const tenant = randomUUID();
    const first = await student([{ lessons: [{ kind: 'text' }, { kind: 'text' }] }], { tenant });
    const { courseId, lessons } = first;
    const [one = '', two = ''] = lessons;
    const another = async (): Promise<Student> => {
      const userId = randomUUID();
      return { ...first, userId, enrolmentId: await enrol(tenant, courseId, { userId }) };
    };
    const half = await another();
    const earlier = await another();
    await complete(first, one, seconds(5));
    await complete(half, one, seconds(1));
    await complete(earlier, one, seconds(2));
    await complete(earlier, two, seconds(3));
    await complete(first, two, seconds(9));
    await inTenant(tenant, (ctx) =>
      ctx.em.nativeUpdate(Enrolment, { id: earlier.enrolmentId }, { accessUntil: days(-1) }),
    );

    await inTenant(tenant, async (ctx) => {
      expect(await courseCompletions(ctx, courseId)).toEqual([
        { userId: earlier.userId, completedAt: seconds(3) },
        { userId: first.userId, completedAt: seconds(9) },
      ]);
      expect(await courseCompletedAt(ctx, earlier.userId, courseId)).toEqual(seconds(3));
      expect(await courseCompletedAt(ctx, half.userId, courseId)).toBeNull();
      expect(await isEnrolled(ctx, earlier.userId, courseId)).toBe(true);
      expect(await isEnrolled(ctx, randomUUID(), courseId)).toBe(false);
      expect(await isEnrolled(ctx, 'nobody', courseId)).toBe(false);
      expect(await courseCompletions(ctx, randomUUID())).toEqual([]);
    });
  });
});

describe("a student's progress in a course (mockups StudentHome, StudentCourse)", () => {
  it('starts at the first lesson with nothing completed', async () => {
    const s = await student([
      { lessons: [{}, { kind: 'text' }] },
      { lessons: [{ kind: 'audio' }] },
    ]);

    const progress = await progressOf(s);

    expect(progress).toEqual({
      lessons: s.lessons.map((lessonId) => ({
        lessonId,
        completed: false,
        watchedPercent: null,
        positionSeconds: 0,
        availability: { state: 'available' },
      })),
      completedCount: 0,
      total: 3,
      percent: 0,
      nextLessonId: s.lessons[0],
      resumeLessonId: s.lessons[0],
      opensOn: null,
    });
  });

  it('counts completed lessons, shows how much of each video was watched and where to resume', async () => {
    const s = await student([{ lessons: [{}, {}, { kind: 'text' }, {}] }]);
    const [first, second, third, fourth] = s.lessons;
    const videoIds = await inTenant(s.tenant, async (ctx) => {
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      for (const [index, lessonId] of [first, second, fourth].entries()) {
        await ctx.em.nativeUpdate(CourseLesson, { id: lessonId }, { videoId: ids[index] });
      }
      return ids;
    });
    for (const beat of [1, 2, 3, 4]) {
      await watch(s, first ?? '', { delta: 25, position: beat * 25, now: seconds(beat * 25) });
    }
    await watch(s, fourth ?? '', { delta: 20, position: 20, duration: 200, now: seconds(10) });
    await watch(s, second ?? '', { delta: 30, position: 31, now: seconds(20) });
    await complete(s, third ?? '', seconds(30));

    const progress = await progressOf(s, {
      durations: { [videoIds[0] ?? '']: 100, [videoIds[1] ?? '']: 100, [videoIds[2] ?? '']: 200 },
    });

    expect(progress.lessons).toEqual([
      expect.objectContaining({ lessonId: first, completed: true, watchedPercent: 100 }),
      expect.objectContaining({
        lessonId: second,
        completed: false,
        watchedPercent: 30,
        positionSeconds: 31,
      }),
      expect.objectContaining({ lessonId: third, completed: true, watchedPercent: null }),
      expect.objectContaining({ lessonId: fourth, completed: false, watchedPercent: 10 }),
    ]);
    expect(progress).toMatchObject({
      completedCount: 2,
      total: 4,
      percent: 50,
      nextLessonId: second,
      resumeLessonId: second,
      opensOn: null,
    });
    // The video watched last is where the student resumes; the next lesson stays the first one not completed.
    await watch(s, fourth ?? '', { delta: 5, position: 25, duration: 200, now: seconds(40) });
    expect(await progressOf(s)).toMatchObject({ nextLessonId: second, resumeLessonId: fourth });
    // A video of unknown length shows no share watched.
    expect((await progressOf(s)).lessons[1]).toMatchObject({ watchedPercent: null });
  });

  it('skips locked lessons and says when the next one opens once nothing is left to take', async () => {
    const s = await student([
      { lessons: [{ kind: 'text' }, { kind: 'text', days: 5 }] },
      { days: 2, lessons: [{ kind: 'text' }] },
    ]);
    const [open, inFiveDays, inTwoDays] = s.lessons;

    expect(await progressOf(s)).toMatchObject({
      lessons: [
        expect.objectContaining({ lessonId: open, availability: { state: 'available' } }),
        expect.objectContaining({
          lessonId: inFiveDays,
          availability: { state: 'locked', opensOn: '2026-12-09' },
        }),
        expect.objectContaining({
          lessonId: inTwoDays,
          availability: { state: 'locked', opensOn: '2026-12-06' },
        }),
      ],
      nextLessonId: open,
      opensOn: null,
    });
    await complete(s, open ?? '');
    expect(await progressOf(s)).toMatchObject({
      nextLessonId: null,
      resumeLessonId: null,
      opensOn: '2026-12-06',
      percent: 33,
    });
    expect(await progressOf(s, { now: days(2) })).toMatchObject({
      nextLessonId: inTwoDays,
      opensOn: null,
    });
  });

  it('opens nothing without access or before the prerequisite', async () => {
    const s = await student([{ lessons: [{}, {}] }], { accessUntil: days(1) });

    const progress = await progressOf(s, { now: days(1) });

    expect(progress).toMatchObject({
      completedCount: 0,
      total: 2,
      nextLessonId: null,
      resumeLessonId: null,
      opensOn: null,
    });
    expect(progress.lessons.map((lesson) => lesson.availability)).toEqual([
      { state: 'no-access', expiredAt: days(1) },
      { state: 'no-access', expiredAt: days(1) },
    ]);
    await expect(
      inTenant(s.tenant, (ctx) =>
        courseProgress(ctx, {
          userId: s.userId,
          courseId: randomUUID(),
          timeZone: WARSAW,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('lesson progress of the enrolments module', () => {
  it('isolates lesson progress between platforms (CLAUDE.md invariant 3)', async () => {
    const owner = randomUUID();
    const s = await student([{ lessons: [{}] }], { tenant: owner });

    await expectTenantIsolation({
      orm: db.orm,
      entity: LessonProgress,
      owner,
      makeData: () => ({ enrolment: s.enrolmentId, lessonId: randomUUID() }),
    });
  });
});

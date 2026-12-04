import { randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseModule,
  createCourse,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Enrolment,
  EnrolmentError,
  LessonProgress,
  StudentActivity,
  courseStudents,
  enrolStudent,
  enrolmentsModule,
  exportEnrolments,
  getEnrolment,
  hasCourseAccess,
  studentCourses,
  studentEnrolled,
  type StudentStatus,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [Course, CourseModule, CourseLesson, CourseLessonFile, Enrolment, StudentActivity],
  });
});

afterAll(async () => {
  await db?.drop();
});

const NOW = new Date('2026-12-04T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const days = (count: number, from: Date = NOW) => new Date(from.getTime() + count * DAY);

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

function recordingBus(): EventBus & { emitted: { name: string; payload: unknown }[] } {
  const emitted: { name: string; payload: unknown }[] = [];
  return {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

const bus = recordingBus();

/** A course of `tenantId`, with a capacity when given. */
async function course(tenantId: string, capacity: number | null = null): Promise<string> {
  const slug = `kurs-${randomUUID().slice(0, 8)}`;
  return inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug,
      language: 'pl',
      start: 'empty',
    });
    await updateCourseSettings(ctx, id, {
      slug,
      visibility: 'private',
      access: 'lifetime',
      prerequisiteCourseId: null,
      capacity,
    });
    return id;
  });
}

interface Enrol {
  userId?: string;
  accessUntil?: Date | null;
  welcome?: boolean;
  now?: Date;
  events?: EventBus;
}

const enrol = (
  tenantId: string,
  courseId: string,
  {
    userId = randomUUID(),
    accessUntil = null,
    welcome = true,
    now = NOW,
    events = bus,
  }: Enrol = {},
) =>
  inTenant(tenantId, (ctx) =>
    enrolStudent(ctx, events, { courseId, userId, accessUntil, welcome, now }),
  );

const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

/** Progress the student area records (2.3b), set directly here. */
const progress = (
  tenantId: string,
  id: string,
  facts: { startedAt?: Date | null; completedAt?: Date | null; lastActivityAt?: Date | null },
) => inTenant(tenantId, (ctx) => ctx.em.nativeUpdate(Enrolment, { id }, facts));

describe('adding a student to a course (mockup CourseStudents "Dodaj kursanta")', () => {
  it('enrols the student and announces it with ids only, in the same transaction', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    const events = recordingBus();

    const id = await enrol(tenant, courseId, {
      userId,
      accessUntil: days(30),
      welcome: false,
      events,
    });

    expect(events.emitted).toEqual([
      { name: 'enrolments.student-enrolled', payload: { enrolmentId: id, welcome: false } },
    ]);
    expect(await inTenant(tenant, (ctx) => getEnrolment(ctx, id))).toEqual({
      id,
      courseId,
      userId,
      source: 'manual',
      enrolledAt: NOW,
      accessUntil: days(30),
      startedAt: null,
      completedAt: null,
      lastActivityAt: null,
    });
  });

  it('adds nobody when the announcement fails', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const failing: EventBus = {
      emit: () => Promise.reject(new Error('queue down')),
      close: () => Promise.resolve(),
    };

    await expect(enrol(tenant, courseId, { events: failing })).rejects.toThrow('queue down');

    expect(
      (await inTenant(tenant, (ctx) => courseStudents(ctx, courseId, { page: 1, pageSize: 10 })))
        .total,
    ).toBe(0);
  });

  it("refuses a course that is not the platform's", async () => {
    const tenant = randomUUID();
    const foreign = await course(randomUUID());

    for (const courseId of [foreign, randomUUID(), 'nie-uuid']) {
      const refused = await refusal(enrol(tenant, courseId));
      expect(refused).toBeInstanceOf(EnrolmentError);
      expect(refused).toMatchObject({ code: 'not-found' });
    }
  });

  it('refuses a person who already has the course, also when the access expired', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    await enrol(tenant, courseId, { userId, accessUntil: days(1) });

    const again = await refusal(enrol(tenant, courseId, { userId }));
    const expired = await refusal(enrol(tenant, courseId, { userId, now: days(2) }));

    expect(again).toMatchObject({ code: 'already-enrolled' });
    expect(expired).toMatchObject({ code: 'already-enrolled' });
  });

  it('refuses an end of access that is not in the future', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);

    const now = await refusal(enrol(tenant, courseId, { accessUntil: NOW }));
    const past = await refusal(enrol(tenant, courseId, { accessUntil: days(-1) }));

    expect(now).toMatchObject({ code: 'invalid-access' });
    expect(past).toMatchObject({ code: 'invalid-access' });
    expect(
      (await inTenant(tenant, (ctx) => courseStudents(ctx, courseId, { page: 1, pageSize: 10 })))
        .total,
    ).toBe(0);
  });

  it('validates the student it adds', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);

    const refused = await refusal(enrol(tenant, courseId, { userId: 'anna@example.com' }));

    expect(refused).toBeInstanceOf(ZodError);
  });

  it('refuses a full course, counting only students whose access did not expire', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, 2);
    await enrol(tenant, courseId);
    await enrol(tenant, courseId, { accessUntil: days(10) });

    const full = await refusal(enrol(tenant, courseId));
    // Ten days on, the second student's access has ended: the seat is free again.
    await enrol(tenant, courseId, { now: days(11) });
    const fullAgain = await refusal(enrol(tenant, courseId, { now: days(11) }));

    expect(full).toMatchObject({ code: 'course-full' });
    expect(fullAgain).toMatchObject({ code: 'course-full' });
  });

  it('gives the last seat to exactly one of two concurrent additions', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, 1);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let added = () => {};
    const isAdded = new Promise<void>((resolve) => (added = resolve));

    // The first addition is saved but not committed while the second one runs.
    const first = inTenant(tenant, async (ctx) => {
      await enrolStudent(ctx, bus, {
        courseId,
        userId: randomUUID(),
        accessUntil: null,
        welcome: true,
        now: NOW,
      });
      added();
      await held;
    });
    await isAdded;
    const second = refusal(enrol(tenant, courseId));
    // Time for the second addition to finish, were it not waiting for the first one.
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await first;

    expect(await second).toMatchObject({ code: 'course-full' });
    expect(
      (await inTenant(tenant, (ctx) => courseStudents(ctx, courseId, { page: 1, pageSize: 10 })))
        .total,
    ).toBe(1);
  });
});

describe("a course's students (mockup CourseStudents)", () => {
  it('lists them newest first, a page at a time, with their access and status', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    await enrol(tenant, courseId, { userId: first, now: days(-3) });
    await enrol(tenant, courseId, { userId: second, now: days(-2), accessUntil: days(30) });
    await enrol(tenant, courseId, { userId: third, now: days(-1) });
    // Another course and another platform keep their students.
    await enrol(tenant, await course(tenant));
    const foreign = randomUUID();
    await enrol(foreign, await course(foreign));

    const page = (number: number) =>
      inTenant(tenant, (ctx) =>
        courseStudents(ctx, courseId, { page: number, pageSize: 2, now: NOW }),
      );
    const one = await page(1);
    const two = await page(2);

    expect(one.total).toBe(3);
    expect(one.items.map((item) => item.userId)).toEqual([third, second]);
    expect(two.items.map((item) => item.userId)).toEqual([first]);
    expect(one.items[1]).toEqual({
      enrolmentId: expect.any(String),
      userId: second,
      enrolledAt: days(-2),
      accessUntil: days(30),
      lastActivityAt: null,
      progress: 0,
      status: 'not-started',
    });
  });

  it('keeps only the students the caller found by name or email', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const anna = randomUUID();
    await enrol(tenant, courseId, { userId: anna });
    await enrol(tenant, courseId);

    const list = (userIds: string[]) =>
      inTenant(tenant, (ctx) => courseStudents(ctx, courseId, { userIds, page: 1, pageSize: 10 }));

    expect((await list([anna, randomUUID()])).items.map((item) => item.userId)).toEqual([anna]);
    expect(await list([])).toEqual({ items: [], total: 0 });
  });

  it('filters by each status exactly as it shows them', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const expected = new Map<string, StudentStatus>();
    const add = async (
      status: StudentStatus,
      facts: Parameters<typeof progress>[2],
      until?: Date,
    ) => {
      const id = await enrol(tenant, courseId, { accessUntil: until ?? null, now: days(-60) });
      await progress(tenant, id, facts);
      expected.set(id, status);
    };
    await add('not-started', {});
    await add('in-progress', { startedAt: days(-40), lastActivityAt: days(-1) });
    await add('in-progress', { startedAt: days(-5) });
    await add('inactive', { startedAt: days(-40), lastActivityAt: days(-31) });
    await add('inactive', { startedAt: days(-40) });
    await add('completed', { startedAt: days(-40), completedAt: days(-35) });
    await add('expired', { startedAt: days(-40), completedAt: days(-35) }, days(-1));

    const all = await inTenant(tenant, (ctx) =>
      courseStudents(ctx, courseId, { page: 1, pageSize: 100, now: NOW }),
    );
    expect(new Map(all.items.map((item) => [item.enrolmentId, item.status]))).toEqual(expected);
    for (const status of new Set(expected.values())) {
      const filtered = await inTenant(tenant, (ctx) =>
        courseStudents(ctx, courseId, { status, page: 1, pageSize: 100, now: NOW }),
      );
      const ids = [...expected].filter(([, each]) => each === status).map(([id]) => id);
      expect(filtered.items.map((item) => item.enrolmentId).sort()).toEqual(ids.sort());
      expect(filtered.total).toBe(ids.length);
    }
  });

  it('lists nobody for an id that is no course, and refuses a page that is no whole number', async () => {
    const tenant = randomUUID();
    const list = (courseId: string, page: number, pageSize: number) =>
      inTenant(tenant, (ctx) => courseStudents(ctx, courseId, { page, pageSize }));

    expect(await list('nie-uuid', 1, 10)).toEqual({ items: [], total: 0 });
    await expect(list(randomUUID(), 0, 10)).rejects.toBeInstanceOf(ZodError);
    await expect(list(randomUUID(), 1, 101)).rejects.toBeInstanceOf(ZodError);
  });
});

describe("a student's courses and access", () => {
  it("lists the student's own enrolments, newest first, with whether access lasts", async () => {
    const tenant = randomUUID();
    const [lifetime, ended, other] = [
      await course(tenant),
      await course(tenant),
      await course(tenant),
    ];
    const userId = randomUUID();
    await enrol(tenant, lifetime, { userId, now: days(-10) });
    await enrol(tenant, ended, { userId, now: days(-5), accessUntil: days(-4) });
    await enrol(tenant, other);

    const courses = await inTenant(tenant, (ctx) => studentCourses(ctx, userId, { now: NOW }));

    expect(courses).toEqual([
      { enrolmentId: expect.any(String), courseId: ended, accessUntil: days(-4), hasAccess: false },
      { enrolmentId: expect.any(String), courseId: lifetime, accessUntil: null, hasAccess: true },
    ]);
    expect(await inTenant(tenant, (ctx) => studentCourses(ctx, 'nie-uuid'))).toEqual([]);
  });

  it('answers whether a student may open a course now', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    await enrol(tenant, courseId, { userId, accessUntil: days(7) });
    const access = (user: string, id: string, now: Date) =>
      inTenant(tenant, (ctx) => hasCourseAccess(ctx, user, id, now));

    expect(await access(userId, courseId, NOW)).toBe(true);
    expect(await access(userId, courseId, days(7))).toBe(false);
    expect(await access(randomUUID(), courseId, NOW)).toBe(false);
    expect(await access(userId, await course(tenant), NOW)).toBe(false);
    expect(await access('nie-uuid', courseId, NOW)).toBe(false);
    expect(await inTenant(randomUUID(), (ctx) => hasCourseAccess(ctx, userId, courseId, NOW))).toBe(
      false,
    );
  });

  it('finds no enrolment that is not on the platform', async () => {
    const tenant = randomUUID();
    const id = await enrol(tenant, await course(tenant));

    expect(await inTenant(randomUUID(), (ctx) => getEnrolment(ctx, id))).toBeNull();
    expect(await inTenant(tenant, (ctx) => getEnrolment(ctx, randomUUID()))).toBeNull();
    expect(await inTenant(tenant, (ctx) => getEnrolment(ctx, 'nie-uuid'))).toBeNull();
  });
});

describe('enrolments in the data export (ADR 0015)', () => {
  it('exports every enrolment of the platform with its dates and status', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    const later = new Date('2100-01-01T00:00:00Z');
    const id = await enrol(tenant, courseId, { userId, accessUntil: later, now: days(-1) });
    const ended = await enrol(tenant, courseId, { accessUntil: days(-5), now: days(-10) });
    const foreign = randomUUID();
    await enrol(foreign, await course(foreign));

    const exported = await inTenant(tenant, exportEnrolments);

    expect(exported).toEqual([
      expect.objectContaining({ id: ended, status: 'expired' }),
      {
        id,
        courseId,
        userId,
        source: 'manual',
        enrolledAt: days(-1),
        accessUntil: later,
        startedAt: null,
        completedAt: null,
        lastActivityAt: null,
        status: 'not-started',
      },
    ]);
  });
});

describe('the enrolments module', () => {
  it('registers its tables and announces enrolments for the app (ADR 0010)', () => {
    expect(enrolmentsModule).toMatchObject({
      id: 'enrolments',
      dependsOn: ['courses'],
      entities: [Enrolment, StudentActivity, LessonProgress],
      emits: [studentEnrolled],
      listens: [],
    });
    expect(enrolmentsModule.migrations.length).toBeGreaterThan(0);
  });

  it('isolates enrolments and monthly activity between platforms (CLAUDE.md invariant 3)', async () => {
    await expectTenantIsolation({
      orm: db.orm,
      entity: Enrolment,
      makeData: () => ({ courseId: randomUUID(), userId: randomUUID(), source: 'manual' }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: StudentActivity,
      makeData: () => ({ userId: randomUUID(), month: '2026-12' }),
    });
  });
});

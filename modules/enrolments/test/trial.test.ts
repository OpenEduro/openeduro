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
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Enrolment,
  StudentActivity,
  endCourseAccess,
  enrolStudent,
  followPurchase,
  hasCourseAccess,
  ownsCourse,
  studentEnrolled,
  type EnrolInput,
} from '../src/index';

// ADR 0053: a course opened to try, for a limited time. It opens the lessons, but it is not having the course.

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
const days = (count: number) => new Date(NOW.getTime() + count * DAY);

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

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

async function course(
  tenantId: string,
  {
    accessDays = null,
    capacity = null,
  }: { accessDays?: number | null; capacity?: number | null } = {},
): Promise<string> {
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
      ...(accessDays === null ? { access: 'lifetime' } : { access: 'days', days: accessDays }),
      prerequisiteCourseId: null,
      capacity,
    } as never);
    return id;
  });
}

const open = (
  tenantId: string,
  input: Partial<EnrolInput> & { courseId: string; userId: string },
) =>
  inTenant(tenantId, (ctx) =>
    enrolStudent(ctx, recordingBus(), {
      accessUntil: days(7),
      source: 'trial',
      welcome: true,
      now: NOW,
      ...input,
    }),
  );

const buy = (
  tenantId: string,
  input: { courseId: string; userId: string; paidAt: Date | null },
  now: Date,
  events: EventBus = recordingBus(),
) => inTenant(tenantId, (ctx) => followPurchase(ctx, events, input, now));

const rowsOf = (tenantId: string, courseId: string, userId: string) =>
  inTenant(tenantId, ({ em }) => em.find(Enrolment, { courseId, userId }));

const has = (tenantId: string, courseId: string, userId: string, now: Date) =>
  inTenant(tenantId, async (ctx) => ({
    access: await hasCourseAccess(ctx, userId, courseId, now),
    owns: await ownsCourse(ctx, userId, courseId, now),
  }));

describe('a course to try (ADR 0053)', () => {
  it('opens the course until its end, and is not having it', async () => {
    const tenant = randomUUID();
    const target = { courseId: await course(tenant), userId: randomUUID() };

    await open(tenant, target);

    expect(await rowsOf(tenant, target.courseId, target.userId)).toMatchObject([
      { source: 'trial', accessUntil: days(7) },
    ]);
    expect(await has(tenant, target.courseId, target.userId, days(1))).toEqual({
      access: true,
      owns: false,
    });
    expect(await has(tenant, target.courseId, target.userId, days(8))).toEqual({
      access: false,
      owns: false,
    });
  });

  it('always has an end', async () => {
    const tenant = randomUUID();
    const target = { courseId: await course(tenant), userId: randomUUID() };

    expect(await refusal(open(tenant, { ...target, accessUntil: null }))).toMatchObject({
      code: 'invalid-access',
    });
  });

  it('leaves access that lasts as it is, a running trial included', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const [added, trying] = [randomUUID(), randomUUID()];
    await open(tenant, { courseId, userId: added, source: 'manual', accessUntil: days(2) });
    await open(tenant, { courseId, userId: trying });

    for (const userId of [added, trying]) {
      expect(
        await refusal(open(tenant, { courseId, userId, accessUntil: days(30) })),
      ).toMatchObject({ code: 'already-enrolled' });
    }

    expect(await rowsOf(tenant, courseId, added)).toMatchObject([
      { source: 'manual', accessUntil: days(2) },
    ]);
    expect(await rowsOf(tenant, courseId, trying)).toMatchObject([{ accessUntil: days(7) }]);
  });

  it('takes a seat of the course', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, { capacity: 1 });
    await open(tenant, { courseId, userId: randomUUID() });

    expect(await refusal(open(tenant, { courseId, userId: randomUUID() }))).toMatchObject({
      code: 'course-full',
    });
  });

  it('becomes the creator’s when they add the person, on the seat the person has', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, { capacity: 1 });
    const userId = randomUUID();
    const id = await open(tenant, { courseId, userId });

    const again = await open(tenant, {
      courseId,
      userId,
      source: 'manual',
      accessUntil: null,
      now: days(1),
    });

    expect(again).toBe(id);
    expect(await rowsOf(tenant, courseId, userId)).toMatchObject([
      { source: 'manual', accessUntil: null, enrolledAt: NOW },
    ]);
    expect(await has(tenant, courseId, userId, days(1))).toEqual({ access: true, owns: true });
  });

  it('becomes a purchase when bought, announced once, and its refund closes it', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    const enrolmentId = await open(tenant, { courseId, userId });
    const events = recordingBus();

    await buy(tenant, { courseId, userId, paidAt: days(1) }, days(1), events);
    await buy(tenant, { courseId, userId, paidAt: days(1) }, days(1), events);

    expect(await rowsOf(tenant, courseId, userId)).toMatchObject([
      { source: 'purchase', accessUntil: null },
    ]);
    expect(await has(tenant, courseId, userId, days(1))).toEqual({ access: true, owns: true });
    expect(events.emitted).toEqual([
      { name: studentEnrolled.name, payload: { enrolmentId, welcome: true } },
    ]);

    await buy(tenant, { courseId, userId, paidAt: null }, days(2));
    expect(await rowsOf(tenant, courseId, userId)).toMatchObject([{ accessUntil: days(2) }]);
  });

  it('becomes a purchase also when the trial would last longer, or ended before', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, { accessDays: 30 });
    const [longer, ended] = [randomUUID(), randomUUID()];
    await open(tenant, { courseId, userId: longer, accessUntil: days(60) });
    await open(tenant, { courseId, userId: ended });
    const events = recordingBus();

    await buy(tenant, { courseId, userId: longer, paidAt: days(1) }, days(1), events);
    await buy(tenant, { courseId, userId: ended, paidAt: days(10) }, days(10), events);

    expect(await rowsOf(tenant, courseId, longer)).toMatchObject([
      { source: 'purchase', accessUntil: days(60) },
    ]);
    expect(await rowsOf(tenant, courseId, ended)).toMatchObject([
      { source: 'purchase', accessUntil: days(40) },
    ]);
    expect(events.emitted).toHaveLength(2);
  });

  it('stays a trial when what was paid for ended long ago, or nothing is paid', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, { accessDays: 30 });
    const userId = randomUUID();
    await open(tenant, { courseId, userId });

    await buy(tenant, { courseId, userId, paidAt: days(-90) }, days(1));
    await buy(tenant, { courseId, userId, paidAt: null }, days(1));

    expect(await rowsOf(tenant, courseId, userId)).toMatchObject([
      { source: 'trial', accessUntil: days(7) },
    ]);
  });

  it('can be ended by the creator', async () => {
    const tenant = randomUUID();
    const target = { courseId: await course(tenant), userId: randomUUID() };
    await open(tenant, target);

    await inTenant(tenant, (ctx) => endCourseAccess(ctx, target, days(1)));

    expect((await has(tenant, target.courseId, target.userId, days(1))).access).toBe(false);
  });

  it('answers for the platform and for ids that name nothing', async () => {
    const tenant = randomUUID();
    const target = { courseId: await course(tenant), userId: randomUUID() };
    await open(tenant, { ...target, source: 'manual' });

    expect((await has(tenant, target.courseId, target.userId, NOW)).owns).toBe(true);
    expect((await has(randomUUID(), target.courseId, target.userId, NOW)).owns).toBe(false);
    expect((await has(tenant, 'x', target.userId, NOW)).owns).toBe(false);
  });
});

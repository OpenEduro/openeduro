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
  courseAccessOf,
  enrolStudent,
  endCourseAccess,
  followPurchase,
  studentEnrolled,
} from '../src/index';

// PLAN 3 (ADR 0030): a course bought opens to its buyer; a course nothing pays for any more closes.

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

const PAID = new Date('2026-12-04T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const days = (count: number, from: Date = PAID) => new Date(from.getTime() + count * DAY);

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

/** A course of `tenantId` with access for `accessDays` days, or for life; one seat. */
async function course(tenantId: string, accessDays: number | null = 30): Promise<string> {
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
      capacity: 1,
    } as never);
    return id;
  });
}

const follow = (
  tenantId: string,
  input: { courseId: string; userId: string; paidAt: Date | null },
  { events = recordingBus(), now = PAID }: { events?: EventBus; now?: Date } = {},
) => inTenant(tenantId, (ctx) => followPurchase(ctx, events, input, now));

const enrolmentOf = (tenantId: string, courseId: string, userId: string) =>
  inTenant(tenantId, ({ em }) => em.find(Enrolment, { courseId, userId }));

describe('access from purchases (PLAN 3, ADR 0030)', () => {
  it('opens a bought course for its access days from the payment, with the welcome, once', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    const events = recordingBus();

    await follow(tenant, { courseId, userId, paidAt: PAID }, { events });
    // The job again (Stripe or the queue delivers twice): nothing new.
    await follow(tenant, { courseId, userId, paidAt: PAID }, { events, now: days(1) });

    const rows = await enrolmentOf(tenant, courseId, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'purchase',
      enrolledAt: PAID,
      accessUntil: days(30),
    });
    expect(events.emitted).toEqual([
      { name: studentEnrolled.name, payload: { enrolmentId: rows[0]?.id, welcome: true } },
    ]);
  });

  it('opens a course for life when the course has no end of access, even when it is full', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, null);
    await follow(tenant, { courseId, userId: randomUUID(), paidAt: PAID });
    // Paid is paid: the capacity is the checkout's to keep, not a reason to refuse a bought course.
    const userId = randomUUID();
    await follow(tenant, { courseId, userId, paidAt: PAID });

    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([{ accessUntil: null }]);
  });

  it('extends the access a student has, and gives it back after it ended', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const userId = randomUUID();
    await inTenant(tenant, (ctx) =>
      enrolStudent(ctx, recordingBus(), {
        courseId,
        userId,
        accessUntil: days(10),
        welcome: false,
        now: PAID,
      }),
    );
    const events = recordingBus();

    await follow(tenant, { courseId, userId, paidAt: PAID }, { events });
    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([
      { source: 'manual', accessUntil: days(30) },
    ]);
    // An earlier payment never shortens it.
    await follow(tenant, { courseId, userId, paidAt: days(-25) }, { events });
    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([{ accessUntil: days(30) }]);
    // Bought again after the access ended.
    await follow(tenant, { courseId, userId, paidAt: days(40) }, { events, now: days(40) });
    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([{ accessUntil: days(70) }]);
    expect(events.emitted).toEqual([]);
  });

  it('counts access as bought once a purchase reopens it, so a refund closes it (ADR 0038)', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant, null);
    const userId = randomUUID();
    await inTenant(tenant, (ctx) =>
      enrolStudent(ctx, recordingBus(), {
        courseId,
        userId,
        accessUntil: null,
        welcome: false,
        now: PAID,
      }),
    );
    await inTenant(tenant, (ctx) => endCourseAccess(ctx, { courseId, userId }, days(1)));

    await follow(tenant, { courseId, userId, paidAt: days(2) }, { now: days(2) });
    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([
      { source: 'purchase', accessUntil: null },
    ]);
    await follow(tenant, { courseId, userId, paidAt: null }, { now: days(3) });
    expect(await enrolmentOf(tenant, courseId, userId)).toMatchObject([{ accessUntil: days(3) }]);
  });

  it('closes a bought course nothing pays for any more, and leaves other access alone', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const buyer = randomUUID();
    await follow(tenant, { courseId, userId: buyer, paidAt: PAID });

    const refunded = days(3);
    await follow(tenant, { courseId, userId: buyer, paidAt: null }, { now: refunded });
    await follow(tenant, { courseId, userId: buyer, paidAt: null }, { now: days(5) });
    expect(await enrolmentOf(tenant, courseId, buyer)).toMatchObject([{ accessUntil: refunded }]);

    // A student added by the creator keeps the access the creator gave.
    const added = randomUUID();
    await inTenant(tenant, (ctx) =>
      enrolStudent(ctx, recordingBus(), {
        courseId,
        userId: added,
        accessUntil: null,
        welcome: false,
        now: days(5),
      }),
    );
    await follow(tenant, { courseId, userId: added, paidAt: null });
    expect(await enrolmentOf(tenant, courseId, added)).toMatchObject([{ accessUntil: null }]);
    // Nobody to close.
    await follow(tenant, { courseId, userId: randomUUID(), paidAt: null });
  });

  it('opens nothing for a course the platform does not have', async () => {
    const tenant = randomUUID();
    const otherCourse = await course(randomUUID());
    const userId = randomUUID();
    const events = recordingBus();

    await follow(tenant, { courseId: otherCourse, userId, paidAt: PAID }, { events });
    await follow(tenant, { courseId: 'not-an-id', userId, paidAt: PAID }, { events });
    expect(await enrolmentOf(tenant, otherCourse, userId)).toEqual([]);
    expect(events.emitted).toEqual([]);
  });

  it('tells when a buyer’s courses opened and until when, for the order history (ADR 0037)', async () => {
    const tenant = randomUUID();
    const courseId = await course(tenant);
    const other = await course(tenant);
    const userId = randomUUID();
    await follow(tenant, { courseId, userId, paidAt: PAID });
    await follow(tenant, { courseId, userId, paidAt: null }, { now: days(2) });

    expect(
      await inTenant(tenant, (ctx) => courseAccessOf(ctx, userId, [courseId, other, 'not-an-id'])),
    ).toEqual([{ courseId, source: 'purchase', enrolledAt: PAID, accessUntil: days(2) }]);
    expect(await inTenant(tenant, (ctx) => courseAccessOf(ctx, 'not-an-id', [courseId]))).toEqual(
      [],
    );
    expect(await inTenant(randomUUID(), (ctx) => courseAccessOf(ctx, userId, [courseId]))).toEqual(
      [],
    );
  });
});

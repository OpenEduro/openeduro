import { randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  CommentError,
  LessonComment,
  addComment,
  commentsModule,
  deleteComment,
  exportComments,
  listComments,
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
      LessonComment,
    ],
  });
});

afterAll(async () => {
  await db?.drop();
});

const NOW = new Date('2026-12-04T12:00:00Z');
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const seconds = (count: number) => new Date(NOW.getTime() + count * 1000);

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

/** A course of `tenantId` with `count` lessons. */
async function course(
  tenantId: string,
  count = 1,
): Promise<{ courseId: string; lessons: string[] }> {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: `kurs-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Moduł', release: 'immediately' });
    const lessons: string[] = [];
    for (let index = 0; index < count; index++) {
      lessons.push(await addLesson(ctx, moduleId, { title: `Lekcja ${index + 1}`, kind: 'text' }));
    }
    return { courseId, lessons };
  });
}

const comment = (
  tenantId: string,
  courseId: string,
  lessonId: string,
  { userId = randomUUID(), body = 'Świetna lekcja!', now = NOW } = {},
) => inTenant(tenantId, (ctx) => addComment(ctx, { courseId, lessonId, userId, body, now }));

const list = (
  tenantId: string,
  lessonId: string,
  options: { limit: number; before?: { createdAt: Date; id: string } },
) => inTenant(tenantId, (ctx) => listComments(ctx, lessonId, options));

describe('comments under a lesson (mockup Lesson "Komentarze")', () => {
  it('adds a comment with its text trimmed and lists the newest first, with the total', async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant, 2);
    const [lessonId, other] = lessons;
    const anna = randomUUID();
    const first = await comment(tenant, courseId, lessonId ?? '', {
      userId: anna,
      body: '  Dziękuję za tę lekcję!\n',
      now: minutes(1),
    });
    const second = await comment(tenant, courseId, lessonId ?? '', { now: minutes(2) });
    await comment(tenant, courseId, other ?? '');

    const comments = await list(tenant, lessonId ?? '', { limit: 10 });

    expect(comments.total).toBe(2);
    expect(comments.items).toEqual([
      { id: second, userId: expect.any(String), body: 'Świetna lekcja!', createdAt: minutes(2) },
      { id: first, userId: anna, body: 'Dziękuję za tę lekcję!', createdAt: minutes(1) },
    ]);
  });

  it('pages back through older comments', async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';
    const ids: string[] = [];
    for (const minute of [1, 2, 3, 4, 5]) {
      ids.push(await comment(tenant, courseId, lessonId, { now: minutes(minute) }));
    }

    const newest = await list(tenant, lessonId, { limit: 2 });
    const older = await list(tenant, lessonId, { limit: 2, before: newest.items[1] });
    const oldest = await list(tenant, lessonId, { limit: 2, before: older.items[1] });

    expect(newest.items.map((item) => item.id)).toEqual([ids[4], ids[3]]);
    expect(older.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(oldest.items.map((item) => item.id)).toEqual([ids[0]]);
    expect([newest.total, older.total, oldest.total]).toEqual([5, 5, 5]);
  });

  it('pages through comments written at the same moment without skipping or repeating one', async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';
    const ids: string[] = [];
    for (let index = 0; index < 5; index++) ids.push(await comment(tenant, courseId, lessonId));
    const earlier = await comment(tenant, courseId, lessonId, { now: minutes(-1) });

    const seen: string[] = [];
    let before: { createdAt: Date; id: string } | undefined;
    for (let page = 0; page < 4; page++) {
      const { items } = await list(tenant, lessonId, { limit: 2, ...(before ? { before } : {}) });
      seen.push(...items.map((item) => item.id));
      before = items.at(-1);
    }

    // Comments of the same moment come by id, newest first; the earlier one follows them, and nothing after it.
    expect(seen).toEqual([...[...ids].sort().reverse(), earlier]);
  });

  it('refuses a sixth comment of one person within a minute on the platform', async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';
    const anna = randomUUID();
    const byAnna = (at: number) =>
      comment(tenant, courseId, lessonId, { userId: anna, now: seconds(at) });
    for (const at of [0, 10, 20, 30, 40]) await byAnna(at);

    const sixth = await refusal(byAnna(50));
    // Someone else may, and so may Anna on another platform.
    await comment(tenant, courseId, lessonId, { now: seconds(50) });
    const elsewhere = randomUUID();
    const other = await course(elsewhere);
    await comment(elsewhere, other.courseId, other.lessons[0] ?? '', {
      userId: anna,
      now: seconds(50),
    });
    // A minute after her first comment a place is free again, and taken by the next one.
    await byAnna(60);
    const again = await refusal(byAnna(61));

    for (const refused of [sixth, again]) {
      expect(refused).toBeInstanceOf(CommentError);
      expect(refused).toMatchObject({ code: 'too-many' });
    }
    expect((await list(tenant, lessonId, { limit: 100 })).total).toBe(7);
  });

  it("refuses a lesson that is not the course's", async () => {
    const tenant = randomUUID();
    const { courseId } = await course(tenant);
    const other = await course(tenant);
    const foreign = await course(randomUUID());

    for (const [courseOf, lessonId] of [
      [courseId, other.lessons[0] ?? ''],
      [courseId, foreign.lessons[0] ?? ''],
      [foreign.courseId, foreign.lessons[0] ?? ''],
      [courseId, randomUUID()],
      ['nie-uuid', 'nie-uuid'],
    ]) {
      const refused = await refusal(comment(tenant, courseOf ?? '', lessonId ?? ''));
      expect(refused).toBeInstanceOf(CommentError);
      expect(refused).toMatchObject({ code: 'not-found' });
    }
  });

  it('refuses a comment shorter than 2 or longer than 2000 characters after trimming', async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';

    for (const body of ['', '  a  ', 'x'.repeat(2001)]) {
      const refused = await refusal(comment(tenant, courseId, lessonId, { body }));
      expect(refused).toBeInstanceOf(CommentError);
      expect(refused).toMatchObject({ code: 'invalid' });
    }
    await comment(tenant, courseId, lessonId, { body: 'x'.repeat(2000) });
    expect((await list(tenant, lessonId, { limit: 10 })).total).toBe(1);
  });

  it('lists nothing for an id that is no lesson, and at most 100 comments a page', async () => {
    const tenant = randomUUID();

    expect(await list(tenant, 'nie-uuid', { limit: 10 })).toEqual({ items: [], total: 0 });
    await expect(list(tenant, randomUUID(), { limit: 101 })).rejects.toBeInstanceOf(ZodError);
    await expect(list(tenant, randomUUID(), { limit: 0 })).rejects.toBeInstanceOf(ZodError);
  });
});

describe('deleting a comment', () => {
  it("lets authors delete their own comments and moderators anyone's, and nobody else", async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';
    const anna = randomUUID();
    const own = await comment(tenant, courseId, lessonId, { userId: anna });
    const bobs = await comment(tenant, courseId, lessonId);
    const remove = (commentId: string, userId: string, moderator: boolean) =>
      inTenant(tenant, (ctx) => deleteComment(ctx, { commentId, userId, moderator }));

    const forbidden = await refusal(remove(bobs, anna, false));
    await remove(own, anna, false);
    await remove(bobs, randomUUID(), true);

    expect(forbidden).toBeInstanceOf(CommentError);
    expect(forbidden).toMatchObject({ code: 'forbidden' });
    expect(await list(tenant, lessonId, { limit: 10 })).toEqual({ items: [], total: 0 });
  });

  it("finds no comment that is gone or another platform's", async () => {
    const tenant = randomUUID();
    const foreign = randomUUID();
    const { courseId, lessons } = await course(foreign);
    const theirs = await comment(foreign, courseId, lessons[0] ?? '');

    for (const commentId of [theirs, randomUUID(), 'nie-uuid']) {
      const refused = await refusal(
        inTenant(tenant, (ctx) =>
          deleteComment(ctx, { commentId, userId: randomUUID(), moderator: true }),
        ),
      );
      expect(refused).toMatchObject({ code: 'not-found' });
    }
    expect((await list(foreign, lessons[0] ?? '', { limit: 10 })).total).toBe(1);
  });
});

describe('comments in the data export (ADR 0015)', () => {
  it("exports every comment of the platform, oldest first, and no other platform's", async () => {
    const tenant = randomUUID();
    const { courseId, lessons } = await course(tenant);
    const lessonId = lessons[0] ?? '';
    const userId = randomUUID();
    const later = await comment(tenant, courseId, lessonId, { now: minutes(2) });
    const first = await comment(tenant, courseId, lessonId, { userId, now: minutes(1) });
    const foreign = randomUUID();
    const other = await course(foreign);
    await comment(foreign, other.courseId, other.lessons[0] ?? '');

    const exported = await inTenant(tenant, exportComments);

    expect(exported).toEqual([
      { id: first, courseId, lessonId, userId, body: 'Świetna lekcja!', createdAt: minutes(1) },
      expect.objectContaining({ id: later, createdAt: minutes(2) }),
    ]);
  });
});

describe('the comments module', () => {
  it('registers its table and builds on the courses (ADR 0010)', () => {
    expect(commentsModule).toMatchObject({
      id: 'comments',
      dependsOn: ['courses'],
      entities: [LessonComment],
      emits: [],
      listens: [],
    });
    expect(commentsModule.migrations.length).toBeGreaterThan(0);
  });

  it('isolates comments between platforms (CLAUDE.md invariant 3)', async () => {
    await expectTenantIsolation({
      orm: db.orm,
      entity: LessonComment,
      makeData: () => ({
        courseId: randomUUID(),
        lessonId: randomUUID(),
        userId: randomUUID(),
        body: 'Izolacja',
      }),
    });
  });
});

import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
  deleteLesson,
  deleteModule,
  getCourse,
  getLesson,
  moveLesson,
  moveModule,
  updateLesson,
  updateModule,
  type CourseDetail,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));
// Lessons without media emit nothing when deleted.
const events: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [Course, CourseModule, CourseLesson, CourseLessonFile, CourseLessonImage],
  });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** The program as titles: module title → its lesson titles, in order. */
const outlineOf = (course: CourseDetail | null) =>
  course?.modules.map((module) => [module.title, module.lessons.map((lesson) => lesson.title)]);

/** A course with modules A (a1, a2) and B (b1), as ids by title. */
async function program(
  tenantId: string,
): Promise<{ courseId: string; ids: Record<string, string> }> {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Program',
      slug: `program-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const A = await addModule(ctx, courseId, { title: 'Moduł A', release: 'immediately' });
    const B = await addModule(ctx, courseId, { title: 'Moduł B', release: 'immediately' });
    const ids: Record<string, string> = { A, B };
    for (const [moduleId, title] of [
      [A, 'a1'],
      [A, 'a2'],
      [B, 'b1'],
    ] as const) {
      ids[title] = await addLesson(ctx, moduleId, { title: `Lekcja ${title}`, kind: 'text' });
    }
    return { courseId, ids };
  });
}

const id = (ids: Record<string, string>, title: string): string => {
  const value = ids[title];
  if (!value) throw new Error(`No id for ${title}`);
  return value;
};

describe('course program (mockups CourseEditor, ModuleEditor, LessonEditor; ADR 0023)', () => {
  it('adds modules and lessons at the end, in order', async () => {
    const tenant = randomUUID();
    const { courseId } = await program(tenant);

    const course = await inTenant(tenant, (ctx) => getCourse(ctx, courseId));

    expect(outlineOf(course)).toEqual([
      ['Moduł A', ['Lekcja a1', 'Lekcja a2']],
      ['Moduł B', ['Lekcja b1']],
    ]);
  });

  it('saves a module with a description and release days, and validates it', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    await inTenant(tenant, (ctx) =>
      updateModule(ctx, id(ids, 'A'), {
        title: 'Wstęp',
        description: 'Na dobry początek',
        release: 'days',
        days: 7,
      }),
    );
    const update = (input: object) =>
      inTenant(tenant, (ctx) =>
        updateModule(ctx, id(ids, 'A'), {
          title: 'Wstęp',
          release: 'immediately',
          ...input,
        } as never),
      );

    expect((await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))?.modules[0]).toMatchObject({
      title: 'Wstęp',
      description: 'Na dobry początek',
      releaseAfterDays: 7,
    });
    await expect(update({ title: 'A' })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ description: 'x'.repeat(301) })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ release: 'days', days: 0 })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ release: 'days', days: 366 })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ release: 'days' })).rejects.toBeInstanceOf(ZodError);
  });

  it('moves a module, which keeps the other positions in order', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    await inTenant(tenant, (ctx) => moveModule(ctx, id(ids, 'B'), 0));

    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł B', ['Lekcja b1']],
      ['Moduł A', ['Lekcja a1', 'Lekcja a2']],
    ]);
  });

  it('moves a lesson within its module and into another module of the course', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    await inTenant(tenant, (ctx) =>
      moveLesson(ctx, id(ids, 'a2'), { moduleId: id(ids, 'A'), index: 0 }),
    );
    await inTenant(tenant, (ctx) =>
      moveLesson(ctx, id(ids, 'a1'), { moduleId: id(ids, 'B'), index: 1 }),
    );

    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł A', ['Lekcja a2']],
      ['Moduł B', ['Lekcja b1', 'Lekcja a1']],
    ]);
  });

  it('clamps a move past the ends, and refuses a module of another course', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);
    const elsewhere = await program(tenant);

    await inTenant(tenant, (ctx) => moveModule(ctx, id(ids, 'A'), 99));
    await inTenant(tenant, (ctx) =>
      moveLesson(ctx, id(ids, 'b1'), { moduleId: id(ids, 'A'), index: -5 }),
    );
    const refused = await inTenant(tenant, (ctx) =>
      moveLesson(ctx, id(ids, 'a1'), { moduleId: id(elsewhere.ids, 'A'), index: 0 }),
    ).catch((error: unknown) => error);

    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł B', []],
      ['Moduł A', ['Lekcja b1', 'Lekcja a1', 'Lekcja a2']],
    ]);
    expect(refused).toMatchObject({ code: 'invalid-target' });
  });

  it('deletes a module by moving its lessons to the end of another module', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    await inTenant(tenant, (ctx) =>
      deleteModule(ctx, events, id(ids, 'A'), { lessons: 'move', targetModuleId: id(ids, 'B') }),
    );

    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł B', ['Lekcja b1', 'Lekcja a1', 'Lekcja a2']],
    ]);
  });

  it('deletes a module together with its lessons, and refuses to move them into itself', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    const refused = await inTenant(tenant, (ctx) =>
      deleteModule(ctx, events, id(ids, 'A'), { lessons: 'move', targetModuleId: id(ids, 'A') }),
    ).catch((error: unknown) => error);
    await inTenant(tenant, (ctx) => deleteModule(ctx, events, id(ids, 'A'), { lessons: 'delete' }));

    expect(refused).toMatchObject({ code: 'invalid-target' });
    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł B', ['Lekcja b1']],
    ]);
    expect(await inTenant(tenant, (ctx) => getLesson(ctx, id(ids, 'a1')))).toBeNull();
  });

  it('edits a lesson: kind, release, completion and free preview, with the rules of the mockup', async () => {
    const tenant = randomUUID();
    const { ids } = await program(tenant);
    const update = (input: object) =>
      inTenant(tenant, (ctx) =>
        updateLesson(ctx, id(ids, 'a1'), {
          title: 'Lekcja otwierająca',
          kind: 'video',
          release: 'date',
          date: '2027-01-15',
          completion: 'watch',
          freePreview: true,
          ...input,
        } as never),
      );

    await update({});
    const lesson = await inTenant(tenant, (ctx) => getLesson(ctx, id(ids, 'a1')));

    expect(lesson).toMatchObject({
      title: 'Lekcja otwierająca',
      kind: 'video',
      releaseAfterDays: null,
      releaseOn: '2027-01-15',
      completion: 'watch',
      freePreview: true,
      courseTitle: 'Program',
      moduleTitle: 'Moduł A',
    });
    await expect(update({ title: 'ab' })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ kind: 'text', completion: 'watch' })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ release: 'date', date: '15.01.2027' })).rejects.toBeInstanceOf(ZodError);
    await expect(update({ release: 'days', days: 366 })).rejects.toBeInstanceOf(ZodError);
  });

  it.each([
    ['quiz', 'assignment'],
    ['assignment', 'quiz'],
  ] as const)(
    'keeps a %s what it is, completed by passing and without a free preview',
    async (kind, other) => {
      const tenant = randomUUID();
      const { ids } = await program(tenant);
      const quiz = await inTenant(tenant, (ctx) =>
        addLesson(ctx, id(ids, 'A'), { title: 'Sprawdź się', kind }),
      );
      expect(await inTenant(tenant, (ctx) => getLesson(ctx, quiz))).toMatchObject({
        kind,
        completion: 'pass',
      });
      const update = (lessonId: string, input: object) =>
        inTenant(tenant, (ctx) =>
          updateLesson(ctx, lessonId, {
            title: 'Egzamin',
            kind,
            release: 'days',
            days: 3,
            completion: 'pass',
            freePreview: false,
            ...input,
          } as never),
        );
      await update(quiz, {});
      await expect(update(quiz, { completion: 'button' })).rejects.toBeInstanceOf(ZodError);
      await expect(update(quiz, { freePreview: true })).rejects.toBeInstanceOf(ZodError);
      for (const [lessonId, input] of [
        [quiz, { kind: 'text', completion: 'button' }],
        [quiz, { kind: other }],
        [id(ids, 'a1'), {}],
      ] as const) {
        await expect(update(lessonId, input)).rejects.toMatchObject({ code: 'invalid-kind' });
      }
    },
  );

  it('deletes a lesson and closes the gap it leaves', async () => {
    const tenant = randomUUID();
    const { courseId, ids } = await program(tenant);

    await inTenant(tenant, (ctx) => deleteLesson(ctx, events, id(ids, 'a1')));
    await inTenant(tenant, (ctx) =>
      addLesson(ctx, id(ids, 'A'), { title: 'Lekcja a3', kind: 'text' }),
    );

    expect(outlineOf(await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))).toEqual([
      ['Moduł A', ['Lekcja a2', 'Lekcja a3']],
      ['Moduł B', ['Lekcja b1']],
    ]);
  });

  it('gives lessons added at the same moment their own positions, one after another', async () => {
    const tenant = randomUUID();
    const { ids } = await program(tenant);

    await Promise.all(
      ['c1', 'c2', 'c3', 'c4', 'c5'].map((title) =>
        inTenant(tenant, (ctx) =>
          addLesson(ctx, id(ids, 'B'), { title: `Lekcja ${title}`, kind: 'text' }),
        ),
      ),
    );
    const positions = await inTenant(tenant, async (ctx) =>
      (await ctx.em.find(CourseLesson, { module: id(ids, 'B') })).map((lesson) => lesson.position),
    );

    expect([...positions].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('refuses a module position that is not a whole number', async () => {
    const tenant = randomUUID();
    const { ids } = await program(tenant);

    await expect(
      inTenant(tenant, (ctx) => moveModule(ctx, id(ids, 'A'), 1.5)),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("cannot reach another platform's modules or lessons", async () => {
    const { ids } = await program(randomUUID());
    const intruder = randomUUID();
    const attempt = (work: (ctx: TenantContext) => Promise<unknown>) =>
      inTenant(intruder, work).catch((error: unknown) => error);

    expect(
      await attempt((ctx) => addLesson(ctx, id(ids, 'A'), { title: 'Obca', kind: 'text' })),
    ).toMatchObject({
      code: 'not-found',
    });
    expect(await attempt((ctx) => deleteLesson(ctx, events, id(ids, 'a1')))).toMatchObject({
      code: 'not-found',
    });
    expect(await attempt((ctx) => moveModule(ctx, id(ids, 'B'), 0))).toMatchObject({
      code: 'not-found',
    });
    expect(await inTenant(intruder, (ctx) => getLesson(ctx, id(ids, 'a1')))).toBeNull();
  });
});

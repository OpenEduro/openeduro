import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  ACCESS_DAYS_MAX,
  ACCESS_DAYS_MIN,
  CAPACITY_MAX,
  CAPACITY_MIN,
  COURSE_ACCESSES,
  COURSE_SETTINGS_SCHEMA,
  Course,
  CourseError,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  createCourse,
  exportCourses,
  getCourse,
  updateCourseSettings,
  type CourseSettingsInput,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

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

const newCourse = (title: string, slug: string) =>
  ({ title, slug, language: 'pl', start: 'empty' }) as const;

/** The settings form as saved with no access rules: lifetime access, no prerequisite, no capacity. */
const settings = (slug: string, access: Partial<CourseSettingsInput> = {}): CourseSettingsInput =>
  ({
    slug,
    visibility: 'public',
    access: 'lifetime',
    prerequisiteCourseId: null,
    capacity: null,
    ...access,
  }) as CourseSettingsInput;

async function courses(tenantId: string, ...slugs: string[]): Promise<string[]> {
  return inTenant(tenantId, async (ctx) => {
    const ids: string[] = [];
    for (const slug of slugs) ids.push(await createCourse(ctx, usage, newCourse('Kurs', slug)));
    return ids;
  });
}

const requiring = (tenantId: string, courseId: string, slug: string, prerequisite: string | null) =>
  inTenant(tenantId, (ctx) =>
    updateCourseSettings(ctx, courseId, settings(slug, { prerequisiteCourseId: prerequisite })),
  );

describe('course access settings (mockup CourseSettings "Dostęp", PLAN 2.3)', () => {
  it('has the rules of the mockup: lifetime or 1–3650 days, a capacity of 1–100000', () => {
    expect(COURSE_ACCESSES).toEqual(['lifetime', 'days']);
    expect([ACCESS_DAYS_MIN, ACCESS_DAYS_MAX]).toEqual([1, 3650]);
    expect([CAPACITY_MIN, CAPACITY_MAX]).toEqual([1, 100_000]);
  });

  it.each([
    ['lifetime access', {}],
    ['the fewest days', { access: 'days', days: 1 }],
    ['the most days', { access: 'days', days: 3650 }],
    ['the smallest capacity', { capacity: 1 }],
    ['the largest capacity', { capacity: 100_000 }],
    ['a prerequisite course', { prerequisiteCourseId: randomUUID() }],
  ])('accepts %s', (_name, access) => {
    expect(COURSE_SETTINGS_SCHEMA.safeParse(settings('kurs', access as never)).success).toBe(true);
  });

  it.each([
    ['days without a number', { access: 'days' }],
    ['no days', { access: 'days', days: 0 }],
    ['too many days', { access: 'days', days: 3651 }],
    ['part of a day', { access: 'days', days: 1.5 }],
    ['another access', { access: 'forever' }],
    ['no capacity', { capacity: 0 }],
    ['too large a capacity', { capacity: 100_001 }],
    ['part of a seat', { capacity: 1.5 }],
    ['a prerequisite that is no id', { prerequisiteCourseId: 'mini-kurs' }],
  ])('refuses %s', (_name, access) => {
    expect(COURSE_SETTINGS_SCHEMA.safeParse(settings('kurs', access as never)).success).toBe(false);
  });

  it('starts a new course with lifetime access, no prerequisite and no capacity', async () => {
    const tenant = randomUUID();
    const [id = ''] = await courses(tenant, 'nowy');

    expect(await inTenant(tenant, (ctx) => getCourse(ctx, id))).toMatchObject({
      accessDays: null,
      prerequisiteCourseId: null,
      capacity: null,
    });
  });

  it('saves the access length, the prerequisite and the capacity, and clears them again', async () => {
    const tenant = randomUUID();
    const [id = '', mini = ''] = await courses(tenant, 'glowny', 'mini');

    await inTenant(tenant, (ctx) =>
      updateCourseSettings(
        ctx,
        id,
        settings('glowny', { access: 'days', days: 90, prerequisiteCourseId: mini, capacity: 30 }),
      ),
    );
    const saved = await inTenant(tenant, (ctx) => getCourse(ctx, id));
    await inTenant(tenant, (ctx) => updateCourseSettings(ctx, id, settings('glowny')));
    const cleared = await inTenant(tenant, (ctx) => getCourse(ctx, id));

    expect(saved).toMatchObject({ accessDays: 90, prerequisiteCourseId: mini, capacity: 30 });
    expect(cleared).toMatchObject({ accessDays: null, prerequisiteCourseId: null, capacity: null });
  });

  it('validates the access settings it saves, whatever the screen checked', async () => {
    const tenant = randomUUID();
    const [id = ''] = await courses(tenant, 'walidacja');

    const refused = await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, id, settings('walidacja', { access: 'days' })),
    ).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(ZodError);
  });

  it('refuses the course itself as its prerequisite', async () => {
    const tenant = randomUUID();
    const [id = ''] = await courses(tenant, 'sam');

    const refused = await requiring(tenant, id, 'sam', id).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(CourseError);
    expect(refused).toMatchObject({ code: 'invalid-prerequisite' });
  });

  it('refuses a prerequisite that would close a cycle, of any length', async () => {
    const tenant = randomUUID();
    const [a = '', b = '', c = ''] = await courses(tenant, 'a', 'b', 'c');
    await requiring(tenant, a, 'a', b);

    const pair = await requiring(tenant, b, 'b', a).catch((error: unknown) => error);
    await requiring(tenant, b, 'b', c);
    const triangle = await requiring(tenant, c, 'c', a).catch((error: unknown) => error);

    expect(pair).toMatchObject({ code: 'invalid-prerequisite' });
    expect(triangle).toMatchObject({ code: 'invalid-prerequisite' });
    expect((await inTenant(tenant, (ctx) => getCourse(ctx, c)))?.prerequisiteCourseId).toBeNull();
  });

  it('lets only one of two concurrent changes that together close a cycle through', async () => {
    const tenant = randomUUID();
    const [a = '', b = ''] = await courses(tenant, 'rownolegle-a', 'rownolegle-b');
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let saved = () => {};
    const isSaved = new Promise<void>((resolve) => (saved = resolve));

    // The first change is saved but not committed while the second one runs.
    const first = inTenant(tenant, async (ctx) => {
      await updateCourseSettings(ctx, a, settings('rownolegle-a', { prerequisiteCourseId: b }));
      saved();
      await held;
    });
    await isSaved;
    const second = requiring(tenant, b, 'rownolegle-b', a).catch((error: unknown) => error);
    // Time for the second change to finish, were it not waiting for the first one.
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await first;

    expect(await second).toMatchObject({ code: 'invalid-prerequisite' });
    expect((await inTenant(tenant, (ctx) => getCourse(ctx, b)))?.prerequisiteCourseId).toBeNull();
  });

  it("refuses another platform's course, or no course at all, as the prerequisite", async () => {
    const tenant = randomUUID();
    const [id = ''] = await courses(tenant, 'moj');
    const [foreign = ''] = await courses(randomUUID(), 'obcy');

    const other = await requiring(tenant, id, 'moj', foreign).catch((error: unknown) => error);
    const missing = await requiring(tenant, id, 'moj', randomUUID()).catch(
      (error: unknown) => error,
    );

    expect(other).toMatchObject({ code: 'invalid-prerequisite' });
    expect(missing).toMatchObject({ code: 'invalid-prerequisite' });
  });

  it('copies the access settings with the course, the prerequisite included', async () => {
    const tenant = randomUUID();
    const [source = '', mini = ''] = await courses(tenant, 'zrodlo', 'mini');
    await inTenant(tenant, (ctx) =>
      updateCourseSettings(
        ctx,
        source,
        settings('zrodlo', { access: 'days', days: 365, prerequisiteCourseId: mini, capacity: 12 }),
      ),
    );

    const copy = await inTenant(tenant, async (ctx) =>
      getCourse(
        ctx,
        await createCourse(ctx, usage, {
          ...newCourse('Kopia', 'kopia'),
          start: 'copy',
          sourceId: source,
        }),
      ),
    );

    expect(copy).toMatchObject({ accessDays: 365, prerequisiteCourseId: mini, capacity: 12 });
  });

  it('exports the access settings with the course (ADR 0015)', async () => {
    const tenant = randomUUID();
    const [id = ''] = await courses(tenant, 'eksport');
    await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, id, settings('eksport', { capacity: 5 })),
    );

    const [exported] = await inTenant(tenant, exportCourses);

    expect(exported).toMatchObject({ accessDays: null, prerequisiteCourseId: null, capacity: 5 });
  });
});

import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import {
  createRegistry,
  usageGate,
  UsageLimitReached,
  type TenantContext,
} from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Course,
  CourseError,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
  exportCourses,
  freeCourseSlug,
  getCourse,
  hasCourses,
  listCourses,
  publishCourse,
  searchCourses,
  setCoursePrice,
  unpublishCourse,
  updateCourseSettings,
  COURSE_SLUG,
  COURSE_SLUG_MAX_LENGTH,
} from '../src/index';

let db: TestDatabase;
// The open-source app: no provider, so the gate allows everything (ADR 0018).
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

/** The settings form with no access rules (lifetime access, no prerequisite, no capacity). */
const settings = (slug: string, visibility: 'public' | 'hidden' | 'private') =>
  ({ slug, visibility, access: 'lifetime', prerequisiteCourseId: null, capacity: null }) as const;

async function courseWithLesson(tenantId: string, slug: string): Promise<string> {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, newCourse('Pewność siebie', slug));
    const moduleId = await addModule(ctx, courseId, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    return courseId;
  });
}

describe('courses (mockups CourseList, NewCourse, CourseSettings; ADR 0023)', () => {
  it('creates an empty draft course that is public once published, with its address unique per platform', async () => {
    const anna = randomUUID();
    const other = randomUUID();

    const id = await inTenant(anna, (ctx) =>
      createCourse(ctx, usage, newCourse('Asertywna komunikacja', 'asertywnosc')),
    );
    const taken = await inTenant(anna, (ctx) =>
      createCourse(ctx, usage, newCourse('Inny', 'asertywnosc')),
    ).catch((error: unknown) => error);
    // Another platform may use the same address.
    await inTenant(other, (ctx) => createCourse(ctx, usage, newCourse('Inny', 'asertywnosc')));

    expect(taken).toBeInstanceOf(CourseError);
    expect(taken).toMatchObject({ code: 'slug-taken' });
    expect(await inTenant(anna, (ctx) => getCourse(ctx, id))).toMatchObject({
      id,
      title: 'Asertywna komunikacja',
      slug: 'asertywnosc',
      language: 'pl',
      status: 'draft',
      visibility: 'public',
      modules: [],
    });
  });

  it('validates what it saves, whatever the screen checked', async () => {
    const tenant = randomUUID();
    const create = (input: object) =>
      inTenant(tenant, (ctx) =>
        createCourse(ctx, usage, { ...newCourse('Dobry tytuł', 'dobry'), ...input } as never),
      );

    await expect(create({ title: 'ab' })).rejects.toBeInstanceOf(ZodError);
    await expect(create({ title: 'x'.repeat(121) })).rejects.toBeInstanceOf(ZodError);
    await expect(create({ slug: 'Zły adres' })).rejects.toBeInstanceOf(ZodError);
    await expect(create({ slug: 'a'.repeat(81) })).rejects.toBeInstanceOf(ZodError);
    await expect(create({ language: 'de' })).rejects.toBeInstanceOf(ZodError);
    await expect(create({ start: 'copy' })).rejects.toBeInstanceOf(ZodError);
  });

  it('asks the usage gate before creating, and creates nothing when it refuses (ADR 0018)', async () => {
    const tenant = randomUUID();
    const refusing = refusingUsageGate({ used: 25, limit: 25 });

    const refused = await inTenant(tenant, (ctx) =>
      createCourse(ctx, refusing, newCourse('Za dużo', 'za-duzo')),
    ).catch((error: unknown) => error);
    const allowed = await inTenant(tenant, (ctx) => refusing.canCreate(ctx, 'course'));

    expect(refused).toBeInstanceOf(UsageLimitReached);
    expect(allowed).toEqual({ allowed: false, used: 25, limit: 25 });
    expect(await inTenant(tenant, (ctx) => hasCourses(ctx))).toBe(false);
  });

  it('copies the program and settings of a course into a new draft, without touching the original', async () => {
    const tenant = randomUUID();
    const sourceId = await courseWithLesson(tenant, 'zrodlo');
    await inTenant(tenant, async (ctx) => {
      await updateCourseSettings(ctx, sourceId, settings('zrodlo', 'hidden'));
      await publishCourse(ctx, sourceId);
    });

    const copyId = await inTenant(tenant, (ctx) =>
      createCourse(ctx, usage, {
        title: 'Kopia',
        slug: 'kopia',
        language: 'en',
        start: 'copy',
        sourceId,
      }),
    );
    const copy = await inTenant(tenant, (ctx) => getCourse(ctx, copyId));
    const source = await inTenant(tenant, (ctx) => getCourse(ctx, sourceId));

    expect(copy).toMatchObject({
      title: 'Kopia',
      slug: 'kopia',
      language: 'en',
      status: 'draft',
      visibility: 'hidden',
      modules: [
        {
          title: 'Start',
          lessons: [{ title: 'Powitanie', kind: 'video', completion: 'watch' }],
        },
      ],
    });
    expect(copy?.modules[0]?.id).not.toBe(source?.modules[0]?.id);
    expect(source?.status).toBe('published');
  });

  it("refuses to copy a course it cannot see, such as another platform's", async () => {
    const owner = randomUUID();
    const sourceId = await courseWithLesson(owner, 'cudzy');

    const refused = await inTenant(randomUUID(), (ctx) =>
      createCourse(ctx, usage, {
        ...newCourse('Kopia', 'kopia'),
        start: 'copy',
        sourceId,
      }),
    ).catch((error: unknown) => error);

    expect(refused).toMatchObject({ code: 'not-found' });
  });

  it('lists courses newest first, searches titles without diacritics, and pages the list', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      for (const [title, slug] of [
        ['Pewność siebie w pracy', 'pewnosc'],
        ['Łagodny start', 'lagodny'],
        ['Asertywność', 'asertywnosc'],
      ] as const) {
        await createCourse(ctx, usage, newCourse(title, slug));
      }
    });

    const all = await inTenant(tenant, (ctx) => listCourses(ctx, { page: 1, pageSize: 2 }));
    const second = await inTenant(tenant, (ctx) => listCourses(ctx, { page: 2, pageSize: 2 }));
    const found = await inTenant(tenant, (ctx) =>
      listCourses(ctx, { query: 'lagodny', page: 1, pageSize: 10 }),
    );
    const pattern = await inTenant(tenant, (ctx) =>
      listCourses(ctx, { query: '%', page: 1, pageSize: 10 }),
    );

    expect(all.total).toBe(3);
    expect(all.courses.map((course) => course.title)).toEqual(['Asertywność', 'Łagodny start']);
    expect(second.courses.map((course) => course.title)).toEqual(['Pewność siebie w pracy']);
    expect(found.courses.map((course) => course.title)).toEqual(['Łagodny start']);
    expect(pattern.total).toBe(0);
  });

  it('takes a NUL in the search text as no match, not as an error', async () => {
    const tenant = randomUUID();
    await courseWithLesson(tenant, 'nul');

    const listed = await inTenant(tenant, (ctx) =>
      listCourses(ctx, { query: 'pew\u0000nosc', page: 1, pageSize: 10 }),
    );
    const hits = await inTenant(tenant, (ctx) => searchCourses(ctx, '\u0000', { limit: 5 }));

    expect(listed.total).toBe(0);
    expect(hits).toEqual([]);
  });

  it('refuses a page or page size that is not a sensible whole number', async () => {
    const tenant = randomUUID();
    const list = (page: number, pageSize: number) =>
      inTenant(tenant, (ctx) => listCourses(ctx, { page, pageSize }));

    await expect(list(Number.NaN, 5)).rejects.toBeInstanceOf(ZodError);
    await expect(list(0, 5)).rejects.toBeInstanceOf(ZodError);
    await expect(list(1, 0)).rejects.toBeInstanceOf(ZodError);
    await expect(list(1, 1000)).rejects.toBeInstanceOf(ZodError);
  });

  it('counts modules and lessons for the list', async () => {
    const tenant = randomUUID();
    await courseWithLesson(tenant, 'z-lekcja');

    const { courses } = await inTenant(tenant, (ctx) =>
      listCourses(ctx, { page: 1, pageSize: 10 }),
    );

    expect(courses).toEqual([
      expect.objectContaining({ slug: 'z-lekcja', moduleCount: 1, lessonCount: 1 }),
    ]);
  });

  it('gives each listed course its price (null when not sold) and when it was created', async () => {
    const tenant = randomUUID();
    const before = new Date();
    const sold = await courseWithLesson(tenant, 'sprzedawany');
    await courseWithLesson(tenant, 'bez-ceny');
    await inTenant(tenant, (ctx) =>
      setCoursePrice(ctx, sold, { sale: 'on', amount: 49_700, currency: 'PLN', installments: 3 }),
    );

    const { courses } = await inTenant(tenant, (ctx) =>
      listCourses(ctx, { page: 1, pageSize: 10 }),
    );

    // Both courses have the same title: compare them in the order of their addresses.
    const bySlug = [...courses].sort((a, b) => a.slug.localeCompare(b.slug));
    expect(bySlug.map(({ slug, price }) => ({ slug, price }))).toEqual([
      { slug: 'bez-ceny', price: null },
      {
        slug: 'sprzedawany',
        price: { amount: 49_700, currency: 'PLN', compareAt: null, installments: 3 },
      },
    ]);
    for (const course of courses) {
      expect(course.createdAt).toBeInstanceOf(Date);
      expect(course.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    }
  });

  it('changes the address and visibility, keeping the address unique', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) =>
      createCourse(ctx, usage, newCourse('Pierwszy', 'pierwszy')),
    );
    await inTenant(tenant, (ctx) => createCourse(ctx, usage, newCourse('Drugi', 'drugi')));

    await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, id, settings('nowy-adres', 'private')),
    );
    const taken = await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, id, settings('drugi', 'private')),
    ).catch((error: unknown) => error);

    expect(await inTenant(tenant, (ctx) => getCourse(ctx, id))).toMatchObject({
      slug: 'nowy-adres',
      visibility: 'private',
    });
    expect(taken).toMatchObject({ code: 'slug-taken' });
  });

  it('publishes only a course with at least one lesson, and takes it back to a draft', async () => {
    const tenant = randomUUID();
    const empty = await inTenant(tenant, (ctx) =>
      createCourse(ctx, usage, newCourse('Pusty', 'pusty')),
    );
    const ready = await courseWithLesson(tenant, 'gotowy');

    const refused = await inTenant(tenant, (ctx) => publishCourse(ctx, empty)).catch(
      (error: unknown) => error,
    );
    await inTenant(tenant, (ctx) => publishCourse(ctx, ready));
    const published = await inTenant(tenant, (ctx) => getCourse(ctx, ready));
    await inTenant(tenant, (ctx) => unpublishCourse(ctx, ready));

    expect(refused).toMatchObject({ code: 'no-lessons' });
    expect(published?.status).toBe('published');
    expect((await inTenant(tenant, (ctx) => getCourse(ctx, ready)))?.status).toBe('draft');
  });

  it('finds courses for the panel search, the tenant’s own only', async () => {
    const tenant = randomUUID();
    await courseWithLesson(tenant, 'szukaj-mnie');
    await courseWithLesson(randomUUID(), 'obcy');

    const hits = await inTenant(tenant, (ctx) => searchCourses(ctx, 'pewnosc', { limit: 5 }));

    expect(hits).toEqual([{ kind: 'course', id: expect.any(String), title: 'Pewność siebie' }]);
  });

  it('exports every course with its program, for the data export (ADR 0015)', async () => {
    const tenant = randomUUID();
    await courseWithLesson(tenant, 'do-eksportu');

    const exported = await inTenant(tenant, (ctx) => exportCourses(ctx));

    expect(exported).toEqual([
      expect.objectContaining({
        slug: 'do-eksportu',
        modules: [
          expect.objectContaining({
            title: 'Start',
            lessons: [expect.objectContaining({ title: 'Powitanie', kind: 'video' })],
          }),
        ],
      }),
    ]);
  });

  it('isolates courses, modules and lessons between platforms (CLAUDE.md invariant 3)', async () => {
    // A module or lesson needs a parent of the same platform: the owner's course and module are prepared first.
    const owner = randomUUID();
    const parentCourse = await courseWithLesson(owner, 'rodzic');
    const parentModule = (await inTenant(owner, (ctx) => getCourse(ctx, parentCourse)))?.modules[0]
      ?.id;
    if (!parentModule) throw new Error('The parent course has no module');

    await expectTenantIsolation({
      orm: db.orm,
      entity: Course,
      makeData: () => ({
        title: 'Izolacja',
        slug: `izolacja-${randomUUID().slice(0, 8)}`,
        searchKey: 'izolacja',
        language: 'pl',
        status: 'draft',
        visibility: 'public',
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CourseModule,
      owner,
      makeData: () => ({ course: parentCourse, title: 'Moduł', position: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CourseLesson,
      owner,
      makeData: () => ({
        module: parentModule,
        title: 'Lekcja',
        kind: 'text',
        position: 1,
        completion: 'button',
      }),
    });
  });
});

describe('an address from a course name (onboarding "Pierwszy kurs", PLAN 2.3c)', () => {
  it("derives the address from the name, numbered past the platform's own addresses", async () => {
    const anna = randomUUID();
    const free = (title: string) => inTenant(anna, (ctx) => freeCourseSlug(ctx, title));

    expect(await free('Pewność siebie w pracy')).toBe('pewnosc-siebie-w-pracy');
    await inTenant(anna, async (ctx) => {
      await createCourse(ctx, usage, newCourse('Pierwszy', 'pewnosc-siebie-w-pracy'));
      await createCourse(ctx, usage, newCourse('Drugi', 'pewnosc-siebie-w-pracy-2'));
    });
    expect(await free('Pewność siebie w pracy')).toBe('pewnosc-siebie-w-pracy-3');
    // Another platform's addresses do not count.
    expect(
      await inTenant(randomUUID(), (ctx) => freeCourseSlug(ctx, 'Pewność siebie w pracy')),
    ).toBe('pewnosc-siebie-w-pracy');
  });

  it('gives a name without letters or digits a plain address, and keeps a long one within the limit', async () => {
    const anna = randomUUID();
    const long = 'abc '.repeat(30);
    await inTenant(anna, async (ctx) => {
      await createCourse(ctx, usage, newCourse('Pierwszy', 'course'));
      await createCourse(ctx, usage, newCourse('Długi', await freeCourseSlug(ctx, long)));
    });

    expect(await inTenant(anna, (ctx) => freeCourseSlug(ctx, '!!! ???'))).toBe('course-2');
    const numbered = await inTenant(anna, (ctx) => freeCourseSlug(ctx, long));
    expect(numbered.endsWith('-2')).toBe(true);
    expect(numbered.length).toBeLessThanOrEqual(COURSE_SLUG_MAX_LENGTH);
    expect(COURSE_SLUG.test(numbered)).toBe(true);
  });
});

import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile } from '@openeduro/files';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { Video, VideoAccount, VideoSettings } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Course,
  CourseError,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  attachLessonImage,
  createCourse,
  getLessonContent,
  isLessonImage,
  saveLessonContent,
} from '../src/index';

// A lesson's content in the page builder (PLAN 2.3c): one document per lesson with its compiled stylesheet, live as
// soon as it is saved. The editor saves on its own, so a save carries the revision it loaded.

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
      StoredFile,
      VideoSettings,
      VideoAccount,
      Video,
    ],
  });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const heading = (id: string, text: string, level = 'h2') => ({
  type: 'Heading',
  props: { id, text, level, styles: { desktop: { normal: { color: { token: 'primary' } } } } },
});
const image = (id: string, fileId: string) => ({
  type: 'Image',
  props: { id, image: { fileId, width: 1, height: 1 }, alt: 'Schemat', decorative: false },
});
const documentWith = (...content: unknown[]) => ({ root: { props: {} }, content });

async function lessonIn(tenantId: string, kind: 'text' | 'video' = 'text') {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Kurs z treścią',
      slug: `tresc-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Start', release: 'immediately' });
    return addLesson(ctx, moduleId, { title: 'Pierwsza lekcja', kind });
  });
}

/** A ready image in the files module's table, as an upload leaves it. */
async function storedImage(
  tenantId: string,
  { purpose = 'lesson-image', width = 1200, height = 800 } = {},
): Promise<string> {
  return inTenant(tenantId, async ({ em }) => {
    const file = em.create(StoredFile, {
      tenantId,
      purpose,
      name: 'schemat.png',
      contentType: 'image/png',
      size: 1000,
      status: 'ready',
      width,
      height,
    });
    await em.flush();
    return file.id;
  });
}

describe("a lesson's content (PLAN 2.3c)", () => {
  it('starts empty and saves with the revision the editor loaded, refusing a stale one', async () => {
    const tenant = randomUUID();
    const lessonId = await lessonIn(tenant);

    expect(await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId))).toEqual({
      revision: 0,
      document: null,
      css: '',
      savedAt: null,
    });
    const saved = await inTenant(tenant, (ctx) =>
      saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: documentWith(heading('H-1', 'Wstęp')),
      }),
    );
    expect(saved.revision).toBe(1);
    expect(saved.savedAt).toBeInstanceOf(Date);
    await expect(
      inTenant(tenant, (ctx) =>
        saveLessonContent(ctx, lessonId, { revision: 0, document: documentWith() }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    const content = await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId));
    expect(content?.revision).toBe(1);
    expect(content?.savedAt).toEqual(saved.savedAt);
    expect(content?.document?.content[0]?.props.text).toBe('Wstęp');
  });

  it('compiles its stylesheet once, when it is saved, and keeps no search engine fields', async () => {
    const tenant = randomUUID();
    const lessonId = await lessonIn(tenant);

    await inTenant(tenant, (ctx) =>
      saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: {
          root: { props: { title: 'SEO', noindex: true, css: '.oe-page { gap: 8px; }' } },
          content: [heading('H-1', 'Wstęp')],
        },
      }),
    );

    const content = await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId));
    expect(content?.css).toContain('[data-oe-id="H-1"]');
    expect(content?.css).toContain('gap');
    expect(content?.document?.root.props).toEqual({ css: '.oe-page { gap: 8px; }' });
  });

  it('refuses content that fails the check, saying where, and keeps the saved one', async () => {
    const tenant = randomUUID();
    const lessonId = await lessonIn(tenant);

    const refused = await inTenant(tenant, (ctx) =>
      saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: documentWith(heading('H-1', 'Tytuł', 'h1')),
      }),
    ).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(CourseError);
    expect(refused).toMatchObject({
      code: 'invalid-document',
      problems: [{ path: 'content.0.props.level', reason: 'invalid-props' }],
    });
    expect((await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId)))?.revision).toBe(0);
  });

  it("never reaches another platform's lesson, or one that does not exist", async () => {
    const anna = randomUUID();
    const bob = randomUUID();
    const lessonId = await lessonIn(anna);

    for (const id of [lessonId, randomUUID(), 'not-a-uuid']) {
      expect(await inTenant(bob, (ctx) => getLessonContent(ctx, id))).toBeNull();
      await expect(
        inTenant(bob, (ctx) =>
          saveLessonContent(ctx, id, { revision: 0, document: documentWith() }),
        ),
      ).rejects.toMatchObject({ code: 'not-found' });
    }
  });
});

describe("a lesson's images (PLAN 2.3c)", () => {
  it('shows only images uploaded for the lesson, at the size their file has', async () => {
    const tenant = randomUUID();
    const lessonId = await lessonIn(tenant);
    const other = await lessonIn(tenant);
    const own = await storedImage(tenant, { width: 1200, height: 800 });
    const foreign = await storedImage(tenant);

    expect(await inTenant(tenant, (ctx) => attachLessonImage(ctx, lessonId, own))).toEqual({
      fileId: own,
      width: 1200,
      height: 800,
    });
    await inTenant(tenant, (ctx) => attachLessonImage(ctx, other, foreign));
    await inTenant(tenant, (ctx) =>
      saveLessonContent(ctx, lessonId, { revision: 0, document: documentWith(image('I-1', own)) }),
    );
    const content = await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId));
    expect(content?.document?.content[0]?.props.image).toEqual({
      fileId: own,
      width: 1200,
      height: 800,
    });

    // Another lesson's image, or a file that is no lesson image, is refused.
    for (const refused of [foreign, randomUUID()]) {
      await expect(
        inTenant(tenant, (ctx) =>
          saveLessonContent(ctx, lessonId, {
            revision: 1,
            document: documentWith(image('I-1', refused)),
          }),
        ),
      ).rejects.toMatchObject({ code: 'invalid-image' });
    }
  });

  it("attaches only the platform's ready lesson images, once each", async () => {
    const anna = randomUUID();
    const lessonId = await lessonIn(anna);
    const own = await storedImage(anna);
    // A page's image is public under /media: a lesson never takes one.
    const pageImage = await storedImage(anna, { purpose: 'image' });
    const bobs = await storedImage(randomUUID());

    await inTenant(anna, async (ctx) => {
      await attachLessonImage(ctx, lessonId, own);
      await attachLessonImage(ctx, lessonId, own);
    });
    expect(
      await inTenant(anna, ({ em }) => em.count(CourseLessonImage, { lesson: lessonId })),
    ).toBe(1);
    for (const fileId of [pageImage, bobs, randomUUID(), 'not-a-uuid']) {
      await expect(
        inTenant(anna, (ctx) => attachLessonImage(ctx, lessonId, fileId)),
      ).rejects.toMatchObject({ code: 'invalid-image' });
    }
    await expect(
      inTenant(anna, (ctx) => attachLessonImage(ctx, randomUUID(), own)),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('tells whether a file is one of the lesson’s images', async () => {
    const anna = randomUUID();
    const lessonId = await lessonIn(anna);
    const other = await lessonIn(anna);
    const own = await storedImage(anna);
    const others = await storedImage(anna);
    await inTenant(anna, async (ctx) => {
      await attachLessonImage(ctx, lessonId, own);
      await attachLessonImage(ctx, other, others);
    });

    const check = (tenant: string, lesson: string, file: string) =>
      inTenant(tenant, (ctx) => isLessonImage(ctx, lesson, file));
    expect(await check(anna, lessonId, own)).toBe(true);
    expect(await check(anna, lessonId, others)).toBe(false);
    expect(await check(anna, lessonId, randomUUID())).toBe(false);
    expect(await check(anna, 'not-a-uuid', own)).toBe(false);
    expect(await check(anna, lessonId, 'not-a-uuid')).toBe(false);
    expect(await check(randomUUID(), lessonId, own)).toBe(false);

    await expectTenantIsolation({
      orm: db.orm,
      entity: CourseLessonImage,
      owner: anna,
      makeData: () => ({ lesson: lessonId, fileId: randomUUID() }),
    });
  });
});

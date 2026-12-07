import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, fileDiscarded } from '@openeduro/files';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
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
  deleteLesson,
  deleteModule,
  exportCourses,
  getCourse,
  getLessonContent,
  isLessonImage,
  publishCourse,
  saveLessonContent,
} from '../src/index';

// A lesson's content in the page builder (PLAN 2.3c, ADR 0031): one document per lesson with its compiled stylesheet, live as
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

async function courseIn(tenantId: string) {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Kurs z treścią',
      slug: `tresc-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Start', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Pierwsza lekcja', kind: 'text' });
    return { courseId, moduleId, lessonId };
  });
}

async function lessonIn(tenantId: string) {
  return (await courseIn(tenantId)).lessonId;
}

/** Records discarded files instead of queueing their jobs. */
function recordingBus(): EventBus & { discarded: () => string[] } {
  const emitted: { name: string; payload: Record<string, string> }[] = [];
  return {
    discarded: () =>
      emitted
        .filter(({ name }) => name === fileDiscarded.name)
        .map(({ payload }) => payload.fileId ?? ''),
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload: payload as Record<string, string> });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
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

/**
 * Runs `work` in a transaction that stays open for a moment after it: `started` resolves once `work` is done, so
 * another transaction can start while this one has not committed yet.
 */
function heldOpen<T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) {
  let done!: () => void;
  const started = new Promise<void>((resolve) => {
    done = resolve;
  });
  const result = inTenant(tenantId, async (ctx) => {
    const value = await work(ctx);
    done();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return value;
  });
  return { started, result };
}

describe("a lesson's images while the lesson is deleted (PLAN 2.3c)", () => {
  it('refuses an image for a lesson whose deletion has not committed yet as not found', async () => {
    const tenant = randomUUID();
    const lessonId = await lessonIn(tenant);
    const fileId = await storedImage(tenant);

    const deleting = heldOpen(tenant, (ctx) => deleteLesson(ctx, recordingBus(), lessonId));
    await deleting.started;
    const attached = inTenant(tenant, (ctx) => attachLessonImage(ctx, lessonId, fileId)).catch(
      (error: unknown) => error,
    );

    await deleting.result;
    expect(await attached).toMatchObject({ name: 'CourseError', code: 'not-found' });
  });

  it('discards an image attached while its lesson or module was being deleted', async () => {
    const tenant = randomUUID();
    const { moduleId, lessonId } = await courseIn(tenant);
    const other = await inTenant(tenant, (ctx) =>
      addLesson(ctx, moduleId, { title: 'Druga lekcja', kind: 'text' }),
    );
    const [first, second] = [await storedImage(tenant), await storedImage(tenant)];
    const bus = recordingBus();

    const attaching = heldOpen(tenant, (ctx) => attachLessonImage(ctx, lessonId, first));
    await attaching.started;
    const deleted = inTenant(tenant, (ctx) => deleteLesson(ctx, bus, lessonId));
    await attaching.result;
    await deleted;
    expect(bus.discarded()).toEqual([first]);

    const attachingAgain = heldOpen(tenant, (ctx) => attachLessonImage(ctx, other, second));
    await attachingAgain.started;
    const moduleDeleted = inTenant(tenant, (ctx) =>
      deleteModule(ctx, bus, moduleId, { lessons: 'delete' }),
    );
    await attachingAgain.result;
    await moduleDeleted;
    expect(bus.discarded()).toEqual([first, second]);
  });
});

describe("a lesson's content and images through the program (PLAN 2.3c)", () => {
  it("discards a deleted lesson's and module's images once no lesson has them", async () => {
    const tenant = randomUUID();
    const { courseId, moduleId, lessonId } = await courseIn(tenant);
    const own = await storedImage(tenant);
    const shared = await storedImage(tenant);
    const bus = recordingBus();
    const second = await inTenant(tenant, async (ctx) => {
      const other = await addLesson(ctx, moduleId, { title: 'Druga lekcja', kind: 'text' });
      await attachLessonImage(ctx, lessonId, own);
      await attachLessonImage(ctx, lessonId, shared);
      await attachLessonImage(ctx, other, shared);
      return other;
    });

    await inTenant(tenant, (ctx) => deleteLesson(ctx, bus, lessonId));
    expect(bus.discarded()).toEqual([own]);
    await inTenant(tenant, (ctx) => deleteModule(ctx, bus, moduleId, { lessons: 'delete' }));
    expect(bus.discarded()).toEqual([own, shared]);
    expect(await inTenant(tenant, (ctx) => isLessonImage(ctx, second, shared))).toBe(false);
    expect((await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))?.modules).toEqual([]);
  });

  it('copies the content with the course and shares its images; the last lesson that has them releases them', async () => {
    const tenant = randomUUID();
    const { courseId, lessonId } = await courseIn(tenant);
    const fileId = await storedImage(tenant);
    const bus = recordingBus();
    await inTenant(tenant, async (ctx) => {
      await attachLessonImage(ctx, lessonId, fileId);
      await saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: documentWith(heading('H-1', 'Wstęp'), image('I-1', fileId)),
      });
    });
    const source = await inTenant(tenant, (ctx) => getLessonContent(ctx, lessonId));

    const copyId = await inTenant(tenant, (ctx) =>
      createCourse(ctx, usage, {
        title: 'Kopia',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: courseId,
      }),
    );
    const copied = (await inTenant(tenant, (ctx) => getCourse(ctx, copyId)))?.modules[0]?.lessons[0]
      ?.id;
    if (!copied) throw new Error('expected a copied lesson');

    const content = await inTenant(tenant, (ctx) => getLessonContent(ctx, copied));
    expect(content).toMatchObject({ document: source?.document, css: source?.css, revision: 0 });
    expect(await inTenant(tenant, (ctx) => isLessonImage(ctx, copied, fileId))).toBe(true);
    await inTenant(tenant, (ctx) => deleteLesson(ctx, bus, lessonId));
    expect(bus.discarded()).toEqual([]);
    await inTenant(tenant, (ctx) => deleteLesson(ctx, bus, copied));
    expect(bus.discarded()).toEqual([fileId]);
  });

  it("exports each lesson's content and image ids", async () => {
    const tenant = randomUUID();
    const { moduleId, lessonId } = await courseIn(tenant);
    const fileId = await storedImage(tenant);
    await inTenant(tenant, async (ctx) => {
      await attachLessonImage(ctx, lessonId, fileId);
      await saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: documentWith(heading('H-1', 'Wstęp')),
      });
      await addLesson(ctx, moduleId, { title: 'Bez treści', kind: 'video' });
    });

    const [course] = await inTenant(tenant, (ctx) => exportCourses(ctx));

    expect(
      course?.modules[0]?.lessons.map(({ title, content, imageIds }) => ({
        title,
        content,
        imageIds,
      })),
    ).toEqual([
      {
        title: 'Pierwsza lekcja',
        content: documentWith({ type: 'Heading', props: heading('H-1', 'Wstęp').props }),
        imageIds: [fileId],
      },
      { title: 'Bez treści', content: null, imageIds: [] },
    ]);
  });
});

describe('publishing a course with text lessons (PLAN 2.3c)', () => {
  it('refuses while a text lesson has no content, naming each such lesson in program order', async () => {
    const tenant = randomUUID();
    const { courseId, moduleId, lessonId } = await courseIn(tenant);
    const emptied = await inTenant(tenant, async (ctx) => {
      // Video and audio lessons have their media; content is optional for them.
      await addLesson(ctx, moduleId, { title: 'Wideo bez opisu', kind: 'video' });
      const next = await addModule(ctx, courseId, { title: 'Dalej', release: 'immediately' });
      await addLesson(ctx, next, { title: 'Nagranie', kind: 'audio' });
      const id = await addLesson(ctx, next, { title: 'Pusta strona', kind: 'text' });
      // Saved, then emptied: a document without blocks is no content.
      await saveLessonContent(ctx, id, {
        revision: 0,
        document: documentWith(heading('H-1', 'x')),
      });
      await saveLessonContent(ctx, id, { revision: 1, document: documentWith() });
      return id;
    });
    const status = async () => (await inTenant(tenant, (ctx) => getCourse(ctx, courseId)))?.status;

    const refused = await inTenant(tenant, (ctx) => publishCourse(ctx, courseId)).catch(
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(CourseError);
    expect(refused).toMatchObject({
      code: 'empty-text-lessons',
      lessons: [
        { id: lessonId, title: 'Pierwsza lekcja' },
        { id: emptied, title: 'Pusta strona' },
      ],
    });
    expect(await status()).toBe('draft');

    // Structure and blank text are no content either.
    await inTenant(tenant, async (ctx) => {
      await saveLessonContent(ctx, lessonId, {
        revision: 0,
        document: documentWith(heading('H-1', 'Wstęp')),
      });
      await saveLessonContent(ctx, emptied, {
        revision: 2,
        document: documentWith(
          { type: 'Container', props: { id: 'C-1', items: [] } },
          { type: 'Divider', props: { id: 'D-1' } },
          { type: 'Text', props: { id: 'T-1', text: '<p> </p>' } },
        ),
      });
    });
    await expect(inTenant(tenant, (ctx) => publishCourse(ctx, courseId))).rejects.toMatchObject({
      code: 'empty-text-lessons',
      lessons: [{ id: emptied, title: 'Pusta strona' }],
    });

    await inTenant(tenant, (ctx) =>
      saveLessonContent(ctx, emptied, {
        revision: 3,
        document: documentWith({ type: 'Text', props: { id: 'T-1', text: '<p>Krok 1</p>' } }),
      }),
    );
    // In a transaction of its own: the content is read from the database, not from the saves above.
    await inTenant(tenant, (ctx) => publishCourse(ctx, courseId));
    expect(await status()).toBe('published');
  });
});

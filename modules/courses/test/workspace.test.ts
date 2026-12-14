import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, fileDiscarded } from '@openeduro/files';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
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
  addLessonFile,
  addModule,
  archiveCourse,
  coursePrice,
  createCourse,
  deleteCourse,
  getCourse,
  listCourses,
  restoreCourse,
  setCourseCover,
  setCourseLongDescription,
} from '../src/index';

// ADR 0035: a course's cover, long description, archive and delete, as the products panel uses them.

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

const NOW = new Date('2027-03-02T12:00:00Z');

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof CourseError ? error.code : error),
  );

function recordingBus(): EventBus & { discarded: string[] } {
  const discarded: string[] = [];
  return {
    discarded,
    emit: (_context, event, payload) => {
      if (event.name === fileDiscarded.name) discarded.push((payload as { fileId: string }).fileId);
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

async function file(
  { em, tenantId }: TenantContext,
  purpose: 'image' | 'attachment' = 'image',
  status = 'ready',
): Promise<string> {
  const row = em.create(StoredFile, {
    tenantId,
    purpose,
    name: purpose === 'image' ? 'okladka.webp' : 'karta.pdf',
    contentType: purpose === 'image' ? 'image/webp' : 'application/pdf',
    size: 10,
    status,
  });
  await em.flush();
  return row.id;
}

const newCourse = (ctx: TenantContext, slug = `kurs-${randomUUID().slice(0, 8)}`) =>
  createCourse(ctx, usage, { title: 'Pewność siebie', slug, language: 'pl', start: 'empty' });

describe('course cover and long description (ADR 0035)', () => {
  it('takes a ready image as the cover, and discards the one it replaces once no course uses it', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const id = await newCourse(ctx);
      const first = await file(ctx);
      await setCourseCover(ctx, events, id, first);
      expect((await getCourse(ctx, id))?.coverFileId).toBe(first);
      expect(await codeOf(setCourseCover(ctx, events, id, await file(ctx, 'attachment')))).toBe(
        'invalid-media',
      );
      expect(
        await codeOf(setCourseCover(ctx, events, id, await file(ctx, 'image', 'pending'))),
      ).toBe('invalid-media');

      await setCourseCover(ctx, events, id, await file(ctx));
      expect(events.discarded).toEqual([first]);
      await setCourseCover(ctx, events, id, null);
      expect((await getCourse(ctx, id))?.coverFileId).toBeNull();
      expect(events.discarded).toHaveLength(2);
    });
  });

  it("shares the cover and long description with a copy, and keeps the copy's cover when the source drops it", async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const source = await newCourse(ctx);
      const cover = await file(ctx);
      await setCourseCover(ctx, events, source, cover);
      await setCourseLongDescription(ctx, source, '<h2>Dla kogo</h2><p>Opis</p>');
      const copy = await createCourse(ctx, usage, {
        title: 'Pewność siebie (kopia)',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: source,
      });
      expect(await getCourse(ctx, copy)).toMatchObject({
        coverFileId: cover,
        longDescription: '<h2>Dla kogo</h2><p>Opis</p>',
      });
      await setCourseCover(ctx, events, source, null);
      expect(events.discarded).toEqual([]);
    });
  });

  it('saves the long description through the rich text allowlist, with headings', async () => {
    const anna = randomUUID();
    await inTenant(anna, async (ctx) => {
      const id = await newCourse(ctx);
      await setCourseLongDescription(
        ctx,
        id,
        '<h3>Plan</h3><p style="x">A<script>x()</script></p>',
      );
      expect((await getCourse(ctx, id))?.longDescription).toBe('<h3>Plan</h3><p>A</p>');
      await setCourseLongDescription(ctx, id, '  ');
      expect((await getCourse(ctx, id))?.longDescription).toBeNull();
      await expect(setCourseLongDescription(ctx, id, 'x'.repeat(20_001))).rejects.toThrow();
    });
  });
});

describe('course archive (ADR 0035)', () => {
  it('archives a course and restores it as it was; the list and sale say so', async () => {
    const anna = randomUUID();
    await inTenant(anna, async (ctx) => {
      const id = await newCourse(ctx);
      await archiveCourse(ctx, id, NOW);
      expect((await getCourse(ctx, id))?.archivedAt).toEqual(NOW);
      expect((await coursePrice(ctx, id))?.archived).toBe(true);
      const { courses } = await listCourses(ctx, { page: 1, pageSize: 10 });
      expect(courses.find((course) => course.id === id)).toMatchObject({
        archivedAt: NOW,
        coverFileId: null,
      });

      await restoreCourse(ctx, id);
      expect((await getCourse(ctx, id))?.archivedAt).toBeNull();
      expect((await coursePrice(ctx, id))?.archived).toBe(false);
    });
  });
});

describe('course delete (ADR 0035)', () => {
  it('deletes a course with its program and discards the media no other course uses', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const id = await newCourse(ctx);
      const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
      const lessonId = await addLesson(ctx, moduleId, { title: 'Witaj', kind: 'text' });
      const sheet = await file(ctx, 'attachment');
      await addLessonFile(ctx, lessonId, sheet);
      const cover = await file(ctx);
      await setCourseCover(ctx, events, id, cover);

      await deleteCourse(ctx, events, id);
      expect(await getCourse(ctx, id)).toBeNull();
      expect(events.discarded.sort()).toEqual([sheet, cover].sort());
    });
  });

  it("keeps a copy's shared media, and refuses a course another course requires", async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const id = await newCourse(ctx);
      await setCourseCover(ctx, events, id, await file(ctx));
      await createCourse(ctx, usage, {
        title: 'Kopia',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: id,
      });
      await deleteCourse(ctx, events, id);
      expect(events.discarded).toEqual([]);

      const first = await newCourse(ctx);
      const second = await newCourse(ctx);
      const { updateCourseSettings } = await import('../src/index');
      const detail = await getCourse(ctx, second);
      await updateCourseSettings(ctx, second, {
        slug: detail?.slug ?? '',
        visibility: 'public',
        access: 'lifetime',
        prerequisiteCourseId: first,
        capacity: null,
      });
      expect(await codeOf(deleteCourse(ctx, events, first))).toBe('is-prerequisite');
    });
  });

  it('sets a prerequisite only after a delete of that course ends, then refuses it', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    const { gone, other, slug } = await inTenant(anna, async (ctx) => {
      const gone = await newCourse(ctx);
      const other = await newCourse(ctx);
      return { gone, other, slug: (await getCourse(ctx, other))?.slug ?? '' };
    });
    const { updateCourseSettings } = await import('../src/index');
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = () => {};
    const deleted = new Promise<void>((resolve) => (held = resolve));
    // The delete is done but not committed yet: its transaction waits.
    const deleting = inTenant(anna, async (ctx) => {
      await deleteCourse(ctx, events, gone);
      held();
      await gate;
    });
    await deleted;
    const setting = codeOf(
      inTenant(anna, (ctx) =>
        updateCourseSettings(ctx, other, {
          slug,
          visibility: 'public',
          access: 'lifetime',
          prerequisiteCourseId: gone,
          capacity: null,
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await deleting;
    expect(await setting).toBe('invalid-prerequisite');
  });
});

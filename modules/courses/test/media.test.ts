import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile } from '@openeduro/files';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { Video, VideoAccount, VideoSettings, videoDiscarded } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  LESSON_FILES_MAX,
  addLesson,
  addLessonFile,
  addModule,
  createCourse,
  deleteLesson,
  deleteModule,
  exportCourses,
  getCourse,
  getLesson,
  lockMedia,
  removeLessonFile,
  setLessonAudio,
  setLessonVideo,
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

/** Records discards instead of queueing their jobs. */
function recordingBus(): EventBus & { discarded: () => string[] } {
  const emitted: { name: string; payload: Record<string, string> }[] = [];
  return {
    discarded: () =>
      emitted.map(({ name, payload }) =>
        name === videoDiscarded.name ? `video:${payload.videoId}` : `file:${payload.fileId}`,
      ),
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload: payload as Record<string, string> });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

/** A ready video and files of the platform, as the video and files modules leave them. */
async function media(tenantId: string) {
  return inTenant(tenantId, async ({ em }) => {
    const video = () =>
      em.create(Video, {
        tenantId,
        provider: 'storage',
        name: 'lekcja.mp4',
        size: 10,
        status: 'ready',
        durationSeconds: 60,
      }).id;
    const file = (purpose: string, name: string, status = 'ready') =>
      em.create(StoredFile, {
        tenantId,
        purpose,
        name,
        contentType: 'application/pdf',
        size: 10,
        status,
      }).id;
    const ids = {
      video: video(),
      otherVideo: video(),
      audio: file('audio', 'nagranie.mp3'),
      sheet: file('attachment', 'karta.pdf'),
      slides: file('attachment', 'slajdy.pdf'),
      pending: file('attachment', 'wysyłany.pdf', 'pending'),
    };
    await em.flush();
    return ids;
  });
}

async function lesson(tenantId: string) {
  return inTenant(tenantId, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Kurs z mediami',
      slug: `media-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Start', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    return { courseId, moduleId, lessonId };
  });
}

describe("a lesson's media (mockup LessonEditor, ADR 0025)", () => {
  it('attaches a video, replaces it and discards the replaced one when no lesson uses it any more', async () => {
    const tenantId = randomUUID();
    const ids = await media(tenantId);
    const { lessonId } = await lesson(tenantId);
    const bus = recordingBus();

    await inTenant(tenantId, (ctx) => setLessonVideo(ctx, bus, lessonId, ids.video));
    expect((await inTenant(tenantId, (ctx) => getLesson(ctx, lessonId)))?.media.videoId).toBe(
      ids.video,
    );
    await inTenant(tenantId, (ctx) => setLessonVideo(ctx, bus, lessonId, ids.otherVideo));
    await inTenant(tenantId, (ctx) => setLessonVideo(ctx, bus, lessonId, null));

    expect(bus.discarded()).toEqual([`video:${ids.video}`, `video:${ids.otherVideo}`]);
    expect((await inTenant(tenantId, (ctx) => getLesson(ctx, lessonId)))?.media.videoId).toBeNull();
  });

  it("refuses another platform's video, a missing one and a file of the wrong purpose or not uploaded", async () => {
    const anna = randomUUID();
    const bob = randomUUID();
    const annas = await media(anna);
    const bobs = await media(bob);
    const { lessonId } = await lesson(anna);
    const bus = recordingBus();

    await inTenant(anna, async (ctx) => {
      for (const attempt of [
        () => setLessonVideo(ctx, bus, lessonId, bobs.video),
        () => setLessonVideo(ctx, bus, lessonId, randomUUID()),
        () => setLessonAudio(ctx, bus, lessonId, annas.sheet),
        () => addLessonFile(ctx, lessonId, annas.audio),
        () => addLessonFile(ctx, lessonId, annas.pending),
        () => addLessonFile(ctx, lessonId, bobs.sheet),
      ]) {
        await expect(attempt()).rejects.toMatchObject({ code: 'invalid-media' });
      }
    });
    expect(bus.discarded()).toEqual([]);
  });

  it('keeps audio and attachments in order, up to the limit, and discards a removed attachment', async () => {
    const tenantId = randomUUID();
    const ids = await media(tenantId);
    const { lessonId } = await lesson(tenantId);
    const bus = recordingBus();

    await inTenant(tenantId, async (ctx) => {
      await setLessonAudio(ctx, bus, lessonId, ids.audio);
      await addLessonFile(ctx, lessonId, ids.sheet);
      await addLessonFile(ctx, lessonId, ids.slides);
      await addLessonFile(ctx, lessonId, ids.sheet);
    });
    const detail = await inTenant(tenantId, (ctx) => getLesson(ctx, lessonId));
    expect(detail?.media).toEqual({
      videoId: null,
      audioFileId: ids.audio,
      fileIds: [ids.sheet, ids.slides],
    });

    await inTenant(tenantId, (ctx) => removeLessonFile(ctx, bus, lessonId, ids.sheet));
    expect(bus.discarded()).toEqual([`file:${ids.sheet}`]);
    expect((await inTenant(tenantId, (ctx) => getLesson(ctx, lessonId)))?.media.fileIds).toEqual([
      ids.slides,
    ]);

    await inTenant(tenantId, async ({ em }) => {
      for (let i = 1; i < LESSON_FILES_MAX; i += 1) {
        em.create(CourseLessonFile, {
          tenantId,
          lesson: lessonId,
          fileId: randomUUID(),
          position: i,
        });
      }
      await em.flush();
    });
    const more = await media(tenantId);
    await expect(
      inTenant(tenantId, (ctx) => addLessonFile(ctx, lessonId, more.sheet)),
    ).rejects.toMatchObject({ code: 'too-many-files' });
  });

  it("discards a deleted lesson's and module's media, but not when the lessons move", async () => {
    const tenantId = randomUUID();
    const ids = await media(tenantId);
    const { courseId, moduleId, lessonId } = await lesson(tenantId);
    const bus = recordingBus();
    const second = await inTenant(tenantId, async (ctx) => {
      await setLessonVideo(ctx, bus, lessonId, ids.video);
      await setLessonAudio(ctx, bus, lessonId, ids.audio);
      await addLessonFile(ctx, lessonId, ids.sheet);
      const other = await addModule(ctx, courseId, { title: 'Dalej', release: 'immediately' });
      const moved = await addLesson(ctx, other, { title: 'Druga lekcja', kind: 'video' });
      await setLessonVideo(ctx, bus, moved, ids.otherVideo);
      return { other, moved };
    });

    await inTenant(tenantId, (ctx) =>
      deleteModule(ctx, bus, second.other, { lessons: 'move', targetModuleId: moduleId }),
    );
    expect(bus.discarded()).toEqual([]);
    await inTenant(tenantId, (ctx) => deleteLesson(ctx, bus, lessonId));
    expect(bus.discarded().sort()).toEqual(
      [`video:${ids.video}`, `file:${ids.audio}`, `file:${ids.sheet}`].sort(),
    );
    await inTenant(tenantId, (ctx) => deleteModule(ctx, bus, moduleId, { lessons: 'delete' }));
    expect(bus.discarded()).toContain(`video:${ids.otherVideo}`);
  });

  it('shares the media with a copy of the course, and discards them with the last lesson that uses them', async () => {
    const tenantId = randomUUID();
    const ids = await media(tenantId);
    const { courseId, lessonId } = await lesson(tenantId);
    const bus = recordingBus();
    await inTenant(tenantId, async (ctx) => {
      await setLessonVideo(ctx, bus, lessonId, ids.video);
      await addLessonFile(ctx, lessonId, ids.sheet);
    });

    const copyId = await inTenant(tenantId, (ctx) =>
      createCourse(ctx, usage, {
        title: 'Kopia',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: courseId,
      }),
    );
    const copied = (await inTenant(tenantId, (ctx) => getCourse(ctx, copyId)))?.modules[0]
      ?.lessons[0];
    expect(copied?.videoId).toBe(ids.video);
    const copiedMedia = await inTenant(tenantId, (ctx) => getLesson(ctx, copied?.id ?? ''));
    expect(copiedMedia?.media.fileIds).toEqual([ids.sheet]);

    await inTenant(tenantId, (ctx) => deleteLesson(ctx, bus, lessonId));
    expect(bus.discarded()).toEqual([]);
    await inTenant(tenantId, (ctx) => deleteLesson(ctx, bus, copied?.id ?? ''));
    expect(bus.discarded().sort()).toEqual([`file:${ids.sheet}`, `video:${ids.video}`].sort());
  });

  it("exports each lesson's media ids, and keeps its attachments to the platform", async () => {
    const tenantId = randomUUID();
    const ids = await media(tenantId);
    const { lessonId } = await lesson(tenantId);
    await inTenant(tenantId, async (ctx) => {
      await setLessonVideo(ctx, recordingBus(), lessonId, ids.video);
      await addLessonFile(ctx, lessonId, ids.sheet);
    });

    const [course] = await inTenant(tenantId, (ctx) => exportCourses(ctx));

    expect(course?.modules[0]?.lessons[0]).toMatchObject({
      videoId: ids.video,
      audioFileId: null,
      fileIds: [ids.sheet],
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CourseLessonFile,
      owner: tenantId,
      makeData: () => ({ lesson: lessonId, fileId: randomUUID(), position: 0 }),
    });
  });
});

describe('media changes run one after another per platform', () => {
  it("holds the platform's media lock until the transaction ends, and not for other platforms", async () => {
    const anna = randomUUID();
    const order: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => (locked = resolve));

    const first = inTenant(anna, async (ctx) => {
      await lockMedia(ctx);
      locked();
      await held;
      order.push('first done');
    });
    await isLocked;
    const second = inTenant(anna, async (ctx) => {
      await lockMedia(ctx);
      order.push('second locked');
    });
    await inTenant(randomUUID(), async (ctx) => {
      await lockMedia(ctx);
      order.push('other platform locked');
    });
    release();
    await Promise.all([first, second]);

    expect(order).toEqual(['other platform locked', 'first done', 'second locked']);
  });
});

describe('the "Kurs wideo" template (mockup NewCourse)', () => {
  it('starts a course with three modules of video lessons and a quiz, titled in the course language', async () => {
    const tenantId = randomUUID();

    const [pl, en] = await inTenant(tenantId, async (ctx) => {
      const create = (language: 'pl' | 'en') =>
        createCourse(ctx, usage, {
          title: 'Kurs wideo',
          slug: `wideo-${language}-${randomUUID().slice(0, 6)}`,
          language,
          start: 'video',
        });
      return [await getCourse(ctx, await create('pl')), await getCourse(ctx, await create('en'))];
    });

    expect(pl?.modules.map((module) => module.title)).toEqual([
      'Wprowadzenie',
      'Główna część',
      'Podsumowanie',
    ]);
    expect(en?.modules.map((module) => module.title)).toEqual([
      'Introduction',
      'Main part',
      'Wrap-up',
    ]);
    const lessons = pl?.modules.flatMap((module) => module.lessons) ?? [];
    expect(lessons.map((each) => each.title)).toEqual([
      'Powitanie',
      'Jak korzystać z kursu',
      'Lekcja 1',
      'Lekcja 2',
      'Lekcja 3',
      'Podsumowanie i dalsze kroki',
      'Sprawdź się',
    ]);
    const quiz = lessons.pop();
    expect(quiz).toMatchObject({ kind: 'quiz', completion: 'pass' });
    expect(lessons.every((each) => each.kind === 'video' && each.completion === 'watch')).toBe(
      true,
    );
    expect(pl?.status).toBe('draft');
  });

  it('starts a course that ends with an exam for a certificate (ADR 0057)', async () => {
    const tenantId = randomUUID();
    const course = await inTenant(tenantId, async (ctx) =>
      getCourse(
        ctx,
        await createCourse(ctx, usage, {
          title: 'Kurs',
          slug: 'kurs',
          language: 'pl',
          start: 'certificate',
        }),
      ),
    );
    expect(course?.modules.map((module) => module.title)).toEqual([
      'Wprowadzenie',
      'Główna część',
      'Podsumowanie',
      'Egzamin',
    ]);
    expect(course?.modules.at(-1)?.lessons).toMatchObject([
      { title: 'Egzamin końcowy', kind: 'quiz', completion: 'pass' },
    ]);
  });
});

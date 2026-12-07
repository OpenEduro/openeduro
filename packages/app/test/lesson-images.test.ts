import { randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  attachLessonImage,
  coursesModule,
  createCourse,
  publishCourse,
  saveLessonContent,
  unpublishCourse,
  updateCourseSettings,
  updateLesson,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, enrolmentsModule } from '@openeduro/enrolments';
import { StoredFile, discardFile, filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LESSON_IMAGE_URL_SECONDS,
  lessonImageUrl,
  type LessonImageViewer,
} from '../src/lesson-images';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// A lesson's images are never public (CLAUDE.md invariant 11; PLAN 2.3c): `/learn/media/<lesson>/<file>` hands out a
// short-lived signed link only to a student who may open the lesson now (enrolment, release, prerequisite, as the
// lesson page decides) and to the platform's panel members, who preview it in the editor.

let db: PlatformTestDatabase;
const storage = testStorage();
const usage = usageGate(createRegistry([]));
const DAY = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Europe/Warsaw';
const PANEL: LessonImageViewer = { kind: 'panel' };

/** Queues nothing: enrolments announce themselves, discards queue their deletion. */
const bus: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: () => storage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
  ]);
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

async function lessonImage(ctx: TenantContext, lessonId: string): Promise<string> {
  const file = ctx.em.create(StoredFile, {
    tenantId: ctx.tenantId,
    purpose: 'lesson-image',
    name: 'schemat.png',
    contentType: 'image/png',
    size: 1000,
    status: 'ready',
    width: 800,
    height: 600,
  });
  await ctx.em.flush();
  await attachLessonImage(ctx, lessonId, file.id);
  return file.id;
}

const content = {
  root: { props: {} },
  content: [{ type: 'Text', props: { id: 'T-1', text: '<p>Krok 1</p>' } }],
};

/** A published course of two text lessons with an image each; the second opens after `days`. */
async function course(tenantId: string, { days = 0, prerequisite = null as string | null } = {}) {
  return inTenant(tenantId, async (ctx) => {
    const slug = `kurs-${randomUUID().slice(0, 8)}`;
    const courseId = await createCourse(ctx, usage, {
      title: 'Kurs',
      slug,
      language: 'pl',
      start: 'empty',
    });
    if (prerequisite) {
      await updateCourseSettings(ctx, courseId, {
        slug,
        visibility: 'public',
        access: 'lifetime',
        prerequisiteCourseId: prerequisite,
        capacity: null,
      });
    }
    const moduleId = await addModule(ctx, courseId, { title: 'Start', release: 'immediately' });
    const open = await addLesson(ctx, moduleId, { title: 'Otwarta', kind: 'text' });
    const later = await addLesson(ctx, moduleId, { title: 'Później', kind: 'text' });
    if (days > 0) {
      await updateLesson(ctx, later, {
        title: 'Później',
        kind: 'text',
        completion: 'button',
        freePreview: false,
        release: 'days',
        days,
      });
    }
    for (const id of [open, later]) {
      await saveLessonContent(ctx, id, { revision: 0, document: content });
    }
    const images = { open: await lessonImage(ctx, open), later: await lessonImage(ctx, later) };
    await publishCourse(ctx, courseId);
    return { courseId, lessons: { open, later }, images };
  });
}

async function student(
  tenantId: string,
  courseId: string,
  { enrolledAt = new Date(), accessUntil = null as Date | null } = {},
): Promise<LessonImageViewer> {
  const userId = randomUUID();
  await inTenant(tenantId, (ctx) =>
    enrolStudent(ctx, bus, { courseId, userId, accessUntil, welcome: false, now: enrolledAt }),
  );
  return { kind: 'student', userId, timeZone: TIME_ZONE };
}

const urlFor = (tenantId: string, viewer: LessonImageViewer, lessonId: string, fileId: string) =>
  inTenant(tenantId, (ctx) => lessonImageUrl(ctx, storage, viewer, lessonId, fileId));

describe("a lesson's image link (PLAN 2.3c)", () => {
  it('signs a short-lived link for a student who may open the lesson now', async () => {
    const tenant = randomUUID();
    const { courseId, lessons, images } = await course(tenant);
    const viewer = await student(tenant, courseId);

    const url = await urlFor(tenant, viewer, lessons.open, images.open);

    expect(url).toContain(`tenants/${tenant}/lesson-image/${images.open}`);
    expect(url).toContain(`X-Amz-Expires=${LESSON_IMAGE_URL_SECONDS}`);
    expect(LESSON_IMAGE_URL_SECONDS).toBeLessThanOrEqual(15 * 60);
  });

  it("refuses another lesson's image, a file that is no image of the lesson, and unknown ids", async () => {
    const tenant = randomUUID();
    const { courseId, lessons, images } = await course(tenant);
    const viewer = await student(tenant, courseId);

    for (const viewerOf of [viewer, PANEL]) {
      expect(await urlFor(tenant, viewerOf, lessons.open, images.later)).toBeNull();
      expect(await urlFor(tenant, viewerOf, lessons.open, randomUUID())).toBeNull();
      expect(await urlFor(tenant, viewerOf, randomUUID(), images.open)).toBeNull();
      expect(await urlFor(tenant, viewerOf, 'not-a-uuid', 'not-a-uuid')).toBeNull();
    }
  });

  it('refuses a student whose lesson is not open: drip, prerequisite, access, enrolment, a draft course', async () => {
    const tenant = randomUUID();
    const dripped = await course(tenant, { days: 7 });
    const required = await course(tenant);
    const gated = await course(tenant, { prerequisite: required.courseId });

    const enrolled = await student(tenant, dripped.courseId);
    expect(await urlFor(tenant, enrolled, dripped.lessons.later, dripped.images.later)).toBeNull();
    expect(
      await urlFor(tenant, enrolled, dripped.lessons.open, dripped.images.open),
    ).not.toBeNull();

    const beforePrerequisite = await student(tenant, gated.courseId);
    expect(
      await urlFor(tenant, beforePrerequisite, gated.lessons.open, gated.images.open),
    ).toBeNull();

    const expired = await student(tenant, dripped.courseId, {
      enrolledAt: new Date(Date.now() - 10 * DAY),
      accessUntil: new Date(Date.now() - 5 * DAY),
    });
    expect(await urlFor(tenant, expired, dripped.lessons.open, dripped.images.open)).toBeNull();

    const outsider: LessonImageViewer = {
      kind: 'student',
      userId: randomUUID(),
      timeZone: TIME_ZONE,
    };
    expect(await urlFor(tenant, outsider, dripped.lessons.open, dripped.images.open)).toBeNull();

    await inTenant(tenant, (ctx) => unpublishCourse(ctx, dripped.courseId));
    expect(await urlFor(tenant, enrolled, dripped.lessons.open, dripped.images.open)).toBeNull();
  });

  it("lets the platform's panel members preview any lesson's image, never another platform's", async () => {
    const anna = randomUUID();
    const { lessons, images } = await course(anna, { days: 7 });

    expect(await urlFor(anna, PANEL, lessons.later, images.later)).not.toBeNull();
    expect(await urlFor(randomUUID(), PANEL, lessons.later, images.later)).toBeNull();
  });

  it('refuses an image whose file was discarded', async () => {
    const tenant = randomUUID();
    const { lessons, images } = await course(tenant);
    await inTenant(tenant, (ctx) => discardFile(ctx, bus, images.open));

    expect(await urlFor(tenant, PANEL, lessons.open, images.open)).toBeNull();
  });
});

'use server';

import { createCourseWithTasks, publishCourseWithTasks } from '@openeduro/app';
import {
  CourseError,
  addLesson,
  addModule,
  deleteLesson,
  deleteModule,
  getCourse,
  moveLesson,
  moveModule,
  setCoursePrice,
  unpublishCourse,
  updateCourseSettings,
  updateLesson,
  updateModule,
} from '@openeduro/courses';
import {
  COURSE_ACCESSES,
  COURSE_CURRENCIES,
  COURSE_VISIBILITIES,
  LESSON_COMPLETIONS,
  LESSON_KINDS,
  LESSON_RELEASES,
  MODULE_RELEASES,
} from '@openeduro/courses/rules';
import { withTenant } from '@openeduro/db';
import { usageGate, type TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import {
  courseFailure,
  courseSettingsErrors,
  courseSettingsPayload,
  lessonErrors,
  lessonPayload,
  moduleDeletionErrors,
  moduleDeletionPayload,
  moduleErrors,
  modulePayload,
  newCourseErrors,
  newCoursePayload,
  newLessonErrors,
  type CourseFailure,
  type FieldErrors,
} from '../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../lib/db';
import { managedPlatform, platformName } from '../../../../../lib/platform';
import { requireSession } from '../../../../../lib/session';
import { coursePriceErrors, coursePricePayload } from '../../../../../lib/price-forms';

// Server actions of the course screens (PLAN 2.1): they check who asks, check the shape of what the client sent,
// validate with the forms' own rules, call the courses module in the tenant's transaction and answer in a form the
// screens can show. No business rules live here.

export type CourseActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: CourseFailure };

// What each action takes from the client. Server actions are public endpoints: anything of another shape gets the
// generic failure; the values themselves are validated by the forms' rules and again by the module.
const ID = z.string();
const NEW_COURSE_INPUT = z.object({
  title: z.string(),
  slug: z.string(),
  language: z.string(),
  start: z.string(),
  sourceId: z.string(),
});
const SETTINGS_INPUT = z.object({
  slug: z.string(),
  visibility: z.enum(COURSE_VISIBILITIES),
  access: z.enum(COURSE_ACCESSES),
  days: z.string(),
  prerequisiteCourseId: z.string(),
  capacity: z.string(),
  // "Cena" (PLAN 3).
  price: z.string().max(40),
  currency: z.enum(COURSE_CURRENCIES),
  compareAt: z.string().max(40),
  installments: z.string().max(10),
});
const MODULE_INPUT = z.object({
  title: z.string(),
  description: z.string(),
  release: z.enum(MODULE_RELEASES),
  days: z.string(),
});
const DELETION_INPUT = z.object({
  choice: z.enum(['move', 'delete']),
  targetModuleId: z.string(),
  confirmName: z.string(),
});
const INDEX = z.number().int();
const PLACE_INPUT = z.object({ moduleId: ID, index: INDEX });
const NEW_LESSON_INPUT = z.object({ title: z.string(), kind: z.enum(LESSON_KINDS) });
const LESSON_INPUT = z.object({
  title: z.string(),
  kind: z.enum(LESSON_KINDS),
  release: z.enum(LESSON_RELEASES),
  days: z.string(),
  date: z.string(),
  completion: z.enum(LESSON_COMPLETIONS),
  freePreview: z.boolean(),
});

function refused(fields: FieldErrors): CourseActionResult<never> | null {
  return Object.keys(fields).length > 0 ? { ok: false, failure: { kind: 'fields', fields } } : null;
}

const UNEXPECTED: CourseActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/** Owners and admins change courses, like the platform's settings (ADR 0012). */
const managedTenant = managedPlatform;

/** The pages that show courses: the course screens and their list, the dashboard and the panel search. */
function revalidateCourses(): void {
  revalidatePath('/admin/courses', 'layout');
  revalidatePath('/admin');
  revalidatePath('/admin/search');
}

/**
 * Runs `work` for the platform in one tenant transaction. A refusal of the module becomes its view; anything
 * unexpected is logged by its kind only (CLAUDE.md invariant 11).
 */
async function inCourses<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<T>,
): Promise<CourseActionResult<T>> {
  try {
    const value = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    revalidateCourses();
    return { ok: true, value };
  } catch (error) {
    const failure = courseFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('A courses action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

/** "Utwórz kurs" (mockup NewCourse): an empty course or a copy; answers with the new course's id. */
export async function createCourseAction(values: unknown): Promise<CourseActionResult<string>> {
  const tenantId = await managedTenant();
  const input = NEW_COURSE_INPUT.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const invalid = refused(newCourseErrors(input.data));
  if (invalid) return invalid;
  const from = { issuer: await platformName(tenantId), signer: (await requireSession()).user.name };
  return inCourses(tenantId, (context) =>
    createCourseWithTasks(context, usageGate(registry), newCoursePayload(input.data), from),
  );
}

/**
 * "Zapisz zmiany" (mockup CourseSettings): the address, the visibility, the price ("Cena", PLAN 3) and the access
 * ("Dostęp", PLAN 2.3a), in one transaction.
 */
export async function saveCourseSettingsAction(
  courseId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const id = ID.safeParse(courseId);
  const input = SETTINGS_INPUT.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const invalid = refused({
    ...courseSettingsErrors(input.data),
    ...coursePriceErrors(input.data),
  });
  if (invalid) return invalid;
  return inCourses(tenantId, async (context) => {
    await updateCourseSettings(context, id.data, courseSettingsPayload(input.data));
    await setCoursePrice(context, id.data, coursePricePayload(input.data));
    return null;
  });
}

/** "Opublikuj" and "Cofnij publikację"; a course without lessons is refused (`noLessons`), as is one with
 * empty text lessons, quizzes or assignments. */
export async function setCoursePublishedAction(
  courseId: unknown,
  published: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const id = ID.safeParse(courseId);
  const publish = z.boolean().safeParse(published);
  if (!tenantId || !id.success || !publish.success) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    if (publish.data) await publishCourseWithTasks(context, id.data);
    else await unpublishCourse(context, id.data);
    return null;
  });
}

/** "Zapisz moduł" (mockup ModuleEditor) for a new module (`moduleId` null) or a saved one; answers with its id. */
export async function saveModuleAction(
  courseId: unknown,
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult<string>> {
  const tenantId = await managedTenant();
  const course = ID.safeParse(courseId);
  const module = ID.nullable().safeParse(moduleId);
  const input = MODULE_INPUT.safeParse(values);
  if (!tenantId || !course.success || !module.success || !input.success) return UNEXPECTED;
  const invalid = refused(moduleErrors(input.data));
  if (invalid) return invalid;
  const saved = module.data;
  return inCourses(tenantId, async (context) => {
    if (saved === null) return addModule(context, course.data, modulePayload(input.data));
    await updateModule(context, saved, modulePayload(input.data));
    return saved;
  });
}

/** "Usuń moduł": its lessons move to another module of the course or go with it, once its name is typed. */
export async function deleteModuleAction(
  courseId: unknown,
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const course = ID.safeParse(courseId);
  const module = ID.safeParse(moduleId);
  const input = DELETION_INPUT.safeParse(values);
  if (!tenantId || !course.success || !module.success || !input.success) return UNEXPECTED;
  const deletion = input.data;
  const events = await getBus();
  const result = await inCourses(tenantId, async (context) => {
    const found = (await getCourse(context, course.data))?.modules.find(
      (item) => item.id === module.data,
    );
    if (!found) throw new CourseError('not-found');
    const fields = moduleDeletionErrors(deletion, found.title, found.lessons.length);
    if (Object.keys(fields).length > 0) return fields;
    const payload = moduleDeletionPayload(deletion);
    if (payload) await deleteModule(context, events, found.id, payload);
    return {};
  });
  if (!result.ok) return result;
  return refused(result.value) ?? { ok: true, value: null };
}

/** ↑ ↓ and dragging of a module: its new place in the program. */
export async function moveModuleAction(
  moduleId: unknown,
  index: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const module = ID.safeParse(moduleId);
  const to = INDEX.safeParse(index);
  if (!tenantId || !module.success || !to.success) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    await moveModule(context, module.data, to.data);
    return null;
  });
}

/** ↑ ↓ and dragging of a lesson: a place in its own module or another module of the course. */
export async function moveLessonAction(
  lessonId: unknown,
  place: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const lesson = ID.safeParse(lessonId);
  const to = PLACE_INPUT.safeParse(place);
  if (!tenantId || !lesson.success || !to.success) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    await moveLesson(context, lesson.data, to.data);
    return null;
  });
}

/** "Dodaj lekcję": a lesson at the end of the module; answers with its id for the editor. */
export async function createLessonAction(
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult<string>> {
  const tenantId = await managedTenant();
  const module = ID.safeParse(moduleId);
  const input = NEW_LESSON_INPUT.safeParse(values);
  if (!tenantId || !module.success || !input.success) return UNEXPECTED;
  const invalid = refused(newLessonErrors(input.data));
  if (invalid) return invalid;
  return inCourses(tenantId, (context) =>
    addLesson(context, module.data, { title: input.data.title.trim(), kind: input.data.kind }),
  );
}

/** "Zapisz lekcję" (mockup LessonEditor). */
export async function saveLessonAction(
  lessonId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const lesson = ID.safeParse(lessonId);
  const input = LESSON_INPUT.safeParse(values);
  if (!tenantId || !lesson.success || !input.success) return UNEXPECTED;
  const invalid = refused(lessonErrors(input.data));
  if (invalid) return invalid;
  return inCourses(tenantId, async (context) => {
    await updateLesson(context, lesson.data, lessonPayload(input.data));
    return null;
  });
}

/** "Usuń lekcję", after its confirmation dialog. */
export async function deleteLessonAction(lessonId: unknown): Promise<CourseActionResult> {
  const tenantId = await managedTenant();
  const lesson = ID.safeParse(lessonId);
  if (!tenantId || !lesson.success) return UNEXPECTED;
  const events = await getBus();
  return inCourses(tenantId, async (context) => {
    await deleteLesson(context, events, lesson.data);
    return null;
  });
}

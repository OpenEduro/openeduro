'use server';

import {
  CourseError,
  addLesson,
  addModule,
  createCourse,
  deleteLesson,
  deleteModule,
  getCourse,
  moveLesson,
  moveModule,
  publishCourse,
  unpublishCourse,
  updateCourseSettings,
  updateLesson,
  updateModule,
} from '@openeduro/courses';
import { COURSE_VISIBILITIES, LESSON_KINDS } from '@openeduro/courses/rules';
import { withTenant } from '@openeduro/db';
import { usageGate, type TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import {
  courseFailure,
  courseSettingsErrors,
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
  type LessonPlace,
  type LessonValues,
} from '../../../../lib/course-forms';
import { getOrm, registry } from '../../../../lib/db';
import { requirePlatform } from '../../../../lib/platform';

// Server actions of the course screens (PLAN 2.1): they validate with the forms' own rules, call the courses module
// in the tenant's transaction and answer in a form the screens can show. No business rules live here.

export type CourseActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: CourseFailure };

/** A text field of an action's input: server actions are public endpoints, so anything else counts as empty. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The object's fields as text, whatever the client sent. */
function texts<K extends string>(input: unknown, keys: readonly K[]): Record<K, string> {
  const record = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(keys.map((key) => [key, text(record[key])])) as Record<K, string>;
}

function oneOf<T extends string>(allowed: readonly T[], value: string): T | undefined {
  return allowed.find((item) => item === value);
}

function refused(fields: FieldErrors): CourseActionResult<never> | null {
  return Object.keys(fields).length > 0 ? { ok: false, failure: { kind: 'fields', fields } } : null;
}

const UNEXPECTED: CourseActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/** The signed-in creator's platform: every action asks first, before it looks at its input (ADR 0012). */
async function platformTenant(): Promise<string> {
  return (await requirePlatform()).tenantId;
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
    // The list, the editor, the dashboard and the search all show courses.
    revalidatePath('/admin', 'layout');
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
  const tenantId = await platformTenant();
  const input = texts(values, ['title', 'slug', 'language', 'start', 'sourceId']);
  const invalid = refused(newCourseErrors(input));
  if (invalid) return invalid;
  return inCourses(tenantId, (context) =>
    createCourse(context, usageGate(registry), newCoursePayload(input)),
  );
}

/** "Zapisz zmiany" (mockup CourseSettings): the address and the visibility. */
export async function saveCourseSettingsAction(
  courseId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  const input = texts(values, ['slug', 'visibility']);
  const invalid = refused(courseSettingsErrors(input));
  if (invalid) return invalid;
  const visibility = oneOf(COURSE_VISIBILITIES, input.visibility);
  if (!visibility) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    await updateCourseSettings(context, text(courseId), { slug: input.slug.trim(), visibility });
    return null;
  });
}

/** "Opublikuj" and "Cofnij publikację"; a course without lessons is refused (`noLessons`). */
export async function setCoursePublishedAction(
  courseId: unknown,
  published: unknown,
): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  return inCourses(tenantId, async (context) => {
    if (published === true) await publishCourse(context, text(courseId));
    else await unpublishCourse(context, text(courseId));
    return null;
  });
}

/** "Zapisz moduł" (mockup ModuleEditor) for a new module (`moduleId` null) or a saved one; answers with its id. */
export async function saveModuleAction(
  courseId: unknown,
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult<string>> {
  const tenantId = await platformTenant();
  const input = texts(values, ['title', 'description', 'release', 'days']);
  const invalid = refused(moduleErrors(input));
  if (invalid) return invalid;
  return inCourses(tenantId, async (context) => {
    if (typeof moduleId !== 'string') {
      return addModule(context, text(courseId), modulePayload(input));
    }
    await updateModule(context, moduleId, modulePayload(input));
    return moduleId;
  });
}

/** "Usuń moduł": its lessons move to another module of the course or go with it, once its name is typed. */
export async function deleteModuleAction(
  courseId: unknown,
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  const input = texts(values, ['choice', 'targetModuleId', 'confirmName']);
  const choice = oneOf(['move', 'delete'] as const, input.choice);
  if (!choice) return UNEXPECTED;
  const deletion = { ...input, choice };
  const result = await inCourses(tenantId, async (context) => {
    const module = (await getCourse(context, text(courseId)))?.modules.find(
      (item) => item.id === moduleId,
    );
    if (!module) throw new CourseError('not-found');
    const fields = moduleDeletionErrors(deletion, module.title, module.lessons.length);
    if (Object.keys(fields).length > 0) return fields;
    const payload = moduleDeletionPayload(deletion);
    if (payload) await deleteModule(context, module.id, payload);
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
  const tenantId = await platformTenant();
  if (!Number.isSafeInteger(index)) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    await moveModule(context, text(moduleId), Number(index));
    return null;
  });
}

/** ↑ ↓ and dragging of a lesson: a place in its own module or another module of the course. */
export async function moveLessonAction(
  lessonId: unknown,
  place: unknown,
): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  const { moduleId, index } = (typeof place === 'object' && place !== null ? place : {}) as Partial<
    Record<keyof LessonPlace, unknown>
  >;
  if (!Number.isSafeInteger(index)) return UNEXPECTED;
  return inCourses(tenantId, async (context) => {
    await moveLesson(context, text(lessonId), { moduleId: text(moduleId), index: Number(index) });
    return null;
  });
}

/** "Dodaj lekcję": a lesson at the end of the module; answers with its id for the editor. */
export async function createLessonAction(
  moduleId: unknown,
  values: unknown,
): Promise<CourseActionResult<string>> {
  const tenantId = await platformTenant();
  const input = texts(values, ['title', 'kind']);
  const invalid = refused(newLessonErrors(input));
  if (invalid) return invalid;
  const kind = oneOf(LESSON_KINDS, input.kind);
  if (!kind) return UNEXPECTED;
  return inCourses(tenantId, (context) =>
    addLesson(context, text(moduleId), { title: input.title.trim(), kind }),
  );
}

/** "Zapisz lekcję" (mockup LessonEditor). */
export async function saveLessonAction(
  lessonId: unknown,
  values: unknown,
): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  const input = texts(values, ['title', 'kind', 'release', 'days', 'date', 'completion']);
  const record = (typeof values === 'object' && values !== null ? values : {}) as Record<
    string,
    unknown
  >;
  // The module's schema checks the kind, the release and the completion; here they only need the right type.
  const lesson = {
    ...input,
    freePreview: record.freePreview === true,
  } as LessonValues;
  const invalid = refused(lessonErrors(lesson));
  if (invalid) return invalid;
  return inCourses(tenantId, async (context) => {
    await updateLesson(context, text(lessonId), lessonPayload(lesson));
    return null;
  });
}

/** "Usuń lekcję", after its confirmation dialog. */
export async function deleteLessonAction(lessonId: unknown): Promise<CourseActionResult> {
  const tenantId = await platformTenant();
  return inCourses(tenantId, async (context) => {
    await deleteLesson(context, text(lessonId));
    return null;
  });
}

// Browser-safe: client forms import this file, so it takes only types from the module and the platform (their
// entry points load the database layer) and the rules from `@openeduro/courses/rules`.
import type {
  CourseSettingsInput,
  DeleteModuleInput,
  LessonInput,
  ModuleInput,
  NamedLesson,
  NewCourseInput,
} from '@openeduro/courses';
import {
  ACCESS_DAYS_MAX,
  ACCESS_DAYS_MIN,
  CAPACITY_MAX,
  CAPACITY_MIN,
  COURSE_SLUG,
  COURSE_SLUG_MAX_LENGTH,
  COURSE_TITLE_MAX_LENGTH,
  COURSE_TITLE_MIN_LENGTH,
  LESSON_TITLE_MAX_LENGTH,
  LESSON_TITLE_MIN_LENGTH,
  MODULE_DESCRIPTION_MAX_LENGTH,
  MODULE_TITLE_MAX_LENGTH,
  MODULE_TITLE_MIN_LENGTH,
  RELEASE_DAYS_MAX,
  RELEASE_DAYS_MIN,
  completionsFor,
  coursePath,
  courseSlug,
  isCalendarDate,
  type CourseLanguage,
  type CourseStatus,
  type CourseVisibility,
  type LessonCompletion,
  type LessonKind,
} from '@openeduro/courses/rules';
import type { LimitDecision } from '@openeduro/platform';

// What the course screens (PLAN 2.1, mockups NewCourse, CourseSettings, ModuleEditor, LessonEditor) show for each
// field and each refusal of the courses module. Messages live under `web.courses.errors`; these helpers only pick
// the key and its ICU values, and build what the module's schemas accept. The module checks everything again.

export type CourseErrorKey =
  | 'required'
  | 'minLength'
  | 'maxLength'
  | 'slugFormat'
  | 'slugFormatExample'
  | 'slugTaken'
  | 'chooseSource'
  | 'number'
  | 'integer'
  | 'daysMin'
  | 'daysMax'
  | 'valueMin'
  | 'valueMax'
  | 'prerequisiteCycle'
  | 'chooseTarget'
  | 'nameMismatch'
  | 'chooseDate'
  | 'date'
  | 'invalid'
  | 'limitReached'
  | 'price'
  | 'compareAtLow';

export interface CourseFieldError {
  key: CourseErrorKey;
  values?: Record<string, number>;
}

export type FieldErrors<F extends string = string> = Partial<Record<F, CourseFieldError>>;

/** Drops fields without an error, so `{}` means the form is valid. */
function only<F extends string>(errors: Record<F, CourseFieldError | undefined>): FieldErrors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as FieldErrors<F>;
}

/** A trimmed text with a length range; empty means "required" (the mockups' rule order). */
export function lengthError(value: string, min: number, max: number): CourseFieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < min) return { key: 'minLength', values: { min } };
  if (text.length > max) return { key: 'maxLength', values: { max, count: text.length } };
  return undefined;
}

export function optionalLengthError(value: string, max: number): CourseFieldError | undefined {
  const length = value.trim().length;
  return length > max ? { key: 'maxLength', values: { max, count: length } } : undefined;
}

function slugError(
  slug: string,
  formatKey: 'slugFormat' | 'slugFormatExample',
): CourseFieldError | undefined {
  const text = slug.trim();
  if (text === '') return { key: 'required' };
  if (text.length > COURSE_SLUG_MAX_LENGTH) {
    return { key: 'maxLength', values: { max: COURSE_SLUG_MAX_LENGTH, count: text.length } };
  }
  return COURSE_SLUG.test(text) ? undefined : { key: formatKey };
}

/** Days typed by the creator, with a decimal comma read as a point (mockup rule `num`). */
export function daysNumber(value: string): number {
  return Number(value.trim().replace(',', '.'));
}

/** A whole number typed by the creator within `min`–`max`; empty is "required" unless `optional`. */
export function wholeNumberError(
  value: string,
  {
    min,
    max,
    unit,
    optional = false,
  }: { min: number; max: number; unit: 'days' | 'value'; optional?: boolean },
): CourseFieldError | undefined {
  if (value.trim() === '') return optional ? undefined : { key: 'required' };
  const number = daysNumber(value);
  if (!Number.isFinite(number)) return { key: 'number' };
  if (!Number.isInteger(number)) return { key: 'integer' };
  if (number < min) return { key: unit === 'days' ? 'daysMin' : 'valueMin', values: { min } };
  if (number > max) return { key: unit === 'days' ? 'daysMax' : 'valueMax', values: { max } };
  return undefined;
}

function daysError(value: string): CourseFieldError | undefined {
  return wholeNumberError(value, { min: RELEASE_DAYS_MIN, max: RELEASE_DAYS_MAX, unit: 'days' });
}

// ---- NewCourse -------------------------------------------------------------------------------------------------

export interface NewCourseValues {
  title: string;
  slug: string;
  language: string;
  /** `empty`, `video` or `certificate` (the templates), or `copy`. */
  start: string;
  /** The course to copy, when `start` is `copy`. */
  sourceId: string;
}

export function newCourseErrors(
  values: NewCourseValues,
): FieldErrors<'title' | 'slug' | 'sourceId'> {
  return only({
    title: lengthError(values.title, COURSE_TITLE_MIN_LENGTH, COURSE_TITLE_MAX_LENGTH),
    slug: slugError(values.slug, 'slugFormat'),
    sourceId: values.start === 'copy' && !values.sourceId ? { key: 'chooseSource' } : undefined,
  });
}

/**
 * The values after the name changes. The address follows the name while it is empty or still the one built from the
 * name; once the creator types another address, it stays.
 */
export function newCourseTitle(values: NewCourseValues, title: string): NewCourseValues {
  const follows = values.slug === '' || values.slug === courseSlug(values.title);
  return { ...values, title, slug: follows ? courseSlug(title) : values.slug };
}

/** What `createCourse` gets; NEW_COURSE_SCHEMA checks the language and the source again. */
export function newCoursePayload(values: NewCourseValues): NewCourseInput {
  const course = {
    title: values.title.trim(),
    slug: values.slug.trim(),
    language: values.language as CourseLanguage,
  };
  if (values.start === 'copy') return { start: 'copy', ...course, sourceId: values.sourceId };
  if (values.start === 'video' || values.start === 'certificate') {
    return { start: values.start, ...course };
  }
  return { start: 'empty', ...course };
}

// ---- CourseSettings --------------------------------------------------------------------------------------------

export interface CourseSettingsValues {
  slug: string;
  visibility: CourseVisibility;
  /** "Długość dostępu": `lifetime` or `days`. */
  access: 'lifetime' | 'days';
  /** "Liczba dni dostępu", when `access` is `days`. */
  days: string;
  /** "Wymagany wcześniejszy kurs": another course's id, or '' for none. */
  prerequisiteCourseId: string;
  /** "Limit miejsc (opcjonalnie)": empty is no limit. */
  capacity: string;
}

/** The saved settings as the form shows them. */
export function courseSettingsValues(course: {
  slug: string;
  visibility: CourseVisibility;
  accessDays: number | null;
  prerequisiteCourseId: string | null;
  capacity: number | null;
}): CourseSettingsValues {
  return {
    slug: course.slug,
    visibility: course.visibility,
    access: course.accessDays === null ? 'lifetime' : 'days',
    days: course.accessDays === null ? '' : String(course.accessDays),
    prerequisiteCourseId: course.prerequisiteCourseId ?? '',
    capacity: course.capacity === null ? '' : String(course.capacity),
  };
}

export function courseSettingsErrors(
  values: CourseSettingsValues,
): FieldErrors<'slug' | 'days' | 'capacity'> {
  return only({
    slug: slugError(values.slug, 'slugFormatExample'),
    days:
      values.access === 'days'
        ? wholeNumberError(values.days, {
            min: ACCESS_DAYS_MIN,
            max: ACCESS_DAYS_MAX,
            unit: 'days',
          })
        : undefined,
    capacity: wholeNumberError(values.capacity, {
      min: CAPACITY_MIN,
      max: CAPACITY_MAX,
      unit: 'value',
      optional: true,
    }),
  });
}

/** What `updateCourseSettings` gets; COURSE_SETTINGS_SCHEMA checks it again, the prerequisite's cycles included. */
export function courseSettingsPayload(values: CourseSettingsValues): CourseSettingsInput {
  const settings = {
    slug: values.slug.trim(),
    visibility: values.visibility,
    prerequisiteCourseId: values.prerequisiteCourseId || null,
    capacity: values.capacity.trim() === '' ? null : daysNumber(values.capacity),
  };
  return values.access === 'days'
    ? { ...settings, access: 'days', days: daysNumber(values.days) }
    : { ...settings, access: 'lifetime' };
}

/** The public address of a course as the creator will share it, e.g. `anna.openeduro.app/courses/kurs`. */
export function courseAddressPreview(platformHost: string, slug: string): string {
  return `${platformHost}${coursePath(slug.trim() || '…')}`;
}

// ---- ModuleEditor ----------------------------------------------------------------------------------------------

export interface ModuleValues {
  title: string;
  description: string;
  /** `immediately` or `days`. */
  release: string;
  days: string;
}

export function moduleErrors(values: ModuleValues): FieldErrors<'title' | 'description' | 'days'> {
  return only({
    title: lengthError(values.title, MODULE_TITLE_MIN_LENGTH, MODULE_TITLE_MAX_LENGTH),
    description: optionalLengthError(values.description, MODULE_DESCRIPTION_MAX_LENGTH),
    days: values.release === 'days' ? daysError(values.days) : undefined,
  });
}

export function modulePayload(values: ModuleValues): ModuleInput {
  const description = values.description.trim();
  const module = { title: values.title.trim(), ...(description ? { description } : {}) };
  return values.release === 'days'
    ? { ...module, release: 'days', days: daysNumber(values.days) }
    : { ...module, release: 'immediately' };
}

export function moduleValues(module: {
  title: string;
  description: string | null;
  releaseAfterDays: number | null;
}): ModuleValues {
  return {
    title: module.title,
    description: module.description ?? '',
    release: module.releaseAfterDays === null ? 'immediately' : 'days',
    days: module.releaseAfterDays === null ? '' : String(module.releaseAfterDays),
  };
}

export interface ModuleDeletionValues {
  /** Keep the module, delete it moving its lessons, or delete it with its lessons. */
  choice: 'keep' | 'move' | 'delete';
  targetModuleId: string;
  /** The module's name typed again before its lessons go too. */
  confirmName: string;
}

/** Deleting a module with lessons asks for its name; one without lessons is deleted at once. */
export function moduleDeletionErrors(
  values: ModuleDeletionValues,
  moduleTitle: string,
  lessonCount = 1,
): FieldErrors<'targetModuleId' | 'confirmName'> {
  const typed = values.confirmName.trim();
  return only({
    targetModuleId:
      values.choice === 'move' && !values.targetModuleId ? { key: 'chooseTarget' } : undefined,
    confirmName:
      values.choice !== 'delete' || lessonCount === 0
        ? undefined
        : typed === ''
          ? { key: 'required' }
          : typed === moduleTitle.trim()
            ? undefined
            : { key: 'nameMismatch' },
  });
}

/** What `deleteModule` gets, or null when the module stays. */
export function moduleDeletionPayload(values: ModuleDeletionValues): DeleteModuleInput | null {
  if (values.choice === 'move') return { lessons: 'move', targetModuleId: values.targetModuleId };
  return values.choice === 'delete' ? { lessons: 'delete' } : null;
}

// ---- Lessons ---------------------------------------------------------------------------------------------------

export interface NewLessonValues {
  title: string;
  kind: string;
}

export function newLessonErrors(values: NewLessonValues): FieldErrors<'title'> {
  return only({
    title: lengthError(values.title, LESSON_TITLE_MIN_LENGTH, LESSON_TITLE_MAX_LENGTH),
  });
}

export interface LessonValues {
  title: string;
  kind: LessonKind;
  release: 'immediately' | 'days' | 'date';
  days: string;
  date: string;
  completion: LessonCompletion;
  freePreview: boolean;
}

export function lessonErrors(values: LessonValues): FieldErrors<'title' | 'days' | 'date'> {
  const date = values.date.trim();
  return only({
    title: lengthError(values.title, LESSON_TITLE_MIN_LENGTH, LESSON_TITLE_MAX_LENGTH),
    days: values.release === 'days' ? daysError(values.days) : undefined,
    date:
      values.release !== 'date'
        ? undefined
        : date === ''
          ? { key: 'chooseDate' }
          : isCalendarDate(date)
            ? undefined
            : { key: 'date' },
  });
}

export function lessonPayload(values: LessonValues): LessonInput {
  const lesson = {
    title: values.title.trim(),
    kind: values.kind,
    completion: values.completion,
    freePreview: values.freePreview,
  };
  if (values.release === 'days') {
    return { ...lesson, release: 'days', days: daysNumber(values.days) };
  }
  if (values.release === 'date') return { ...lesson, release: 'date', date: values.date.trim() };
  return { ...lesson, release: 'immediately' };
}

export function lessonValues(lesson: {
  title: string;
  kind: LessonKind;
  completion: LessonCompletion;
  freePreview: boolean;
  releaseAfterDays: number | null;
  releaseOn: string | null;
}): LessonValues {
  return {
    title: lesson.title,
    kind: lesson.kind,
    release: lesson.releaseAfterDays !== null ? 'days' : lesson.releaseOn ? 'date' : 'immediately',
    days: lesson.releaseAfterDays === null ? '' : String(lesson.releaseAfterDays),
    date: lesson.releaseOn ?? '',
    completion: lesson.completion,
    freePreview: lesson.freePreview,
  };
}

/** The lesson with another kind; a way of completing the new kind does not have becomes its default. */
export function withKind(values: LessonValues, kind: LessonKind): LessonValues {
  const allowed = completionsFor(kind);
  return {
    ...values,
    kind,
    completion: allowed.includes(values.completion)
      ? values.completion
      : (allowed[0] ?? values.completion),
  };
}

// ---- Refusals --------------------------------------------------------------------------------------------------

export type CourseNotice = 'noLessons' | 'notFound' | 'unexpected';

/**
 * Refusals of a lesson's content (PLAN 2.3c, ADR 0031), whose texts the courses module ships (`courses.errors`): it
 * was saved elsewhere, it breaks the lesson's rules, or an image is not one of the lesson's.
 */
export type LessonContentRefusal = 'conflict' | 'invalidDocument' | 'invalidImage';

/**
 * How a refused save is shown: under fields, as a hosted edition's limit, as a notice above the form, as a refusal of
 * a lesson's content, or as the text lessons, quizzes or assignments to fill before the course is published.
 */
export type CourseFailure =
  | { kind: 'fields'; fields: FieldErrors }
  | { kind: 'limit'; used: number; limit: number }
  | { kind: 'notice'; notice: CourseNotice }
  | { kind: 'refused'; refusal: LessonContentRefusal }
  | {
      kind: 'emptyTextLessons' | 'emptyQuizzes' | 'emptyAssignments';
      lessons: NamedLesson[];
    };

const UNEXPECTED: CourseFailure = { kind: 'notice', notice: 'unexpected' };

interface SchemaIssue {
  path: readonly PropertyKey[];
}

/** An error's own fields, when it is the named error (checked by name: this file cannot import the classes). */
export function errorNamed(error: unknown, name: string): Record<string, unknown> | null {
  return error instanceof Error && error.name === name
    ? (error as Error & Record<string, unknown>)
    : null;
}

const CONTENT_REFUSALS: Readonly<Record<string, LessonContentRefusal>> = {
  conflict: 'conflict',
  'invalid-document': 'invalidDocument',
  'invalid-image': 'invalidImage',
};

/** A lesson a refusal names (the module's `NamedLesson`), as it arrived: an id and a title. */
function isNamedLesson(value: unknown): value is NamedLesson {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'title' in value &&
    typeof value.title === 'string'
  );
}

/** The lessons a refusal names that can be shown, each with its id and title only. */
function namedLessons(value: unknown): NamedLesson[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isNamedLesson).map(({ id, title }) => ({ id, title }));
}

/** The issues of a Zod error. */
function schemaIssues(error: unknown): readonly SchemaIssue[] | null {
  const issues = errorNamed(error, 'ZodError')?.issues;
  return Array.isArray(issues) ? (issues as SchemaIssue[]) : null;
}

/** Turns what a courses action caught (CourseError, UsageLimitReached, ZodError or anything else) into its view. */
export function courseFailure(error: unknown): CourseFailure {
  const refusal = errorNamed(error, 'CourseError');
  if (refusal) {
    if (refusal.code === 'slug-taken') {
      return { kind: 'fields', fields: { slug: { key: 'slugTaken' } } };
    }
    if (refusal.code === 'invalid-prerequisite') {
      return { kind: 'fields', fields: { prerequisiteCourseId: { key: 'prerequisiteCycle' } } };
    }
    if (refusal.code === 'no-lessons') return { kind: 'notice', notice: 'noLessons' };
    if (refusal.code === 'not-found') return { kind: 'notice', notice: 'notFound' };
    if (refusal.code === 'empty-text-lessons') {
      return { kind: 'emptyTextLessons', lessons: namedLessons(refusal.lessons) };
    }
    const content =
      typeof refusal.code === 'string' && Object.hasOwn(CONTENT_REFUSALS, refusal.code)
        ? CONTENT_REFUSALS[refusal.code]
        : undefined;
    return content ? { kind: 'refused', refusal: content } : UNEXPECTED;
  }
  const quizzes = errorNamed(error, 'EmptyQuizzesError');
  if (quizzes) return { kind: 'emptyQuizzes', lessons: namedLessons(quizzes.lessons) };
  const assignments = errorNamed(error, 'EmptyAssignmentsError');
  if (assignments) {
    return { kind: 'emptyAssignments', lessons: namedLessons(assignments.lessons) };
  }
  const limit = errorNamed(error, 'UsageLimitReached');
  if (limit && typeof limit.used === 'number' && typeof limit.limit === 'number') {
    return { kind: 'limit', used: limit.used, limit: limit.limit };
  }
  const issues = schemaIssues(error);
  if (issues) {
    const fields = Object.fromEntries(
      issues
        .map((issue) => issue.path[0])
        .filter((field): field is string => typeof field === 'string')
        .map((field) => [field, { key: 'invalid' } satisfies CourseFieldError]),
    );
    return Object.keys(fields).length > 0 ? { kind: 'fields', fields } : UNEXPECTED;
  }
  return UNEXPECTED;
}

// ---- A lesson's content (PLAN 2.3c, ADR 0031) ------------------------------------------------------------------

/** The lesson's editor (mockup LessonEditor). */
export function lessonEditorPath(courseId: string, lessonId: string): string {
  return `/admin/courses/${courseId}/lessons/${lessonId}`;
}

/** The full-screen editor of the lesson's content (the page builder's lesson variant). */
export function lessonContentPath(courseId: string, lessonId: string): string {
  return `${lessonEditorPath(courseId, lessonId)}/content`;
}

/**
 * Where the lesson's images are served: `/learn/media/<lesson>/<file>` sends whoever may see the lesson to a short-lived
 * signed link (CLAUDE.md invariant 11); unlike a page's images, never the public `/media`.
 */
export function lessonMediaBase(lessonId: string): string {
  return `/learn/media/${lessonId}`;
}

// ---- Lists and the program -------------------------------------------------------------------------------------

/** Courses per page of the list (mockup CourseList). */
export const COURSE_LIST_PAGE_SIZE = 5;

/** Longer text is no search term: the list searches for its start only. */
export const SEARCH_QUERY_MAX_LENGTH = 200;

/**
 * What a search looks for: the trimmed start of what was typed, without NUL characters (PostgreSQL text cannot hold
 * them, so a NUL would fail the query instead of finding nothing).
 */
export function searchTerm(input: string): string {
  return input.replaceAll('\u0000', '').trim().slice(0, SEARCH_QUERY_MAX_LENGTH).trim();
}

export function pageCount(total: number, pageSize = COURSE_LIST_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** The numbers for the list's limit notice, or null: the open-source app always allows one more. */
export function listLimit(decision: LimitDecision): { used: number; limit: number } | null {
  return decision.allowed ? null : { used: decision.used, limit: decision.limit };
}

export type CourseBadge = 'draft' | 'published' | 'hidden' | 'private';

/** A published course is shown by its visibility; a draft is a draft whatever it will be. */
export function courseBadge(status: CourseStatus, visibility: CourseVisibility): CourseBadge {
  if (status === 'draft') return 'draft';
  return visibility === 'public' ? 'published' : visibility;
}

export type ReleaseMarker = { kind: 'days'; days: number } | { kind: 'date'; date: string } | null;

export function releaseMarker(lesson: {
  releaseAfterDays: number | null;
  releaseOn: string | null;
}): ReleaseMarker {
  if (lesson.releaseAfterDays !== null) return { kind: 'days', days: lesson.releaseAfterDays };
  return lesson.releaseOn ? { kind: 'date', date: lesson.releaseOn } : null;
}

export interface OutlineModule<L extends { id: string } = { id: string }> {
  id: string;
  lessons: readonly L[];
}

export interface LessonPlace {
  moduleId: string;
  index: number;
}

export type Direction = 'up' | 'down';

/**
 * Where ↑ or ↓ takes a lesson: one place within its module; from the top of a module to the end of the previous
 * one, from the bottom to the start of the next. Null at the ends of the course.
 */
export function lessonStep(
  modules: readonly OutlineModule[],
  lessonId: string,
  direction: Direction,
): LessonPlace | null {
  const moduleIndex = modules.findIndex((module) =>
    module.lessons.some((lesson) => lesson.id === lessonId),
  );
  const module = modules[moduleIndex];
  if (!module) return null;
  const index = module.lessons.findIndex((lesson) => lesson.id === lessonId);
  if (direction === 'up') {
    if (index > 0) return { moduleId: module.id, index: index - 1 };
    const previous = modules[moduleIndex - 1];
    return previous ? { moduleId: previous.id, index: previous.lessons.length } : null;
  }
  if (index < module.lessons.length - 1) return { moduleId: module.id, index: index + 1 };
  const next = modules[moduleIndex + 1];
  return next ? { moduleId: next.id, index: 0 } : null;
}

/** Where ↑ or ↓ takes a module, or null at the ends. */
export function moduleStep(
  modules: readonly { id: string }[],
  moduleId: string,
  direction: Direction,
): number | null {
  const index = modules.findIndex((module) => module.id === moduleId);
  if (index < 0) return null;
  const target = direction === 'up' ? index - 1 : index + 1;
  return target >= 0 && target < modules.length ? target : null;
}

/** `items` with `item` at `index`, clamped to the ends (as the module places it). */
function placed<T>(items: readonly T[], item: T, index: number): T[] {
  const rest = items.filter((other) => other !== item);
  const at = Math.min(Math.max(index, 0), rest.length);
  return [...rest.slice(0, at), item, ...rest.slice(at)];
}

/** The program with a lesson moved, as the server will order it; the original is left as it is. */
export function movedLesson<L extends { id: string }, M extends OutlineModule<L>>(
  modules: readonly M[],
  lessonId: string,
  place: LessonPlace,
): M[] {
  const lesson = modules.flatMap((module) => module.lessons).find((item) => item.id === lessonId);
  if (!lesson) return [...modules];
  return modules.map((module) => {
    const rest = module.lessons.filter((item) => item.id !== lessonId);
    if (module.id !== place.moduleId) {
      return rest.length === module.lessons.length ? module : { ...module, lessons: rest };
    }
    return { ...module, lessons: placed(rest, lesson, place.index) };
  });
}

/** A lesson's place: its module and its index there. */
function placeOf(modules: readonly OutlineModule[], lessonId: string): LessonPlace | null {
  const module = modules.find((item) => item.lessons.some((lesson) => lesson.id === lessonId));
  return module
    ? { moduleId: module.id, index: module.lessons.findIndex((lesson) => lesson.id === lessonId) }
    : null;
}

/** What a dragged lesson hovers: another lesson (above or below its middle), or a module's lesson area. */
export type HoverTarget = { lessonId: string; below: boolean } | { moduleId: string };

/**
 * Where a dragged lesson goes while it hovers `target`, or null when it stays. The program shows the lesson there at
 * once, so the place it is dropped at is the place that is saved: below a lesson's middle it goes after it, above it
 * before it; over a module's area without a lesson, to the end of that module.
 */
export function hoverPlace(
  modules: readonly OutlineModule[],
  lessonId: string,
  target: HoverTarget,
): LessonPlace | null {
  const from = placeOf(modules, lessonId);
  if (!from) return null;
  let place: LessonPlace;
  if ('lessonId' in target) {
    const over = placeOf(modules, target.lessonId);
    if (!over || target.lessonId === lessonId) return null;
    const rest = (modules.find((module) => module.id === over.moduleId)?.lessons ?? []).filter(
      (lesson) => lesson.id !== lessonId,
    );
    const at = rest.findIndex((lesson) => lesson.id === target.lessonId);
    place = { moduleId: over.moduleId, index: at + (target.below ? 1 : 0) };
  } else {
    const module = modules.find((item) => item.id === target.moduleId);
    if (!module || module.id === from.moduleId) return null;
    place = { moduleId: module.id, index: module.lessons.length };
  }
  return place.moduleId === from.moduleId && place.index === from.index ? null : place;
}

/** The program with a module moved to `index`, clamped to the ends. */
export function movedModule<M extends { id: string }>(
  modules: readonly M[],
  moduleId: string,
  index: number,
): M[] {
  const module = modules.find((item) => item.id === moduleId);
  return module ? placed(modules, module, index) : [...modules];
}

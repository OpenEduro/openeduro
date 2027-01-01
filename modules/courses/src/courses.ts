import { UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import type { PageDocument } from '@openeduro/page-document/document';
import type { SearchHit, SearchOptions, TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { Course, CourseLesson, CourseLessonFile, CourseLessonImage, CourseModule } from './entity';
import { CourseError, assertId, type NamedLesson } from './errors';
import { imagesOf, lockMedia } from './media';
import {
  COURSE_CURRENCIES,
  COURSE_LANGUAGES,
  COURSE_STATUSES,
  COURSE_VISIBILITIES,
  LESSON_COMPLETIONS,
  LESSON_KINDS,
  COURSE_TEMPLATES,
  PLAIN_COURSE_SLUG,
  completionsFor,
  courseSlug,
  hasLessonContent,
  numberedCourseSlug,
  searchKey,
  type CourseCurrency,
  type CourseLanguage,
  type CourseStatus,
  type CourseVisibility,
  type LessonCompletion,
  type LessonKind,
} from './rules';
import {
  COURSE_PRICE_SCHEMA,
  COURSE_SETTINGS_SCHEMA,
  NEW_COURSE_SCHEMA,
  type CoursePriceInput,
  type CourseSettingsInput,
  type NewCourseInput,
} from './schemas';

export type CourseRow = InferEntity<typeof Course>;
export type ModuleRow = InferEntity<typeof CourseModule>;
export type LessonRow = InferEntity<typeof CourseLesson>;

export interface LessonSummary {
  id: string;
  title: string;
  kind: LessonKind;
  releaseAfterDays: number | null;
  releaseOn: string | null;
  completion: LessonCompletion;
  freePreview: boolean;
  /** The lesson's video (video module) and audio (files module), by id. */
  videoId: string | null;
  audioFileId: string | null;
}

export interface ModuleDetail {
  id: string;
  title: string;
  description: string | null;
  releaseAfterDays: number | null;
  lessons: LessonSummary[];
}

export interface CourseDetail {
  id: string;
  title: string;
  slug: string;
  language: CourseLanguage;
  status: CourseStatus;
  visibility: CourseVisibility;
  /** Days of access from the purchase; null is access without a time limit. */
  accessDays: number | null;
  /** Another course of the platform to complete first; null is none. */
  prerequisiteCourseId: string | null;
  /** Most students at once; null is no limit. */
  capacity: number | null;
  /** An image of the files module (ADR 0035). */
  coverFileId: string | null;
  /** Rich text HTML after the allowlist (ADR 0035). */
  longDescription: string | null;
  archivedAt: Date | null;
  modules: ModuleDetail[];
}

export interface CourseSummary {
  id: string;
  title: string;
  slug: string;
  status: CourseStatus;
  visibility: CourseVisibility;
  moduleCount: number;
  lessonCount: number;
  /** Null when the course is not sold. */
  price: CoursePrice | null;
  coverFileId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
}

/** A stored value if it is one of `allowed`; rows are only written through the schemas, so the fallback is moot. */
export function oneOf<T extends string>(allowed: readonly [T, ...T[]], value: string): T {
  return allowed.find((item) => item === value) ?? allowed[0];
}

/** Most courses on one page of the list. */
export const LIST_PAGE_SIZE_MAX = 100;

const LIST_SCHEMA = z.object({
  query: z.string().optional(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(LIST_PAGE_SIZE_MAX),
});

/** A NUL cannot be in a title, and PostgreSQL refuses it in a text parameter: such a query matches nothing. */
function matchesNothing(query: string): boolean {
  return query.includes('\u0000');
}

/** `query` as plain text for ILIKE: `%`, `_` and `\` lose their meaning. */
export function containsPattern(query: string): string {
  return `%${searchKey(query).replace(/[\\%_]/g, '\\$&')}%`;
}

export function lessonSummary(lesson: LessonRow): LessonSummary {
  return {
    id: lesson.id,
    title: lesson.title,
    kind: oneOf(LESSON_KINDS, lesson.kind),
    releaseAfterDays: lesson.releaseAfterDays ?? null,
    releaseOn: lesson.releaseOn ?? null,
    completion: oneOf(LESSON_COMPLETIONS, lesson.completion),
    freePreview: lesson.freePreview,
    videoId: lesson.videoId ?? null,
    audioFileId: lesson.audioFileId ?? null,
  };
}

/** The course, or `not-found` for an id that is not one of the platform's courses. */
export async function requireCourse({ em }: TenantContext, id: string): Promise<CourseRow> {
  assertId(id);
  const course = await em.findOne(Course, { id });
  if (!course) throw new CourseError('not-found');
  return course;
}

/** A course's modules and their lessons, in order. */
export async function outlineOf(
  { em }: TenantContext,
  courseId: string,
): Promise<{ modules: ModuleRow[]; lessons: Map<string, LessonRow[]> }> {
  const modules = await em.find(
    CourseModule,
    { course: courseId },
    { orderBy: { position: 'asc', id: 'asc' } },
  );
  const rows = await em.find(
    CourseLesson,
    { module: { $in: modules.map((module) => module.id) } },
    { orderBy: { position: 'asc', id: 'asc' } },
  );
  const lessons = new Map<string, LessonRow[]>();
  for (const lesson of rows) {
    lessons.set(lesson.module.id, [...(lessons.get(lesson.module.id) ?? []), lesson]);
  }
  return { modules, lessons };
}

async function detailOf(context: TenantContext, course: CourseRow): Promise<CourseDetail> {
  const { modules, lessons } = await outlineOf(context, course.id);
  return {
    id: course.id,
    title: course.title,
    slug: course.slug,
    language: oneOf(COURSE_LANGUAGES, course.language),
    status: oneOf(COURSE_STATUSES, course.status),
    visibility: oneOf(COURSE_VISIBILITIES, course.visibility),
    accessDays: course.accessDays ?? null,
    prerequisiteCourseId: course.prerequisiteCourseId ?? null,
    capacity: course.capacity ?? null,
    coverFileId: course.coverFileId ?? null,
    longDescription: course.longDescription ?? null,
    archivedAt: course.archivedAt ?? null,
    modules: modules.map((module) => ({
      id: module.id,
      title: module.title,
      description: module.description ?? null,
      releaseAfterDays: module.releaseAfterDays ?? null,
      lessons: (lessons.get(module.id) ?? []).map(lessonSummary),
    })),
  };
}

/** The course with its program, or null when the platform has no such course. */
export async function getCourse(context: TenantContext, id: string): Promise<CourseDetail | null> {
  const course = await requireCourse(context, id).catch((error: unknown) => {
    if (error instanceof CourseError) return null;
    throw error;
  });
  return course ? detailOf(context, course) : null;
}

/** The course at this address with its program, or null. */
export async function getCourseBySlug(
  context: TenantContext,
  slug: string,
): Promise<CourseDetail | null> {
  // A NUL cannot be in an address, and PostgreSQL refuses it in a text parameter.
  if (matchesNothing(slug)) return null;
  const course = await context.em.findOne(Course, { slug });
  return course ? detailOf(context, course) : null;
}

async function assertSlugFree(
  { em }: TenantContext,
  slug: string,
  exceptId?: string,
): Promise<void> {
  const taken = await em.count(Course, { slug, ...(exceptId ? { id: { $ne: exceptId } } : {}) });
  if (taken > 0) throw new CourseError('slug-taken');
}

/**
 * The address a new course named `title` gets when the creator does not choose one (the onboarding's first course):
 * the name's address (`courseSlug`, or `course` for a name without letters or digits), numbered `-2`, `-3`, … past
 * the addresses the platform's courses have. Picking one waits for another transaction of the platform that picked
 * one before it to end, so the course created with it in the same transaction never loses its address to a course
 * of the same name sent at the same time.
 */
export async function freeCourseSlug(
  { em, tenantId }: TenantContext,
  title: string,
): Promise<string> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `courses-slug:${tenantId}`,
  ]);
  const slug = courseSlug(title) || PLAIN_COURSE_SLUG;
  let candidate = slug;
  for (let number = 2; (await em.count(Course, { slug: candidate })) > 0; number += 1) {
    candidate = numberedCourseSlug(slug, number);
  }
  return candidate;
}

/** Flushes, turning a lost race for the same address into `slug-taken`. */
async function flushCourse({ em }: TenantContext): Promise<void> {
  try {
    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) throw new CourseError('slug-taken');
    throw error;
  }
}

/**
 * Creates a draft course: empty, from a template, or as a copy of another course's program and settings
 * (not its students or sales; its media are shared). The usage gate is asked first, in the same transaction
 * (ADR 0018).
 */
export async function createCourse(
  context: TenantContext,
  usage: UsageGate,
  input: NewCourseInput,
): Promise<string> {
  const data = NEW_COURSE_SCHEMA.parse(input);
  const source = data.start === 'copy' ? await requireCourse(context, data.sourceId) : undefined;
  await usage.assertCanCreate(context, 'course');
  await assertSlugFree(context, data.slug);
  const { em, tenantId } = context;
  const course = em.create(Course, {
    tenantId,
    title: data.title,
    slug: data.slug,
    searchKey: searchKey(data.title),
    language: data.language,
    status: 'draft',
    visibility: source?.visibility ?? 'public',
    accessDays: source?.accessDays ?? null,
    prerequisiteCourseId: source?.prerequisiteCourseId ?? null,
    capacity: source?.capacity ?? null,
    priceAmount: source?.priceAmount ?? null,
    priceCurrency: source?.priceCurrency ?? null,
    compareAtAmount: source?.compareAtAmount ?? null,
    installments: source?.installments ?? null,
    // Shared with the source, as its lessons' media are (ADR 0025, 0035).
    coverFileId: source?.coverFileId ?? null,
    longDescription: source?.longDescription ?? null,
  });
  if (source) await copyProgram(context, source.id, course);
  if (data.start === 'video' || data.start === 'certificate') {
    fillFromTemplate(context, course, data.start);
  }
  await flushCourse(context);
  return course.id;
}

/** A template's modules, video lessons and quizzes, titled in the course's language. */
function fillFromTemplate(
  { em, tenantId }: TenantContext,
  course: CourseRow,
  template: keyof typeof COURSE_TEMPLATES,
): void {
  const language = oneOf(COURSE_LANGUAGES, course.language);
  COURSE_TEMPLATES[template][language].forEach((part, position) => {
    const module = em.create(CourseModule, {
      tenantId,
      course,
      title: part.module,
      description: null,
      position,
      releaseAfterDays: null,
    });
    const lessons = [
      ...part.lessons.map((title) => ({ title, kind: 'video' as const })),
      ...(part.quiz ? [{ title: part.quiz, kind: 'quiz' as const }] : []),
    ];
    lessons.forEach(({ title, kind }, index) => {
      em.create(CourseLesson, {
        tenantId,
        module,
        title,
        kind,
        position: index,
        releaseAfterDays: null,
        releaseOn: null,
        completion: completionsFor(kind)[0] ?? 'watch',
        freePreview: false,
        videoId: null,
        audioFileId: null,
      });
    });
  });
}

async function copyProgram(
  context: TenantContext,
  sourceId: string,
  course: CourseRow,
): Promise<void> {
  const { em, tenantId } = context;
  // The copy shares the source's media: no media change may discard them meanwhile.
  await lockMedia(context);
  const { modules, lessons } = await outlineOf(context, sourceId);
  const sourceLessons = [...lessons.values()].flat();
  const lessonIds = sourceLessons.map((lesson) => lesson.id);
  // The content is left out of the program's queries; the copy takes it as it is, with its compiled stylesheet.
  await em.populate(sourceLessons, ['content', 'contentCss']);
  const files = await em.find(
    CourseLessonFile,
    { lesson: { $in: lessonIds } },
    { orderBy: { position: 'asc', id: 'asc' } },
  );
  const filesByLesson = Map.groupBy(files, (file) => file.lesson.id);
  const imagesByLesson = Map.groupBy(
    await imagesOf(context, lessonIds),
    (image) => image.lesson.id,
  );
  for (const module of modules) {
    const copy = em.create(CourseModule, {
      tenantId,
      course,
      title: module.title,
      description: module.description ?? null,
      position: module.position,
      releaseAfterDays: module.releaseAfterDays ?? null,
    });
    for (const lesson of lessons.get(module.id) ?? []) {
      const copied = em.create(CourseLesson, {
        tenantId,
        module: copy,
        title: lesson.title,
        kind: lesson.kind,
        position: lesson.position,
        releaseAfterDays: lesson.releaseAfterDays ?? null,
        releaseOn: lesson.releaseOn ?? null,
        completion: lesson.completion,
        freePreview: lesson.freePreview,
        // Shared with the source: a video, file or image is discarded with the last lesson that uses it.
        videoId: lesson.videoId ?? null,
        audioFileId: lesson.audioFileId ?? null,
        content: lesson.content ?? null,
        contentCss: lesson.contentCss ?? null,
        contentRevision: 0,
        contentSavedAt: lesson.contentSavedAt ?? null,
      });
      for (const file of filesByLesson.get(lesson.id) ?? []) {
        em.create(CourseLessonFile, {
          tenantId,
          lesson: copied,
          fileId: file.fileId,
          position: file.position,
        });
      }
      for (const image of imagesByLesson.get(lesson.id) ?? []) {
        em.create(CourseLessonImage, { tenantId, lesson: copied, fileId: image.fileId });
      }
    }
  }
}

/** The platform's courses by title (search compares without case or diacritics), a page at a time. */
export async function listCourses(
  context: TenantContext,
  options: { query?: string; page: number; pageSize: number },
): Promise<{ courses: CourseSummary[]; total: number }> {
  const { query, page, pageSize } = LIST_SCHEMA.parse(options);
  if (query && matchesNothing(query)) return { courses: [], total: 0 };
  const { em } = context;
  const where = query?.trim() ? { searchKey: { $ilike: containsPattern(query.trim()) } } : {};
  const [rows, total] = await em.findAndCount(Course, where, {
    orderBy: { searchKey: 'asc', id: 'asc' },
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const modules = await em.find(CourseModule, { course: { $in: rows.map((row) => row.id) } });
  const lessons = await em.find(CourseLesson, {
    module: { $in: modules.map((module) => module.id) },
  });
  const courseOfModule = new Map(modules.map((module) => [module.id, module.course.id]));
  const count = (ids: (string | undefined)[], courseId: string) =>
    ids.filter((id) => id === courseId).length;
  return {
    total,
    courses: rows.map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      status: oneOf(COURSE_STATUSES, row.status),
      visibility: oneOf(COURSE_VISIBILITIES, row.visibility),
      moduleCount: count(
        modules.map((module) => module.course.id),
        row.id,
      ),
      lessonCount: count(
        lessons.map((lesson) => courseOfModule.get(lesson.module.id)),
        row.id,
      ),
      price: priceOf(row),
      coverFileId: row.coverFileId ?? null,
      archivedAt: row.archivedAt ?? null,
      createdAt: row.createdAt,
    })),
  };
}

/** Whether the platform has a course: the setup list's "Utwórz pierwszy kurs" (ADR 0014). */
export async function hasCourses({ em }: TenantContext): Promise<boolean> {
  return (await em.count(Course, {})) > 0;
}

/**
 * Prerequisite changes of one platform run one after another until their transactions end: two of them could
 * otherwise close a cycle together (A set to require B while B is set to require A).
 */
export async function lockPrerequisites({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `courses-prerequisites:${tenantId}`,
  ]);
}

/**
 * `prerequisiteId` must be another course of the platform (looked up through RLS), and its own prerequisites must
 * never lead back to `courseId`: a cycle of any length would let no student in.
 */
async function assertPrerequisite(
  { em }: TenantContext,
  courseId: string,
  prerequisiteId: string,
): Promise<void> {
  if (prerequisiteId === courseId || !(await em.findOne(Course, { id: prerequisiteId }))) {
    throw new CourseError('invalid-prerequisite');
  }
  const seen = new Set<string>();
  let next: string | null = prerequisiteId;
  while (next !== null && !seen.has(next)) {
    if (next === courseId) throw new CourseError('invalid-prerequisite');
    seen.add(next);
    const row: CourseRow | null = await em.findOne(Course, { id: next });
    next = row?.prerequisiteCourseId ?? null;
  }
}

/** The address, visibility and access rules ("Dostęp") of a course. */
export async function updateCourseSettings(
  context: TenantContext,
  id: string,
  input: CourseSettingsInput,
): Promise<void> {
  const data = COURSE_SETTINGS_SCHEMA.parse(input);
  if (data.prerequisiteCourseId) await lockPrerequisites(context);
  const course = await requireCourse(context, id);
  await assertSlugFree(context, data.slug, course.id);
  if (data.prerequisiteCourseId) {
    await assertPrerequisite(context, course.id, data.prerequisiteCourseId);
  }
  course.slug = data.slug;
  course.visibility = data.visibility;
  course.accessDays = data.access === 'days' ? data.days : null;
  course.prerequisiteCourseId = data.prerequisiteCourseId;
  course.capacity = data.capacity;
  await flushCourse(context);
}

/** The course's text lessons without content (`hasLessonContent`), in program order. */
async function emptyTextLessons(context: TenantContext, courseId: string): Promise<NamedLesson[]> {
  const { modules, lessons } = await outlineOf(context, courseId);
  const textLessons = modules
    .flatMap((module) => lessons.get(module.id) ?? [])
    .filter((lesson) => lesson.kind === 'text');
  await context.em.populate(textLessons, ['content']);
  return textLessons
    .filter((lesson) => !hasLessonContent(lesson.content ?? null))
    .map((lesson) => ({ id: lesson.id, title: lesson.title }));
}

/**
 * Publishes a course. A course without lessons has nothing to open (`no-lessons`), and a text lesson without content
 * would open empty (`empty-text-lessons`, naming the lessons to fill; ADR 0031).
 */
export async function publishCourse(context: TenantContext, id: string): Promise<void> {
  const course = await requireCourse(context, id);
  const lessons = await context.em.count(CourseLesson, { module: { course: course.id } });
  if (lessons === 0) throw new CourseError('no-lessons');
  const empty = await emptyTextLessons(context, course.id);
  if (empty.length > 0) throw new CourseError('empty-text-lessons', { lessons: empty });
  course.status = 'published';
  await context.em.flush();
}

/** Takes a course back to a draft. */
export async function unpublishCourse(context: TenantContext, id: string): Promise<void> {
  const course = await requireCourse(context, id);
  course.status = 'draft';
  await context.em.flush();
}

/** The courses part of the panel search (ADR 0023). */
export async function searchCourses(
  { em }: TenantContext,
  query: string,
  { limit }: SearchOptions,
): Promise<SearchHit[]> {
  if (matchesNothing(query)) return [];
  const rows = await em.find(
    Course,
    { searchKey: { $ilike: containsPattern(query) } },
    { orderBy: { searchKey: 'asc', id: 'asc' }, limit },
  );
  return rows.map((row) => ({ kind: 'course', id: row.id, title: row.title }));
}

export interface ExportedLesson extends LessonSummary {
  fileIds: string[];
  /** The images of its content (files module ids, ADR 0031). */
  imageIds: string[];
  /** Its content as a builder document; null without one. */
  content: PageDocument | null;
}

export interface ExportedCourse extends Omit<CourseDetail, 'modules'> {
  modules: (Omit<ModuleDetail, 'lessons'> & { lessons: ExportedLesson[] })[];
}

/** The lessons' content documents by lesson id, read where it is needed: the program's queries leave it out. */
async function contentsOf(
  { em }: TenantContext,
  lessonIds: readonly string[],
): Promise<Map<string, PageDocument | null>> {
  if (lessonIds.length === 0) return new Map();
  const rows = await em.find(
    CourseLesson,
    { id: { $in: [...lessonIds] } },
    { populate: ['content'], refresh: true },
  );
  return new Map(rows.map((row) => [row.id, row.content ?? null]));
}

/** Every course with its program, each lesson's media ids and content, for the platform's data export (ADR 0015). */
export async function exportCourses(context: TenantContext): Promise<ExportedCourse[]> {
  const courses = await context.em.find(Course, {}, { orderBy: { searchKey: 'asc', id: 'asc' } });
  const exported: ExportedCourse[] = [];
  for (const course of courses) {
    const detail = await detailOf(context, course);
    const lessonIds = detail.modules.flatMap((module) => module.lessons.map((lesson) => lesson.id));
    const files =
      lessonIds.length === 0
        ? []
        : await context.em.find(
            CourseLessonFile,
            { lesson: { $in: lessonIds } },
            { orderBy: { position: 'asc', id: 'asc' } },
          );
    const images = await imagesOf(context, lessonIds);
    const contents = await contentsOf(context, lessonIds);
    const idsOf = (rows: readonly { lesson: { id: string }; fileId: string }[], lessonId: string) =>
      rows.filter((row) => row.lesson.id === lessonId).map((row) => row.fileId);
    exported.push({
      ...detail,
      modules: detail.modules.map((module) => ({
        ...module,
        lessons: module.lessons.map((lesson) => ({
          ...lesson,
          fileIds: idsOf(files, lesson.id),
          imageIds: idsOf(images, lesson.id),
          content: contents.get(lesson.id) ?? null,
        })),
      })),
    });
  }
  return exported;
}

export interface CoursePrice {
  amount: number;
  currency: CourseCurrency;
  compareAt: number | null;
  installments: number | null;
}

/**
 * What payments read of a course to sell it (PLAN 3): its name, address, status, visibility, access days and price.
 */
export interface CourseSale {
  courseId: string;
  title: string;
  slug: string;
  status: CourseStatus;
  /** A private course is only for students added by hand: it is not sold. */
  visibility: CourseVisibility;
  accessDays: number | null;
  /** Null when the course is not sold. */
  price: CoursePrice | null;
  /** An archived course is sold no more (ADR 0035). */
  archived: boolean;
  coverFileId: string | null;
}

/** Sets whether and at what price the course is sold. */
export async function setCoursePrice(
  context: TenantContext,
  id: string,
  input: CoursePriceInput,
): Promise<void> {
  const data = COURSE_PRICE_SCHEMA.parse(input);
  const course = await requireCourse(context, id);
  const on = data.sale === 'on';
  course.priceAmount = on ? data.amount : null;
  course.priceCurrency = on ? data.currency : null;
  course.compareAtAmount = on ? (data.compareAt ?? null) : null;
  course.installments = on ? (data.installments ?? null) : null;
  await context.em.flush();
}

/** The course as payments sell it, or null when the platform has no such course. */
export async function coursePrice(context: TenantContext, id: string): Promise<CourseSale | null> {
  const course = await requireCourse(context, id).catch((error: unknown) => {
    if (error instanceof CourseError) return null;
    throw error;
  });
  if (!course) return null;
  return {
    courseId: course.id,
    title: course.title,
    slug: course.slug,
    status: oneOf(COURSE_STATUSES, course.status),
    visibility: oneOf(COURSE_VISIBILITIES, course.visibility),
    accessDays: course.accessDays ?? null,
    price: priceOf(course),
    archived: course.archivedAt != null,
    coverFileId: course.coverFileId ?? null,
  };
}

/** The course's price, or null when it is not sold. */
function priceOf(course: CourseRow): CoursePrice | null {
  const currency = COURSE_CURRENCIES.find((code) => code === course.priceCurrency);
  if (course.priceAmount == null || !currency) return null;
  return {
    amount: course.priceAmount,
    currency,
    compareAt: course.compareAtAmount ?? null,
    installments: course.installments ?? null,
  };
}

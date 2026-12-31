import { LockMode } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import {
  lessonSummary,
  oneOf,
  requireCourse,
  type LessonRow,
  type LessonSummary,
  type ModuleRow,
} from './courses';
import { Course, CourseLesson, CourseModule } from './entity';
import { CourseError, assertId } from './errors';
import { lessonMedia, lockMedia, mediaOf, releaseMedia, type LessonMedia } from './media';
import { LESSON_KINDS, completionsFor, mayBecome } from './rules';
import {
  DELETE_MODULE_SCHEMA,
  LESSON_PLACE_SCHEMA,
  LESSON_SCHEMA,
  MODULE_SCHEMA,
  NEW_LESSON_SCHEMA,
  type DeleteModuleInput,
  type LessonInput,
  type LessonPlace,
  type ModuleInput,
  type NewLessonInput,
} from './schemas';

export interface LessonDetail extends LessonSummary {
  moduleId: string;
  moduleTitle: string;
  courseId: string;
  courseTitle: string;
  media: LessonMedia;
}

async function requireModule({ em }: TenantContext, id: string): Promise<ModuleRow> {
  assertId(id);
  const module = await em.findOne(CourseModule, { id });
  if (!module) throw new CourseError('not-found');
  return module;
}

async function requireLesson({ em }: TenantContext, id: string): Promise<LessonRow> {
  assertId(id);
  const lesson = await em.findOne(CourseLesson, { id });
  if (!lesson) throw new CourseError('not-found');
  return lesson;
}

/**
 * Locks the course's row until the transaction ends, so edits of one program (adding, moving, deleting) run one
 * after another and each sees the positions the previous one left.
 */
async function lockProgram({ em }: TenantContext, courseId: string): Promise<void> {
  await em.findOne(
    Course,
    { id: courseId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
}

/** Positions follow the order of `items`, from 0 without gaps. */
function renumber(items: readonly { position: number }[]): void {
  items.forEach((item, index) => {
    item.position = index;
  });
}

/** `items` with `item` moved to `index`, clamped to the ends. */
function placed<T>(items: readonly T[], item: T, index: number): T[] {
  const rest = items.filter((other) => other !== item);
  const at = Math.min(Math.max(index, 0), rest.length);
  return [...rest.slice(0, at), item, ...rest.slice(at)];
}

const modulesOf = ({ em }: TenantContext, courseId: string) =>
  em.find(CourseModule, { course: courseId }, { orderBy: { position: 'asc', id: 'asc' } });

const lessonsOf = ({ em }: TenantContext, moduleId: string) =>
  em.find(CourseLesson, { module: moduleId }, { orderBy: { position: 'asc', id: 'asc' } });

function moduleFields(input: ModuleInput) {
  const data = MODULE_SCHEMA.parse(input);
  return {
    title: data.title,
    description: data.description ? data.description : null,
    releaseAfterDays: data.release === 'days' ? data.days : null,
  };
}

/** Adds a module at the end of the course's program. */
export async function addModule(
  context: TenantContext,
  courseId: string,
  input: ModuleInput,
): Promise<string> {
  const fields = moduleFields(input);
  const course = await requireCourse(context, courseId);
  await lockProgram(context, course.id);
  const position = await context.em.count(CourseModule, { course: course.id });
  const module = context.em.create(CourseModule, {
    tenantId: context.tenantId,
    course,
    position,
    ...fields,
  });
  await context.em.flush();
  return module.id;
}

export async function updateModule(
  context: TenantContext,
  moduleId: string,
  input: ModuleInput,
): Promise<void> {
  const fields = moduleFields(input);
  const module = await requireModule(context, moduleId);
  Object.assign(module, fields);
  await context.em.flush();
}

/** Moves a module to `index` in its course's program (clamped to the ends). */
export async function moveModule(
  context: TenantContext,
  moduleId: string,
  index: number,
): Promise<void> {
  const to = z.number().int().parse(index);
  const module = await requireModule(context, moduleId);
  await lockProgram(context, module.course.id);
  renumber(placed(await modulesOf(context, module.course.id), module, to));
  await context.em.flush();
}

/**
 * Deletes a module. Its lessons move to the end of another module of the same course, or are deleted with it
 * (with the students' progress in them, once it exists, and their media once no lesson uses them).
 */
export async function deleteModule(
  context: TenantContext,
  events: EventBus,
  moduleId: string,
  input: DeleteModuleInput,
): Promise<void> {
  const choice = DELETE_MODULE_SCHEMA.parse(input);
  const { em } = context;
  // Media first, then the program and the lessons (the order of every media change): an image attached meanwhile
  // is either refused or seen here and released with its lesson.
  await lockMedia(context);
  const module = await requireModule(context, moduleId);
  await lockProgram(context, module.course.id);
  const lessons = await lessonsOf(context, module.id);
  const released = choice.lessons === 'delete' ? await mediaOf(context, lessons) : null;
  if (choice.lessons === 'move') {
    const target = await requireModule(context, choice.targetModuleId);
    if (target.id === module.id || target.course.id !== module.course.id) {
      throw new CourseError('invalid-target');
    }
    const moved = [...(await lessonsOf(context, target.id)), ...lessons];
    for (const lesson of lessons) lesson.module = target;
    renumber(moved);
  } else {
    for (const lesson of lessons) em.remove(lesson);
  }
  em.remove(module);
  await em.flush();
  renumber(await modulesOf(context, module.course.id));
  await em.flush();
  if (released) await releaseMedia(context, events, released);
}

/** Adds a lesson at the end of a module: it opens at once, completes the kind's default way, without preview. */
export async function addLesson(
  context: TenantContext,
  moduleId: string,
  input: NewLessonInput,
): Promise<string> {
  const data = NEW_LESSON_SCHEMA.parse(input);
  const module = await requireModule(context, moduleId);
  await lockProgram(context, module.course.id);
  const position = await context.em.count(CourseLesson, { module: module.id });
  const lesson = context.em.create(CourseLesson, {
    tenantId: context.tenantId,
    module,
    title: data.title,
    kind: data.kind,
    position,
    releaseAfterDays: null,
    releaseOn: null,
    completion: completionsFor(data.kind)[0] ?? 'button',
    freePreview: false,
    videoId: null,
    audioFileId: null,
  });
  await context.em.flush();
  return lesson.id;
}

/** A lesson by name, for choosing one. */
export interface LessonTitle {
  courseId: string;
  id: string;
  title: string;
}

/** Every lesson of the platform's courses, in the order of each course's program. */
export async function lessonTitles({ em }: TenantContext): Promise<LessonTitle[]> {
  const lessons = await em.find(
    CourseLesson,
    {},
    {
      populate: ['module'],
      fields: ['title', 'module.course'],
      orderBy: { module: { course: 'asc', position: 'asc' }, position: 'asc' },
    },
  );
  return lessons.map(({ id, title, module }) => ({ courseId: module.course.id, id, title }));
}

/** The lesson with the titles of its module and course (the editor's context line), or null. */
export async function getLesson(context: TenantContext, id: string): Promise<LessonDetail | null> {
  const lesson = await requireLesson(context, id).catch((error: unknown) => {
    if (error instanceof CourseError) return null;
    throw error;
  });
  if (!lesson) return null;
  const module = await requireModule(context, lesson.module.id);
  const course = await requireCourse(context, module.course.id);
  return {
    ...lessonSummary(lesson),
    moduleId: module.id,
    moduleTitle: module.title,
    courseId: course.id,
    courseTitle: course.title,
    media: await lessonMedia(context, lesson),
  };
}

export async function updateLesson(
  context: TenantContext,
  id: string,
  input: LessonInput,
): Promise<void> {
  const data = LESSON_SCHEMA.parse(input);
  const lesson = await requireLesson(context, id);
  if (!mayBecome(oneOf(LESSON_KINDS, lesson.kind), data.kind)) {
    throw new CourseError('invalid-kind');
  }
  Object.assign(lesson, {
    title: data.title,
    kind: data.kind,
    completion: data.completion,
    freePreview: data.freePreview,
    releaseAfterDays: data.release === 'days' ? data.days : null,
    releaseOn: data.release === 'date' ? data.date : null,
  });
  await context.em.flush();
}

/** Deletes a lesson; the lessons after it move up, and its media go once no lesson uses them. */
export async function deleteLesson(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  // Media first, then the program and the lesson, as in `deleteModule`.
  await lockMedia(context);
  const lesson = await requireLesson(context, id);
  const moduleId = lesson.module.id;
  await lockProgram(context, (await requireModule(context, moduleId)).course.id);
  const released = await mediaOf(context, [lesson]);
  context.em.remove(lesson);
  await context.em.flush();
  renumber(await lessonsOf(context, moduleId));
  await context.em.flush();
  await releaseMedia(context, events, released);
}

/** Moves a lesson to `index` (clamped) of a module of the same course, its own included. */
export async function moveLesson(
  context: TenantContext,
  id: string,
  place: LessonPlace,
): Promise<void> {
  const { moduleId, index } = LESSON_PLACE_SCHEMA.parse(place);
  const lesson = await requireLesson(context, id);
  const source = await requireModule(context, lesson.module.id);
  const target = await requireModule(context, moduleId);
  if (target.course.id !== source.course.id) throw new CourseError('invalid-target');
  await lockProgram(context, source.course.id);
  const targetLessons = placed(await lessonsOf(context, target.id), lesson, index);
  if (target.id !== source.id) {
    lesson.module = target;
    renumber((await lessonsOf(context, source.id)).filter((other) => other !== lesson));
  }
  renumber(targetLessons);
  await context.em.flush();
}

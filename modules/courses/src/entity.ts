import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { PageDocument } from '@openeduro/page-document/document';
import {
  COURSE_SLUG_MAX_LENGTH,
  COURSE_TITLE_MAX_LENGTH,
  LESSON_TITLE_MAX_LENGTH,
  MODULE_DESCRIPTION_MAX_LENGTH,
  MODULE_TITLE_MAX_LENGTH,
} from './rules';

/** A course: its address is unique on the platform (ADR 0023). */
export const Course = defineEntity({
  name: 'Course',
  tableName: 'course',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'slug'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    title: p.string().length(COURSE_TITLE_MAX_LENGTH),
    slug: p.string().length(COURSE_SLUG_MAX_LENGTH),
    /** The title as search compares it (`searchKey`), kept in step with the title. */
    searchKey: p.string().length(COURSE_TITLE_MAX_LENGTH),
    language: p.string().length(2),
    status: p.string().length(16),
    visibility: p.string().length(16),
    /** Days of access from the purchase; null is access without a time limit. */
    accessDays: p.integer().nullable(),
    /** Another course of the platform to complete first; null is none. */
    prerequisiteCourseId: p.uuid().nullable(),
    /** Most students at once; null is no limit. */
    capacity: p.integer().nullable(),
    /** The price in minor units, with its currency (invariant 8); null when the course is not sold. */
    priceAmount: p.integer().nullable(),
    priceCurrency: p.string().length(3).nullable(),
    compareAtAmount: p.integer().nullable(),
    /** Monthly installments the price may be paid in; null for none. */
    installments: p.integer().nullable(),
    /** The cover: an image of the files module, by id (ADR 0035), shared by copies like lesson media. */
    coverFileId: p.uuid().nullable().index(),
    /** Rich text HTML, kept only after the allowlist (ADR 0022, 0035). */
    longDescription: p.text().nullable(),
    /** Archived: sold no more and out of the list's default view; students keep access (ADR 0035). */
    archivedAt: p.datetime().nullable(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/** A module of a course's program ("Moduł"), in its course's order. */
export const CourseModule = defineEntity({
  name: 'CourseModule',
  tableName: 'course_module',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    course: () => p.manyToOne(Course).deleteRule('cascade').index(),
    title: p.string().length(MODULE_TITLE_MAX_LENGTH),
    description: p.string().length(MODULE_DESCRIPTION_MAX_LENGTH).nullable(),
    position: p.integer(),
    /** Opens this many days after enrolment; null opens at once. */
    releaseAfterDays: p.integer().nullable(),
  },
});

/**
 * A lesson of a module, in its module's order. Its video (video module) and audio (files module) are referenced by
 * id: a module never reads another module's tables, and a copy of the course shares them (ADR 0025). Its content is a
 * builder document (ADR 0031), loaded only where it is shown, edited or copied: the program lists never read it.
 */
export const CourseLesson = defineEntity({
  name: 'CourseLesson',
  tableName: 'course_lesson',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    module: () => p.manyToOne(CourseModule).deleteRule('cascade').index(),
    title: p.string().length(LESSON_TITLE_MAX_LENGTH),
    kind: p.string().length(16),
    position: p.integer(),
    /** Opens this many days after enrolment; null with no date opens at once. */
    releaseAfterDays: p.integer().nullable(),
    /** Opens on this calendar date (`YYYY-MM-DD`) in the platform's time zone. */
    releaseOn: p.string().length(10).nullable(),
    completion: p.string().length(16),
    /** Shown on the sales page before purchase. */
    freePreview: p.boolean().default(false),
    videoId: p.uuid().nullable(),
    audioFileId: p.uuid().nullable(),
    /** Checked with `checkLessonDocument` whenever it is saved; null until the first save. */
    content: p.json<PageDocument>().nullable().lazy(),
    /** The content's stylesheet, compiled when it is saved (ADR 0026). */
    contentCss: p.text().nullable().lazy(),
    /** Counts the content's saves, so a save from a stale editor is refused. */
    contentRevision: p.integer().default(0),
    contentSavedAt: p.datetime().nullable(),
  },
});

/** A file to download from a lesson ("Materiały do pobrania"), in the lesson's order. */
export const CourseLessonFile = defineEntity({
  name: 'CourseLessonFile',
  tableName: 'course_lesson_file',
  ...tenantScoped,
  uniques: [{ properties: ['lesson', 'fileId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    lesson: () => p.manyToOne(CourseLesson).deleteRule('cascade').index(),
    fileId: p.uuid(),
    position: p.integer(),
  },
});

/**
 * An image uploaded for a lesson's content (files module, purpose `lesson-image`, by id). It stays while the lesson
 * exists, whether its content still shows it or not, so undo in the editor always finds it. A copy of the course
 * shares it, like its files; the last lesson that has it releases it (ADR 0025).
 */
export const CourseLessonImage = defineEntity({
  name: 'CourseLessonImage',
  tableName: 'course_lesson_image',
  ...tenantScoped,
  uniques: [{ properties: ['lesson', 'fileId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    lesson: () => p.manyToOne(CourseLesson).deleteRule('cascade').index(),
    fileId: p.uuid().index(),
  },
});

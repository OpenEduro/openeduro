import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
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

/** A lesson of a module, in its module's order. Its content arrives with video, files and the page builder. */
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
  },
});

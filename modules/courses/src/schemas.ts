import { z } from 'zod';
import {
  ACCESS_DAYS_MAX,
  ACCESS_DAYS_MIN,
  CAPACITY_MAX,
  CAPACITY_MIN,
  COURSE_CURRENCIES,
  COURSE_LANGUAGES,
  COURSE_SLUG,
  COURSE_SLUG_MAX_LENGTH,
  COURSE_TITLE_MAX_LENGTH,
  COURSE_TITLE_MIN_LENGTH,
  COURSE_VISIBILITIES,
  FIRST_COURSE_STARTS,
  LESSON_COMPLETIONS,
  LESSON_KINDS,
  LESSON_TITLE_MAX_LENGTH,
  LESSON_TITLE_MIN_LENGTH,
  MODULE_DESCRIPTION_MAX_LENGTH,
  MODULE_TITLE_MAX_LENGTH,
  MODULE_TITLE_MIN_LENGTH,
  PRICE_INSTALLMENTS_MAX,
  PRICE_INSTALLMENTS_MIN,
  PRICE_MAX,
  RELEASE_DAYS_MAX,
  RELEASE_DAYS_MIN,
  completionsFor,
  isTask,
  isCalendarDate,
} from './rules';

// What the module saves, checked whatever the screen checked (CLAUDE.md invariant 11). The web forms show the same
// rules inline through `@openeduro/courses/rules`.

const courseTitle = z.string().trim().min(COURSE_TITLE_MIN_LENGTH).max(COURSE_TITLE_MAX_LENGTH);
const slug = z.string().max(COURSE_SLUG_MAX_LENGTH).regex(COURSE_SLUG);
const language = z.enum(COURSE_LANGUAGES);
const releaseDays = z.number().int().min(RELEASE_DAYS_MIN).max(RELEASE_DAYS_MAX);

export const NEW_COURSE_SCHEMA = z.discriminatedUnion('start', [
  z.object({ start: z.literal('empty'), title: courseTitle, slug, language }),
  z.object({ start: z.literal('video'), title: courseTitle, slug, language }),
  z.object({ start: z.literal('certificate'), title: courseTitle, slug, language }),
  z.object({ start: z.literal('copy'), title: courseTitle, slug, language, sourceId: z.uuid() }),
]);
export type NewCourseInput = z.input<typeof NEW_COURSE_SCHEMA>;

/**
 * The onboarding's "Pierwszy kurs" step (ADR 0014, 0031): a name and how the course starts. Its address comes from the
 * name (`freeCourseSlug`) and its language from the platform's.
 */
export const FIRST_COURSE_SCHEMA = z.object({
  start: z.enum(FIRST_COURSE_STARTS),
  title: courseTitle,
});
export type FirstCourseInput = z.input<typeof FIRST_COURSE_SCHEMA>;

const settingsFields = {
  slug,
  visibility: z.enum(COURSE_VISIBILITIES),
  /** Another course of the platform the student must have completed first; checked by the module. */
  prerequisiteCourseId: z.uuid().nullable(),
  capacity: z.number().int().min(CAPACITY_MIN).max(CAPACITY_MAX).nullable(),
};

/** The address, the visibility and the access rules ("Dostęp") of a course. */
export const COURSE_SETTINGS_SCHEMA = z.discriminatedUnion('access', [
  z.object({ ...settingsFields, access: z.literal('lifetime') }),
  z.object({
    ...settingsFields,
    access: z.literal('days'),
    days: z.number().int().min(ACCESS_DAYS_MIN).max(ACCESS_DAYS_MAX),
  }),
]);
export type CourseSettingsInput = z.input<typeof COURSE_SETTINGS_SCHEMA>;

const moduleFields = {
  title: z.string().trim().min(MODULE_TITLE_MIN_LENGTH).max(MODULE_TITLE_MAX_LENGTH),
  description: z.string().trim().max(MODULE_DESCRIPTION_MAX_LENGTH).optional(),
};

export const MODULE_SCHEMA = z.discriminatedUnion('release', [
  z.object({ ...moduleFields, release: z.literal('immediately') }),
  z.object({ ...moduleFields, release: z.literal('days'), days: releaseDays }),
]);
export type ModuleInput = z.input<typeof MODULE_SCHEMA>;

/** Deleting a module with lessons: move them to the end of another module of the course, or delete them too. */
export const DELETE_MODULE_SCHEMA = z.discriminatedUnion('lessons', [
  z.object({ lessons: z.literal('move'), targetModuleId: z.uuid() }),
  z.object({ lessons: z.literal('delete') }),
]);
export type DeleteModuleInput = z.input<typeof DELETE_MODULE_SCHEMA>;

const lessonTitle = z.string().trim().min(LESSON_TITLE_MIN_LENGTH).max(LESSON_TITLE_MAX_LENGTH);
const kind = z.enum(LESSON_KINDS);

/** A new lesson: the rest starts at its defaults (opens at once, the kind's first completion, no preview). */
export const NEW_LESSON_SCHEMA = z.object({ title: lessonTitle, kind });
export type NewLessonInput = z.input<typeof NEW_LESSON_SCHEMA>;

const lessonFields = {
  title: lessonTitle,
  kind,
  completion: z.enum(LESSON_COMPLETIONS),
  freePreview: z.boolean(),
};

export const LESSON_SCHEMA = z
  .discriminatedUnion('release', [
    z.object({ ...lessonFields, release: z.literal('immediately') }),
    z.object({ ...lessonFields, release: z.literal('days'), days: releaseDays }),
    z.object({
      ...lessonFields,
      release: z.literal('date'),
      date: z.string().refine(isCalendarDate, 'Not a calendar date'),
    }),
  ])
  .superRefine((lesson, ctx) => {
    if (!completionsFor(lesson.kind).includes(lesson.completion)) {
      ctx.addIssue({
        code: 'custom',
        path: ['completion'],
        message: 'Not a way to complete this kind of lesson',
      });
    }
    // Nobody could take it without an account, and it would show what it asks.
    if (isTask(lesson.kind) && lesson.freePreview) {
      ctx.addIssue({
        code: 'custom',
        path: ['freePreview'],
        message: 'A quiz or an assignment has no free preview',
      });
    }
  });
export type LessonInput = z.input<typeof LESSON_SCHEMA>;

/** Where a lesson goes: a module of the same course, at a position (clamped to the module's ends). */
export const LESSON_PLACE_SCHEMA = z.object({ moduleId: z.uuid(), index: z.number().int() });
export type LessonPlace = z.input<typeof LESSON_PLACE_SCHEMA>;

/**
 * Whether and at what price a course is sold (PLAN 3): an amount in minor units, a compare-at price above it, and
 * 2–12 installments. No minimum or maximum of the app's own: the payment provider sets its limits (ADR 0032).
 */
export const COURSE_PRICE_SCHEMA = z.discriminatedUnion('sale', [
  z.object({ sale: z.literal('off') }),
  z
    .object({
      sale: z.literal('on'),
      amount: z.number().int().min(1).max(PRICE_MAX),
      currency: z.enum(COURSE_CURRENCIES),
      compareAt: z.number().int().max(PRICE_MAX).nullable().optional(),
      installments: z
        .number()
        .int()
        .min(PRICE_INSTALLMENTS_MIN)
        .max(PRICE_INSTALLMENTS_MAX)
        .nullable()
        .optional(),
    })
    .refine((price) => price.compareAt == null || price.compareAt > price.amount, {
      path: ['compareAt'],
    }),
]);
export type CoursePriceInput = z.input<typeof COURSE_PRICE_SCHEMA>;

/** A save of a lesson's content from the editor: the revision it loaded and the document, checked by the module. */
export const SAVE_LESSON_CONTENT_SCHEMA = z.object({
  revision: z.int().min(0),
  document: z.unknown(),
});
export type SaveLessonContentInput = z.input<typeof SAVE_LESSON_CONTENT_SCHEMA>;

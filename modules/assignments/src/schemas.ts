import { z } from 'zod';
import {
  ANSWER_MAX_LENGTH,
  ATTEMPTS_MAX,
  COMMENT_MAX_LENGTH,
  DUE_DAYS_MAX,
  FILE_KINDS,
  FORMATS,
  FORMS,
  INSTRUCTIONS_MAX_LENGTH,
  INSTRUCTIONS_MIN_LENGTH,
  MEGABYTES_MAX,
  MESSAGE_MAX_LENGTH,
  POINTS_MAX,
} from './rules';

/** PostgreSQL keeps no NUL in text or JSON. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\u0000'), 'Text with a NUL');
const whole = (max: number, min = 0) => z.number().int().min(min).max(max);
const chosen = <T extends string>(all: readonly T[]) =>
  z
    .array(z.enum(all as [T, ...T[]]))
    .transform((items) => all.filter((each) => items.includes(each)));

/** The assignment editor's save. */
export const SAVE_ASSIGNMENT_SCHEMA = z
  .object({
    /** The revision the editor loaded; 0 for an assignment without instructions yet. */
    revision: whole(Number.MAX_SAFE_INTEGER),
    instructions: text(INSTRUCTIONS_MAX_LENGTH).pipe(z.string().min(INSTRUCTIONS_MIN_LENGTH)),
    forms: chosen(FORMS).refine((forms) => forms.length > 0, 'No form of work'),
    formats: chosen(FORMATS),
    megabytes: whole(MEGABYTES_MAX, 1),
    points: whole(POINTS_MAX, 1),
    pass: whole(POINTS_MAX),
    dueDays: whole(DUE_DAYS_MAX, 1).nullable(),
    attempts: whole(ATTEMPTS_MAX, 1),
    notify: z.boolean(),
  })
  .refine(({ forms, formats }) => !forms.includes('file') || formats.length > 0, {
    path: ['formats'],
    message: 'A file needs its formats',
  })
  .refine(({ pass, points }) => pass <= points, {
    path: ['pass'],
    message: 'More points to pass than there are',
  });
export type SaveAssignmentInput = z.input<typeof SAVE_ASSIGNMENT_SCHEMA>;

/** Whose work it is, and for which lesson; `userId` comes from the session. */
export const PLACE_SCHEMA = z.object({
  userId: z.uuid(),
  courseId: z.uuid(),
  lessonId: z.uuid(),
  timeZone: z.string(),
  now: z.date().optional(),
});
export type PlaceInput = z.input<typeof PLACE_SCHEMA>;

export const WORK_FILE_SCHEMA = z.object({
  name: z.string().max(1000),
  size: z.number().int(),
  kind: z.enum(FILE_KINDS),
});
export type WorkFileInput = z.input<typeof WORK_FILE_SCHEMA>;

export const WORK_SCHEMA = z.object({
  text: text(ANSWER_MAX_LENGTH),
  message: text(MESSAGE_MAX_LENGTH),
});
export type WorkInput = z.input<typeof WORK_SCHEMA>;

export const GRADE_SCHEMA = z.object({
  score: whole(POINTS_MAX),
  comment: text(COMMENT_MAX_LENGTH),
});
export type GradeInput = z.input<typeof GRADE_SCHEMA>;

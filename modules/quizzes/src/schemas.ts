import { z } from 'zod';
import {
  ANSWERS_MAX,
  ANSWERS_MIN,
  ANSWER_MAX_LENGTH,
  ATTEMPTS_MAX,
  COMMENT_MAX_LENGTH,
  EXPLANATION_MAX_LENGTH,
  MARKS,
  MINUTES_MAX,
  OPEN_ANSWER_MAX_LENGTH,
  PASS_MAX,
  QUESTIONS_MAX,
  QUESTION_MAX_LENGTH,
  QUESTION_MIN_LENGTH,
} from './rules';

/** PostgreSQL keeps no NUL in text or JSON. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\u0000'), 'Text with a NUL');

const base = {
  id: z.uuid(),
  text: text(QUESTION_MAX_LENGTH).pipe(z.string().min(QUESTION_MIN_LENGTH)),
  explanation: text(EXPLANATION_MAX_LENGTH),
};
const answers = z
  .array(
    z.object({
      id: z.uuid(),
      text: text(ANSWER_MAX_LENGTH).pipe(z.string().min(1)),
      correct: z.boolean(),
    }),
  )
  .min(ANSWERS_MIN)
  .max(ANSWERS_MAX);
const unique = (items: readonly { id: string }[]) =>
  new Set(items.map(({ id }) => id)).size === items.length;
const correctCount = (items: readonly { correct: boolean }[]) =>
  items.filter(({ correct }) => correct).length;

const QUESTION_SCHEMA = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('single'),
    answers: answers.refine(unique).refine((items) => correctCount(items) === 1),
  }),
  z.object({
    ...base,
    type: z.literal('multi'),
    answers: answers.refine(unique).refine((items) => correctCount(items) > 0),
  }),
  z.object({ ...base, type: z.literal('boolean'), correct: z.boolean() }),
  z.object({ ...base, type: z.literal('open') }),
]);

const whole = (max: number, min = 0) => z.number().int().min(min).max(max);

/** The quiz editor's save: all settings and questions at once. */
export const SAVE_QUIZ_SCHEMA = z
  .object({
    /** The revision the editor loaded; 0 for a quiz without questions yet. */
    revision: whole(Number.MAX_SAFE_INTEGER),
    settings: z.object({
      pass: whole(PASS_MAX),
      minutes: whole(MINUTES_MAX),
      attempts: whole(ATTEMPTS_MAX),
      draw: whole(QUESTIONS_MAX, 1).nullable(),
      shuffle: z.boolean(),
      notify: z.boolean(),
    }),
    questions: z.array(QUESTION_SCHEMA).min(1).max(QUESTIONS_MAX).refine(unique),
  })
  .refine(({ settings, questions }) => (settings.draw ?? 0) <= questions.length, {
    path: ['settings', 'draw'],
    message: 'More questions drawn than there are',
  });
export type SaveQuizInput = z.input<typeof SAVE_QUIZ_SCHEMA>;

/** What a student gives: known questions and choices are picked out by the module. */
export const ANSWERS_SCHEMA = z.record(
  z.string().max(64),
  z.union([
    z.array(z.string().max(64)).max(ANSWERS_MAX),
    z
      .string()
      .max(OPEN_ANSWER_MAX_LENGTH)
      .refine((value) => !value.includes('\u0000')),
  ]),
);

export const GRADES_SCHEMA = z.record(
  z.uuid(),
  z.object({ mark: z.enum(MARKS), comment: text(COMMENT_MAX_LENGTH) }),
);
export type GradesInput = z.input<typeof GRADES_SCHEMA>;

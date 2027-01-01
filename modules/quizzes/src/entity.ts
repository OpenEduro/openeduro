import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { Answers, Grades, Question } from './rules';

/**
 * The questions and settings of a quiz (ADR 0055). The course and the lesson that stands for it in the program
 * (courses module) are referenced by id only.
 */
export const Quiz = defineEntity({
  name: 'Quiz',
  tableName: 'quiz',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'lessonId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    lessonId: p.uuid(),
    /** The percent of points that passes. */
    pass: p.integer(),
    /** 0 is no limit, for the time and the attempts. */
    minutes: p.integer(),
    attempts: p.integer(),
    /** How many questions an attempt draws; null takes them all. */
    draw: p.integer().nullable(),
    shuffle: p.boolean(),
    /** An email to the team about answers that wait for a grade (ADR 0056). */
    notify: p.boolean().default(true),
    questions: p.json<Question[]>(),
    /** Counts the saves, so a save from a stale editor is refused. */
    revision: p.integer().default(1),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * One attempt of a student. It keeps its own questions, right answers included, and the percent that passed then: a
 * later change of the quiz never changes a result.
 */
export const QuizAttempt = defineEntity({
  name: 'QuizAttempt',
  tableName: 'quiz_attempt',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'lessonId', 'userId', 'number'] }],
  indexes: [{ properties: ['tenantId', 'courseId', 'status'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    lessonId: p.uuid(),
    userId: p.uuid().index(),
    /** 1 for the student's first attempt at this quiz. */
    number: p.integer(),
    /** `open` until sent, then the outcome: `waiting` for a grade, `passed` or `failed`. */
    status: p.string().length(16),
    pass: p.integer(),
    questions: p.json<Question[]>(),
    answers: p.json<Answers>(),
    /** The grades of open answers, by question. */
    grades: p.json<Grades>(),
    /** Of all points, by the answers graded so far; null until sent. */
    percent: p.integer().nullable(),
    startedAt: p.datetime(),
    /** When the time is over; null without a limit. */
    endsAt: p.datetime().nullable(),
    sentAt: p.datetime().nullable(),
    gradedAt: p.datetime().nullable(),
  },
});

/** Attempts the creator gave a student beyond the quiz's own limit. */
export const QuizAllowance = defineEntity({
  name: 'QuizAllowance',
  tableName: 'quiz_allowance',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'lessonId', 'userId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    lessonId: p.uuid(),
    userId: p.uuid().index(),
    attempts: p.integer(),
  },
});

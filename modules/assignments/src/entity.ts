import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { Form, Format } from './rules';

/**
 * What an assignment asks for (ADR 0056). The course and the lesson that stands for it in the program (courses module)
 * are referenced by id only.
 */
export const Assignment = defineEntity({
  name: 'Assignment',
  tableName: 'assignment',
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
    instructions: p.text(),
    forms: p.json<Form[]>(),
    formats: p.json<Format[]>(),
    megabytes: p.integer(),
    points: p.integer(),
    pass: p.integer(),
    /** Null without a due date. */
    dueDays: p.integer().nullable(),
    attempts: p.integer(),
    notify: p.boolean(),
    /** Counts the saves, so a save from a stale editor is refused. */
    revision: p.integer().default(1),
    /** Nobody is late for an assignment that was not there yet. */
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

/**
 * One piece of a student's work. It is a `draft` while only its file is there, then keeps what it was sent under: a
 * later change of the assignment changes no grade. Files live in the files module.
 */
export const Submission = defineEntity({
  name: 'Submission',
  tableName: 'assignment_submission',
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
    /** 1 for the student's first work for this assignment. */
    number: p.integer(),
    /** `draft` until sent, `waiting` for a grade, then `passed` or `returned` for changes. */
    status: p.string().length(16),
    fileId: p.uuid().nullable(),
    fileKind: p.string().length(8).nullable(),
    text: p.text(),
    /** To the creator, beside the work. */
    message: p.text(),
    /** The most points, and how many of them pass, when it was sent. */
    points: p.integer(),
    pass: p.integer(),
    /** `YYYY-MM-DD` in the platform's time zone. */
    dueOn: p.string().length(10).nullable(),
    late: p.boolean(),
    score: p.integer().nullable(),
    comment: p.text(),
    /** Files started to be sent since `uploadsSince`, for the hourly limit. */
    uploads: p.integer(),
    uploadsSince: p.datetime().nullable(),
    startedAt: p.datetime(),
    sentAt: p.datetime().nullable(),
    gradedAt: p.datetime().nullable(),
  },
});

/** Attempts the creator gave a student beyond the assignment's own limit. */
export const AssignmentAllowance = defineEntity({
  name: 'AssignmentAllowance',
  tableName: 'assignment_allowance',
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

/** New work the team is to be told about, a quiz's included; it says for which lesson, never whose. */
export const WorkAlert = defineEntity({
  name: 'WorkAlert',
  tableName: 'assignment_work_alert',
  ...tenantScoped,
  indexes: [{ properties: ['tenantId', 'sentAt'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    lessonId: p.uuid(),
    createdAt: p.datetime(),
    /** Kept until the next email, which may go an hour later at the earliest. */
    sentAt: p.datetime().nullable(),
  },
});

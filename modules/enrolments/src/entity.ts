import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/**
 * A student's access to a course. The course (courses module) and the student (a Better Auth user) are referenced
 * by id only: a module never reads another module's tables, and no name or email is stored here.
 */
export const Enrolment = defineEntity({
  name: 'Enrolment',
  tableName: 'enrolment',
  ...tenantScoped,
  uniques: [{ properties: ['courseId', 'userId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    userId: p.uuid().index(),
    /** The end of access; null is access without an end. */
    accessUntil: p.datetime().nullable(),
    /** `manual` (added by the creator) or `purchase` (Phase 3). */
    source: p.string().length(16),
    enrolledAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
    /** Recorded by the student area (2.3b). */
    startedAt: p.datetime().nullable(),
    completedAt: p.datetime().nullable(),
    lastActivityAt: p.datetime().nullable(),
  },
});

/**
 * A student who used the student area in a calendar month (UTC `YYYY-MM`), once per month and platform: the
 * monthly active students a hosted edition counts through `activeStudents` (ADR 0018). A Better Auth user may be a
 * student of several platforms, so the platform is part of the key.
 */
export const StudentActivity = defineEntity({
  name: 'StudentActivity',
  tableName: 'student_activity',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'userId', 'month'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    userId: p.uuid(),
    month: p.string().length(7),
    /** The latest visit of the month; null on rows recorded before visits had a date (ADR 0038). */
    lastSeenAt: p.datetime().nullable(),
  },
});

/**
 * A student's progress in one lesson of an enrolment's course: the seconds of its video watched (from the player's
 * heartbeats, capped at the video's length), where to resume, and when it was completed. The lesson (courses module)
 * is referenced by id only.
 */
export const LessonProgress = defineEntity({
  name: 'LessonProgress',
  tableName: 'lesson_progress',
  ...tenantScoped,
  uniques: [{ properties: ['enrolment', 'lessonId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    enrolment: () => p.manyToOne(Enrolment).deleteRule('cascade'),
    lessonId: p.uuid(),
    watchedSeconds: p.integer().default(0),
    positionSeconds: p.integer().default(0),
    completedAt: p.datetime().nullable(),
    /** The student's last step in the lesson: where "Kontynuuj" resumes. */
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});

import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/**
 * A comment under a lesson (mockup Lesson "Komentarze"). The course and lesson (courses module) and the author (a
 * Better Auth user) are referenced by id only: a module never reads another module's tables, and no name is stored.
 */
export const LessonComment = defineEntity({
  name: 'LessonComment',
  tableName: 'lesson_comment',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    lessonId: p.uuid().index(),
    userId: p.uuid(),
    body: p.text(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});

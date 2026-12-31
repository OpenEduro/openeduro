import { defineModule } from '@openeduro/platform';
import { Enrolment, LessonProgress, StudentActivity } from './entity';
import { lessonCompleted, studentEnrolled } from './events';
import { Migration20261204110148EnrolmentsInit } from './migrations/Migration20261204110148EnrolmentsInit';
import { Migration20261204141826LessonProgress } from './migrations/Migration20261204141826LessonProgress';
import { Migration20261225152733ActivityLastSeen } from './migrations/Migration20261225152733ActivityLastSeen';

/**
 * Students' access to courses, their progress in lessons and their monthly activity (PLAN 2.3). Students are Better
 * Auth users, referenced by id only; the app sends the welcome email when a student is enrolled. Parents first: a
 * platform's deletion removes children first.
 */
export const enrolmentsModule = defineModule({
  id: 'enrolments',
  version: '1.0.0',
  dependsOn: ['courses'],
  entities: [Enrolment, StudentActivity, LessonProgress],
  migrations: [
    { name: 'Migration20261204110148EnrolmentsInit', class: Migration20261204110148EnrolmentsInit },
    { name: 'Migration20261204141826LessonProgress', class: Migration20261204141826LessonProgress },
    {
      name: 'Migration20261225152733ActivityLastSeen',
      class: Migration20261225152733ActivityLastSeen,
    },
  ],
  emits: [studentEnrolled, lessonCompleted],
});

import { defineModule } from '@openeduro/platform';
import { Enrolment, StudentActivity } from './entity';
import { studentEnrolled } from './events';
import { Migration20261204110148EnrolmentsInit } from './migrations/Migration20261204110148EnrolmentsInit';

/**
 * Students' access to courses and their monthly activity (PLAN 2.3). Students are Better Auth users, referenced by
 * id only; the app sends the welcome email when a student is enrolled.
 */
export const enrolmentsModule = defineModule({
  id: 'enrolments',
  version: '1.0.0',
  dependsOn: ['courses'],
  entities: [Enrolment, StudentActivity],
  migrations: [
    { name: 'Migration20261204110148EnrolmentsInit', class: Migration20261204110148EnrolmentsInit },
  ],
  emits: [studentEnrolled],
});

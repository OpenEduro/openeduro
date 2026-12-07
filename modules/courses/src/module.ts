import { defineModule } from '@openeduro/platform';
import { searchCourses } from './courses';
import { Course, CourseLesson, CourseLessonFile, CourseModule } from './entity';
import { Migration20261203221502CourseInit } from './migrations/Migration20261203221502CourseInit';
import { Migration20261204092325LessonMedia } from './migrations/Migration20261204092325LessonMedia';
import { Migration20261204105533CourseAccess } from './migrations/Migration20261204105533CourseAccess';
import { Migration20261204150925CoursePrice } from './migrations/Migration20261204150925CoursePrice';

/** Courses and their program (PLAN 2.1, ADR 0023). Parents first: a platform's deletion removes children first. */
export const coursesModule = defineModule({
  id: 'courses',
  version: '1.0.0',
  dependsOn: ['files', 'video'],
  entities: [Course, CourseModule, CourseLesson, CourseLessonFile],
  migrations: [
    { name: 'Migration20261203221502CourseInit', class: Migration20261203221502CourseInit },
    { name: 'Migration20261204092325LessonMedia', class: Migration20261204092325LessonMedia },
    { name: 'Migration20261204105533CourseAccess', class: Migration20261204105533CourseAccess },
    { name: 'Migration20261204150925CoursePrice', class: Migration20261204150925CoursePrice },
  ],
  search: searchCourses,
});

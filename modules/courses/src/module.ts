import { defineModule } from '@openeduro/platform';
import { searchCourses } from './courses';
import { Course, CourseLesson, CourseModule } from './entity';
import { Migration20261203221502CourseInit } from './migrations/Migration20261203221502CourseInit';

/** Courses and their program (PLAN 2.1, ADR 0023). Parents first: a platform's deletion removes children first. */
export const coursesModule = defineModule({
  id: 'courses',
  version: '1.0.0',
  entities: [Course, CourseModule, CourseLesson],
  migrations: [
    { name: 'Migration20261203221502CourseInit', class: Migration20261203221502CourseInit },
  ],
  search: searchCourses,
});

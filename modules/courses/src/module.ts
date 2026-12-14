import { defineModule } from '@openeduro/platform';
import { searchCourses } from './courses';
import { Course, CourseLesson, CourseLessonFile, CourseLessonImage, CourseModule } from './entity';
import { Migration20261203221502CourseInit } from './migrations/Migration20261203221502CourseInit';
import { Migration20261204092325LessonMedia } from './migrations/Migration20261204092325LessonMedia';
import { Migration20261204105533CourseAccess } from './migrations/Migration20261204105533CourseAccess';
import { Migration20261204150925CoursePrice } from './migrations/Migration20261204150925CoursePrice';
import { Migration20261207080949LessonContent } from './migrations/Migration20261207080949LessonContent';
import { Migration20261214221013CourseWorkspace } from './migrations/Migration20261214221013CourseWorkspace';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };

/** Courses and their program (PLAN 2.1, ADR 0023). Parents first: a platform's deletion removes children first. */
export const coursesModule = defineModule({
  id: 'courses',
  version: '1.0.0',
  dependsOn: ['files', 'video'],
  entities: [Course, CourseModule, CourseLesson, CourseLessonFile, CourseLessonImage],
  migrations: [
    { name: 'Migration20261203221502CourseInit', class: Migration20261203221502CourseInit },
    { name: 'Migration20261204092325LessonMedia', class: Migration20261204092325LessonMedia },
    { name: 'Migration20261204105533CourseAccess', class: Migration20261204105533CourseAccess },
    { name: 'Migration20261204150925CoursePrice', class: Migration20261204150925CoursePrice },
    { name: 'Migration20261207080949LessonContent', class: Migration20261207080949LessonContent },
    {
      name: 'Migration20261214221013CourseWorkspace',
      class: Migration20261214221013CourseWorkspace,
    },
  ],
  search: searchCourses,
  // The refusals of lesson content and publishing (PLAN 2.3c); the course screens' other texts live in `web`.
  messages: { pl, en },
});

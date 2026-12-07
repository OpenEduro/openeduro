export { Course, CourseLesson, CourseLessonFile, CourseModule } from './entity';
export { CourseError, type CourseErrorCode } from './errors';
export {
  createCourse,
  exportCourses,
  getCourse,
  hasCourses,
  listCourses,
  publishCourse,
  searchCourses,
  unpublishCourse,
  updateCourseSettings,
  type CourseDetail,
  type ExportedCourse,
  type CourseSummary,
  type LessonSummary,
  type ModuleDetail,
} from './courses';
export {
  addLesson,
  addModule,
  deleteLesson,
  deleteModule,
  getLesson,
  moveLesson,
  moveModule,
  updateLesson,
  updateModule,
  type LessonDetail,
} from './outline';
export {
  addLessonFile,
  lockMedia,
  removeLessonFile,
  setLessonAudio,
  setLessonVideo,
  type LessonMedia,
} from './media';
export { checkLessonDocument } from './lesson-document';
export { coursesModule } from './module';
export {
  COURSE_SETTINGS_SCHEMA,
  DELETE_MODULE_SCHEMA,
  LESSON_SCHEMA,
  MODULE_SCHEMA,
  NEW_COURSE_SCHEMA,
  NEW_LESSON_SCHEMA,
  type CourseSettingsInput,
  type DeleteModuleInput,
  type LessonInput,
  type LessonPlace,
  type ModuleInput,
  type NewCourseInput,
  type NewLessonInput,
} from './schemas';
export * from './rules';

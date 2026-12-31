export { Course, CourseLesson, CourseLessonFile, CourseLessonImage, CourseModule } from './entity';
export {
  CourseError,
  type CourseErrorCode,
  type CourseErrorDetails,
  type NamedLesson,
} from './errors';
export {
  coursePrice,
  createCourse,
  exportCourses,
  freeCourseSlug,
  getCourse,
  getCourseBySlug,
  hasCourses,
  listCourses,
  publishCourse,
  searchCourses,
  setCoursePrice,
  unpublishCourse,
  updateCourseSettings,
  type CourseDetail,
  type CoursePrice,
  type CourseSale,
  type ExportedCourse,
  type ExportedLesson,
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
  lessonTitles,
  moveLesson,
  moveModule,
  updateLesson,
  updateModule,
  type LessonDetail,
  type LessonTitle,
} from './outline';
export {
  addLessonFile,
  lockMedia,
  removeLessonFile,
  setLessonAudio,
  setLessonVideo,
  type LessonMedia,
} from './media';
export {
  attachLessonImage,
  getLessonContent,
  isLessonImage,
  saveLessonContent,
  type LessonContent,
} from './lesson-content';
export { checkLessonDocument } from './lesson-document';
export { coursesModule } from './module';
export {
  COURSE_PRICE_SCHEMA,
  COURSE_SETTINGS_SCHEMA,
  DELETE_MODULE_SCHEMA,
  FIRST_COURSE_SCHEMA,
  LESSON_SCHEMA,
  MODULE_SCHEMA,
  NEW_COURSE_SCHEMA,
  NEW_LESSON_SCHEMA,
  SAVE_LESSON_CONTENT_SCHEMA,
  type CoursePriceInput,
  type CourseSettingsInput,
  type DeleteModuleInput,
  type FirstCourseInput,
  type LessonInput,
  type LessonPlace,
  type ModuleInput,
  type NewCourseInput,
  type NewLessonInput,
  type SaveLessonContentInput,
} from './schemas';
export * from './rules';
export {
  archiveCourse,
  deleteCourse,
  restoreCourse,
  setCourseCover,
  setCourseLongDescription,
} from './workspace';

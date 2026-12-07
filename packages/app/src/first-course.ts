import {
  COURSE_LANGUAGES,
  FIRST_COURSE_SCHEMA,
  createCourse,
  freeCourseSlug,
  type CourseLanguage,
  type FirstCourseInput,
} from '@openeduro/courses';
import { getProfile } from '@openeduro/organization';
import type { TenantContext, UsageGate } from '@openeduro/platform';

/** The platform's language as a course's; the first one the courses module knows until the platform chose one. */
function courseLanguageOf(locale: string | null): CourseLanguage {
  return COURSE_LANGUAGES.find((language) => language === locale) ?? COURSE_LANGUAGES[0];
}

/**
 * The onboarding's "Pierwszy kurs" step (ADR 0014, 0031): creates a draft course from the "Kurs wideo" template or
 * empty, named by the creator. Its address comes from the name (numbered when the platform has it), its language
 * from the platform's settings (organization module). The usage gate is asked as for any new course (ADR 0018).
 * Answers with the course's id, for "Otwórz kurs".
 */
export async function createFirstCourse(
  context: TenantContext,
  usage: UsageGate,
  input: FirstCourseInput,
): Promise<string> {
  const { start, title } = FIRST_COURSE_SCHEMA.parse(input);
  const { locale } = await getProfile(context);
  return createCourse(context, usage, {
    start,
    title,
    slug: await freeCourseSlug(context, title),
    language: courseLanguageOf(locale),
  });
}

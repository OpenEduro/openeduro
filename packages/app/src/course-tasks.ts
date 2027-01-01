import { EmptyAssignmentsError, copyAssignments, emptyAssignments } from '@openeduro/assignments';
import { createCourse, publishCourse, type NewCourseInput } from '@openeduro/courses';
import type { TenantContext, UsageGate } from '@openeduro/platform';
import { EmptyQuizzesError, copyQuizzes, emptyQuizzes } from '@openeduro/quizzes';

// Courses with their quizzes and assignments (ADR 0055, 0056): the courses module does not know what those ask.

/** A new course; a copy takes the source's quizzes and assignments too, without anybody's results. */
export async function createCourseWithTasks(
  context: TenantContext,
  usage: UsageGate,
  input: NewCourseInput,
): Promise<string> {
  const courseId = await createCourse(context, usage, input);
  if (input.start === 'copy') {
    const courses = { sourceId: input.sourceId, copyId: courseId };
    await copyQuizzes(context, courses);
    await copyAssignments(context, courses);
  }
  return courseId;
}

/**
 * Publishes the course, unless one of its quizzes has no questions (`EmptyQuizzesError`) or one of its assignments no
 * instructions (`EmptyAssignmentsError`).
 */
export async function publishCourseWithTasks(
  context: TenantContext,
  courseId: string,
): Promise<void> {
  const quizzes = await emptyQuizzes(context, courseId);
  if (quizzes.length > 0) throw new EmptyQuizzesError(quizzes);
  const assignments = await emptyAssignments(context, courseId);
  if (assignments.length > 0) throw new EmptyAssignmentsError(assignments);
  await publishCourse(context, courseId);
}

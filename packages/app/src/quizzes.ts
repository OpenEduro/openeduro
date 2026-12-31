import {
  createCourse,
  getCourse,
  getLesson,
  publishCourse,
  type NewCourseInput,
} from '@openeduro/courses';
import { quizGradedEmail } from '@openeduro/email';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
  type UsageGate,
} from '@openeduro/platform';
import {
  EmptyQuizzesError,
  attemptGraded,
  copyQuizzes,
  emptyQuizzes,
  getAttempt,
  studentQuiz,
} from '@openeduro/quizzes';
import type { ConfirmationAuth } from './order-confirmation';
import { studentBrand } from './student-brand';

// Quizzes with the rest of the app (ADR 0055): the courses module does not know what its quizzes ask.

/** A new course; a copy takes the source's quizzes too, without anybody's results. */
export async function createCourseWithQuizzes(
  context: TenantContext,
  usage: UsageGate,
  input: NewCourseInput,
): Promise<string> {
  const courseId = await createCourse(context, usage, input);
  if (input.start === 'copy') {
    await copyQuizzes(context, { sourceId: input.sourceId, copyId: courseId });
  }
  return courseId;
}

/** Publishes the course, unless one of its quizzes has no questions (`EmptyQuizzesError`). */
export async function publishCourseWithQuizzes(
  context: TenantContext,
  courseId: string,
): Promise<void> {
  const empty = await emptyQuizzes(context, courseId);
  if (empty.length > 0) throw new EmptyQuizzesError(empty);
  await publishCourse(context, courseId);
}

/**
 * Emails the student after a grade (mockup EmailGraded, D7): the result, the comments and the way back to the quiz.
 * A failed send throws only its code and is retried.
 */
export function quizNoticeModule({
  auth,
  events,
}: {
  auth: () => ConfirmationAuth;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'quiz-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'courses', 'quizzes'],
    listens: [
      on(attemptGraded, 'job', async ({ attemptId }, context) => {
        const attempt = await getAttempt(context, attemptId);
        const lesson = attempt && (await getLesson(context, attempt.lessonId));
        const course = attempt && (await getCourse(context, attempt.courseId));
        // Deleted since, or graded again meanwhile without every answer.
        if (!attempt || !lesson || !course || attempt.status === 'waiting') return;
        const { userId, lessonId } = attempt;
        const quiz = await studentQuiz(context, await events(), { userId, lessonId });
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId,
          brand: await studentBrand(context),
          build: ({ origin, ...recipient }) =>
            quizGradedEmail({
              ...recipient,
              quiz: lesson.title,
              passed: attempt.status === 'passed',
              percent: attempt.percent,
              pass: attempt.pass,
              again: quiz.refusal === null,
              comments: attempt.questions.flatMap(({ text, grade }) =>
                grade?.comment ? [{ question: text, comment: grade.comment }] : [],
              ),
              url: `${origin}/learn/courses/${course.slug}/lessons/${lesson.id}`,
            }),
        });
      }),
    ],
  });
}

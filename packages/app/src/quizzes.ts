import { getCourse, getLesson } from '@openeduro/courses';
import { quizGradedEmail } from '@openeduro/email';
import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import { attemptGraded, getAttempt, studentQuiz } from '@openeduro/quizzes';
import type { ConfirmationAuth } from './order-confirmation';
import { studentBrand } from './student-brand';

// What quizzes tell people (ADR 0055), composed over the modules.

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

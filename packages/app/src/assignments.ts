import {
  addWorkAlert,
  getAssignment,
  getSubmission,
  sendWorkAlerts,
  studentAssignment,
  submissionGraded,
  submissionSent,
  workAlertsDue,
} from '@openeduro/assignments';
import type { Auth } from '@openeduro/auth';
import { getCourse, getLesson } from '@openeduro/courses';
import { assignmentGradedEmail, newWorkEmail } from '@openeduro/email';
import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import { attemptWaiting, getAttempt, getQuiz } from '@openeduro/quizzes';
import { platformTimeZone } from './invoices';
import { studentBrand } from './student-brand';

/** One email can tell about this many assignments and quizzes by name; the rest is only counted. */
const LESSONS_TOLD_MAX = 20;

/**
 * Emails about work (ADR 0056): the student hears about a grade (mockup EmailGraded), and the team about new work of
 * assignments and quizzes that asked for it, at most once an hour. A failed send throws only its code and is retried.
 */
export function workNoticeModule({
  auth,
  events,
}: {
  auth: () => Pick<Auth, 'sendToStudent' | 'sendToTeam'>;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'work-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'courses', 'quizzes', 'assignments'],
    listens: [
      on(submissionSent, 'job', async ({ submissionId }, context) => {
        const work = await getSubmission(context, submissionId);
        const assignment = work && (await getAssignment(context, work.lessonId));
        if (assignment?.settings.notify) await addWorkAlert(context, await events(), assignment);
      }),
      on(attemptWaiting, 'job', async ({ attemptId }, context) => {
        const attempt = await getAttempt(context, attemptId);
        const quiz = attempt && (await getQuiz(context, attempt.lessonId));
        if (quiz?.settings.notify) await addWorkAlert(context, await events(), quiz);
      }),
      on(workAlertsDue, 'job', async (_payload, context) =>
        sendWorkAlerts(context, await events(), async (work) => {
          const told: { title: string; course: string; count: number; path: string }[] = [];
          for (const { courseId, lessonId, count } of work) {
            const lesson = await getLesson(context, lessonId);
            // Deleted since: nobody can grade it.
            if (!lesson) continue;
            told.push({
              title: lesson.title,
              course: lesson.courseTitle,
              count,
              path: `/admin/courses/${courseId}/grading?kind=${lesson.kind === 'quiz' ? 'quizzes' : 'assignments'}`,
            });
          }
          if (told.length === 0) return;
          await auth().sendToTeam({
            organizationId: context.tenantId,
            build: ({ origin, ...recipient }) =>
              newWorkEmail({
                ...recipient,
                total: told.reduce((sum, { count }) => sum + count, 0),
                work: told
                  .slice(0, LESSONS_TOLD_MAX)
                  .map(({ path, ...each }) => ({ ...each, url: `${origin}${path}` })),
              }),
          });
        }),
      ),
      on(submissionGraded, 'job', async ({ submissionId }, context) => {
        const work = await getSubmission(context, submissionId);
        const lesson = work && (await getLesson(context, work.lessonId));
        const course = work && (await getCourse(context, work.courseId));
        // Deleted since.
        if (!work || !lesson || !course || work.score === null) return;
        const { userId, courseId, lessonId, score, points, pass, comment } = work;
        const timeZone = await platformTimeZone(context);
        const { refusal, attemptsLeft, dueOn } = await studentAssignment(context, {
          userId,
          courseId,
          lessonId,
          timeZone,
        });
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId,
          brand: await studentBrand(context),
          build: ({ origin, ...recipient }) =>
            assignmentGradedEmail({
              ...recipient,
              assignment: lesson.title,
              passed: work.status === 'passed',
              score,
              points,
              pass,
              comment,
              attemptsLeft: refusal === null ? attemptsLeft : 0,
              dueOn,
              url: `${origin}/learn/courses/${course.slug}/lessons/${lesson.id}`,
            }),
        });
      }),
    ],
  });
}

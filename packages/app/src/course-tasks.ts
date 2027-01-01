import { EmptyAssignmentsError, copyAssignments, emptyAssignments } from '@openeduro/assignments';
import { copyCourseCertificate, saveCourseCertificate } from '@openeduro/certificates';
import { defaultCertificate } from '@openeduro/certificates/rules';
import { createCourse, publishCourse, type NewCourseInput } from '@openeduro/courses';
import type { TenantContext, UsageGate } from '@openeduro/platform';
import { EmptyQuizzesError, copyQuizzes, emptyQuizzes } from '@openeduro/quizzes';

// Courses with their quizzes, assignments and certificates (ADR 0055–0057), which the courses module does not know.

/** Who a new course's certificates are from: the platform's name and the person who signs them. */
export interface CertificateFrom {
  issuer: string;
  signer: string;
}

/**
 * A new course. A copy takes the source's quizzes, assignments and certificate settings too, without anybody's
 * results; "Kurs z certyfikatem" has its certificate switched on, from `from`.
 */
export async function createCourseWithTasks(
  context: TenantContext,
  usage: UsageGate,
  input: NewCourseInput,
  from?: CertificateFrom,
): Promise<string> {
  if (input.start === 'certificate' && !from) throw new TypeError('Whose certificates?');
  const courseId = await createCourse(context, usage, input);
  if (input.start === 'copy') {
    const courses = { sourceId: input.sourceId, copyId: courseId };
    await copyQuizzes(context, courses);
    await copyAssignments(context, courses);
    await copyCourseCertificate(context, courses);
  }
  if (input.start === 'certificate' && from) {
    const settings = defaultCertificate({ title: input.title, ...from });
    await saveCourseCertificate(context, courseId, { ...settings, enabled: true, revision: 0 });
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

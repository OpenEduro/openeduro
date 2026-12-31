import { withTenant } from '@openeduro/db';
import { questionCounts } from '@openeduro/quizzes';
import type { Metadata } from 'next';
import { getOrm } from '../../../../../../lib/db';
import { loadCourse } from './course';
import { ProgramEditor } from './program-editor';

type Params = Promise<{ courseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  return { title: course.title };
}

/** Mockup `CourseEditor`, tab "Program" (PLAN 2.1). */
export default async function CourseProgramPage({ params }: { params: Params }) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const lessonIds = course.modules.flatMap(({ lessons }) => lessons.map(({ id }) => id));
  const counts = await withTenant(await getOrm(), tenantId, (em) =>
    questionCounts({ em, tenantId }, lessonIds),
  );
  return <ProgramEditor course={course} quizQuestions={Object.fromEntries(counts)} />;
}

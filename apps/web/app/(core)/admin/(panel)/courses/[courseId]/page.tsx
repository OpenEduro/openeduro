import type { Metadata } from 'next';
import { loadCourse } from './course';
import { ProgramEditor } from './program-editor';

type Params = Promise<{ courseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  return { title: course.title };
}

/** Mockup `CourseEditor`, tab "Program" (PLAN 2.1). */
export default async function CourseProgramPage({ params }: { params: Params }) {
  const { course } = await loadCourse((await params).courseId);
  return <ProgramEditor course={course} />;
}

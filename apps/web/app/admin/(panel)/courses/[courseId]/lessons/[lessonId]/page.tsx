import { getLesson, type LessonDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../../lib/db';
import { requirePlatform } from '../../../../../../../lib/platform';
import { LessonEditor } from './lesson-editor';

type Params = Promise<{ courseId: string; lessonId: string }>;

/** The lesson of the page, read once per request; a lesson of another course (or platform) is not found. */
const loadLesson = cache(async (courseId: string, lessonId: string): Promise<LessonDetail> => {
  const { tenantId } = await requirePlatform();
  const lesson = await withTenant(await getOrm(), tenantId, (em) =>
    getLesson({ em, tenantId }, lessonId),
  );
  if (!lesson || lesson.courseId !== courseId) notFound();
  return lesson;
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { courseId, lessonId } = await params;
  return { title: (await loadLesson(courseId, lessonId)).title };
}

/**
 * Mockup `LessonEditor` (PLAN 2.1): a full-screen editor for the lesson's title, kind, release, completion and free
 * preview. Its video, files and content come with PLAN 2.2 and the page builder.
 */
export default async function LessonPage({ params }: { params: Params }) {
  const { courseId, lessonId } = await params;
  return <LessonEditor lesson={await loadLesson(courseId, lessonId)} />;
}

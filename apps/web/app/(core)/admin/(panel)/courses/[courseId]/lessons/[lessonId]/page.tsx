import { getCourse, getLesson, type LessonDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from '../../../../../../../../lib/auth';
import { getOrm } from '../../../../../../../../lib/db';
import { lessonPagePath } from '../../../../../../../../lib/learning-view';
import { requirePlatform } from '../../../../../../../../lib/platform';
import { LessonEditor } from './lesson-editor';
import { lessonMediaView } from '../../../../../../../../lib/lesson-media';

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
 * Mockup `LessonEditor` (PLAN 2.1, 2.2, 2.3b): a full-screen editor for the lesson's title, kind, video or audio, files
 * to download, release, completion and free preview, with "Podgląd" in the student area. Its content comes with the
 * page builder.
 */
export default async function LessonPage({ params }: { params: Params }) {
  const { courseId, lessonId } = await params;
  const lesson = await loadLesson(courseId, lessonId);
  const { tenantId } = await requirePlatform();
  const { media, slug } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      media: await lessonMediaView(context, lesson.media),
      slug: (await getCourse(context, courseId))?.slug ?? '',
    };
  });
  // "Podgląd": the lesson on the platform's own address, where its owners and admins see it as students do.
  const auth = getAuth();
  const platform = await auth.platformById(tenantId);
  const origin = platform ? auth.studentAreaOrigin(platform) : '';
  return (
    <LessonEditor
      lesson={lesson}
      media={media}
      previewUrl={`${origin}${lessonPagePath(slug, lesson.id)}`}
    />
  );
}

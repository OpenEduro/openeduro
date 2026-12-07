import {
  getLesson,
  getLessonContent,
  type LessonContent,
  type LessonDetail,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../../../lib/db';
import { requirePlatform } from '../../../../../../../../lib/platform';
import { editorSafeData, type BuilderData } from '../../../../../../../../page-builder/blocks';
import '../../../../../../../../page-builder/builder.css';
import { LessonContentEditor } from './lesson-content-editor';

type Params = Promise<{ courseId: string; lessonId: string }>;

/** An empty lesson: the editor starts from no blocks. */
const EMPTY: BuilderData = { root: { props: {} }, content: [] } as unknown as BuilderData;

/** The lesson and its content, read once per request; a lesson of another course (or platform) is not found. */
const loadLesson = cache(
  async (
    courseId: string,
    lessonId: string,
  ): Promise<{ lesson: LessonDetail; content: LessonContent }> => {
    const { tenantId } = await requirePlatform();
    const found = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const lesson = await getLesson(context, lessonId);
      const content = lesson ? await getLessonContent(context, lesson.id) : null;
      return lesson && content ? { lesson, content } : null;
    });
    if (!found || found.lesson.courseId !== courseId) notFound();
    return found;
  },
);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { courseId, lessonId } = await params;
  return { title: (await loadLesson(courseId, lessonId)).lesson.title };
}

/**
 * The lesson's content (PLAN 2.3c, ADR 0031, mockup LessonEditor "Treść"): the page builder's lesson variant as a
 * full-screen editor, outside the panel's shell like the pages builder. The content is saved as it changes and is
 * what the lesson's students see at once.
 */
export default async function LessonContentPage({ params }: { params: Params }) {
  const { courseId, lessonId } = await params;
  const { lesson, content } = await loadLesson(courseId, lessonId);
  return (
    <LessonContentEditor
      lesson={{
        id: lesson.id,
        courseId: lesson.courseId,
        title: lesson.title,
        courseTitle: lesson.courseTitle,
        moduleTitle: lesson.moduleTitle,
      }}
      revision={content.revision}
      savedAt={content.savedAt?.toISOString() ?? null}
      data={content.document ? editorSafeData(content.document as unknown as BuilderData) : EMPTY}
    />
  );
}

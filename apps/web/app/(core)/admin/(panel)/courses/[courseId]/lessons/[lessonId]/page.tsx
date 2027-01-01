import {
  getCourse,
  getLesson,
  getLessonContent,
  hasLessonContent,
  type LessonDetail,
} from '@openeduro/courses';
import { getAssignment } from '@openeduro/assignments';
import { getQuiz } from '@openeduro/quizzes';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from '../../../../../../../../lib/auth';
import { getOrm } from '../../../../../../../../lib/db';
import { lessonPagePath } from '../../../../../../../../lib/learning-view';
import { requirePlatform } from '../../../../../../../../lib/platform';
import { AssignmentEditor } from './assignment-editor';
import { LessonEditor } from './lesson-editor';
import { QuizEditor } from './quiz-editor';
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
 * Mockup `LessonEditor` (PLAN 2.1, 2.2, 2.3b, 2.3c): a full-screen editor for the lesson's title, kind, video or audio,
 * its content's state with the way to its own full-screen editor (ADR 0031), files to download, release, completion
 * and free preview, with "Podgląd" in the student area. A quiz (mockup QuizEditor, ADR 0055) and an assignment
 * (mockup AssignmentEditor, ADR 0056) have their own editors.
 */
export default async function LessonPage({ params }: { params: Params }) {
  const { courseId, lessonId } = await params;
  const lesson = await loadLesson(courseId, lessonId);
  const { tenantId } = await requirePlatform();
  if (lesson.kind === 'quiz') {
    const quiz = await withTenant(await getOrm(), tenantId, (em) =>
      getQuiz({ em, tenantId }, lesson.id),
    );
    return <QuizEditor lesson={lesson} quiz={quiz} />;
  }
  if (lesson.kind === 'assignment') {
    const assignment = await withTenant(await getOrm(), tenantId, (em) =>
      getAssignment({ em, tenantId }, lesson.id),
    );
    return <AssignmentEditor lesson={lesson} assignment={assignment} />;
  }
  const { media, slug, content } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const saved = await getLessonContent(context, lesson.id);
    return {
      media: await lessonMediaView(context, lesson.media),
      slug: (await getCourse(context, courseId))?.slug ?? '',
      content: {
        filled: hasLessonContent(saved?.document ?? null),
        savedAt: saved?.savedAt?.toISOString() ?? null,
      },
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
      content={content}
      previewUrl={`${origin}${lessonPagePath(slug, lesson.id)}`}
    />
  );
}

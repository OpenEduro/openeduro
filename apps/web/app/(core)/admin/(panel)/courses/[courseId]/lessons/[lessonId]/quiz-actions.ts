'use server';

import { getLesson, updateLesson } from '@openeduro/courses';
import { LESSON_RELEASES } from '@openeduro/courses/rules';
import { withTenant } from '@openeduro/db';
import { SAVE_QUIZ_SCHEMA, QuizError, saveQuiz } from '@openeduro/quizzes';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  lessonErrors,
  lessonPayload,
  lessonValues,
} from '../../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../../lib/platform';
import { quizRefusal } from '../../../../../../../../lib/quiz-forms';

// "Zapisz quiz" (mockup QuizEditor, ADR 0055): the lesson's title and release and the whole quiz, in one transaction.

const LESSON = z.object({
  title: z.string(),
  release: z.enum(LESSON_RELEASES),
  days: z.string(),
  date: z.string(),
});

export type SaveQuizResult =
  { ok: true; revision: number } | { ok: false; notice: 'conflict' | 'not-found' | 'unexpected' };

export async function saveQuizAction(
  lessonId: unknown,
  lesson: unknown,
  quiz: unknown,
): Promise<SaveQuizResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(lessonId);
  const fields = LESSON.safeParse(lesson);
  const input = SAVE_QUIZ_SCHEMA.safeParse(quiz);
  if (!tenantId || !id.success || !fields.success || !input.success) {
    return { ok: false, notice: 'unexpected' };
  }
  try {
    const revision = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const saved = await getLesson(context, id.data);
      if (saved?.kind !== 'quiz') throw new QuizError('not-found');
      const values = { ...lessonValues(saved), ...fields.data };
      if (Object.keys(lessonErrors(values)).length > 0) throw new RangeError('Invalid lesson');
      const next = await saveQuiz(context, saved.id, input.data);
      await updateLesson(context, saved.id, lessonPayload(values));
      return next;
    });
    revalidatePath('/admin/courses', 'layout');
    return { ok: true, revision };
  } catch (error) {
    const { refusal } = quizRefusal(error);
    if (refusal === 'conflict' || refusal === 'not-found') return { ok: false, notice: refusal };
    console.error('Saving a quiz failed:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, notice: 'unexpected' };
  }
}

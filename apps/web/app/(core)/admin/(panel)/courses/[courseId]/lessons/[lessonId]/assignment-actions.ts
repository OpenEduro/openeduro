'use server';

import { AssignmentError, SAVE_ASSIGNMENT_SCHEMA, saveAssignment } from '@openeduro/assignments';
import { getLesson, updateLesson } from '@openeduro/courses';
import { LESSON_RELEASES } from '@openeduro/courses/rules';
import { withTenant } from '@openeduro/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { workRefusal } from '../../../../../../../../lib/assignment-forms';
import {
  lessonErrors,
  lessonPayload,
  lessonValues,
} from '../../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../../lib/platform';

// "Zapisz zadanie" (mockup AssignmentEditor, ADR 0056): the lesson's title and release and the whole assignment, in
// one transaction.

const LESSON = z.object({
  title: z.string(),
  release: z.enum(LESSON_RELEASES),
  days: z.string(),
  date: z.string(),
});

export type SaveAssignmentResult =
  { ok: true; revision: number } | { ok: false; notice: 'conflict' | 'not-found' | 'unexpected' };

export async function saveAssignmentAction(
  lessonId: unknown,
  lesson: unknown,
  assignment: unknown,
): Promise<SaveAssignmentResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(lessonId);
  const fields = LESSON.safeParse(lesson);
  const input = SAVE_ASSIGNMENT_SCHEMA.safeParse(assignment);
  if (!tenantId || !id.success || !fields.success || !input.success) {
    return { ok: false, notice: 'unexpected' };
  }
  try {
    const revision = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const saved = await getLesson(context, id.data);
      if (saved?.kind !== 'assignment') throw new AssignmentError('not-found');
      const values = { ...lessonValues(saved), ...fields.data };
      if (Object.keys(lessonErrors(values)).length > 0) throw new RangeError('Invalid lesson');
      const next = await saveAssignment(context, saved.id, input.data);
      await updateLesson(context, saved.id, lessonPayload(values));
      return next;
    });
    revalidatePath('/admin/courses', 'layout');
    return { ok: true, revision };
  } catch (error) {
    const refusal = workRefusal(error);
    if (refusal === 'conflict' || refusal === 'not-found') return { ok: false, notice: refusal };
    console.error('Saving an assignment failed:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, notice: 'unexpected' };
  }
}

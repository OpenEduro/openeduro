'use server';

import { setCourseLongDescription } from '@openeduro/courses';
import { COURSE_LONG_DESCRIPTION_MAX_LENGTH } from '@openeduro/courses/rules';
import { withTenant } from '@openeduro/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrm } from '../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../lib/platform';

const INPUT = z.object({
  courseId: z.uuid(),
  html: z.string().max(COURSE_LONG_DESCRIPTION_MAX_LENGTH),
});

export type PresentationResult = { ok: true } | { ok: false; notice: 'tooLong' | 'unexpected' };

/** "Zapisz opis" of the course's presentation (ADR 0035): the long description, cleaned by the courses module. */
export async function saveCourseLongDescriptionAction(
  courseId: unknown,
  html: unknown,
): Promise<PresentationResult> {
  const tenantId = await managedPlatform();
  const input = INPUT.safeParse({ courseId, html });
  if (!tenantId) return { ok: false, notice: 'unexpected' };
  if (!input.success) {
    const tooLong = typeof html === 'string' && html.length > COURSE_LONG_DESCRIPTION_MAX_LENGTH;
    return { ok: false, notice: tooLong ? 'tooLong' : 'unexpected' };
  }
  try {
    await withTenant(await getOrm(), tenantId, (em) =>
      setCourseLongDescription({ em, tenantId }, input.data.courseId, input.data.html),
    );
    revalidatePath('/admin/courses', 'layout');
    return { ok: true };
  } catch (error) {
    console.error(
      'Saving a course description failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { ok: false, notice: 'unexpected' };
  }
}

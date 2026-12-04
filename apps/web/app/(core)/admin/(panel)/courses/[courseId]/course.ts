import { getCourse, type CourseDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';

/** The course of the page with its program, read once per request; another platform's course is not found. */
export const loadCourse = cache(
  async (courseId: string): Promise<{ tenantId: string; course: CourseDetail }> => {
    const { tenantId } = await requirePlatform();
    const course = await withTenant(await getOrm(), tenantId, (em) =>
      getCourse({ em, tenantId }, courseId),
    );
    if (!course) notFound();
    return { tenantId, course };
  },
);

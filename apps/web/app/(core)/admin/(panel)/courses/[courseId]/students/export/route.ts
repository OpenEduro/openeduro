import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { courseStudents, STUDENTS_PAGE_SIZE_MAX } from '@openeduro/enrolments';
import { getTranslations } from 'next-intl/server';
import { getAuth } from '../../../../../../../../lib/auth';
import { calendarDay } from '../../../../../../../../lib/calendar';
import { CSV_BOM, csvRow } from '../../../../../../../../lib/csv';
import { getOrm } from '../../../../../../../../lib/db';
import {
  managedPlatform,
  platformProfile,
  platformTimeZone,
} from '../../../../../../../../lib/platform';

/** Platform addresses and course addresses are [a-z0-9-]; filtering keeps the file name safe whatever is stored. */
const safeName = (text: string) => text.replace(/[^a-z0-9-]/g, '');

/**
 * "Eksport CSV" (mockup CourseStudents): every student of the course with their status, progress, end of access and
 * the day they were added, for owners and admins. Streamed a page of the list at a time, so a large course never
 * sits in memory; cells that a spreadsheet would run as formulas are written as text.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ courseId: string }> },
): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const orm = await getOrm();
  const course = await withTenant(orm, tenantId, async (em) =>
    getCourse({ em, tenantId }, (await params).courseId),
  );
  if (!course) return new Response(null, { status: 404 });
  const t = await getTranslations('web.students');
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const now = new Date();
  const encoder = new TextEncoder();
  let page = 1;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const header = ['name', 'email', 'status', 'progress', 'access', 'enrolledAt'];
      controller.enqueue(encoder.encode(CSV_BOM + csvRow(header.map((key) => t(`csv.${key}`)))));
    },
    async pull(controller) {
      try {
        const { items, total } = await withTenant(orm, tenantId, (em) =>
          courseStudents({ em, tenantId }, course.id, {
            page,
            pageSize: STUDENTS_PAGE_SIZE_MAX,
            now,
          }),
        );
        const people = new Map(
          (await getAuth().studentsOf(tenantId, { userIds: items.map((item) => item.userId) })).map(
            (person) => [person.userId, person],
          ),
        );
        const lines = items.map((item) =>
          csvRow([
            people.get(item.userId)?.name ?? '',
            people.get(item.userId)?.email ?? '',
            t(`status.${item.status}`),
            String(item.progress),
            item.accessUntil ? calendarDay(item.accessUntil, timeZone) : t('csv.lifetime'),
            calendarDay(item.enrolledAt, timeZone),
          ]),
        );
        controller.enqueue(encoder.encode(lines.join('')));
        if (items.length === 0 || page * STUDENTS_PAGE_SIZE_MAX >= total) controller.close();
        page += 1;
      } catch (error) {
        console.error(
          'The student export failed:',
          error instanceof Error ? error.name : 'unknown',
        );
        controller.error(error);
      }
    },
  });

  const day = calendarDay(now, timeZone);
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="students-${safeName(course.slug)}-${day}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

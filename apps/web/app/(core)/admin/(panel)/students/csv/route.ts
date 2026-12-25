import { STUDENT_ROWS_MAX, studentList } from '@openeduro/app';
import { getTranslations } from 'next-intl/server';
import { getAuth } from '../../../../../../lib/auth';
import { CSV_BOM, csvRow } from '../../../../../../lib/csv';
import { getOrm } from '../../../../../../lib/db';
import { PEOPLE_CSV_COLUMNS, peopleCsvLines, peopleListParams } from '../../../../../../lib/people';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';

/**
 * "Eksport CSV" of mockup Students: everyone the tab and the search find, for owners and admins. Streamed a part at a
 * time, so a long list never sits in memory.
 */
export async function GET(request: Request): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const { tab, query } = peopleListParams(Object.fromEntries(new URL(request.url).searchParams));
  const services = { auth: getAuth(), orm: await getOrm() };
  const t = await getTranslations('web.people');
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const now = new Date();
  const encoder = new TextEncoder();
  let page = 1;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const header = PEOPLE_CSV_COLUMNS.map((column) => t(`csv.${column}`));
      controller.enqueue(encoder.encode(CSV_BOM + csvRow(header)));
    },
    async pull(controller) {
      try {
        const { rows, total } = await studentList(
          services,
          tenantId,
          { tab, query, page, pageSize: STUDENT_ROWS_MAX },
          now,
        );
        const status = (active: boolean) => t(active ? 'status.active' : 'status.inactive');
        controller.enqueue(encoder.encode(peopleCsvLines(rows, status, timeZone)));
        if (page * STUDENT_ROWS_MAX >= total) controller.close();
        page += 1;
      } catch (error) {
        console.error('The students CSV failed:', error instanceof Error ? error.name : 'unknown');
        controller.error(error);
      }
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="kursanci.csv"',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

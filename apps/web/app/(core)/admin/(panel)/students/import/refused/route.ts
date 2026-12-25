import { withTenant } from '@openeduro/db';
import { importRefusals } from '@openeduro/students';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../../lib/db';
import { refusedCsv } from '../../../../../../../lib/people';
import { managedPlatform } from '../../../../../../../lib/platform';

/** "Pobierz odrzucone (CSV)": the rows the last import refused, with the reason, to correct and import again. */
export async function GET(): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const rows = await withTenant(await getOrm(), tenantId, (em) => importRefusals({ em, tenantId }));
  const t = await getTranslations('web.people.importer');
  const csv = refusedCsv(
    rows.map((row) => ({ ...row, reason: t(`refusals.${row.reason}`) })),
    [t('csv.email'), t('csv.name'), t('csv.tags'), t('csv.reason'), t('csv.line')],
  );
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="odrzuceni-kursanci.csv"',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

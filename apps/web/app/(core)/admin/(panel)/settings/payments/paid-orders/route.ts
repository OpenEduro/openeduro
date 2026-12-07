import { PAID_ORDERS_RANGE_SCHEMA, paidOrdersCsv } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { PAID_ORDERS_CSV_COLUMNS, type PaidOrdersCsvColumn } from '@openeduro/invoicing/rules';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../../lib/db';
import { csvFilename } from '../../../../../../../lib/invoicing-forms';
import { managedPlatform } from '../../../../../../../lib/platform';

/**
 * "Eksport CSV" of the settings "Płatności i faktury" (PLAN 3 invoicing, ADR 0033): the paid orders of a period
 * (`?from=YYYY-MM-DD&to=YYYY-MM-DD`, at most 366 days, PAID_ORDERS_RANGE_SCHEMA) with their billing data and
 * documents, for owners and admins. The headers are the invoicing module's `csv.<column>` messages in the creator's
 * language; cells a spreadsheet would run as formulas are written as text (`paidOrdersCsv`).
 */
export async function GET(request: Request): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const query = new URL(request.url).searchParams;
  const range = PAID_ORDERS_RANGE_SCHEMA.safeParse({
    from: query.get('from') ?? '',
    to: query.get('to') ?? '',
  });
  if (!range.success) return new Response(null, { status: 400 });
  const t = await getTranslations('invoicing.csv');
  const headers = Object.fromEntries(
    PAID_ORDERS_CSV_COLUMNS.map((column) => [column, t(column)]),
  ) as Record<PaidOrdersCsvColumn, string>;
  try {
    const result = await withTenant(await getOrm(), tenantId, (em) =>
      paidOrdersCsv({ em, tenantId }, range.data, { headers }),
    );
    // More paid orders than one file takes (PAID_ORDERS_CSV_MAX_ROWS): the creator picks a shorter period.
    if (result.status !== 'ready') return new Response(null, { status: 422 });
    const filename = csvFilename('paid-orders', range.data.from, range.data.to);
    return new Response(result.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('The paid orders CSV failed:', error instanceof Error ? error.name : 'unknown');
    return new Response(null, { status: 500 });
  }
}

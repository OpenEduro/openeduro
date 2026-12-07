import { salesRecord } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getSeller } from '@openeduro/organization';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../../lib/db';
import {
  csvFilename,
  parseQuarter,
  quarterParam,
  salesRecordCsv,
} from '../../../../../../../lib/invoicing-forms';
import { managedPlatform } from '../../../../../../../lib/platform';

/**
 * The CSV of "Ewidencja sprzedaży" (PLAN 3 invoicing, ADR 0033) of a seller outside VAT registration, for owners and
 * admins: the quarter's (`?quarter=YYYY-Q`) revenue per currency and day, with the running total. Other sellers keep
 * no such record: their invoicing service does the books.
 */
export async function GET(request: Request): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const quarter = parseQuarter(new URL(request.url).searchParams.get('quarter') ?? '');
  if (!quarter) return new Response(null, { status: 400 });
  const t = await getTranslations('web.settings.invoicing.record.csv');
  try {
    const record = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const seller = await getSeller(context);
      return seller?.kind === 'private' ? salesRecord(context, quarter) : null;
    });
    if (!record) return new Response(null, { status: 404 });
    const csv = salesRecordCsv(record, {
      currency: t('currency'),
      date: t('date'),
      amount: t('amount'),
      total: t('total'),
    });
    const filename = csvFilename('sales-record', quarterParam(quarter));
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('The sales record CSV failed:', error instanceof Error ? error.name : 'unknown');
    return new Response(null, { status: 500 });
  }
}

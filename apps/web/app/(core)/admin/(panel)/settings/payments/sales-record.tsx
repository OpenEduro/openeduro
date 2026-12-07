import { Button, Select } from '@openeduro/ui';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import {
  quarterParam,
  type Quarter,
  type SalesRecordView,
} from '../../../../../../lib/invoicing-forms';
import { formatMoney } from '../../../../../../lib/price-forms';
import { SalesRecordDownload } from './csv-download';

/** The quarter picker keeps the documents list's filter and page. */
const KEPT_PARAMS = ['documents', 'documentsPage'] as const;

/**
 * "Ewidencja sprzedaży" of a seller outside VAT registration (PLAN 3 invoicing, ADR 0033): the picked quarter's
 * revenue day by day, per currency, with the running total, and its CSV (saved without leaving the page). No
 * revenue-limit warning (developer's decision). The picker is a plain GET form: the quarter lives in the address.
 */
export async function SalesRecord({
  record,
  quarters,
  params,
}: {
  record: SalesRecordView;
  /** The picker's choices, newest first. */
  quarters: readonly Quarter[];
  params: Record<string, string | string[] | undefined>;
}) {
  const t = await getTranslations('web.settings.invoicing.record');
  const format = await getFormatter();
  const locale = await getLocale();
  const picked = { year: record.year, quarter: record.quarter };
  const money = (minor: number, currency: string) => formatMoney(minor, currency, locale);
  // Calendar days of the platform, shown as they are (no time zone shift).
  const day = (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: 'long', timeZone: 'UTC' });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" action="#sales-record" className="flex flex-wrap items-end gap-2">
          {KEPT_PARAMS.map((name) => {
            const value = params[name];
            return typeof value === 'string' ? (
              <input key={name} type="hidden" name={name} value={value} />
            ) : null;
          })}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="sales-record-quarter" className="text-sm font-medium">
              {t('quarter')}
            </label>
            <Select
              id="sales-record-quarter"
              name="quarter"
              defaultValue={quarterParam(picked)}
              className="min-w-48"
            >
              {quarters.map((quarter) => (
                <option key={quarterParam(quarter)} value={quarterParam(quarter)}>
                  {t('quarterOption', { ...quarter })}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" variant="outline">
            {t('show')}
          </Button>
        </form>
        <SalesRecordDownload quarter={picked} />
      </div>
      {record.currencies.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-secondary">
          {t('empty')}
        </p>
      ) : (
        record.currencies.map(({ currency, days, total }) => (
          <div key={currency} className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="px-3 py-2 text-left font-medium">
                {t('caption', { currency, ...picked })}
              </caption>
              <thead className="bg-surface-muted text-text-secondary">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('day')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t('amount')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t('total')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {days.map((each) => (
                  <tr key={each.date}>
                    <th scope="row" className="px-3 py-2 font-normal">
                      <time dateTime={each.date}>{day(each.date)}</time>
                    </th>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {money(each.amount, currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {money(each.total, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border font-semibold">
                <tr>
                  <th scope="row" colSpan={2} className="px-3 py-2">
                    {t('sum')}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{money(total, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ))
      )}
    </div>
  );
}

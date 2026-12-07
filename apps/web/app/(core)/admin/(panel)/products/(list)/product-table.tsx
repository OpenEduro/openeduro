'use client';

import type { CatalogListSort, CatalogSortDirection } from '@openeduro/app';
import { Badge, cn, Link, type BadgeProps } from '@openeduro/ui';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../../../../../../lib/price-forms';
import { ariaSort, productTypeLabel } from '../../../../../../lib/product-list';
import { CourseStatusBadge } from '../../courses/course-badge';
import type { ProductListRow } from './product-list';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** The mockup's badges: "Aktywny" ok, "Szkic" warn, "Wycofany" neutral. */
const PRODUCT_BADGES: Record<'draft' | 'active' | 'retired', NonNullable<BadgeProps['variant']>> = {
  draft: 'warning',
  active: 'success',
  retired: 'neutral',
};

type Sort = { sort: CatalogListSort; dir: CatalogSortDirection };

/** A column's header: a button that sorts by it, with `aria-sort` on the column that is sorted. */
function SortHeader({
  column,
  sort,
  onSort,
  align = 'left',
}: {
  column: CatalogListSort;
  sort: Sort;
  onSort: (column: CatalogListSort) => void;
  align?: 'left' | 'right';
}) {
  const t = useTranslations('web.products.list.columns');
  const direction = ariaSort(sort, column);
  const Icon =
    direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={direction}
      className={cn('px-3 py-2 font-medium', align === 'right' ? 'text-right' : 'text-left')}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm py-0.5 hover:text-text-primary',
          direction && 'text-text-primary',
          focusRing,
        )}
      >
        {t(column)}
        <Icon className={cn('size-3.5', !direction && 'opacity-60')} aria-hidden="true" />
      </button>
    </th>
  );
}

/** The table of mockup ProductList, with the date each row was added; every header sorts. */
export function ProductTable({
  rows,
  sort,
  onSort,
  busy,
  timeZone,
}: {
  rows: readonly ProductListRow[];
  sort: Sort;
  onSort: (column: CatalogListSort) => void;
  busy: boolean;
  timeZone: string;
}) {
  const t = useTranslations('web.products.list');
  const format = useFormatter();
  const locale = useLocale();
  const cell = 'px-3 py-3 text-left';
  const header = (column: CatalogListSort, align?: 'right') => (
    <SortHeader column={column} sort={sort} onSort={onSort} {...(align ? { align } : {})} />
  );
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table
        aria-busy={busy || undefined}
        className={cn('w-full border-collapse text-sm', busy && 'opacity-60')}
      >
        <caption className="sr-only">{t('table')}</caption>
        <thead>
          <tr className="bg-background text-text-secondary">
            {header('name')}
            {header('type')}
            {header('price', 'right')}
            {header('sales', 'right')}
            {header('status')}
            {header('created')}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.kind}:${row.id}`} className="border-t border-border bg-surface">
              <th scope="row" className={cn(cell, 'font-medium')}>
                <Link
                  href={row.href}
                  className={cn('rounded-sm text-text-primary hover:underline', focusRing)}
                >
                  {row.title}
                </Link>
              </th>
              <td className={cn(cell, 'text-text-secondary')}>
                {t(`typeLabels.${productTypeLabel(row)}`)}
                {row.kind === 'course' ? ` · ${t('lessons', { count: row.lessonCount })}` : null}
              </td>
              <td className={cn(cell, 'text-right whitespace-nowrap tabular-nums')}>
                {row.price ? (
                  formatMoney(row.price.amount, row.price.currency, locale)
                ) : (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="sr-only">{t('noPrice')}</span>
                  </>
                )}
              </td>
              <td className={cn(cell, 'text-right tabular-nums')}>{format.number(row.sales)}</td>
              <td className={cell}>
                <span className="flex flex-wrap gap-1">
                  {row.kind === 'course' ? (
                    <CourseStatusBadge status={row.status} visibility={row.visibility} />
                  ) : (
                    <Badge variant={PRODUCT_BADGES[row.status]}>{t(`status.${row.status}`)}</Badge>
                  )}
                  {row.kind === 'product' && row.leadMagnet ? (
                    <Badge variant="info">{t('leadMagnet')}</Badge>
                  ) : null}
                </span>
              </td>
              <td className={cn(cell, 'whitespace-nowrap text-text-secondary')}>
                {format.dateTime(new Date(row.createdAt), {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  timeZone,
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

'use client';

import type { CatalogListSort, CatalogSortDirection } from '@openeduro/app';
import { Checkbox, cn, Link } from '@openeduro/ui';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { ariaSort } from '../../../../../../lib/product-list';
import type { ProductListRow } from './product-list';
import { RowMenu, type RowHandlers } from './row-menu';
import { RowBadges, RowPrice, RowThumbnail, RowType } from './row-parts';
import { rowKey, type Selection } from './selection';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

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

/**
 * The table of mockup ProductList on wide screens (ADR 0035): a checkbox, the cover, the title, every sortable column
 * and the row's "⋯" menu.
 */
export function ProductTable({
  rows,
  sort,
  onSort,
  busy,
  timeZone,
  selection,
  origin,
  mediaBase,
  handlers,
}: {
  rows: readonly ProductListRow[];
  sort: Sort;
  onSort: (column: CatalogListSort) => void;
  busy: boolean;
  timeZone: string;
  selection: Selection;
  origin: string;
  mediaBase: string;
  handlers: RowHandlers;
}) {
  const t = useTranslations('web.products.list');
  const format = useFormatter();
  const cell = 'px-3 py-3 text-left';
  const header = (column: CatalogListSort, align?: 'right') => (
    <SortHeader column={column} sort={sort} onSort={onSort} {...(align ? { align } : {})} />
  );
  const all = rows.every((row) => selection.has(row));
  const some = rows.some((row) => selection.has(row));
  return (
    <div className="rounded-xl border border-border">
      <table
        aria-busy={busy || undefined}
        className={cn('w-full border-collapse text-sm', busy && 'opacity-60')}
      >
        <caption className="sr-only">{t('table')}</caption>
        <thead>
          <tr className="bg-background text-text-secondary">
            <th scope="col" className="w-10 py-2 pl-4">
              <span className="sr-only">{t('columns.select')}</span>
              <Checkbox
                aria-label={t('select.page')}
                checked={all ? true : some ? 'indeterminate' : false}
                onCheckedChange={() => selection.togglePage(rows)}
              />
            </th>
            {header('name')}
            {header('type')}
            {header('price', 'right')}
            {header('sales', 'right')}
            {header('status')}
            {header('created')}
            <th scope="col" className="w-12 px-2 py-2">
              <span className="sr-only">{t('columns.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={cn(
                'border-t border-border bg-surface',
                selection.has(row) && 'bg-accent/40',
              )}
            >
              <td className="py-3 pl-4">
                <Checkbox
                  aria-label={t('select.row', { title: row.title })}
                  checked={selection.has(row)}
                  onCheckedChange={() => selection.toggle(row)}
                />
              </td>
              <th scope="row" className={cn(cell, 'font-medium')}>
                <span className="flex items-center gap-3">
                  <RowThumbnail row={row} mediaBase={mediaBase} />
                  <Link
                    href={row.href}
                    className={cn('rounded-sm text-text-primary hover:underline', focusRing)}
                  >
                    {row.title}
                  </Link>
                </span>
              </th>
              <td className={cn(cell, 'text-text-secondary')}>
                <RowType row={row} />
              </td>
              <td className={cn(cell, 'text-right whitespace-nowrap tabular-nums')}>
                <RowPrice row={row} />
              </td>
              <td className={cn(cell, 'text-right tabular-nums')}>{format.number(row.sales)}</td>
              <td className={cell}>
                <RowBadges row={row} />
              </td>
              <td className={cn(cell, 'whitespace-nowrap text-text-secondary')}>
                {format.dateTime(new Date(row.createdAt), {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  timeZone,
                })}
              </td>
              <td className="px-2 py-3 text-right">
                <RowMenu row={row} origin={origin} handlers={handlers} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

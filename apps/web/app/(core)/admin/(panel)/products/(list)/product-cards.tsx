'use client';

import { Checkbox, cn, Link } from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import type { ProductListRow } from './product-list';
import { RowMenu, type RowHandlers } from './row-menu';
import { RowBadges, RowPrice, RowThumbnail, RowType } from './row-parts';
import { rowKey, type Selection } from './selection';

/** The list on phones (ADR 0035): one card per row instead of a table that scrolls sideways. */
export function ProductCards({
  rows,
  busy,
  selection,
  origin,
  mediaBase,
  handlers,
}: {
  rows: readonly ProductListRow[];
  busy: boolean;
  selection: Selection;
  origin: string;
  mediaBase: string;
  handlers: RowHandlers;
}) {
  const t = useTranslations('web.products.list');
  const format = useFormatter();
  return (
    <ul
      aria-label={t('table')}
      aria-busy={busy || undefined}
      className={cn('flex flex-col gap-2', busy && 'opacity-60')}
    >
      {rows.map((row) => (
        <li
          key={rowKey(row)}
          className={cn(
            'flex items-start gap-3 rounded-xl border border-border bg-surface p-3',
            selection.has(row) && 'border-primary',
          )}
        >
          <Checkbox
            className="mt-1"
            aria-label={t('select.row', { title: row.title })}
            checked={selection.has(row)}
            onCheckedChange={() => selection.toggle(row)}
          />
          <RowThumbnail row={row} mediaBase={mediaBase} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Link href={row.href} className="font-medium text-text-primary hover:underline">
              {row.title}
            </Link>
            <span className="text-sm text-text-secondary">
              <RowType row={row} />
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-medium tabular-nums">
                <RowPrice row={row} />
              </span>
              <span className="text-text-secondary tabular-nums">
                {t('columns.sales')}: {format.number(row.sales)}
              </span>
            </span>
            <RowBadges row={row} />
          </div>
          <RowMenu row={row} origin={origin} handlers={handlers} />
        </li>
      ))}
    </ul>
  );
}

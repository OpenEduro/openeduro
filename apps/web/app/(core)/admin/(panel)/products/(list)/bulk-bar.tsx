'use client';

import type { CatalogStatusAction } from '@openeduro/app';
import { Button } from '@openeduro/ui';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ProductListRow } from './product-list';

/** What the bar offers for the selected rows: the archive restores, the list publishes, drafts, retires, archives. */
export function bulkActions(
  selected: readonly ProductListRow[],
  archived: boolean,
): CatalogStatusAction[] {
  if (archived) return ['restore'];
  const onlyProducts = selected.every((row) => row.kind === 'product');
  return ['publish', 'draft', ...(onlyProducts ? (['retire'] as const) : []), 'archive'];
}

/** The bar that appears once rows are selected (ADR 0035): the same status changes as a row's menu, for all of them. */
export function BulkBar({
  selected,
  archived,
  busy,
  onAction,
  onClear,
}: {
  selected: readonly ProductListRow[];
  archived: boolean;
  busy: boolean;
  onAction: (action: CatalogStatusAction) => void;
  onClear: () => void;
}) {
  const t = useTranslations('web.products.list');
  if (selected.length === 0) return null;
  return (
    <div
      role="region"
      aria-label={t('select.bar')}
      className="sticky bottom-4 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-elevated p-2 pl-4 shadow-lg"
    >
      <span className="mr-auto text-sm font-medium" aria-live="polite">
        {t('select.selected', { count: selected.length })}
      </span>
      {bulkActions(selected, archived).map((action) => (
        <Button
          key={action}
          variant="outline"
          size="sm"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onAction(action);
          }}
        >
          {t(`actions.${action}`)}
        </Button>
      ))}
      <Button variant="ghost" size="icon" aria-label={t('select.clear')} onClick={onClear}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

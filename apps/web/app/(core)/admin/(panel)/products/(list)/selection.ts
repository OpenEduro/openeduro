'use client';

import { useCallback, useMemo, useState } from 'react';
import type { ProductListRow } from './product-list';

/** A row's key: course and product ids live in different tables. */
export function rowKey(row: Pick<ProductListRow, 'kind' | 'id'>): string {
  return `${row.kind}:${row.id}`;
}

export interface Selection {
  has: (row: ProductListRow) => boolean;
  toggle: (row: ProductListRow) => void;
  /** Selects the page's rows, or clears them when all are selected. */
  togglePage: (rows: readonly ProductListRow[]) => void;
  clear: () => void;
  /** The selected rows among `rows`. */
  of: (rows: readonly ProductListRow[]) => ProductListRow[];
}

/** The rows selected for a bulk action; selections of rows no longer shown are ignored. */
export function useSelection(): Selection {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  const has = useCallback((row: ProductListRow) => keys.has(rowKey(row)), [keys]);
  const toggle = useCallback((row: ProductListRow) => {
    setKeys((current) => {
      const next = new Set(current);
      if (!next.delete(rowKey(row))) next.add(rowKey(row));
      return next;
    });
  }, []);
  const togglePage = useCallback((rows: readonly ProductListRow[]) => {
    setKeys((current) => {
      const all = rows.every((row) => current.has(rowKey(row)));
      const next = new Set(current);
      for (const row of rows) {
        if (all) next.delete(rowKey(row));
        else next.add(rowKey(row));
      }
      return next;
    });
  }, []);
  const clear = useCallback(() => setKeys(new Set()), []);
  const of = useCallback(
    (rows: readonly ProductListRow[]) => rows.filter((row) => keys.has(rowKey(row))),
    [keys],
  );
  return useMemo(
    () => ({ has, toggle, togglePage, clear, of }),
    [has, toggle, togglePage, clear, of],
  );
}

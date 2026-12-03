import { TABLE_LIMITS } from './page-content';
import type { Device } from './page-styles/devices';
import { resolveStyle, withStyle, type Declarations, type Styles } from './page-styles/model';
import type { Length } from './page-styles/values';

/**
 * A table edited on the page (PLAN 1.10 B2, ADR 0022): adding or removing a row or a column, and sizing one. The
 * sizes are styles per device (ADR 0020), stored by position, so they move with their rows and columns on every
 * device and state. Each change gives a new table and leaves the old one as it was.
 */
export interface EditedTable {
  rows: { cells: { text: string }[] }[];
  styles: Styles;
}

type SizesProperty = 'columnWidths' | 'rowHeights';
type Size = Length | null;

const widthOf = (table: EditedTable) =>
  table.rows.reduce((widest, row) => Math.max(widest, row.cells.length), 0);

const emptyCells = (count: number) => Array.from({ length: count }, () => ({ text: '' }));

const MAX_SIZES: Record<SizesProperty, number> = {
  columnWidths: TABLE_LIMITS.columns,
  rowHeights: TABLE_LIMITS.rows,
};

/**
 * The table with every list of sizes of `property` changed by `change`, on every device and state, and kept within
 * the table's limit (a list may already be full from an older table).
 */
function withSizes(
  styles: Styles,
  property: SizesProperty,
  change: (sizes: readonly Size[]) => Size[],
): Styles {
  return Object.fromEntries(
    Object.entries(styles).map(([device, states]) => [
      device,
      Object.fromEntries(
        Object.entries(states ?? {}).map(([state, declarations]: [string, Declarations]) => {
          const sizes = declarations[property];
          return [
            state,
            sizes
              ? { ...declarations, [property]: change(sizes).slice(0, MAX_SIZES[property]) }
              : declarations,
          ];
        }),
      ),
    ]),
  ) as Styles;
}

const inserted = <T>(list: readonly T[], at: number, item: T): T[] =>
  at > list.length ? [...list] : [...list.slice(0, at), item, ...list.slice(at)];
const removed = <T>(list: readonly T[], at: number): T[] => list.filter((_, index) => index !== at);

export function insertRow<T extends EditedTable>(table: T, at: number): T {
  if (at < 0 || at > table.rows.length || table.rows.length >= TABLE_LIMITS.rows) return table;
  return {
    ...table,
    rows: inserted(table.rows, at, { cells: emptyCells(Math.max(1, widthOf(table))) }),
    styles: withSizes(table.styles, 'rowHeights', (sizes) => inserted(sizes, at, null)),
  };
}

export function removeRow<T extends EditedTable>(table: T, at: number): T {
  if (at < 0 || at >= table.rows.length || table.rows.length <= 1) return table;
  return {
    ...table,
    rows: removed(table.rows, at),
    styles: withSizes(table.styles, 'rowHeights', (sizes) => removed(sizes, at)),
  };
}

export function insertColumn<T extends EditedTable>(table: T, at: number): T {
  const width = widthOf(table);
  if (at < 0 || at > width || width >= TABLE_LIMITS.columns) return table;
  return {
    ...table,
    rows: table.rows.map((row) => {
      const even = [...row.cells, ...emptyCells(width - row.cells.length)];
      return { ...row, cells: inserted(even, at, { text: '' }) };
    }),
    styles: withSizes(table.styles, 'columnWidths', (sizes) => inserted(sizes, at, null)),
  };
}

export function removeColumn<T extends EditedTable>(table: T, at: number): T {
  const width = widthOf(table);
  if (at < 0 || at >= width || width <= 1) return table;
  return {
    ...table,
    rows: table.rows.map((row) => ({ ...row, cells: removed(row.cells, at) })),
    styles: withSizes(table.styles, 'columnWidths', (sizes) => removed(sizes, at)),
  };
}

/**
 * The styles with one column's width or row's height set on a device (its normal look). It starts from the sizes the
 * device shows, inherited or its own, and keeps one size per column or row of the table (`count`), as a device that
 * sets the sizes sets all of them.
 */
export function withPartSize(
  styles: Styles,
  device: Device,
  property: SizesProperty,
  index: number,
  size: Size,
  count: number,
): Styles {
  const shown = resolveStyle(styles, device, 'normal', property)?.value ?? [];
  const sizes = Array.from({ length: Math.max(count, index + 1) }, (_, position) =>
    position === index ? size : (shown[position] ?? null),
  );
  return withStyle(styles, device, 'normal', property, sizes);
}

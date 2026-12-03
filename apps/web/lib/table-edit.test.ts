import { describe, expect, it } from 'vitest';
import type { Styles } from './page-styles/model';
import {
  insertColumn,
  insertRow,
  removeColumn,
  removeRow,
  withPartSize,
  type EditedTable,
} from './table-edit';

// PLAN 1.10 (B2): a table edited on the page. Adding or removing a row or a column moves the sizes set for the
// others on every device, so each size stays with its row or column.

const percent = (value: number) => ({ value, unit: '%' as const });
const px = (value: number) => ({ value, unit: 'px' as const });
const row = (...texts: string[]) => ({ cells: texts.map((text) => ({ text })) });
const table = (styles: Styles = {}): EditedTable => ({
  rows: [row('a', 'b'), row('c', 'd')],
  styles,
});

describe('rows', () => {
  it('inserts an empty row as wide as the table, and moves the row heights after it', () => {
    const edited = insertRow(
      table({
        desktop: { normal: { rowHeights: [px(40), px(60)] } },
        mobile: { normal: { rowHeights: [null, px(30)] } },
      }),
      1,
    );
    expect(edited.rows).toEqual([row('a', 'b'), row('', ''), row('c', 'd')]);
    expect(edited.styles).toEqual({
      desktop: { normal: { rowHeights: [px(40), null, px(60)] } },
      mobile: { normal: { rowHeights: [null, null, px(30)] } },
    });
  });

  it('removes a row with its height', () => {
    const edited = removeRow(table({ desktop: { normal: { rowHeights: [px(40), px(60)] } } }), 0);
    expect(edited.rows).toEqual([row('c', 'd')]);
    expect(edited.styles).toEqual({ desktop: { normal: { rowHeights: [px(60)] } } });
  });

  it('keeps one row, and no more rows than the limit', () => {
    const one: EditedTable = { rows: [row('a')], styles: {} };
    expect(removeRow(one, 0)).toBe(one);
    const full: EditedTable = { rows: Array.from({ length: 200 }, () => row('x')), styles: {} };
    expect(insertRow(full, 0)).toBe(full);
  });
});

describe('columns', () => {
  it('inserts an empty cell in every row, and moves the column widths after it', () => {
    const edited = insertColumn(
      table({ tablet: { normal: { columnWidths: [percent(30), percent(70)], fontSize: px(14) } } }),
      0,
    );
    expect(edited.rows).toEqual([row('', 'a', 'b'), row('', 'c', 'd')]);
    expect(edited.styles).toEqual({
      tablet: { normal: { columnWidths: [null, percent(30), percent(70)], fontSize: px(14) } },
    });
  });

  it('evens out a ragged table before inserting', () => {
    const ragged: EditedTable = { rows: [row('a', 'b'), row('c')], styles: {} };
    expect(insertColumn(ragged, 2).rows).toEqual([row('a', 'b', ''), row('c', '', '')]);
  });

  it('removes a column with its width', () => {
    const edited = removeColumn(
      table({ desktop: { normal: { columnWidths: [percent(30), percent(70)] } } }),
      1,
    );
    expect(edited.rows).toEqual([row('a'), row('c')]);
    expect(edited.styles).toEqual({ desktop: { normal: { columnWidths: [percent(30)] } } });
  });

  it('keeps one column, and no more columns than the limit', () => {
    const narrow: EditedTable = { rows: [row('a'), row('b')], styles: {} };
    expect(removeColumn(narrow, 0)).toBe(narrow);
    const wide: EditedTable = { rows: [row(...Array<string>(20).fill('x'))], styles: {} };
    expect(insertColumn(wide, 0)).toBe(wide);
  });

  it('keeps a list of sizes within the table’s limit when a size list was already full', () => {
    const full = Array.from({ length: 20 }, () => percent(5));
    const narrow: EditedTable = {
      rows: [row('a', 'b')],
      styles: { desktop: { normal: { columnWidths: full } } },
    };
    expect(insertColumn(narrow, 0).styles.desktop?.normal?.columnWidths).toHaveLength(20);
  });

  it('ignores a position outside the table', () => {
    const edited = table();
    expect(removeColumn(edited, 5)).toBe(edited);
    expect(removeRow(edited, -1)).toBe(edited);
    expect(insertRow(edited, 9)).toBe(edited);
  });
});

describe('withPartSize (a size set on the page, for the edited device)', () => {
  it('starts from the sizes the device inherits and sets one of them', () => {
    const styles: Styles = { desktop: { normal: { columnWidths: [percent(30), percent(70)] } } };
    expect(withPartSize(styles, 'tablet', 'columnWidths', 1, percent(50), 2)).toEqual({
      desktop: { normal: { columnWidths: [percent(30), percent(70)] } },
      tablet: { normal: { columnWidths: [percent(30), percent(50)] } },
    });
  });

  it('fills the sizes not set yet with automatic ones, as many as the table has', () => {
    expect(withPartSize({}, 'desktop', 'rowHeights', 2, px(48), 3)).toEqual({
      desktop: { normal: { rowHeights: [null, null, px(48)] } },
    });
  });

  it('sets a size back to automatic', () => {
    const styles: Styles = { desktop: { normal: { rowHeights: [px(40)] } } };
    expect(withPartSize(styles, 'desktop', 'rowHeights', 0, null, 1)).toEqual({
      desktop: { normal: { rowHeights: [null] } },
    });
  });
});

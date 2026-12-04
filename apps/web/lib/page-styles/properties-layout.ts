import { TABLE_LIMITS } from '../page-content';
import {
  formatGap,
  formatLengthOr,
  formatNumber,
  gapSchema,
  lengthOrSchema,
  numberSchema,
} from './grammars';
import { keyword, partSizes, property } from './property-def';
import type { LengthBounds } from './values';

/** Layout: a container's children (flex or grid), a child's place among them, and a table's columns and rows. */

export const DISPLAYS = [
  'none',
  'block',
  'flex',
  'grid',
  'inline',
  'inline-block',
  'inline-flex',
  'inline-grid',
] as const;
export const FLEX_DIRECTIONS = ['row', 'row-reverse', 'column', 'column-reverse'] as const;
export const FLEX_WRAPS = ['nowrap', 'wrap', 'wrap-reverse'] as const;
export const JUSTIFY_CONTENTS = [
  'flex-start',
  'center',
  'flex-end',
  'space-between',
  'space-around',
  'space-evenly',
] as const;
export const ALIGN_ITEMS = ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'] as const;
export const ALIGN_CONTENTS = [
  'stretch',
  'flex-start',
  'center',
  'flex-end',
  'space-between',
  'space-around',
  'space-evenly',
] as const;
export const ALIGN_SELVES = [
  'auto',
  'stretch',
  'flex-start',
  'center',
  'flex-end',
  'baseline',
] as const;
export const JUSTIFY_SELVES = ['auto', 'stretch', 'start', 'center', 'end'] as const;
export const GAP_BOUNDS: LengthBounds = { px: [0, 200], '%': [0, 50], rem: [0, 12.5] };
export const GRID_COLUMNS = { min: 1, max: 12 } as const;
export const GRID_ROWS = { min: 1, max: 12 } as const;
export const GRID_SPAN = { min: 1, max: 12 } as const;
export const FLEX_FACTOR_RANGE = [0, 10] as const;
export const ORDER_RANGE = [-20, 20] as const;
export const FLEX_BASIS_BOUNDS: LengthBounds = {
  px: [0, 4000],
  '%': [0, 100],
  rem: [0, 250],
  vw: [0, 100],
};
export const COLUMN_WIDTH_BOUNDS: LengthBounds = { '%': [1, 100] };
export const ROW_HEIGHT_BOUNDS: LengthBounds = { px: [16, 1000] };

const count = ({ min, max }: { min: number; max: number }) =>
  numberSchema(min, max, { integer: true });

export const LAYOUT_PROPERTIES = {
  display: keyword('display', DISPLAYS),
  flexDirection: keyword('flex-direction', FLEX_DIRECTIONS),
  flexWrap: keyword('flex-wrap', FLEX_WRAPS),
  justifyContent: keyword('justify-content', JUSTIFY_CONTENTS),
  alignItems: keyword('align-items', ALIGN_ITEMS),
  alignContent: keyword('align-content', ALIGN_CONTENTS),
  gap: property('gap', gapSchema(GAP_BOUNDS), formatGap),
  gridColumns: property(
    'grid-template-columns',
    count(GRID_COLUMNS),
    (columns) => `repeat(${columns}, minmax(0, 1fr))`,
  ),
  gridRows: property('grid-template-rows', count(GRID_ROWS), (rows) => `repeat(${rows},auto)`),
};

/** A block's place among a flex or grid container's children: any block can be one. */
export const CHILD_PROPERTIES = {
  flexGrow: property('flex-grow', numberSchema(...FLEX_FACTOR_RANGE), formatNumber),
  flexShrink: property('flex-shrink', numberSchema(...FLEX_FACTOR_RANGE), formatNumber),
  flexBasis: property('flex-basis', lengthOrSchema(FLEX_BASIS_BOUNDS, ['auto']), formatLengthOr),
  alignSelf: keyword('align-self', ALIGN_SELVES),
  justifySelf: keyword('justify-self', JUSTIFY_SELVES),
  order: property('order', numberSchema(...ORDER_RANGE, { integer: true }), String),
  gridColumnSpan: property('grid-column', count(GRID_SPAN), (span) => `span ${span}`),
  gridRowSpan: property('grid-row', count(GRID_SPAN), (span) => `span ${span}`),
};

/** A table's columns (every cell at that position) and rows (marked `data-oe-row` by the table block). */
export const TABLE_PROPERTIES = {
  columnWidths: partSizes(
    'width',
    COLUMN_WIDTH_BOUNDS,
    TABLE_LIMITS.columns,
    (index) => `tr>:nth-child(${index + 1})`,
  ),
  rowHeights: partSizes(
    'height',
    ROW_HEIGHT_BOUNDS,
    TABLE_LIMITS.rows,
    (index) => `[data-oe-row="${index}"]`,
  ),
};

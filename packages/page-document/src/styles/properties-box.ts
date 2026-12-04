import {
  aspectRatioSchema,
  cornersSchema,
  formatAspectRatio,
  formatCorners,
  formatLengthOr,
  formatSidesOf,
  lengthOrSchema,
  numberSchema,
  sidesOfSchema,
} from './grammars';
import { keyword, property } from './property-def';
import {
  colorSchema,
  formatColor,
  formatLength,
  formatSides,
  lengthSchema,
  sidesSchema,
  type LengthBounds,
} from './values';

/** The box: spacing (the box model), size, position and border. */

export const PADDING_BOUNDS: LengthBounds = { px: [0, 400], '%': [0, 50], rem: [0, 25] };
export const MARGIN_BOUNDS: LengthBounds = { px: [-400, 400], '%': [-50, 50], rem: [-25, 25] };
export const BORDER_WIDTH_BOUNDS: LengthBounds = { px: [0, 100] };
export const SIZE_BOUNDS: LengthBounds = {
  px: [0, 4000],
  '%': [0, 100],
  rem: [0, 250],
  em: [0, 250],
  vw: [0, 100],
  vh: [0, 100],
};
export const INSET_BOUNDS: LengthBounds = {
  px: [-4000, 4000],
  '%': [-100, 100],
  rem: [-250, 250],
  vw: [-100, 100],
  vh: [-100, 100],
};
/** A creator's block stays under the platform's own layers (a cookie banner, a dialog), which start above 100. */
export const Z_INDEX_RANGE = [-10, 100] as const;
export const RADIUS_BOUNDS: LengthBounds = { px: [0, 1000], '%': [0, 50], rem: [0, 62.5] };
export const OUTLINE_WIDTH_BOUNDS: LengthBounds = { px: [0, 20] };
export const OUTLINE_OFFSET_BOUNDS: LengthBounds = { px: [-20, 40] };
export const OVERFLOWS = ['visible', 'hidden', 'clip', 'scroll', 'auto'] as const;
export const POSITIONS = ['static', 'relative', 'absolute', 'sticky', 'fixed'] as const;
export const BORDER_STYLES = ['none', 'solid', 'dashed', 'dotted', 'double'] as const;

const marginSide = lengthOrSchema(MARGIN_BOUNDS, ['auto']);
const insetSide = lengthOrSchema(INSET_BOUNDS, ['auto']);
const size = lengthOrSchema(SIZE_BOUNDS, ['auto']);
const maxSize = lengthOrSchema(SIZE_BOUNDS, ['none']);

/** The box model, outside in, as the browser's developer tools show it. */
export const SPACING_PROPERTIES = {
  margin: property('margin', sidesOfSchema(marginSide), formatSidesOf(formatLengthOr)),
  borderWidth: property('border-width', sidesSchema(BORDER_WIDTH_BOUNDS), formatSides),
  padding: property('padding', sidesSchema(PADDING_BOUNDS), formatSides),
};

export const SIZE_PROPERTIES = {
  width: property('width', size, formatLengthOr),
  height: property('height', size, formatLengthOr),
  minWidth: property('min-width', size, formatLengthOr),
  maxWidth: property('max-width', maxSize, formatLengthOr),
  minHeight: property('min-height', size, formatLengthOr),
  maxHeight: property('max-height', maxSize, formatLengthOr),
  aspectRatio: property('aspect-ratio', aspectRatioSchema, formatAspectRatio),
  overflowX: keyword('overflow-x', OVERFLOWS),
  overflowY: keyword('overflow-y', OVERFLOWS),
};

export const POSITION_PROPERTIES = {
  position: keyword('position', POSITIONS),
  inset: property('inset', sidesOfSchema(insetSide), formatSidesOf(formatLengthOr)),
  zIndex: property('z-index', numberSchema(...Z_INDEX_RANGE, { integer: true }), String),
};

export const BORDER_PROPERTIES = {
  borderStyle: keyword('border-style', BORDER_STYLES),
  borderColor: property('border-color', colorSchema, formatColor),
  borderRadius: property('border-radius', cornersSchema(RADIUS_BOUNDS), formatCorners),
  outlineWidth: property('outline-width', lengthSchema(OUTLINE_WIDTH_BOUNDS), formatLength),
  outlineStyle: keyword('outline-style', BORDER_STYLES),
  outlineColor: property('outline-color', colorSchema, formatColor),
  outlineOffset: property('outline-offset', lengthSchema(OUTLINE_OFFSET_BOUNDS), formatLength),
};

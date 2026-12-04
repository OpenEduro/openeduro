import {
  boxShadowSchema,
  filterSchema,
  formatBoxShadow,
  formatFilter,
  formatGradient,
  formatNumber,
  formatTextShadow,
  formatTransform,
  formatTransition,
  gradientSchema,
  numberSchema,
  textShadowSchema,
  transformSchema,
  transitionSchema,
} from './grammars';
import { keyword, motionProperty, property } from './property-def';
import { colorSchema, formatColor } from './values';

/** How a block looks beyond its box and text: background, effects, transforms and transitions. */

export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;
/** Built-in cursors only: a cursor image would be a URL. */
export const CURSORS = [
  'auto',
  'default',
  'pointer',
  'text',
  'move',
  'not-allowed',
  'help',
  'grab',
  'crosshair',
  'zoom-in',
] as const;
export const TRANSFORM_ORIGINS = [
  'left top',
  'center top',
  'right top',
  'left center',
  'center',
  'right center',
  'left bottom',
  'center bottom',
  'right bottom',
] as const;

export const BACKGROUND_PROPERTIES = {
  backgroundColor: property('background-color', colorSchema, formatColor),
  // Images wait for file storage (Phase 2); a gradient is drawn by the browser.
  backgroundGradient: property('background-image', gradientSchema, formatGradient),
};

export const EFFECT_PROPERTIES = {
  opacity: property('opacity', numberSchema(0, 1), formatNumber),
  boxShadow: property('box-shadow', boxShadowSchema, formatBoxShadow),
  textShadow: property('text-shadow', textShadowSchema, formatTextShadow),
  filter: property('filter', filterSchema, formatFilter),
  backdropFilter: property('backdrop-filter', filterSchema, formatFilter),
  mixBlendMode: keyword('mix-blend-mode', BLEND_MODES),
  cursor: keyword('cursor', CURSORS),
};

export const TRANSFORM_PROPERTIES = {
  transform: property('transform', transformSchema, formatTransform),
  transformOrigin: keyword('transform-origin', TRANSFORM_ORIGINS),
};

export const MOTION_PROPERTIES = {
  transition: motionProperty('transition', transitionSchema, formatTransition),
};

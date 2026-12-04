import {
  BORDER_PROPERTIES,
  POSITION_PROPERTIES,
  SIZE_PROPERTIES,
  SPACING_PROPERTIES,
} from './properties-box';
import { CHILD_PROPERTIES, LAYOUT_PROPERTIES, TABLE_PROPERTIES } from './properties-layout';
import { TYPOGRAPHY_PROPERTIES } from './properties-text';
import {
  BACKGROUND_PROPERTIES,
  EFFECT_PROPERTIES,
  MOTION_PROPERTIES,
  TRANSFORM_PROPERTIES,
} from './properties-visual';
import type { PropertyDef, StyleRule } from './property-def';

export * from './properties-box';
export * from './properties-layout';
export * from './properties-text';
export * from './properties-visual';
export type { StyleRule } from './property-def';

/**
 * The style properties a block can carry (PLAN 1.10, ADR 0020 and 0024), by group, in the order the panel shows the
 * groups and the stylesheet writes the properties. B1 brought the first ones, B2 a container's layout and a table's
 * sizes, B3 the rest.
 */
const GROUPS = {
  layout: LAYOUT_PROPERTIES,
  child: CHILD_PROPERTIES,
  spacing: SPACING_PROPERTIES,
  size: SIZE_PROPERTIES,
  position: POSITION_PROPERTIES,
  typography: TYPOGRAPHY_PROPERTIES,
  background: BACKGROUND_PROPERTIES,
  border: BORDER_PROPERTIES,
  effects: EFFECT_PROPERTIES,
  transforms: TRANSFORM_PROPERTIES,
  transitions: MOTION_PROPERTIES,
  table: TABLE_PROPERTIES,
};

export const PROPERTIES = {
  ...LAYOUT_PROPERTIES,
  ...CHILD_PROPERTIES,
  ...SPACING_PROPERTIES,
  ...SIZE_PROPERTIES,
  ...POSITION_PROPERTIES,
  ...TYPOGRAPHY_PROPERTIES,
  ...BACKGROUND_PROPERTIES,
  ...BORDER_PROPERTIES,
  ...EFFECT_PROPERTIES,
  ...TRANSFORM_PROPERTIES,
  ...MOTION_PROPERTIES,
  ...TABLE_PROPERTIES,
};

export type PropertyName = keyof typeof PROPERTIES;
export type StyleGroup = keyof typeof GROUPS;
export const STYLE_GROUPS = Object.keys(GROUPS) as StyleGroup[];

function namesByGroup<G extends Record<string, object>>(
  groups: G,
): { [K in keyof G]: readonly PropertyName[] } {
  const names = {} as { [K in keyof G]: readonly PropertyName[] };
  for (const [group, properties] of Object.entries(groups)) {
    // The groups are the parts PROPERTIES is spread from.
    names[group as keyof G] = Object.keys(properties) as PropertyName[];
  }
  return names;
}

/** The properties of each group, in order. */
export const GROUP_PROPERTIES: Record<StyleGroup, readonly PropertyName[]> = namesByGroup(GROUPS);

/** Sizes of a table's parts: the look of the parts themselves, kept in the normal look only (no hover widths). */
export const NORMAL_ONLY_PROPERTIES: ReadonlySet<PropertyName> = new Set([
  'columnWidths',
  'rowHeights',
]);
export type PropertyValue<P extends PropertyName> =
  (typeof PROPERTIES)[P] extends PropertyDef<infer T> ? T : never;
export const PROPERTY_NAMES = Object.keys(PROPERTIES) as PropertyName[];

const DEFINITIONS: { [P in PropertyName]: PropertyDef<PropertyValue<P>> } = PROPERTIES;

/** The rules a value writes, from a value its schema accepted. */
export function styleRules<P extends PropertyName>(name: P, value: PropertyValue<P>): StyleRule[] {
  const { rules }: PropertyDef<PropertyValue<P>> = DEFINITIONS[name];
  return rules(value);
}

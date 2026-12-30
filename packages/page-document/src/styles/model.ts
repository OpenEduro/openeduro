import { contrastRatio } from '@openeduro/design-tokens';
import { DEVICES, STATES, inheritanceChain, type Device, type State } from './devices';
import {
  NORMAL_ONLY_PROPERTIES,
  PROPERTIES,
  PROPERTY_NAMES,
  type PropertyName,
  type PropertyValue,
} from './properties';
import { colorHex, type Theme, type ThemePalette } from './values';

const THEMES: readonly Theme[] = ['light', 'dark'];

/** One block's declarations for one device and state. */
export type Declarations = { [P in PropertyName]?: PropertyValue<P> };
/** A block's styles as the page's JSON stores them (PLAN 1.10, ADR 0020). */
export type Styles = { [D in Device]?: { [S in State]?: Declarations } };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Own properties only: `__proto__` and inherited names are never read. */
const own = (record: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

function sanitizeDeclarations(raw: unknown, state: State): Declarations {
  if (!isRecord(raw)) return {};
  const declarations: Record<string, unknown> = {};
  for (const name of PROPERTY_NAMES) {
    if (state !== 'normal' && NORMAL_ONLY_PROPERTIES.has(name)) continue;
    const parsed = PROPERTIES[name].schema.safeParse(own(raw, name));
    if (parsed.success) declarations[name] = parsed.data;
  }
  // Every value was accepted by its property's schema.
  return declarations as Declarations;
}

/** A block's styles from a stored page, keeping only known devices, states, properties and valid values. */
export function sanitizeStyles(raw: unknown): Styles {
  if (!isRecord(raw)) return {};
  const styles: Styles = {};
  for (const device of DEVICES) {
    const states = own(raw, device);
    if (!isRecord(states)) continue;
    for (const state of STATES) {
      const declarations = sanitizeDeclarations(own(states, state), state);
      if (Object.keys(declarations).length > 0) {
        styles[device] = { ...styles[device], [state]: declarations };
      }
    }
  }
  return styles;
}

/**
 * The states whose rules also apply, latest first, as the compiled stylesheet writes them: a pressed element is also
 * hovered, a keyboard focus is not.
 */
const STATE_FALLBACK: Record<State, readonly State[]> = {
  normal: ['normal'],
  hover: ['hover', 'normal'],
  focus: ['focus', 'normal'],
  active: ['active', 'hover', 'normal'],
};

export interface ResolvedStyle<P extends PropertyName> {
  value: PropertyValue<P>;
  /** Where the value comes from: the device and state that set it. */
  device: Device;
  state: State;
}

/**
 * The value a property shows on a device in a state, as the compiled stylesheet's cascade gives it: the state's own
 * value on the device or the devices it inherits from, then (a `:hover` rule without the property) the normal one.
 */
export function resolveStyle<P extends PropertyName>(
  styles: Styles,
  device: Device,
  state: State,
  property: P,
): ResolvedStyle<P> | undefined {
  for (const from of STATE_FALLBACK[state]) {
    for (const inherited of inheritanceChain(device)) {
      const value = styles[inherited]?.[from]?.[property];
      if (value !== undefined) return { value, device: inherited, state: from };
    }
  }
  return undefined;
}

export function withStyle<P extends PropertyName>(
  styles: Styles,
  device: Device,
  state: State,
  property: P,
  value: PropertyValue<P>,
): Styles {
  const states = styles[device] ?? {};
  return { ...styles, [device]: { ...states, [state]: { ...states[state], [property]: value } } };
}

/** Removes one value so it is inherited again; a state or device left without values is removed too. */
export function withoutStyle(
  styles: Styles,
  device: Device,
  state: State,
  property: PropertyName,
): Styles {
  const without = <T extends object>(record: T, key: string): Partial<T> =>
    Object.fromEntries(Object.entries(record).filter(([name]) => name !== key)) as Partial<T>;
  const declarations = without(styles[device]?.[state] ?? {}, property);
  const otherStates = without(styles[device] ?? {}, state);
  const states =
    Object.keys(declarations).length > 0 ? { ...otherStates, [state]: declarations } : otherStates;
  const otherDevices = without(styles, device);
  return Object.keys(states).length > 0 ? { ...otherDevices, [device]: states } : otherDevices;
}

/**
 * The contrast of the block's text against its own background on a device and state (WCAG 1.4.3), when both are
 * known and opaque: the block's own values, else its base look. Theme colours differ between the light and the dark
 * theme, so the worse of the two is given; a page with a public theme has that theme's colours only (ADR 0040). A background from an outer block is not known here.
 */
export function contrastOf(
  styles: Styles,
  device: Device,
  state: State,
  base: Declarations = {},
  palettes: readonly ThemePalette[] = THEMES,
): number | undefined {
  const text = resolveStyle(styles, device, state, 'color')?.value ?? base.color;
  const background =
    resolveStyle(styles, device, state, 'backgroundColor')?.value ?? base.backgroundColor;
  if (text === undefined || background === undefined) return undefined;
  const ratios = palettes.flatMap((theme) => {
    const textHex = colorHex(text, theme);
    const backgroundHex = colorHex(background, theme);
    return textHex && backgroundHex ? [contrastRatio(textHex, backgroundHex)] : [];
  });
  return ratios.length === palettes.length ? Math.min(...ratios) : undefined;
}

/**
 * Styles copied from one block, pasted onto another (B3): every device and state of the properties the other block
 * offers, checked again; the properties it does not offer are named, so the editor can say they were left out.
 */
export function pasteStyles(
  copied: Styles,
  allowed: readonly PropertyName[],
): { styles: Styles; skipped: PropertyName[] } {
  const clean = sanitizeStyles(copied);
  const offered = new Set(allowed);
  const skipped = new Set<string>();
  const styles: Styles = {};
  for (const device of DEVICES) {
    for (const state of STATES) {
      const declarations = clean[device]?.[state];
      if (!declarations) continue;
      const kept = Object.entries(declarations).filter(([name]) => {
        if (offered.has(name as PropertyName)) return true;
        skipped.add(name);
        return false;
      });
      if (kept.length > 0) {
        // Every kept value was accepted by its property's schema in `sanitizeStyles`.
        styles[device] = { ...styles[device], [state]: Object.fromEntries(kept) as Declarations };
      }
    }
  }
  return { styles, skipped: PROPERTY_NAMES.filter((name) => skipped.has(name)) };
}

const OUTLINE_PROPERTIES: ReadonlySet<string> = new Set([
  'outlineStyle',
  'outlineWidth',
  'outlineColor',
  'outlineOffset',
]);

/**
 * Whether the keyboard focus look a device shows hides the outline with nothing else to show the focus (WCAG 2.4.7):
 * the outline is removed and the focus look sets nothing besides it (an empty list of shadows shows nothing).
 */
export function hidesFocus(styles: Styles, device: Device): boolean {
  const outline = resolveStyle(styles, device, 'focus', 'outlineStyle')?.value;
  const width = resolveStyle(styles, device, 'focus', 'outlineWidth')?.value;
  if (outline !== 'none' && width?.value !== 0) return false;
  const shown = inheritanceChain(device)
    .flatMap((inherited) => Object.entries(styles[inherited]?.focus ?? {}))
    .some(
      ([name, value]) =>
        !OUTLINE_PROPERTIES.has(name) && !(Array.isArray(value) && value.length === 0),
    );
  return !shown;
}

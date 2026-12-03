/**
 * Per-device values of the page builder prototype (PLAN 1.9, ADR 0019, mockup `Builder`). Desktop is the base;
 * the tablet inherits it and the phone inherits the tablet, until a device is overridden.
 */
export const DEVICES = ['desktop', 'tablet', 'mobile'] as const;
export type Device = (typeof DEVICES)[number];

export type Responsive<T> = { desktop: T; tablet?: T; mobile?: T };

/** Breakpoints of `docs/design-system.json`: tablet from 768 px, desktop from 1024 px. */
const TABLET_MIN_WIDTH = 768;
const DESKTOP_MIN_WIDTH = 1024;

/** Preview widths in the editor, as in the mockup: Desktop 1280, Tablet 768, Telefon 390. */
export const EDITOR_WIDTHS: Record<Device, number> = { desktop: 1280, tablet: 768, mobile: 390 };

const INHERITS_FROM: Record<Device, Device | undefined> = {
  desktop: undefined,
  tablet: 'desktop',
  mobile: 'tablet',
};

/** The value in effect on a device, and the device it comes from. */
export function resolveValue<T>(value: Responsive<T>, device: Device): { value: T; from: Device } {
  const own = value[device];
  if (own !== undefined) return { value: own, from: device };
  const parent = INHERITS_FROM[device];
  return parent ? resolveValue(value, parent) : { value: value.desktop, from: 'desktop' };
}

export function withOverride<T>(value: Responsive<T>, device: Device, next: T): Responsive<T> {
  return { ...value, [device]: next };
}

/** Lets a tablet or phone value inherit again; the desktop value is the base and stays. */
export function withoutOverride<T>(value: Responsive<T>, device: Device): Responsive<T> {
  if (device === 'desktop') return value;
  const { desktop, tablet, mobile } = value;
  if (device === 'tablet') return mobile === undefined ? { desktop } : { desktop, mobile };
  return tablet === undefined ? { desktop } : { desktop, tablet };
}

/** The device an editor viewport shows. */
export function deviceForWidth(width: number | '100%'): Device {
  if (width === '100%' || width >= DESKTOP_MIN_WIDTH) return 'desktop';
  return width >= TABLET_MIN_WIDTH ? 'tablet' : 'mobile';
}

/**
 * A per-device value from a stored page, keeping only valid values: an invalid tablet or phone value inherits, an
 * invalid or missing base becomes `fallback`. Nothing else in the object survives.
 */
export function sanitizeResponsive<T>(
  raw: unknown,
  isValid: (value: unknown) => value is T,
  fallback: T,
): Responsive<T> {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const { tablet, mobile } = source;
  return {
    desktop: isValid(source.desktop) ? source.desktop : fallback,
    ...(isValid(tablet) ? { tablet } : {}),
    ...(isValid(mobile) ? { mobile } : {}),
  };
}

export const FONT_SIZE = { min: 8, max: 200 } as const;
export const SPACING = { min: 0, max: 400 } as const;
export const COLUMNS = { min: 1, max: 4 } as const;
export const ALIGNMENTS = ['left', 'center', 'right'] as const;
export type Align = (typeof ALIGNMENTS)[number];
export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Spacing = Record<(typeof SIDES)[number], number>;

const inRange = (value: unknown, { min, max }: { min: number; max: number }): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export const isFontSize = (value: unknown): value is number => inRange(value, FONT_SIZE);
export const isColumns = (value: unknown): value is number =>
  Number.isInteger(value) && inRange(value, COLUMNS);
export const isAlign = (value: unknown): value is Align =>
  ALIGNMENTS.some((align) => align === value);
export const isSpacing = (value: unknown): value is Spacing =>
  typeof value === 'object' &&
  value !== null &&
  SIDES.every((side) => inRange((value as Record<string, unknown>)[side], SPACING));

/** CSS custom properties, e.g. `--oe-font-size-d`. Only checked numbers and keywords become CSS, never stored text. */
export type CssVars = Record<string, string>;

const SUFFIX: Record<Device, string> = { desktop: 'd', tablet: 't', mobile: 'm' };

/**
 * Every device gets its resolved value: custom properties are inherited by nested elements, so a block that left
 * one out would show its parent's value instead of its own.
 */
function cssVars<T>(name: string, value: Responsive<T>, toCss: (value: T) => string): CssVars {
  return Object.fromEntries(
    DEVICES.map((device) => [
      `--oe-${name}-${SUFFIX[device]}`,
      toCss(resolveValue(value, device).value),
    ]),
  );
}

const ZERO_SPACING: Spacing = { top: 0, right: 0, bottom: 0, left: 0 };

export const fontSizeVars = (raw: unknown, fallback: number): CssVars =>
  cssVars('font-size', sanitizeResponsive(raw, isFontSize, fallback), (size) => `${size}px`);

export const alignVars = (raw: unknown, fallback: Align = 'left'): CssVars =>
  cssVars('align', sanitizeResponsive(raw, isAlign, fallback), (align) => align);

export const spacingVars = (raw: unknown, fallback: Spacing = ZERO_SPACING): CssVars =>
  cssVars('padding', sanitizeResponsive(raw, isSpacing, fallback), (spacing) =>
    SIDES.map((side) => `${spacing[side]}px`).join(' '),
  );

export const columnsVars = (raw: unknown, fallback = 1): CssVars =>
  cssVars('columns', sanitizeResponsive(raw, isColumns, fallback), String);

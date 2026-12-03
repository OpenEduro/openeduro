/**
 * The page builder's devices (PLAN 1.10, ADR 0020): five fixed ranges from the breakpoints of
 * `docs/design-system.json`. Desktop is the base; smaller devices inherit downwards and larger ones upwards, the way
 * the compiled stylesheet's media queries cascade.
 */
export const DEVICES = ['ultraWide', 'wide', 'desktop', 'tablet', 'mobile'] as const;
export type Device = (typeof DEVICES)[number];

const INHERITS_FROM: Record<Device, Device | null> = {
  desktop: null,
  tablet: 'desktop',
  mobile: 'tablet',
  wide: 'desktop',
  ultraWide: 'wide',
};

/** The device itself, then the devices whose values it shows when it has none of its own. */
export function inheritanceChain(device: Device): Device[] {
  const parent = INHERITS_FROM[device];
  return parent ? [device, ...inheritanceChain(parent)] : [device];
}

const ULTRA_WIDE_MIN_WIDTH = 1536;
const WIDE_MIN_WIDTH = 1280;
const DESKTOP_MIN_WIDTH = 1024;
const TABLET_MIN_WIDTH = 768;

/** Preview widths in the editor, one inside each range. */
export const EDITOR_WIDTHS: Record<Device, number> = {
  ultraWide: 1600,
  wide: 1280,
  desktop: 1024,
  tablet: 768,
  mobile: 390,
};

/** The device an editor preview width shows; Puck's full-width preview counts as the base. */
export function deviceForWidth(width: number | '100%'): Device {
  if (width === '100%') return 'desktop';
  if (width >= ULTRA_WIDE_MIN_WIDTH) return 'ultraWide';
  if (width >= WIDE_MIN_WIDTH) return 'wide';
  if (width >= DESKTOP_MIN_WIDTH) return 'desktop';
  return width >= TABLET_MIN_WIDTH ? 'tablet' : 'mobile';
}

/**
 * The stylesheet's order: the base, then the larger devices (each later one wins in its range), then the smaller
 * ones. Within a range only one device's media query matches besides the base, so the order is the inheritance.
 */
export const COMPILE_ORDER: readonly { device: Device; media: string | null }[] = [
  { device: 'desktop', media: null },
  { device: 'wide', media: `(min-width:${WIDE_MIN_WIDTH}px)` },
  { device: 'ultraWide', media: `(min-width:${ULTRA_WIDE_MIN_WIDTH}px)` },
  { device: 'tablet', media: `(max-width:${DESKTOP_MIN_WIDTH - 0.02}px)` },
  { device: 'mobile', media: `(max-width:${TABLET_MIN_WIDTH - 0.02}px)` },
];

/** A block's look when hovered, focused from the keyboard or pressed, besides its normal look. */
export const STATES = ['normal', 'hover', 'focus', 'active'] as const;
export type State = (typeof STATES)[number];

/** `focus` is `:focus-visible`: the keyboard focus, not a mouse click. */
export const STATE_SELECTORS: Record<State, string> = {
  normal: '',
  hover: ':hover',
  focus: ':focus-visible',
  active: ':active',
};

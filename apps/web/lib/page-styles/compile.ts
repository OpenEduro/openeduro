import { walkBlocks } from '../page-walk';
import { classNameOf, sanitizeClasses } from './classes';
import { sanitizeBlockCss, sanitizePageCss, type SanitizedCss } from './custom-css';
import {
  COMPILE_ORDER,
  DEVICES,
  STATES,
  STATE_SELECTORS,
  type Device,
  type State,
} from './devices';
import { sanitizeStyles, type Declarations, type Styles } from './model';
import {
  PROPERTY_NAMES,
  styleRules,
  type PropertyName,
  type PropertyValue,
  type StyleRule,
} from './properties';

/**
 * Rules for blocks' parts (a table's columns and rows) on the whole page: a block gives up to 220 per device, so a
 * crafted page could otherwise grow the stylesheet by hundreds of megabytes. Real pages stay far below.
 */
const MAX_PART_RULES = 10_000;
/**
 * Declarations on the whole page (ADR 0024): with B3's properties a block can carry about 80 per device and state,
 * so 2000 blocks could write millions. A real page writes a few thousand.
 */
const MAX_DECLARATIONS = 50_000;
/**
 * Characters of the blocks' own CSS read on a page (B4, ADR 0026): parsing is the costly part, and a crafted page could
 * carry 2000 blocks with 10,000 characters per device each. Past it, the remaining blocks' CSS is not read.
 */
const MAX_CUSTOM_CSS_CHARACTERS = 100_000;
/** Motion is kept from visitors who asked their system for less of it (WCAG 2.3.3). */
const MOTION_MEDIA = '(prefers-reduced-motion:no-preference)';

/** Block ids go into a selector, so only these characters are used; a block with another id gets no styles. */
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

interface StyledBlock {
  id: string;
  styles: Styles;
  /** The block's own CSS per device (B4), as stored; it is sanitised when written. */
  css: Partial<Record<Device, string>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (record: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** A block's own CSS per device, from its stored props: only known devices, only text. */
function customCssOf(raw: unknown): Partial<Record<Device, string>> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    DEVICES.flatMap((device) => {
      const text = own(raw, device);
      return typeof text === 'string' && text.trim() !== '' ? [[device, text]] : [];
    }),
  );
}

/** The blocks with styles or their own CSS, in page order (the walk's limits apply); a repeated id is written once. */
function styledBlocks(data: unknown): StyledBlock[] {
  const blocks: StyledBlock[] = [];
  const ids = new Set<string>();
  walkBlocks(data, ({ props }) => {
    const { id } = props;
    if (typeof id !== 'string' || !BLOCK_ID.test(id) || ids.has(id)) return;
    ids.add(id);
    const styles = sanitizeStyles(own(props, 'styles'));
    const css = customCssOf(own(props, 'css'));
    if (Object.keys(styles).length > 0 || Object.keys(css).length > 0) {
      blocks.push({ id, styles, css });
    }
  });
  return blocks;
}

/** The page's own props (its classes and CSS), from the stored root. */
function rootProps(data: unknown): Record<string, unknown> {
  if (!isRecord(data)) return {};
  const root = own(data, 'root');
  const props = isRecord(root) ? own(root, 'props') : undefined;
  return isRecord(props) ? props : {};
}

/**
 * Sanitised custom CSS by its text and scope: the editor compiles the page on every change, and parsing the same
 * text again would be wasted. Kept small; the key is the whole text, so a result is only ever reused for that text.
 */
const CACHE_LIMIT = 500;
const sanitized = new Map<string, SanitizedCss>();

/** The least recently used result goes first: a hit moves to the end. */
function cached(key: string, sanitize: () => SanitizedCss): SanitizedCss {
  const hit = sanitized.get(key);
  if (hit) {
    sanitized.delete(key);
    sanitized.set(key, hit);
    return hit;
  }
  const result = sanitize();
  if (sanitized.size >= CACHE_LIMIT) {
    const oldest = sanitized.keys().next();
    if (!oldest.done) sanitized.delete(oldest.value);
  }
  sanitized.set(key, result);
  return result;
}

/** A block's CSS sanitised for its own selector and keyframes' namespace, without the cache (a draft being typed). */
export const sanitizeCssOfBlock = (id: string, text: string): SanitizedCss =>
  sanitizeBlockCss(text, `[data-oe-id="${id}"]`, `oe-${id}`);

/** The page's CSS sanitised, without the cache (a draft being typed). */
export const sanitizeCssOfPage = (text: string): SanitizedCss => sanitizePageCss(text, 'oe-page');

const blockCssOf = (id: string, text: string): SanitizedCss =>
  cached(`block\u0000${id}\u0000${text}`, () => sanitizeCssOfBlock(id, text));

const pageCssOf = (text: string): SanitizedCss =>
  cached(`page\u0000${text}`, () => sanitizeCssOfPage(text));

/** Custom CSS while the page's budget lasts: written whole or not at all. */
function spendCss(result: SanitizedCss, budget: Budget): string {
  if (!result.css || result.declarations > budget.declarations) return '';
  budget.declarations -= result.declarations;
  return result.css;
}

function styleRulesOf(declarations: Declarations): StyleRule[] {
  return PROPERTY_NAMES.flatMap((name) => {
    const value = declarations[name];
    return value === undefined ? [] : styleRules(name, value as PropertyValue<PropertyName>);
  });
}

/** How many part rules and declarations the page may still write. */
interface Budget {
  parts: number;
  declarations: number;
}

/** The rules the page's budget still allows, taken from it. */
function spend(rules: StyleRule[], budget: Budget): StyleRule[] {
  const allowed = rules.slice(0, Math.max(0, budget.declarations));
  budget.declarations -= allowed.length;
  return allowed;
}

const ruleOf = (selector: string, rules: StyleRule[]) =>
  rules.length > 0 ? `${selector}{${rules.map(({ declaration }) => declaration).join(';')}}` : '';

/**
 * The block's own rule, its motion (only without reduced motion), then one rule per part (a table's column or row),
 * while the page's budget lasts.
 */
function blockRules(selector: string, declarations: Declarations, budget: Budget): string {
  const rules = styleRulesOf(declarations);
  const own = spend(
    rules.filter(({ part, motion }) => part === '' && !motion),
    budget,
  );
  const motion = spend(
    rules.filter(({ part, motion }) => part === '' && motion),
    budget,
  );
  const parts = spend(rules.filter(({ part }) => part !== '').slice(0, budget.parts), budget);
  budget.parts -= parts.length;
  const moving = ruleOf(selector, motion);
  return [
    ruleOf(selector, own),
    moving ? `@media ${MOTION_MEDIA}{${moving}}` : '',
    ...parts.map(({ part, declaration }) => `${selector} ${part}{${declaration}}`),
  ].join('');
}

/** Something styled per device and state: a class or a block, with the selector its rules start from. */
interface Styled {
  selector: string;
  styles: Styles;
}

function rulesFor(styled: Styled[], device: Device, state: State, budget: Budget): string {
  return styled
    .map(({ selector, styles }) => {
      // Once the page's budget is spent, the remaining rules are not even worked out.
      if (budget.declarations <= 0) return '';
      const declarations = styles[device]?.[state];
      return declarations
        ? blockRules(`${selector}${STATE_SELECTORS[state]}`, declarations, budget)
        : '';
    })
    .join('');
}

const inMedia = (media: string | null, rules: string) =>
  rules && media ? `@media ${media}{${rules}}` : rules;

/**
 * The page's stylesheet (PLAN 1.10, ADR 0020, 0024 and 0026), from the weakest to the strongest:
 * - the page's own CSS, inside `:where(.oe-page)`, which adds no specificity;
 * - per state and device, the page's classes, then the blocks' own values (one rule per block, keyed by its id): at
 *   equal specificity the later rule wins, so a block's own value wins over its classes;
 * - the blocks' own CSS, per device.
 * Not in a cascade layer: unlayered rules win over every layered stylesheet (such as a reset) whatever their order in
 * the document, and the blocks' base look (`builder.css`) uses `:where()`, so a block's own value always wins over it.
 * Built only from checked values and sanitised CSS, so stored text never reaches it; empty when nothing is styled.
 */
export function compilePageCss(data: unknown): string {
  const blocks = styledBlocks(data);
  const root = rootProps(data);
  const pageCss = own(root, 'css');
  const classes = sanitizeClasses(own(root, 'classes'));
  const budget: Budget = { parts: MAX_PART_RULES, declarations: MAX_DECLARATIONS };
  const styled: Styled[] = [
    ...classes.map(({ id, styles }) => ({ selector: `.${classNameOf(id)}`, styles })),
    ...blocks.map(({ id, styles }) => ({ selector: `[data-oe-id="${id}"]`, styles })),
  ];
  const page = typeof pageCss === 'string' ? spendCss(pageCssOf(pageCss), budget) : '';
  // State by state: a later state wins at equal specificity whatever device its rule comes from (a press also
  // matches :hover); within a state, the devices in their cascade order.
  const structured = STATES.flatMap((state) =>
    COMPILE_ORDER.map(({ device, media }) =>
      inMedia(media, rulesFor(styled, device, state, budget)),
    ),
  ).join('');
  let characters = MAX_CUSTOM_CSS_CHARACTERS;
  const custom = COMPILE_ORDER.map(({ device, media }) =>
    inMedia(
      media,
      blocks
        .map(({ id, css }) => {
          const text = css[device];
          // Read only while the page's limits last: neither is spent by a text that is not read.
          if (!text || text.length > characters || budget.declarations <= 0) return '';
          characters -= text.length;
          return spendCss(blockCssOf(id, text), budget);
        })
        .join(''),
    ),
  ).join('');
  return page + structured + custom;
}

/**
 * A name for the page's stylesheet that changes with its content (FNV-1a), so React, which keeps one `<style>` per
 * name, replaces the stylesheet of a changed or another page instead of keeping the old one.
 */
export function styleSheetKey(css: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < css.length; index += 1) {
    hash ^= css.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `oe-page-${(hash >>> 0).toString(36)}`;
}

import { COMPILE_ORDER, STATES, STATE_SELECTORS, type Device, type State } from './devices';
import { walkBlocks } from '../page-walk';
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
/** Motion is kept from visitors who asked their system for less of it (WCAG 2.3.3). */
const MOTION_MEDIA = '(prefers-reduced-motion:no-preference)';

/** Block ids go into a selector, so only these characters are used; a block with another id gets no styles. */
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

interface StyledBlock {
  id: string;
  styles: Styles;
}

/** The blocks with styles, in page order (the walk's limits apply); a repeated id is written once. */
function styledBlocks(data: unknown): StyledBlock[] {
  const blocks: StyledBlock[] = [];
  const ids = new Set<string>();
  walkBlocks(data, ({ props }) => {
    const { id } = props;
    if (typeof id !== 'string' || !BLOCK_ID.test(id) || ids.has(id)) return;
    ids.add(id);
    const styles = sanitizeStyles(Object.hasOwn(props, 'styles') ? props.styles : undefined);
    if (Object.keys(styles).length > 0) blocks.push({ id, styles });
  });
  return blocks;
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

function rulesFor(blocks: StyledBlock[], device: Device, state: State, budget: Budget): string {
  return blocks
    .map(({ id, styles }) => {
      // Once the page's budget is spent, the remaining blocks' rules are not even worked out.
      if (budget.declarations <= 0) return '';
      const declarations = styles[device]?.[state];
      return declarations
        ? blockRules(`[data-oe-id="${id}"]${STATE_SELECTORS[state]}`, declarations, budget)
        : '';
    })
    .join('');
}

/**
 * The page's stylesheet (PLAN 1.10, ADR 0020): one rule per block, device and state, keyed by the block's id. Not in a
 * cascade layer: unlayered rules win over every layered stylesheet (such as a reset) whatever their order in the
 * document, and the blocks' base look (`builder.css`) uses `:where()`, so a block's own value always wins over it.
 * Built only from checked values, so stored text never reaches it; empty when nothing is styled.
 */
export function compilePageCss(data: unknown): string {
  const blocks = styledBlocks(data);
  const budget: Budget = { parts: MAX_PART_RULES, declarations: MAX_DECLARATIONS };
  // State by state: a later state wins at equal specificity whatever device its rule comes from (a press also
  // matches :hover); within a state, the devices in their cascade order.
  return STATES.flatMap((state) =>
    COMPILE_ORDER.map(({ device, media }) => {
      const rules = rulesFor(blocks, device, state, budget);
      if (!rules) return '';
      return media ? `@media ${media}{${rules}}` : rules;
    }),
  ).join('');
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

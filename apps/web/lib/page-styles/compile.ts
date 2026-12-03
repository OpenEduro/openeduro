import { COMPILE_ORDER, STATES, STATE_SELECTORS, type Device, type State } from './devices';
import { sanitizeStyles, type Declarations, type Styles } from './model';
import {
  PROPERTY_NAMES,
  formatDeclaration,
  type PropertyName,
  type PropertyValue,
} from './properties';

/** Block ids go into a selector, so only these characters are used; a block with another id gets no styles. */
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A page this big or this deep is not something the editor makes: stop rather than walk it all. */
const MAX_BLOCKS = 2000;
const MAX_DEPTH = 32;

interface StyledBlock {
  id: string;
  styles: Styles;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The blocks of a page and of every slot inside them, in page order, with their checked styles. */
interface Walk {
  /** Everything walked so far, blocks or not, so a list of junk cannot make the walk long. */
  count: number;
  /** Ids already written: a repeated id gets no second set of rules. */
  ids: Set<string>;
}

function collect(items: unknown, depth: number, walk: Walk, out: StyledBlock[]): void {
  if (!Array.isArray(items) || depth > MAX_DEPTH) return;
  for (const item of items) {
    if (walk.count >= MAX_BLOCKS) return;
    walk.count += 1;
    if (!isRecord(item) || typeof item.type !== 'string' || !isRecord(item.props)) continue;
    const { id } = item.props;
    if (typeof id === 'string' && BLOCK_ID.test(id) && !walk.ids.has(id)) {
      walk.ids.add(id);
      const styles = sanitizeStyles(
        Object.hasOwn(item.props, 'styles') ? item.props.styles : undefined,
      );
      if (Object.keys(styles).length > 0) out.push({ id, styles });
    }
    for (const value of Object.values(item.props)) collect(value, depth + 1, walk, out);
  }
}

function declarationList(declarations: Declarations): string {
  return PROPERTY_NAMES.flatMap((name) => {
    const value = declarations[name];
    return value === undefined
      ? []
      : [formatDeclaration(name, value as PropertyValue<PropertyName>)];
  }).join(';');
}

function rulesFor(blocks: StyledBlock[], device: Device, state: State): string {
  return blocks
    .flatMap(({ id, styles }) => {
      const declarations = styles[device]?.[state];
      const list = declarations ? declarationList(declarations) : '';
      return list ? [`[data-oe-id="${id}"]${STATE_SELECTORS[state]}{${list}}`] : [];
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
  const blocks: StyledBlock[] = [];
  if (isRecord(data)) collect(data.content, 0, { count: 0, ids: new Set() }, blocks);
  // State by state: a later state wins at equal specificity whatever device its rule comes from (a press also
  // matches :hover); within a state, the devices in their cascade order.
  return STATES.flatMap((state) =>
    COMPILE_ORDER.map(({ device, media }) => {
      const rules = rulesFor(blocks, device, state);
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

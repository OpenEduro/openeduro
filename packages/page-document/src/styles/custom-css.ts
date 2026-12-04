import {
  generate,
  lexer,
  parse,
  walk,
  type Atrule,
  type CssNode,
  type Declaration,
  type List,
  type Rule,
  type Selector,
} from 'css-tree';

/**
 * A creator's own CSS (PLAN 1.10 B4, ADR 0020 and 0026): a block's, scoped to the block, and the page's, scoped to the
 * page. The text is parsed with css-tree and the stylesheet is written again from the syntax tree only, never filtered
 * as text: escapes, comments and look-alike functions then cannot slip through. Everything is checked against
 * allowlists; whatever is refused is named with its line, so the editor can say so.
 */

export const CUSTOM_CSS_LIMITS = {
  /** Characters of a block's CSS for one device. */
  blockLength: 10_000,
  /** Characters of the page's CSS. */
  pageLength: 50_000,
  blockRules: 100,
  pageRules: 500,
  /** At-rules inside at-rules. */
  atRuleDepth: 3,
  /** Functional pseudo-classes inside each other (`:is(:has(…))`). */
  pseudoDepth: 2,
  /** Combinators in one selector. */
  combinators: 10,
  /** Selectors in one rule's list. */
  selectors: 20,
  /** Problems listed: past them the text is refused whole, so a crafted text cannot keep the parser busy. */
  problems: 50,
} as const;

/** Thrown when a text has too many problems to be worth reading further. */
class TooManyProblems extends Error {}

export type CssProblemReason =
  | 'syntax'
  | 'atRule'
  | 'property'
  | 'value'
  | 'selector'
  | 'unsafe'
  | 'length'
  | 'count'
  | 'complexity';

export interface CssProblem {
  line: number;
  reason: CssProblemReason;
  /** What was refused: a property, a selector, an at-rule's name, or a limit. */
  subject: string;
}

export interface SanitizedCss {
  css: string;
  /** Declarations written, towards the page's limit (ADR 0024). */
  declarations: number;
  problems: CssProblem[];
}

/** Grouping at-rules allowed; their contents are checked like the rest. Anything else is refused. */
const GROUPING_AT_RULES = new Set(['media', 'supports', 'container']);

/** Properties the browser knows that run code or load things: never allowed. */
const DENIED_PROPERTIES = new Set(['behavior', '-moz-binding', '-ms-behavior']);

/**
 * Functions a value may use. Anything that loads a resource or reads the document (`url`, `image-set`, `image`,
 * `element`, `cross-fade`, `attr`, `paint`, `expression`, `src`, `local`) is left out; a function written with an
 * escape (`\75rl(`) does not match its name here, so it is refused too.
 */
const ALLOWED_FUNCTIONS = new Set([
  'calc',
  'min',
  'max',
  'clamp',
  'round',
  'mod',
  'rem',
  'abs',
  'sign',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'pow',
  'sqrt',
  'hypot',
  'log',
  'exp',
  'var',
  'env',
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
  'color-mix',
  'light-dark',
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'repeating-linear-gradient',
  'repeating-radial-gradient',
  'repeating-conic-gradient',
  'translate',
  'translatex',
  'translatey',
  'translatez',
  'translate3d',
  'rotate',
  'rotatex',
  'rotatey',
  'rotatez',
  'rotate3d',
  'scale',
  'scalex',
  'scaley',
  'scalez',
  'scale3d',
  'skew',
  'skewx',
  'skewy',
  'matrix',
  'matrix3d',
  'perspective',
  'blur',
  'brightness',
  'contrast',
  'drop-shadow',
  'grayscale',
  'hue-rotate',
  'invert',
  'opacity',
  'saturate',
  'sepia',
  'cubic-bezier',
  'steps',
  'linear',
  'minmax',
  'repeat',
  'fit-content',
  'counter',
  'counters',
  'inset',
  'circle',
  'ellipse',
  'polygon',
  'rect',
  'xywh',
]);

const KEYFRAME_SELECTOR = /^(from|to|\d+(\.\d+)?%)(,(from|to|\d+(\.\d+)?%))*$/;
const IDENTIFIER = /^-?[a-z_][\w-]*$/i;
const CUSTOM_PROPERTY = /^--[\w-]+$/;
const PROPERTY = /^-?[a-z][a-z0-9-]*$/;

type Scope =
  { kind: 'block'; selector: string; namespace: string } | { kind: 'page'; namespace: string };

const PAGE_SCOPE = ':where(.oe-page)';
/**
 * The page's root itself (`html`, `body`, `:root`): one class's weight, so it wins over the blocks' base look, which
 * has none (`builder.css`); the root is no block, so no block's own style competes with it.
 */
const PAGE_ROOT = '.oe-page';

const lineOf = (node: CssNode | null | undefined) => node?.loc?.start.line ?? 1;
const itemsOf = <T>(list: List<T> | null | undefined): T[] => (list ? list.toArray() : []);
const childrenOf = (node: CssNode): CssNode[] =>
  'children' in node && node.children ? itemsOf(node.children as List<CssNode>) : [];

class Sanitizer {
  readonly problems: CssProblem[] = [];
  declarations = 0;
  private rules = 0;
  private readonly keyframes = new Set<string>();

  constructor(
    private readonly scope: Scope,
    private readonly maxRules: number,
  ) {}

  problem(node: CssNode | null | undefined, reason: CssProblemReason, subject: string) {
    this.report({ line: lineOf(node), reason, subject });
  }

  report(problem: CssProblem) {
    this.problems.push(problem);
    if (this.problems.length >= CUSTOM_CSS_LIMITS.problems) throw new TooManyProblems();
  }

  /** Keyframes defined in the text: their names, and the animations that use them, get the scope's namespace. */
  collectKeyframes(nodes: CssNode[]) {
    for (const node of nodes) {
      if (node.type !== 'Atrule' || node.name.toLowerCase() !== 'keyframes') continue;
      const name = node.prelude ? generate(node.prelude).trim() : '';
      if (IDENTIFIER.test(name)) this.keyframes.add(name);
    }
  }

  private namespaced(name: string) {
    return `${this.scope.namespace}-${name}`;
  }

  /** Writes a list of rules and at-rules again, within the limits. */
  rulesOf(nodes: CssNode[], depth: number): string {
    let css = '';
    for (const node of nodes) {
      if (node.type === 'Rule') css += this.rule(node);
      else if (node.type === 'Atrule') css += this.atRule(node, depth);
      // A part that could not be parsed (Raw) was reported by the parser.
    }
    return css;
  }

  private rule(node: Rule): string {
    if (this.rules >= this.maxRules) {
      if (!this.problems.some(({ reason }) => reason === 'count')) {
        this.problem(node, 'count', String(this.maxRules));
      }
      return '';
    }
    const selector = this.selectorList(node);
    if (!selector) return '';
    const declarations = this.declarationsOf(itemsOf(node.block.children));
    if (declarations.length === 0) return '';
    this.rules += 1;
    return `${selector}{${declarations.join(';')}}`;
  }

  private atRule(node: Atrule, depth: number): string {
    const name = node.name.toLowerCase();
    if (depth >= CUSTOM_CSS_LIMITS.atRuleDepth) {
      this.problem(node, 'complexity', `@${name}`);
      return '';
    }
    if (name === 'keyframes' && depth === 0) return this.keyframesOf(node);
    if (!GROUPING_AT_RULES.has(name) || !node.block) {
      this.problem(node, 'atRule', `@${name}`);
      return '';
    }
    const prelude = node.prelude ? generate(node.prelude) : '';
    if (prelude.includes('<')) {
      this.problem(node, 'unsafe', `@${name}`);
      return '';
    }
    if (!this.valueIsAllowed(node.prelude)) {
      this.problem(node, 'atRule', `@${name}`);
      return '';
    }
    const inner = this.rulesOf(itemsOf(node.block.children), depth + 1);
    return inner ? `@${name} ${prelude}{${inner}}` : '';
  }

  private keyframesOf(node: Atrule): string {
    const name = node.prelude ? generate(node.prelude).trim() : '';
    if (!IDENTIFIER.test(name) || !node.block) {
      this.problem(node, 'atRule', '@keyframes');
      return '';
    }
    let frames = '';
    for (const frame of itemsOf(node.block.children)) {
      if (frame.type !== 'Rule') continue;
      const selector = generate(frame.prelude).toLowerCase();
      if (!KEYFRAME_SELECTOR.test(selector)) {
        this.problem(frame, 'selector', selector);
        continue;
      }
      const declarations = this.declarationsOf(itemsOf(frame.block.children));
      if (declarations.length > 0) frames += `${selector}{${declarations.join(';')}}`;
    }
    return frames ? `@keyframes ${this.namespaced(name)}{${frames}}` : '';
  }

  /** Whether a value (or an at-rule's prelude) uses only allowed functions and no URL. */
  private valueIsAllowed(value: CssNode | null | undefined): boolean {
    if (!value) return true;
    let allowed = true;
    walk(value, (node) => {
      if (node.type === 'Url' || node.type === 'Raw') allowed = false;
      // `selector()` belongs to @supports; its argument is a selector, never a resource.
      if (
        node.type === 'Function' &&
        !ALLOWED_FUNCTIONS.has(node.name.toLowerCase()) &&
        node.name.toLowerCase() !== 'selector'
      ) {
        allowed = false;
      }
    });
    return allowed;
  }

  declarationsOf(nodes: CssNode[]): string[] {
    const written: string[] = [];
    for (const node of nodes) {
      if (node.type === 'Declaration') {
        const declaration = this.declaration(node);
        if (declaration) written.push(declaration);
      } else if (node.type === 'Atrule' || node.type === 'Rule') {
        this.problem(node, 'syntax', node.type === 'Atrule' ? `@${node.name}` : '');
      }
    }
    return written;
  }

  private declaration(node: Declaration): string | null {
    const property = node.property;
    const custom = CUSTOM_PROPERTY.test(property);
    const name = property.toLowerCase();
    if (
      !custom &&
      (!PROPERTY.test(property) || DENIED_PROPERTIES.has(name) || !lexer.getProperty(name))
    ) {
      this.problem(node, 'property', property);
      return null;
    }
    if (!this.valueIsAllowed(node.value)) {
      this.problem(node, 'value', property);
      return null;
    }
    // A value with var() is only known in the browser; its functions were checked above.
    if (!custom && !usesVar(node.value) && lexer.matchProperty(name, node.value).error) {
      this.problem(node, 'value', property);
      return null;
    }
    if (name === 'animation' || name === 'animation-name') {
      walk(node.value, (part) => {
        if (part.type === 'Identifier' && this.keyframes.has(part.name)) {
          part.name = this.namespaced(part.name);
        }
      });
    }
    const text = generate(node);
    if (text.includes('<')) {
      this.problem(node, 'unsafe', property);
      return null;
    }
    this.declarations += 1;
    return text;
  }

  /** A rule's selectors, each scoped; null when none is left. */
  private selectorList(node: Rule): string | null {
    if (node.prelude.type !== 'SelectorList') {
      this.problem(node, 'syntax', '');
      return null;
    }
    const selectors = itemsOf(node.prelude.children).filter(
      (child): child is Selector => child.type === 'Selector',
    );
    if (selectors.length > CUSTOM_CSS_LIMITS.selectors) {
      this.problem(node, 'complexity', String(CUSTOM_CSS_LIMITS.selectors));
      return null;
    }
    const scoped = selectors.flatMap((selector) => {
      const text = this.scoped(selector, node);
      return text === null ? [] : [text];
    });
    return scoped.length > 0 ? scoped.join(',') : null;
  }

  private scoped(selector: Selector, rule: Rule): string | null {
    const original = generate(selector);
    if (original.includes('<')) {
      this.problem(rule, 'unsafe', original);
      return null;
    }
    const parts = itemsOf(selector.children);
    if (
      pseudoDepth(selector) > CUSTOM_CSS_LIMITS.pseudoDepth ||
      parts.filter((part) => part.type === 'Combinator').length > CUSTOM_CSS_LIMITS.combinators
    ) {
      this.problem(rule, 'complexity', original);
      return null;
    }
    const text =
      this.scope.kind === 'block' ? scopeToBlock(parts, this.scope.selector) : scopeToPage(parts);
    if (text === null) this.problem(rule, 'selector', original);
    return text;
  }
}

function usesVar(value: CssNode): boolean {
  let found = false;
  walk(value, (node) => {
    if (node.type === 'Function' && node.name.toLowerCase() === 'var') found = true;
  });
  return found;
}

/** How deeply functional pseudo-classes (`:is`, `:where`, `:has`, `:not`) nest in a selector. */
function pseudoDepth(node: CssNode, depth = 0): number {
  const inner = node.type === 'PseudoClassSelector' && node.children ? depth + 1 : depth;
  return childrenOf(node).reduce(
    (deepest, child) => Math.max(deepest, pseudoDepth(child, inner)),
    inner,
  );
}

const isNesting = (part: CssNode) =>
  part.type === 'NestingSelector' ||
  (part.type === 'PseudoClassSelector' && part.name.toLowerCase() === 'scope' && !part.children);

const containsNesting = (part: CssNode) => {
  let found = false;
  walk(part, (node) => {
    if (node.type === 'NestingSelector') found = true;
  });
  return found;
};

/** The selector's compounds and the combinators between them. */
function compoundsOf(parts: CssNode[]): { compounds: CssNode[][]; combinators: string[] } {
  const compounds: CssNode[][] = [[]];
  const combinators: string[] = [];
  for (const part of parts) {
    if (part.type === 'Combinator') {
      combinators.push(part.name);
      compounds.push([]);
    } else {
      compounds[compounds.length - 1]?.push(part);
    }
  }
  return { compounds, combinators };
}

const INSIDE = new Set([' ', '>']);

/**
 * A block's selector: `&` (or `:scope`) is the block; a selector without it is inside the block. The element it
 * styles must be the block or inside it: after the block, only descendant and child combinators.
 */
function scopeToBlock(parts: CssNode[], scope: string): string | null {
  // `&` inside a functional pseudo-class (`:is(&)`) is not followed.
  if (parts.some((part) => part.type === 'PseudoClassSelector' && containsNesting(part))) {
    return null;
  }
  const write = (part: CssNode) => (isNesting(part) ? scope : generate(part));
  if (!parts.some(isNesting)) {
    const [first] = parts;
    if (first?.type === 'Combinator') {
      return INSIDE.has(first.name) ? `${scope}${parts.map(write).join('')}` : null;
    }
    return `${scope} ${parts.map(write).join('')}`;
  }
  const { compounds, combinators } = compoundsOf(parts);
  const lastScoped = compounds.findLastIndex((compound) => compound.some(isNesting));
  if (combinators.slice(lastScoped).some((combinator) => !INSIDE.has(combinator))) return null;
  return parts.map(write).join('');
}

const PAGE_ROOTS = new Set(['html', 'body']);

function isPageRoot(compound: CssNode[] | undefined): boolean {
  const [only] = compound ?? [];
  if (!only || compound?.length !== 1) return false;
  if (only.type === 'TypeSelector') return PAGE_ROOTS.has(only.name.toLowerCase());
  return (
    only.type === 'PseudoClassSelector' && only.name.toLowerCase() === 'root' && !only.children
  );
}

/**
 * The page's selector, inside the page's root without adding specificity; `html`, `body` and `:root` at its start
 * are the page's root itself. `&` has no meaning here.
 */
function scopeToPage(parts: CssNode[]): string | null {
  if (parts.some(containsNesting)) return null;
  const { compounds, combinators } = compoundsOf(parts);
  let start = 0;
  while (start < compounds.length && isPageRoot(compounds[start])) {
    if (start > 0 && combinators[start - 1] !== ' ') return null;
    start += 1;
  }
  if (start === compounds.length) return PAGE_ROOT;
  // A selector starting with a combinator (`> a`, `~ a`) is relative to the page: only inside it.
  const leading = start === 0 && compounds[0]?.length === 0;
  if (leading) start = 1;
  // What follows the page's root must be inside it.
  const joiner = start === 0 ? ' ' : (combinators[start - 1] ?? ' ');
  if (!INSIDE.has(joiner)) return null;
  const rest = compounds
    .slice(start)
    .map((compound, index) => {
      const text = compound.map((part) => generate(part)).join('');
      return index === 0 ? text : `${combinators[start + index - 1] ?? ' '}${text}`;
    })
    .join('');
  return `${PAGE_SCOPE}${joiner}${rest}`;
}

/** Parses the text and writes it again; a block's CSS may be declarations only, for the block itself. */
function write(
  text: string,
  scope: Scope,
  sanitizer: Sanitizer,
  options: Parameters<typeof parse>[1],
): string {
  const declarationsOnly =
    scope.kind === 'block' && !text.includes('{') && !text.trimStart().startsWith('@');
  if (declarationsOnly) {
    const declarations = sanitizer.declarationsOf(
      childrenOf(parse(text, { ...options, context: 'declarationList' })),
    );
    return declarations.length > 0 ? `${scope.selector}{${declarations.join(';')}}` : '';
  }
  const nodes = childrenOf(parse(text, options));
  sanitizer.collectKeyframes(nodes);
  return sanitizer.rulesOf(nodes, 0);
}

function sanitize(text: string, scope: Scope, maxLength: number, maxRules: number): SanitizedCss {
  if (text.trim() === '') return { css: '', declarations: 0, problems: [] };
  if (text.length > maxLength) {
    return {
      css: '',
      declarations: 0,
      problems: [{ line: 1, reason: 'length', subject: String(maxLength) }],
    };
  }
  const sanitizer = new Sanitizer(scope, maxRules);
  const options = {
    positions: true,
    parseCustomProperty: true,
    onParseError: (error: { line: number }) =>
      sanitizer.report({ line: error.line, reason: 'syntax', subject: '' }),
  };
  let css: string;
  try {
    css = write(text, scope, sanitizer, options);
  } catch (error) {
    if (!(error instanceof TooManyProblems)) throw error;
    return {
      css: '',
      declarations: 0,
      problems: sanitizer.problems.sort((a, b) => a.line - b.line),
    };
  }
  const problems = sanitizer.problems.sort((a, b) => a.line - b.line);
  // The stylesheet goes into a raw-text <style>: it never holds a `<` (each part was checked already).
  if (css.includes('<')) return { css: '', declarations: 0, problems };
  return { css, declarations: css ? sanitizer.declarations : 0, problems };
}

/** A block's own CSS: `scope` is the block's selector, built from its checked id; `namespace` names its keyframes. */
export function sanitizeBlockCss(text: string, scope: string, namespace: string): SanitizedCss {
  return sanitize(
    text,
    { kind: 'block', selector: scope, namespace },
    CUSTOM_CSS_LIMITS.blockLength,
    CUSTOM_CSS_LIMITS.blockRules,
  );
}

/**
 * The page's CSS, inside the page's root without adding specificity (`:where(.oe-page)`), so the blocks' own styles
 * win over it; the root itself is `.oe-page`.
 */
export function sanitizePageCss(text: string, namespace: string): SanitizedCss {
  return sanitize(
    text,
    { kind: 'page', namespace },
    CUSTOM_CSS_LIMITS.pageLength,
    CUSTOM_CSS_LIMITS.pageRules,
  );
}

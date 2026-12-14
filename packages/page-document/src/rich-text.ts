import { parseDocument } from 'htmlparser2';
import { createElement, Fragment, isValidElement, type ReactNode } from 'react';
import { safeHref } from './content';

/**
 * Creator rich text (PLAN 1.10 B2, ADR 0022): the HTML the editor (Puck's rich text, tiptap) stores, rendered as
 * React elements through an allowlist. Nothing is ever set as HTML, so a stored page cannot add a script, an event
 * handler, a style or an unsafe link, whatever its text says. Usable on the server and in the browser.
 */
export const RICH_TEXT_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'u',
  's',
  'code',
  'a',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
] as const;
/** Headings, kept only where asked for: a product's or course's long description (ADR 0035), not the builder. */
export const RICH_TEXT_HEADINGS = ['h2', 'h3'] as const;
type RichTextTag = (typeof RICH_TEXT_TAGS)[number] | (typeof RICH_TEXT_HEADINGS)[number];

/** What a place's rich text may hold beyond the builder's allowlist. */
export interface RichTextOptions {
  /** Keep the headings H2 and H3. */
  headings?: boolean;
}

/** Older ways of writing the same thing. */
const RENAMED: Readonly<Record<string, RichTextTag>> = { b: 'strong', i: 'em' };

/** Dropped together with everything inside them; any other unknown element keeps its text. */
const DROPPED = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'img',
  'picture',
  'svg',
  'math',
  'template',
  'noscript',
  'object',
  'embed',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'video',
  'audio',
  'canvas',
  'head',
  'title',
  'meta',
  'link',
  'base',
]);

/** A rich text is a few paragraphs; a bigger one is refused rather than parsed. */
const MAX_LENGTH = 100_000;
/** Deeper nesting keeps its text but loses its elements. */
const MAX_DEPTH = 64;

type DomNode = ReturnType<typeof parseDocument>['children'][number];
type DomElement = Extract<DomNode, { attribs: Record<string, string> }>;

/** Elements that cannot sit inside a paragraph or an inline element: a browser would move them out. */
const BLOCKS: ReadonlySet<RichTextTag> = new Set([
  'p',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
]);
/** Elements whose content is inline only. */
const INLINE_CONTENT: ReadonlySet<RichTextTag> = new Set([
  'p',
  'h2',
  'h3',
  'pre',
  'strong',
  'em',
  'u',
  's',
  'code',
  'a',
]);

/** Where a node sits, so the result nests the way a browser parses it (and React renders it without warnings). */
interface Context {
  headings: boolean;
  inline: boolean;
  inLink: boolean;
  inList: boolean;
}

/** The rich text after the allowlist: text, or an allowed element with its only allowed attributes. */
type CleanNode = string | CleanElement;
interface CleanElement {
  tag: RichTextTag;
  attributes: Readonly<Record<string, string>> | null;
  children: CleanNode[];
}

function isElement(node: DomNode): node is DomElement {
  return node.type === 'tag' || node.type === 'script' || node.type === 'style';
}

/** The text of a node and everything inside it, without dropped elements. Iterative: nesting can be very deep. */
function textOf(root: DomNode): string {
  let text = '';
  const stack: DomNode[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'text') text += node.data;
    else if (isElement(node) && !DROPPED.has(node.name)) {
      for (const child of [...node.children].reverse()) stack.push(child);
    }
  }
  return text;
}

function tagOf(name: string, headings: boolean): RichTextTag | undefined {
  if (Object.hasOwn(RENAMED, name)) return RENAMED[name];
  const heading = headings ? RICH_TEXT_HEADINGS.find((tag) => tag === name) : undefined;
  return heading ?? RICH_TEXT_TAGS.find((tag) => tag === name);
}

function linkAttributesOf(node: DomElement): Record<string, string> | null {
  const href = safeHref(node.attribs.href);
  if (!href) return null;
  return node.attribs.target === '_blank'
    ? { href, target: '_blank', rel: 'noopener noreferrer' }
    : { href };
}

function cleanNodes(nodes: readonly DomNode[], depth: number, context: Context): CleanNode[] {
  return nodes.flatMap((node) => cleanNode(node, depth, context));
}

function cleanNode(node: DomNode, depth: number, context: Context): CleanNode[] {
  if (node.type === 'text') return [node.data];
  // Comments, CDATA and doctypes are not text of the page.
  if (!isElement(node) || DROPPED.has(node.name)) return [];
  if (depth > MAX_DEPTH) return [textOf(node)];
  const tag = tagOf(node.name, context.headings);
  const attributes = tag === 'a' ? linkAttributesOf(node) : null;
  const unwrapped =
    !tag ||
    (BLOCKS.has(tag) && context.inline) ||
    (tag === 'li' && !context.inList) ||
    // A link to an unsafe address keeps its text, without the link; so does a link inside a link.
    (tag === 'a' && (!attributes || context.inLink));
  if (unwrapped) return cleanNodes(node.children, depth + 1, context);
  if (tag === 'br') return [{ tag, attributes: null, children: [] }];
  const children = cleanNodes(node.children, depth + 1, {
    headings: context.headings,
    inline: context.inline || INLINE_CONTENT.has(tag),
    inLink: context.inLink || tag === 'a',
    inList: tag === 'ul' || tag === 'ol',
  });
  return [{ tag, attributes, children }];
}

function clean(html: unknown, { headings = false }: RichTextOptions = {}): CleanNode[] {
  if (typeof html !== 'string' || html.trim() === '' || html.length > MAX_LENGTH) return [];
  return cleanNodes(parseDocument(html).children, 0, {
    headings,
    inline: false,
    inLink: false,
    inList: false,
  });
}

function toReact(node: CleanNode): ReactNode {
  return typeof node === 'string'
    ? node
    : createElement(node.tag, node.attributes, ...node.children.map(toReact));
}

/** Escaped as React escapes text and attribute values. */
const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
};
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);

function toHtml(node: CleanNode): string {
  if (typeof node === 'string') return escapeHtml(node);
  const attributes = Object.entries(node.attributes ?? {})
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
  if (node.tag === 'br') return '<br/>';
  return `<${node.tag}${attributes}>${node.children.map(toHtml).join('')}</${node.tag}>`;
}

/** The rich text as React elements, or nothing for an empty, missing, oversized or non-text value. */
export function renderRichText(html: unknown, options?: RichTextOptions): ReactNode {
  const nodes = clean(html, options);
  return nodes.length > 0 ? createElement(Fragment, null, ...nodes.map(toReact)) : null;
}

/**
 * The same rich text as HTML text, for a place that takes HTML: the editor's in-place editor sets the stored HTML
 * as HTML before it loads, so a page is cleaned before the editor gets it. Empty for anything that is not text.
 */
export function sanitizeRichTextHtml(html: unknown, options?: RichTextOptions): string {
  return clean(html, options).map(toHtml).join('');
}

/**
 * A block's rich text prop: stored text through the allowlist; in the editor, Puck passes its in-place editor as an
 * element, which renders as it is. Anything else renders nothing.
 */
export function richTextNode(value: unknown): ReactNode {
  if (typeof value === 'string') return renderRichText(value);
  return isValidElement(value) ? value : null;
}

/**
 * A block's text prop edited in place (a heading, a button's label): stored text as text; in the editor, Puck's
 * in-place editor as it is. Anything else renders nothing.
 */
export function inlineTextNode(value: unknown): ReactNode {
  if (typeof value === 'string') return value;
  return isValidElement(value) ? value : null;
}

/**
 * The rich text's words without its markup, for search engines' structured data (an FAQ's answer): what the allowlist
 * keeps, entities decoded, blocks and line breaks apart by a space.
 */
export function richTextPlain(html: unknown): string {
  const flat = (node: CleanNode): string =>
    typeof node === 'string'
      ? node
      : `${node.children.map(flat).join('')}${BLOCKS.has(node.tag) || node.tag === 'br' ? ' ' : ''}`;
  return clean(html).map(flat).join('').replace(/\s+/g, ' ').trim();
}

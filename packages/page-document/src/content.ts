/**
 * What a stored page says, checked before it reaches the HTML (PLAN 1.9, ADR 0019): a page is creator content kept
 * as JSON, so every link, heading level and metadata value is treated as untrusted.
 */

const LINK_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

/**
 * A link target that is safe to render: http(s), mailto, a path on this site or an anchor. Scripts (`javascript:`,
 * `data:`) and protocol-relative addresses (`//`, and `/\`, which browsers read the same way) are refused.
 */
export function safeHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // Browsers drop tabs and line breaks anywhere in a URL: "/\t/evil.example" is "//evil.example" to them.
  const href = value.replace(/[\t\n\r]/g, '').trim();
  if (href.startsWith('#')) return href;
  if (href.startsWith('/')) return /^\/[/\\]/.test(href) ? undefined : href;
  try {
    const url = new URL(href);
    return LINK_SCHEMES.has(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Text from a stored page; anything else (an object, a number) renders as nothing. React escapes the text itself. */
export function plainText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export const HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

/** The semantic level of a heading; its size per device is set separately and is only visual. */
export function headingLevel(value: unknown): HeadingLevel {
  return HEADING_LEVELS.find((level) => level === value) ?? 'h2';
}

/** Longer texts are cut: search engines show about this much, and a stored page must not bloat the head. */
const TITLE_MAX_LENGTH = 70;
const DESCRIPTION_MAX_LENGTH = 160;

function text(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  // By code points, so an emoji is never split in half.
  return trimmed ? Array.from(trimmed).slice(0, maxLength).join('') : undefined;
}

/** The page's `<title>` and meta description from the root of the stored page. */
export function pageMetadata(root: unknown): { title?: string; description?: string } {
  const source = typeof root === 'object' && root !== null ? (root as Record<string, unknown>) : {};
  const title = text(source.title, TITLE_MAX_LENGTH);
  const description = text(source.description, DESCRIPTION_MAX_LENGTH);
  return { ...(title ? { title } : {}), ...(description ? { description } : {}) };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Text cut to a length by code points, so an emoji is never split in half. A code point takes at most two UTF-16
 * units, so only the start of a huge text is read.
 */
const cut = (value: unknown, maxLength: number): string =>
  Array.from(plainText(value).slice(0, maxLength * 2))
    .slice(0, maxLength)
    .join('');

/** The elements a container may be; `main` is the page itself, and nothing else is offered. */
export const CONTAINER_TAGS = [
  'section',
  'article',
  'aside',
  'nav',
  'header',
  'footer',
  'div',
] as const;
export type ContainerTag = (typeof CONTAINER_TAGS)[number];

export function containerTag(value: unknown): ContainerTag {
  return CONTAINER_TAGS.find((tag) => tag === value) ?? 'div';
}

/**
 * Containers whose name screen readers announce, as a landmark (a `section` becomes one only when named). A header
 * or footer is the page's banner or footer, and a `div` must not be named (WAI-ARIA: generic role).
 */
export const LABELLED_CONTAINER_TAGS = ['section', 'article', 'aside', 'nav'] as const;

/** A container's name for screen readers, or none. */
export function containerLabel(tag: unknown, label: unknown): string | undefined {
  if (!LABELLED_CONTAINER_TAGS.some((labelled) => labelled === tag)) return undefined;
  return plainText(label).trim() || undefined;
}

/** `rel` values a creator may add to a link (search engines: paid or user-made links, not to be followed). */
export const LINK_RELS = ['nofollow', 'sponsored', 'ugc'] as const;

/**
 * A link's attributes from a stored page: a safe address or no link at all; a new tab always with `noopener
 * noreferrer`, so the opened page cannot reach back to this one.
 */
export function linkAttributes({
  href,
  newTab,
  rel,
}: {
  href: unknown;
  newTab: unknown;
  rel: unknown;
}): { href?: string; target?: '_blank'; rel?: string } {
  const target = safeHref(href);
  if (!target) return {};
  const chosen = Array.isArray(rel) ? LINK_RELS.filter((value) => rel.includes(value)) : [];
  const blank = newTab === true;
  const all = [...chosen, ...(blank ? ['noopener', 'noreferrer'] : [])];
  return {
    href: target,
    ...(blank ? { target: '_blank' as const } : {}),
    ...(all.length > 0 ? { rel: all.join(' ') } : {}),
  };
}

/** What a table holds at most; the editor offers no more. */
export const TABLE_LIMITS = { rows: 200, columns: 20 } as const;
const MAX_CELL_LENGTH = 500;
const MAX_CAPTION_LENGTH = 200;

export interface TableData {
  caption: string;
  /** The first row holds the column headers. */
  headerRow: boolean;
  /** The first cell of every row is that row's header. */
  headerColumn: boolean;
  /** Text cells, every row as wide as the widest. */
  rows: string[][];
}

/** A table from a stored page: text cells only, at most 200 rows of 20 cells. */
export function tableData(raw: unknown): TableData {
  const source = isRecord(raw) ? raw : {};
  const rows = Array.isArray(source.rows)
    ? source.rows
        .slice(0, TABLE_LIMITS.rows)
        .map((row) =>
          isRecord(row) && Array.isArray(row.cells)
            ? row.cells
                .slice(0, TABLE_LIMITS.columns)
                .map((cell) => (isRecord(cell) ? cut(cell.text, MAX_CELL_LENGTH) : ''))
            : [],
        )
    : [];
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  return {
    caption: cut(source.caption, MAX_CAPTION_LENGTH).trim(),
    headerRow: source.headerRow === true,
    headerColumn: source.headerColumn === true,
    rows: rows.map((row) => [...row, ...Array<string>(width - row.length).fill('')]),
  };
}

/** What a definition list holds at most; the editor offers no more. */
export const MAX_DEFINITIONS = 100;

/** The terms and descriptions of a definition list, as text, at most 100. */
export function definitionItems(raw: unknown): { term: string; description: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isRecord)
    .slice(0, MAX_DEFINITIONS)
    .map((item) => ({
      term: cut(item.term, MAX_CELL_LENGTH),
      description: cut(item.description, MAX_CELL_LENGTH),
    }));
}

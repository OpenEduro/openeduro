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

export const HEADING_LEVELS = ['h1', 'h2', 'h3'] as const;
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

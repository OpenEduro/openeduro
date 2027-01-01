/**
 * Rules of the pages module (PLAN 4, ADR 0027). Browser-safe: the panel's forms show the same rules inline through
 * `@openeduro/pages/rules`, and the module checks them again.
 */

export const PAGE_NAME_MIN_LENGTH = 2;
export const PAGE_NAME_MAX_LENGTH = 120;

/** `/`, or up to three segments of lower-case letters, digits and inner hyphens. */
const PATH_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PAGE_PATH_MAX_SEGMENTS = 3;
export const PAGE_PATH_SEGMENT_MAX_LENGTH = 60;
export const PAGE_PATH_MAX_LENGTH = 1 + PAGE_PATH_MAX_SEGMENTS * (PAGE_PATH_SEGMENT_MAX_LENGTH + 1);

/**
 * First segments the app itself serves on the platform's address: the panel, the API, the student area (2.3), page
 * images, previews, sign-in, the checkout and its ThankYou page (PLAN 3) and the like. Agreed with the student area's
 * routes. `products` came with the product pages (ADR 0041).
 */
export const RESERVED_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'booking',
  'c',
  'checkout',
  'courses',
  'dev',
  'forgot-password',
  'icon',
  'learn',
  'login',
  'media',
  'new-password',
  'preview',
  'products',
  'register',
  'thank-you',
]);

export type PagePathProblem = 'invalid' | 'reserved';

/** Only the start of what was typed is read: a longer address is never valid anyway. */
export const PAGE_PATH_INPUT_MAX_LENGTH = 1000;

/**
 * An address as typed, with one leading slash and none at the end; empty when nothing was typed. Linear in its input
 * (a regular expression for the trailing slashes would be quadratic on a long run of them).
 */
export function normalizePagePath(input: string): string {
  const trimmed = input.slice(0, PAGE_PATH_INPUT_MAX_LENGTH).trim();
  if (trimmed === '') return '';
  let start = 0;
  let end = trimmed.length;
  while (start < end && trimmed[start] === '/') start += 1;
  while (end > start && trimmed[end - 1] === '/') end -= 1;
  return `/${trimmed.slice(start, end)}`;
}

/** What is wrong with a normalized address, or null when a page may have it. */
export function pagePathProblem(path: string): PagePathProblem | null {
  if (path === '/') return null;
  if (!path.startsWith('/') || path.length > PAGE_PATH_MAX_LENGTH) return 'invalid';
  const segments = path.slice(1).split('/');
  const valid =
    segments.length <= PAGE_PATH_MAX_SEGMENTS &&
    segments.every(
      (segment) => segment.length <= PAGE_PATH_SEGMENT_MAX_LENGTH && PATH_SEGMENT.test(segment),
    );
  if (!valid) return 'invalid';
  return RESERVED_PATH_SEGMENTS.has(segments[0] ?? '') ? 'reserved' : null;
}

/** What a sales page sells (ADR 0043): a course or a product, by its id. The module never looks into either. */
export const PAGE_ITEM_KINDS = ['course', 'product'] as const;
export interface PageItem {
  kind: (typeof PAGE_ITEM_KINDS)[number];
  id: string;
}

/** Starting points of a new page (mockup PagesList's empty state). */
export const PAGE_TEMPLATES = ['blank', 'sales', 'signup', 'about'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

/** The languages of the templates' text: the platform's language. */
export const PAGE_LANGUAGES = ['pl', 'en'] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

/**
 * A page that was never published is a draft; a published one is `published`, or `changed` when its draft has
 * changes not published yet.
 */
export const PAGE_STATUSES = ['draft', 'published', 'changed'] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

/** Published versions kept per page; older ones are deleted when a new one is published. */
export const PAGE_VERSIONS_KEPT = 20;

/**
 * Text compared by search: lowercase, without diacritics; `ł` has no decomposition, so it is mapped by hand. Cut to
 * a name's length: some letters decompose into several (a Hangul syllable into three), and the column is a name's.
 */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .slice(0, PAGE_NAME_MAX_LENGTH);
}

/**
 * The address a new page gets from its name (dialog "Nowa strona"): one segment of the search text, with every run of
 * other characters as one dash, cut to the longest segment. A name without letters or digits gives `''`; anything
 * else passes `pagePathProblem`, unless its segment is reserved.
 */
export function pagePathFromName(name: string): string {
  const segment = searchKey(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, PAGE_PATH_SEGMENT_MAX_LENGTH)
    .replace(/-$/, '');
  return segment === '' ? '' : `/${segment}`;
}

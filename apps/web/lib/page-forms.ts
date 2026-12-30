// Browser-safe: client forms import this file, so it takes only types from the pages module and its rules.
import type { NewPageInput, PageSettingsInput } from '@openeduro/pages';
import {
  PAGE_ITEM_KINDS,
  PAGE_NAME_MAX_LENGTH,
  PAGE_NAME_MIN_LENGTH,
  PAGE_TEMPLATES,
  normalizePagePath,
  pagePathFromName,
  pagePathProblem,
  type PageItem,
  type PageLanguage,
  type PageTemplate,
} from '@openeduro/pages/rules';

// What the page screens (PLAN 4, mockups PagesList and Builder) show for each field and each refusal of the pages
// module. Messages live under `web.pages.errors`; these helpers only pick the key and its ICU values. The module
// checks everything again.

export type PageErrorKey =
  | 'required'
  | 'minLength'
  | 'maxLength'
  | 'pathFormat'
  | 'pathReserved'
  | 'pathTaken'
  | 'itemTaken'
  | 'itemGone'
  | 'invalid';

export interface PageFieldError {
  key: PageErrorKey;
  values?: Record<string, number>;
}

export type PageFieldErrors<F extends string = string> = Partial<Record<F, PageFieldError>>;

function only<F extends string>(errors: Record<F, PageFieldError | undefined>): PageFieldErrors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as PageFieldErrors<F>;
}

function nameError(value: string): PageFieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < PAGE_NAME_MIN_LENGTH) {
    return { key: 'minLength', values: { min: PAGE_NAME_MIN_LENGTH } };
  }
  if (text.length > PAGE_NAME_MAX_LENGTH) {
    return { key: 'maxLength', values: { max: PAGE_NAME_MAX_LENGTH, count: text.length } };
  }
  return undefined;
}

function pathError(value: string): PageFieldError | undefined {
  const path = normalizePagePath(value);
  if (path === '') return { key: 'required' };
  const problem = pagePathProblem(path);
  if (problem === 'reserved') return { key: 'pathReserved', values: {} };
  return problem ? { key: 'pathFormat' } : undefined;
}

export interface PageSettingsValues {
  name: string;
  path: string;
  /** The course or product the page sells, as `itemValue` writes it (ADR 0043); empty for none. */
  item: string;
}

/** A course or product as a form and a page's blocks name it: `course:<id>`. */
export const itemValue = ({ kind, id }: PageItem) => `${kind}:${id}`;

/** The item a form names; null for an empty or an unknown name (the module checks the id). */
export function pageItemOf(value: string): PageItem | null {
  const [kind, id] = value.split(':');
  const known = PAGE_ITEM_KINDS.find((each) => each === kind);
  return known && id ? { kind: known, id } : null;
}

export interface NewPageValues extends PageSettingsValues {
  template: string;
}

export function pageSettingsErrors(
  values: Pick<PageSettingsValues, 'name' | 'path'>,
): PageFieldErrors<'name' | 'path'> {
  return only({ name: nameError(values.name), path: pathError(values.path) });
}

export const newPageErrors = (values: NewPageValues): PageFieldErrors<'name' | 'path'> =>
  pageSettingsErrors(values);

/**
 * A new page's values after its name changes. The address follows the name while it is empty or still the one built
 * from the name; once the creator types another address, it stays.
 */
export function newPageName(values: NewPageValues, name: string): NewPageValues {
  const follows = values.path === '' || values.path === pagePathFromName(values.name);
  return { ...values, name, path: follows ? pagePathFromName(name) : values.path };
}

const templateOf = (value: string): PageTemplate =>
  PAGE_TEMPLATES.find((template) => template === value) ?? 'blank';

/** Only the sales page shows what it sells, and the sign-up page gives a free product (ADR 0044). */
export const templateSells = (template: string): boolean =>
  template === 'sales' || template === 'signup';

/** What `createPage` gets: the page's text starts in the platform's language. */
export function newPagePayload(values: NewPageValues, language: PageLanguage): NewPageInput {
  return {
    name: values.name.trim(),
    path: normalizePagePath(values.path),
    template: templateOf(values.template),
    language,
    item: templateSells(values.template) ? pageItemOf(values.item) : null,
  };
}

export function pageSettingsPayload(values: PageSettingsValues): PageSettingsInput {
  return {
    name: values.name.trim(),
    path: normalizePagePath(values.path),
    item: pageItemOf(values.item),
  };
}

// ---- Refusals --------------------------------------------------------------------------------------------------

export type PageNotice =
  'conflict' | 'notFound' | 'invalidDocument' | 'invalidImage' | 'unexpected';

/** How a refused action is shown: under fields, as a hosted edition's limit, or as a notice. */
export type PageFailure =
  | { kind: 'fields'; fields: PageFieldErrors }
  | { kind: 'limit'; used: number; limit: number }
  | { kind: 'notice'; notice: PageNotice };

const UNEXPECTED: PageFailure = { kind: 'notice', notice: 'unexpected' };

const NOTICES: Readonly<Record<string, PageNotice>> = {
  conflict: 'conflict',
  'not-found': 'notFound',
  'invalid-document': 'invalidDocument',
  'invalid-image': 'invalidImage',
};

/** An error's own fields, when it is the named error (checked by name: this file cannot import the classes). */
function errorNamed(error: unknown, name: string): Record<string, unknown> | null {
  return error instanceof Error && error.name === name
    ? (error as Error & Record<string, unknown>)
    : null;
}

/** Turns what a pages action caught (PageError, UsageLimitReached, ZodError or anything else) into its view. */
export function pageFailure(error: unknown): PageFailure {
  const refusal = errorNamed(error, 'PageError');
  if (refusal) {
    if (refusal.code === 'path-taken') {
      return { kind: 'fields', fields: { path: { key: 'pathTaken' } } };
    }
    if (refusal.code === 'item-taken') {
      return { kind: 'fields', fields: { item: { key: 'itemTaken' } } };
    }
    if (refusal.code === 'invalid-item') {
      return { kind: 'fields', fields: { item: { key: 'itemGone' } } };
    }
    const notice =
      typeof refusal.code === 'string' && Object.hasOwn(NOTICES, refusal.code)
        ? NOTICES[refusal.code]
        : undefined;
    return notice ? { kind: 'notice', notice } : UNEXPECTED;
  }
  const limit = errorNamed(error, 'UsageLimitReached');
  if (limit && typeof limit.used === 'number' && typeof limit.limit === 'number') {
    return { kind: 'limit', used: limit.used, limit: limit.limit };
  }
  const issues = errorNamed(error, 'ZodError')?.issues;
  if (Array.isArray(issues)) {
    const fields = Object.fromEntries(
      (issues as { path: readonly PropertyKey[] }[])
        .map((issue) => issue.path[0])
        .filter((field): field is string => typeof field === 'string')
        .map((field) => [field, { key: 'invalid' } satisfies PageFieldError]),
    );
    return Object.keys(fields).length > 0 ? { kind: 'fields', fields } : UNEXPECTED;
  }
  return UNEXPECTED;
}

// ---- Addresses and times ---------------------------------------------------------------------------------------

/** Pages per page of the list (mockup PagesList). */
export const PAGE_LIST_PAGE_SIZE = 5;

/** A page's public address on the platform's own host. */
export function pageUrl(platformHost: string, path: string, protocol: 'http' | 'https'): string {
  return `${protocol}://${platformHost}${path}`;
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];

/** "Zapisano 12 s temu": how long ago, in the largest whole unit, for `Intl.RelativeTimeFormat`. */
export function savedAgo(
  savedAt: Date,
  now: Date,
): { value: number; unit: Intl.RelativeTimeFormatUnit } {
  const seconds = Math.max(0, Math.round((now.getTime() - savedAt.getTime()) / 1000));
  for (const [unit, size] of UNITS) {
    if (seconds >= size) return { value: -Math.floor(seconds / size), unit };
  }
  return { value: -seconds, unit: 'second' };
}

/**
 * Whether two JSON values are the same, whatever the order of their objects' keys (the database keeps a page's
 * document with its keys reordered): the editor checks whether a save whose answer was lost reached the server.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameJson(item, b[index]))
    );
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return (
    keysA.length === keysB.length &&
    keysA.every(
      (key) =>
        Object.hasOwn(b, key) &&
        sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  );
}

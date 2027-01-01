// The products panel's list actions (ADR 0035): what a refusal shows, the copy's title and the CSV export. Imported
// by the list's server actions and its CSV route; the names of the modules' errors are matched by name, so this file
// stays browser-safe.
import type { CatalogListRow } from '@openeduro/app';
import { calendarDay } from './calendar';
import { CSV_BOM, csvRow } from './csv';
import { errorNamed } from './course-forms';

/** Titles of courses and products are 120 characters at most (both modules). */
const TITLE_MAX_LENGTH = 120;

export type ListNotice =
  | 'notFound'
  | 'notReady'
  | 'noLessons'
  | 'emptyLessons'
  | 'emptyQuizzes'
  | 'emptyAssignments'
  | 'tooManyViews'
  | 'inBundle'
  | 'slugTaken'
  | 'unexpected';

export type ListFailure =
  { kind: 'notice'; notice: ListNotice } | { kind: 'limit'; used: number; limit: number };

const UNEXPECTED: ListFailure = { kind: 'notice', notice: 'unexpected' };

const NOTICES: Readonly<Record<string, ListNotice>> = {
  'not-found': 'notFound',
  'not-ready': 'notReady',
  'no-lessons': 'noLessons',
  'empty-text-lessons': 'emptyLessons',
  'too-many-views': 'tooManyViews',
  'in-bundle': 'inBundle',
  'slug-taken': 'slugTaken',
};

/** What a list action answers: its value, or what the panel shows instead. */
export type Settled<T> = { ok: true; value: T } | { ok: false; failure: ListFailure };

/**
 * A server action called from the panel, settled: a call that fails on its way (network, an expired action) becomes
 * the generic notice, so no click ends in an unhandled rejection or a button left busy.
 */
export async function settle<T>(action: Promise<Settled<T>>): Promise<Settled<T>> {
  try {
    return await action;
  } catch {
    return { ok: false, failure: UNEXPECTED };
  }
}

/** What a refused list action shows; anything not named here is the generic notice. */
export function listFailure(error: unknown): ListFailure {
  const refusal = errorNamed(error, 'ProductError') ?? errorNamed(error, 'CourseError');
  if (refusal) {
    const notice = typeof refusal.code === 'string' ? NOTICES[refusal.code] : undefined;
    return notice ? { kind: 'notice', notice } : UNEXPECTED;
  }
  if (errorNamed(error, 'EmptyQuizzesError')) return { kind: 'notice', notice: 'emptyQuizzes' };
  if (errorNamed(error, 'EmptyAssignmentsError')) {
    return { kind: 'notice', notice: 'emptyAssignments' };
  }
  const limit = errorNamed(error, 'UsageLimitReached');
  if (limit && typeof limit.used === 'number' && typeof limit.limit === 'number') {
    return { kind: 'limit', used: limit.used, limit: limit.limit };
  }
  return UNEXPECTED;
}

/** "Ebook (kopia)": the copy's title, the original shortened with "…" when both would not fit. */
export function copyTitle(title: string, suffix: string): string {
  const tail = ` ${suffix}`;
  const whole = `${title}${tail}`;
  if (whole.length <= TITLE_MAX_LENGTH) return whole;
  return `${title.slice(0, TITLE_MAX_LENGTH - tail.length - 1).trimEnd()}…${tail}`;
}

type CsvRow = Pick<
  CatalogListRow,
  'kind' | 'title' | 'slug' | 'price' | 'sales' | 'forSale' | 'createdAt'
>;

/** The export's texts, in the creator's language. */
export interface CatalogCsvLabels<R extends CsvRow = CsvRow> {
  header: readonly string[];
  type: (row: R) => string;
  status: (row: R) => string;
  yes: string;
  no: string;
}

/** "Eksport CSV" of the list (ADR 0035): the rows the filters show, amounts in major units for spreadsheets. */
export function catalogCsv<R extends CsvRow>(
  rows: readonly R[],
  labels: CatalogCsvLabels<R>,
  timeZone: string,
): string {
  const lines = rows.map((row) =>
    csvRow([
      row.title,
      labels.type(row),
      labels.status(row),
      row.price ? (row.price.amount / 100).toFixed(2) : '',
      row.price?.currency ?? '',
      String(row.sales),
      row.forSale ? labels.yes : labels.no,
      row.slug,
      calendarDay(row.createdAt, timeZone),
    ]),
  );
  return `${CSV_BOM}${csvRow(labels.header)}${lines.join('')}`;
}

/**
 * The rows of an export limited to the bulk bar's selection (ADR 0035): `only` holds `kind:id` keys, comma separated.
 * Without it, every row stays. Keys that match no row are ignored.
 */
export function onlySelected<R extends { kind: string; id: string }>(
  rows: readonly R[],
  only: string | undefined,
): R[] {
  if (!only) return [...rows];
  const keys = new Set(only.split(','));
  return rows.filter((row) => keys.has(`${row.kind}:${row.id}`));
}

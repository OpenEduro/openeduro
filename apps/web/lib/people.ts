// Browser-safe: the students screens (mockups Students, StudentDetail; ADR 0038) import this file, so it takes only
// rules and types from the modules. Messages live under `web.people`; the server checks everything again.
import type { StudentTab } from '@openeduro/app';
import {
  IMPORT_BYTES_MAX,
  NOTE_MAX,
  STUDENT_NAME_MAX,
  STUDENT_NAME_MIN,
  decodeCsv,
  parseStudentCsv,
  parseTags,
  type ParsedStudents,
} from '@openeduro/students/rules';
import { calendarDay } from './calendar';
import { errorNamed, searchTerm } from './course-forms';
import { CSV_BOM, csvRow } from './csv';
import { isStudentEmail } from './student-forms';

export const PEOPLE_PATH = '/admin/students';
export const PEOPLE_PAGE_SIZE = 20;
export const PEOPLE_TABS = [
  'all',
  'active',
  'inactive',
  'overdue',
  'marketing',
] as const satisfies readonly StudentTab[];

export interface PeopleListState {
  tab: StudentTab;
  query: string;
  page: number;
}

const single = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function peopleListParams(
  params: Record<string, string | string[] | undefined>,
): PeopleListState {
  const page = Number.parseInt(single(params.page), 10);
  return {
    tab: PEOPLE_TABS.find((tab) => tab === single(params.tab)) ?? 'all',
    query: searchTerm(single(params.q)),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

function listSearch(state: PeopleListState, withPage: boolean): string {
  const params = new URLSearchParams();
  if (state.tab !== 'all') params.set('tab', state.tab);
  if (state.query) params.set('q', state.query);
  if (withPage && state.page > 1) params.set('page', String(state.page));
  const search = params.toString();
  return search ? `?${search}` : '';
}

export const peopleListHref = (state: PeopleListState): string =>
  `${PEOPLE_PATH}${listSearch(state, true)}`;
/** "Eksport CSV": the tab and the search shown, every page. */
export const peopleCsvHref = (state: PeopleListState): string =>
  `${PEOPLE_PATH}/csv${listSearch(state, false)}`;

// ---- What access is given to -----------------------------------------------------------------------------------

/** A course or product the dialogs offer. */
export interface AccessOption {
  kind: 'course' | 'product';
  id: string;
  title: string;
}

/** The value of an option in a select, e.g. `course:<id>`; empty is no access. */
export const targetValue = ({ kind, id }: Pick<AccessOption, 'kind' | 'id'>): string =>
  `${kind}:${id}`;

const TARGET = /^(course|product):([0-9a-f-]{36})$/;
export function parseTarget(value: string): { kind: 'course' | 'product'; refId: string } | null {
  const [, kind, refId] = TARGET.exec(value) ?? [];
  return refId && (kind === 'course' || kind === 'product') ? { kind, refId } : null;
}

// ---- "Dodaj kursanta" and "Tagi i notatka" -----------------------------------------------------------------------

export interface AddPersonValues {
  name: string;
  email: string;
  /** `targetValue`, or empty for "Bez dostępu". */
  target: string;
  tags: string;
  notify: boolean;
  consent: boolean;
}

export type PersonErrorKey =
  | 'required'
  | 'nameLength'
  | 'email'
  | 'tags'
  | 'tooManyTags'
  | 'consent'
  | 'noteLength'
  | 'chooseItem'
  | 'alreadyStudent'
  | 'hasAccess'
  | 'courseFull'
  | 'courseFullAdded'
  | 'itemGone';

export type PersonErrors<Field extends string> = Partial<Record<Field, PersonErrorKey>>;

export function tagsError(text: string): PersonErrorKey | undefined {
  const parsed = parseTags(text);
  if (!('problem' in parsed)) return undefined;
  return parsed.problem === 'format' ? 'tags' : 'tooManyTags';
}

export type AddPersonField = 'name' | 'email' | 'target' | 'tags' | 'consent';

export function addPersonErrors(values: AddPersonValues): PersonErrors<AddPersonField> {
  const errors: PersonErrors<AddPersonField> = {};
  const name = values.name.trim();
  if (!name) errors.name = 'required';
  else if (name.length < STUDENT_NAME_MIN || name.length > STUDENT_NAME_MAX) {
    errors.name = 'nameLength';
  }
  if (!values.email.trim()) errors.email = 'required';
  else if (!isStudentEmail(values.email)) errors.email = 'email';
  const tags = tagsError(values.tags);
  if (tags) errors.tags = tags;
  if (!values.consent) errors.consent = 'consent';
  return errors;
}

export function notesErrors(values: { tags: string; note: string }): PersonErrors<'tags' | 'note'> {
  const tags = tagsError(values.tags);
  return {
    ...(tags ? { tags } : {}),
    ...(values.note.trim().length > NOTE_MAX ? { note: 'noteLength' } : {}),
  };
}

export type PersonNotice =
  'notFound' | 'notRevocable' | 'tooMany' | 'tooManyEmails' | 'importRunning' | 'unexpected';

/** How a refused action is shown: under a field of the dialog, or as an alert. */
export type PersonFailure =
  { field: 'email' | 'target'; error: PersonErrorKey } | { notice: PersonNotice };

const FAILURES: Readonly<Record<string, PersonFailure>> = {
  'already-student': { field: 'email', error: 'alreadyStudent' },
  'has-access': { field: 'target', error: 'hasAccess' },
  'course-full': { field: 'target', error: 'courseFull' },
  'item-gone': { field: 'target', error: 'itemGone' },
  'not-revocable': { notice: 'notRevocable' },
  'not-found': { notice: 'notFound' },
};

/** The refusal of `@openeduro/app` or the students module (by name: this file cannot import the classes). */
export function personFailure(error: unknown): PersonFailure {
  const code = errorNamed(error, 'StudentAccessError')?.code;
  if (typeof code === 'string' && FAILURES[code]) return FAILURES[code];
  if (errorNamed(error, 'StudentError')?.code === 'import-running') {
    return { notice: 'importRunning' };
  }
  return { notice: 'unexpected' };
}

// ---- The import -------------------------------------------------------------------------------------------------

/** Reads the chosen file; the preview in the browser and the server action use the same code. */
export async function readStudentFile(file: Blob): Promise<ParsedStudents> {
  if (file.size > IMPORT_BYTES_MAX) return { error: 'too-large' };
  return parseStudentCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
}

// ---- CSV files --------------------------------------------------------------------------------------------------

export const PEOPLE_CSV_COLUMNS = [
  'name',
  'email',
  'items',
  'spent',
  'tags',
  'joinedAt',
  'lastSeen',
  'status',
  'marketingSince',
] as const;

export interface PeopleCsvRow {
  name: string;
  email: string;
  items: number;
  spent: readonly { currency: string; amount: number }[];
  tags: readonly string[];
  joinedAt: Date;
  lastSeen: Date | null;
  active: boolean;
  marketingSince: Date | null;
}

/** The lines of "Eksport CSV"; its `email`, `name` and `tags` columns can be imported again. */
export function peopleCsvLines(
  rows: readonly PeopleCsvRow[],
  status: (active: boolean) => string,
  timeZone: string,
): string {
  return rows
    .map((row) =>
      csvRow([
        row.name,
        row.email,
        String(row.items),
        row.spent.map((each) => `${(each.amount / 100).toFixed(2)} ${each.currency}`).join(' + '),
        row.tags.join(', '),
        calendarDay(row.joinedAt, timeZone),
        row.lastSeen ? calendarDay(row.lastSeen, timeZone) : '',
        status(row.active),
        row.marketingSince ? calendarDay(row.marketingSince, timeZone) : '',
      ]),
    )
    .join('');
}

/** The refused rows of an import with the reason, to correct and import again. */
export function refusedCsv(
  rows: readonly {
    line: number;
    email: string;
    name: string | null;
    tags: readonly string[];
    reason: string;
  }[],
  header: readonly string[],
): string {
  const lines = rows.map((row) =>
    csvRow([row.email, row.name ?? '', row.tags.join(', '), row.reason, String(row.line)]),
  );
  return `${CSV_BOM}${csvRow(header)}${lines.join('')}`;
}

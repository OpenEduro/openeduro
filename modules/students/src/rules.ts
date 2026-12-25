// Rules of the students screens and the CSV import (mockups Students, StudentDetail; ADR 0038). Browsers load this
// file through `@openeduro/students/rules`, so the import's preview and the server read a file with the same code.
import { z } from 'zod';

export const TAGS_MAX = 20;
export const TAG_LENGTH_MAX = 40;
export const NOTE_MAX = 1000;
/** A student's name, as the accounts take it. */
export const STUDENT_NAME_MIN = 2;
export const STUDENT_NAME_MAX = 80;
export const EMAIL_MAX = 254;

/** Lower-case letters (Polish ones too), digits and hyphens. */
export const TAG = /^[\p{Ll}\d-]{1,40}$/u;

export type TagsResult = { tags: string[] } | { problem: 'format' | 'too-many' };

const unique = (tags: readonly string[]) => [...new Set(tags)];

/** Tags as a creator types them, separated by commas (an import's file may use `;` or `|` too): lowered, once each. */
export function parseTags(text: string, separators: RegExp = /,/): TagsResult {
  const tags = unique(
    text
      .split(separators)
      .map((tag) => tag.normalize('NFC').trim().toLowerCase())
      .filter(Boolean),
  );
  if (!tags.every((tag) => TAG.test(tag))) return { problem: 'format' };
  return tags.length > TAGS_MAX ? { problem: 'too-many' } : { tags };
}

/** `current` with `added`, once each; null when that is more than {@link TAGS_MAX}. */
export function mergeTags(current: readonly string[], added: readonly string[]): string[] | null {
  const tags = unique([...current, ...added]);
  return tags.length > TAGS_MAX ? null : tags;
}

// ---- The import's file -----------------------------------------------------------------------------------------

export const IMPORT_ROWS_MAX = 2000;
export const IMPORT_BYTES_MAX = 500 * 1024;

export interface ImportRow {
  /** The row's first line in the file, from 1 (the header). */
  line: number;
  email: string;
  name: string | null;
  tags: string[];
}

/** Why a row of the file cannot be imported. */
export const ROW_PROBLEMS = ['email', 'duplicate', 'name', 'tags'] as const;
export type RowProblem = (typeof ROW_PROBLEMS)[number];

/** Why the file cannot be read at all. */
export const FILE_PROBLEMS = [
  'empty',
  'no-email-column',
  'too-many-rows',
  'too-large',
  'not-text',
  'broken-quote',
] as const;
export type FileProblem = (typeof FILE_PROBLEMS)[number];

export type ParsedStudents =
  | { rows: ImportRow[]; problems: { line: number; email: string; reason: RowProblem }[] }
  | { error: FileProblem };

/** The file's text: UTF-8, or Windows-1250, which Polish Excel saves CSV files in. */
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1250').decode(bytes);
  }
}

interface CsvRecord {
  line: number;
  cells: string[];
}

/**
 * The records of a CSV file (RFC 4180): quoted cells may hold separators, doubled quotes and line breaks. Null when
 * a quote never closes: everything after it would be read as one cell.
 */
function csvRecords(text: string, separator: string): CsvRecord[] | null {
  const records: CsvRecord[] = [];
  let line = 1;
  let record: CsvRecord = { line, cells: [] };
  let cell = '';
  let quoted = false;
  const endCell = () => {
    record.cells.push(cell);
    cell = '';
  };
  const endRecord = () => {
    endCell();
    if (record.cells.some((each) => each.trim() !== '')) records.push(record);
    record = { line, cells: [] };
  };
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (char === '\n') line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') {
        cell += '"';
        index++;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === separator) endCell();
    else if (char === '\n') endRecord();
    else cell += char;
  }
  if (quoted) return null;
  endRecord();
  return records;
}

/** The headers each column goes by, folded: lower case, without Polish letters and punctuation. */
const HEADERS = {
  email: ['email', 'mail', 'emailaddress', 'adresemail', 'adresmail'],
  name: ['name', 'fullname', 'imieinazwisko', 'imie', 'nazwa'],
  tags: ['tags', 'tag', 'tagi'],
} as const;

const folded = (header: string) =>
  header
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/[^a-z]/g, '');

const EMAIL = z.email().max(EMAIL_MAX);

/** One line of text: line breaks and repeated spaces become a space. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Reads the file of the student import: a header with an `email` column, and `name` and `tags` if there are any.
 * Wrong rows are named by line with the first thing wrong; the others can be imported.
 */
export function parseStudentCsv(source: string): ParsedStudents {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (text.includes('\u0000')) return { error: 'not-text' };
  const headerLine = text.slice(0, text.search(/\n|$/));
  const count = (separator: string) => headerLine.split(separator).length;
  const all = csvRecords(text, count(';') > count(',') ? ';' : ',');
  if (!all) return { error: 'broken-quote' };
  const [header, ...records] = all;
  if (!header) return { error: 'empty' };
  const names = header.cells.map(folded);
  const columnOf = (column: keyof typeof HEADERS) =>
    names.findIndex((name) => (HEADERS[column] as readonly string[]).includes(name));
  const columns = { email: columnOf('email'), name: columnOf('name'), tags: columnOf('tags') };
  if (columns.email < 0) return { error: 'no-email-column' };
  if (records.length === 0) return { error: 'empty' };
  if (records.length > IMPORT_ROWS_MAX) return { error: 'too-many-rows' };

  const parsed: Extract<ParsedStudents, { rows: unknown }> = { rows: [], problems: [] };
  const seen = new Set<string>();
  for (const { line, cells } of records) {
    const cellOf = (column: number) =>
      // Our own exports put an apostrophe before what a spreadsheet would run as a formula.
      column < 0 ? '' : oneLine(cells[column] ?? '').replace(/^'(?=[=+\-@])/, '');
    const typed = cellOf(columns.email);
    const email = typed.toLowerCase();
    const name = cellOf(columns.name);
    const tags = parseTags(cellOf(columns.tags), /[,;|]/);
    const refuse = (reason: RowProblem) => parsed.problems.push({ line, email: typed, reason });
    if (!EMAIL.safeParse(email).success) refuse('email');
    else if (seen.has(email)) refuse('duplicate');
    else if (name && (name.length < STUDENT_NAME_MIN || name.length > STUDENT_NAME_MAX)) {
      refuse('name');
    } else if ('problem' in tags) refuse('tags');
    else {
      seen.add(email);
      parsed.rows.push({ line, email, name: name || null, tags: tags.tags });
    }
  }
  return parsed;
}

// ---- The import's work -----------------------------------------------------------------------------------------

/** Rows one job handles before it queues the next. */
export const IMPORT_BATCH = 50;
/** An import that did not move for this long (its job failed for good) no longer holds back another. */
export const IMPORT_STALLED_MINUTES = 60;

/** Why the worker refused a row. */
export const REFUSALS = ['course-full', 'item-gone', 'too-many-tags'] as const;
export type Refusal = (typeof REFUSALS)[number];

export type ImportState = 'running' | 'stalled' | 'done';
export const IMPORT_TARGET_KINDS = ['course', 'product'] as const;
export type ImportTargetKind = (typeof IMPORT_TARGET_KINDS)[number];

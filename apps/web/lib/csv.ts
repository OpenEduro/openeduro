// CSV files the creator downloads (RFC 4180), safe to open in a spreadsheet.

/**
 * A cell that a spreadsheet would read as a formula starts with one of these (OWASP CSV injection); a leading quote
 * makes it text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

export function csvCell(value: string): string {
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One line of the file, with the CRLF ending of RFC 4180. */
export function csvRow(cells: readonly string[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** The byte order mark, so spreadsheets read the file as UTF-8 (Polish letters). */
export const CSV_BOM = '\uFEFF';

// CSV files the creator downloads (RFC 4180), safe to open in a spreadsheet.

/**
 * A cell that a spreadsheet would read as a formula starts with one of these (OWASP CSV injection); a leading quote
 * makes it text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
/** Spreadsheets of some languages (Polish too) split on semicolons, so a formula can also start after one, or after a line break. */
const FORMULA_INSIDE = /([;\t\r\n][\s"]*)(?=[=+\-@])/g;
const NEEDS_QUOTES = /[",;\r\n]/;

export function csvCell(value: string): string {
  const inside = value.replace(FORMULA_INSIDE, "$1'");
  const text = FORMULA_START.test(value) ? `'${inside}` : inside;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One line of the file, with the CRLF ending of RFC 4180. */
export function csvRow(cells: readonly string[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** The byte order mark, so spreadsheets read the file as UTF-8 (Polish letters). */
export const CSV_BOM = '\uFEFF';

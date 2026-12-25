/**
 * - `too-many-tags`: the student would have more than TAGS_MAX tags;
 * - `import-running`: the platform's last import still runs: one at a time (ADR 0038).
 */
export type StudentErrorCode = 'too-many-tags' | 'import-running';

/** An expected refusal; screens show their own translated text for `code`. */
export class StudentError extends Error {
  readonly code: StudentErrorCode;

  constructor(code: StudentErrorCode) {
    super(`Student error: ${code}`);
    this.name = 'StudentError';
    this.code = code;
  }
}

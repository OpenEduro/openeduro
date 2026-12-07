import { headingLevel } from '@openeduro/page-document/content';
import {
  DOCUMENT_LIMITS,
  validateDocument,
  type DocumentBlock,
  type DocumentCheck,
  type DocumentProblem,
  type PageDocument,
} from '@openeduro/page-document/document';
import { LESSON_BLOCK_TYPES, LESSON_HEADING_LEVELS, LESSON_ROOT_FIELDS } from './rules';

// A lesson's content (PLAN 2.3c) is a builder document checked like a page (ADR 0027), with the lesson's own rules on
// top: an allowlist of blocks, headings from h2 down and only the document settings a lesson keeps.

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isBlock = (value: unknown): value is DocumentBlock =>
  isRecord(value) && typeof value.type === 'string' && isRecord(value.props);

const allowedLevels: readonly string[] = LESSON_HEADING_LEVELS;
const rootFields: readonly string[] = LESSON_ROOT_FIELDS;

/** The document with only the root settings a lesson keeps; anything else is left for the check to refuse. */
function withLessonRoot(raw: unknown): unknown {
  if (!isRecord(raw) || !isRecord(raw.root) || !isRecord(raw.root.props)) return raw;
  const props = Object.fromEntries(
    Object.entries(raw.root.props).filter(([key]) => rootFields.includes(key)),
  );
  return { ...raw, root: { ...raw.root, props } };
}

/**
 * Where a checked document breaks a lesson's rules: blocks whose type is not in `allowed`, and headings above h2 (the
 * lesson's title is the h1). Slots are the props that hold blocks; a checked document has no other lists of blocks.
 */
export function lessonBlockProblems(
  document: PageDocument,
  allowed: readonly string[] = LESSON_BLOCK_TYPES,
): DocumentProblem[] {
  const problems: DocumentProblem[] = [];
  const visit = (blocks: readonly DocumentBlock[], path: string) => {
    blocks.forEach(({ type, props }, index) => {
      const at = `${path}.${index}`;
      if (!allowed.includes(type)) problems.push({ path: at, reason: 'unknown-block' });
      if (type === 'Heading' && !allowedLevels.includes(headingLevel(props.level))) {
        problems.push({ path: `${at}.props.level`, reason: 'invalid-props' });
      }
      for (const [name, value] of Object.entries(props)) {
        if (Array.isArray(value) && value.every(isBlock)) visit(value, `${at}.props.${name}`);
      }
    });
  };
  visit(document.content, 'content');
  return problems.slice(0, DOCUMENT_LIMITS.problems);
}

/**
 * Checks a lesson's content from the editor: a page document (`validateDocument`) of the blocks lessons allow,
 * without an h1. A page's search engine fields are dropped first: a lesson has none, and its course's pages carry
 * them. Never changes `raw`.
 */
export function checkLessonDocument(raw: unknown): DocumentCheck {
  const check = validateDocument(withLessonRoot(raw));
  if (!check.ok) return check;
  const problems = lessonBlockProblems(check.document);
  return problems.length > 0 ? { ok: false, problems } : check;
}

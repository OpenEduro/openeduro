// Rules of the course screens (mockups NewCourse, CourseSettings, ModuleEditor, LessonEditor; ADR 0023). Browsers
// load this file through `@openeduro/courses/rules` for inline validation, so it stays free of server-only imports.

import type { PageDocument } from '@openeduro/page-document/document';
import type { LessonBlockType } from '@openeduro/page-document/lesson';
import { walkBlocks } from '@openeduro/page-document/walk';

export const COURSE_TITLE_MIN_LENGTH = 3;
export const COURSE_TITLE_MAX_LENGTH = 120;

/** A course's address: lowercase letters, digits and single dashes (mockup NewCourse). */
export const COURSE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const COURSE_SLUG_MAX_LENGTH = 80;

export const COURSE_LANGUAGES = ['pl', 'en'] as const;
export type CourseLanguage = (typeof COURSE_LANGUAGES)[number];

/** A draft is seen only in the panel; a published course is open according to its visibility. */
export const COURSE_STATUSES = ['draft', 'published'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

/** Public: in the catalogue; hidden: only through its link; private: only students added by hand. */
export const COURSE_VISIBILITIES = ['public', 'hidden', 'private'] as const;
export type CourseVisibility = (typeof COURSE_VISIBILITIES)[number];

/**
 * How long a student keeps a course (mockup CourseSettings "Dostęp"): without a time limit, or some days counted
 * from the purchase. Courses that sell apply it (Phase 3); a creator adding a student by hand chooses the end.
 */
export const COURSE_ACCESSES = ['lifetime', 'days'] as const;
export type CourseAccess = (typeof COURSE_ACCESSES)[number];
export const ACCESS_DAYS_MIN = 1;
export const ACCESS_DAYS_MAX = 3650;

/** Most students a course takes at once ("Limit miejsc"); no capacity means no limit. */
export const CAPACITY_MIN = 1;
export const CAPACITY_MAX = 100_000;

/**
 * How a new course starts: empty, from a template (video lessons, ADR 0025, or with an exam for a certificate,
 * ADR 0057) or as a copy.
 */
export const COURSE_STARTS = ['empty', 'video', 'certificate', 'copy'] as const;
export type CourseStart = (typeof COURSE_STARTS)[number];

export const MODULE_TITLE_MIN_LENGTH = 2;
export const MODULE_TITLE_MAX_LENGTH = 80;
export const MODULE_DESCRIPTION_MAX_LENGTH = 300;

/** Days after the student's enrolment (drip), for modules and lessons. */
export const RELEASE_DAYS_MIN = 1;
export const RELEASE_DAYS_MAX = 365;

/** When a module opens: at once or some days after enrolment. */
export const MODULE_RELEASES = ['immediately', 'days'] as const;
export type ModuleRelease = (typeof MODULE_RELEASES)[number];

/** When a lesson opens: at once, some days after enrolment or on a date (in the platform's time zone). */
export const LESSON_RELEASES = ['immediately', 'days', 'date'] as const;
export type LessonRelease = (typeof LESSON_RELEASES)[number];

export const LESSON_TITLE_MIN_LENGTH = 3;
export const LESSON_TITLE_MAX_LENGTH = 120;

/**
 * What a lesson holds. A quiz and an assignment stand in the program as lessons; what they ask is the quizzes module's
 * (ADR 0055) and the assignments module's (ADR 0056).
 */
export const LESSON_KINDS = ['video', 'text', 'audio', 'quiz', 'assignment'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

/**
 * How a student completes a lesson: watching 90% of its video, the "Ukończ" button, or passing the quiz or
 * assignment it is.
 */
export const LESSON_COMPLETIONS = ['watch', 'button', 'pass'] as const;
export type LessonCompletion = (typeof LESSON_COMPLETIONS)[number];

/** Whether the student has to pass it: a quiz or an assignment. */
export const isTask = (kind: LessonKind): boolean => kind === 'quiz' || kind === 'assignment';

/** The ways a lesson of this kind can be completed; the first is the default. */
export function completionsFor(kind: LessonKind): readonly LessonCompletion[] {
  if (isTask(kind)) return ['pass'];
  return kind === 'video' ? ['watch', 'button'] : ['button'];
}

/** Whether a lesson may turn from one kind into the other: a quiz or an assignment stays what it is. */
export function mayBecome(from: LessonKind, to: LessonKind): boolean {
  return from === to || (!isTask(from) && !isTask(to));
}

/** A calendar date, `YYYY-MM-DD`. */
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whether `value` is a real calendar date like 2027-01-15. */
export function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Where a course is served on the platform's address. Routes are in English, whatever the language (ADR 0023). */
export function coursePath(slug: string): string {
  return `/courses/${slug}`;
}

/** Text compared by search: lowercase, without diacritics; `ł` has no decomposition, so it is mapped by hand. */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

/**
 * The address a new course gets from its name: the search text with every run of other characters as one dash,
 * cut to the longest address. A name without letters or digits gives `''`; anything else matches COURSE_SLUG.
 */
export function courseSlug(title: string): string {
  return searchKey(title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, COURSE_SLUG_MAX_LENGTH)
    .replace(/-$/, '');
}

/** The address of a course whose name gives none (no letters or digits) when the module picks it. */
export const PLAIN_COURSE_SLUG = 'course';

/** The long description's HTML (ADR 0035), after the rich text allowlist. */
export const COURSE_LONG_DESCRIPTION_MAX_LENGTH = 20_000;

/** `slug` numbered `-2`, `-3`, …, cut so the whole stays within the longest address. */
export function numberedCourseSlug(slug: string, number: number): string {
  const suffix = `-${number}`;
  return `${slug.slice(0, COURSE_SLUG_MAX_LENGTH - suffix.length).replace(/-$/, '')}${suffix}`;
}

/**
 * How the onboarding's "Pierwszy kurs" step starts a course (ADR 0014, 0031, 0057): from a template or empty. A copy needs a course to copy, and the import comes with `Students` (Phase 3).
 */
export const FIRST_COURSE_STARTS = [
  'video',
  'certificate',
  'empty',
] as const satisfies readonly CourseStart[];
export type FirstCourseStart = (typeof FIRST_COURSE_STARTS)[number];

/** Most files to download from one lesson. */
export const LESSON_FILES_MAX = 20;

export {
  LESSON_BLOCK_TYPES,
  LESSON_HEADING_LEVELS,
  LESSON_ROOT_FIELDS,
  type LessonBlockType,
} from '@openeduro/page-document/lesson';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Text with something to read, not empty or spaces only. */
const filled = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/**
 * Rich text with something to read once its markup is left out (`&nbsp;` is a space too). Only tells empty from not
 * empty: the render cleans the text itself.
 */
const filledHtml = (value: unknown): boolean =>
  typeof value === 'string' &&
  filled(value.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160|#xa0);/gi, ' '));

const anyItem = (value: unknown, shows: (item: Record<string, unknown>) => boolean): boolean =>
  Array.isArray(value) && value.some((item) => isRecord(item) && shows(item));

/**
 * Whether a block shows students something, by its props: containers and dividers only arrange the content (the
 * blocks inside a container count on their own), and a heading, text or image needs its text or image.
 */
const SHOWS: Readonly<Record<LessonBlockType, (props: Record<string, unknown>) => boolean>> = {
  Container: () => false,
  Divider: () => false,
  Heading: (props) => filled(props.text),
  Text: (props) => filledHtml(props.text),
  Quote: (props) => filledHtml(props.quote) || filled(props.source),
  DefinitionList: (props) =>
    anyItem(props.items, (item) => filled(item.term) || filled(item.description)),
  Table: (props) =>
    filled(props.caption) ||
    anyItem(props.rows, (row) => anyItem(row.cells, (cell) => filled(cell.text))),
  Details: (props) => filled(props.summary),
  Icon: (props) => filled(props.icon),
  Button: (props) => filled(props.label),
  Image: (props) => isRecord(props.image),
};

/**
 * Whether a lesson has content for students: at least one block, at any depth, that shows something. A document of
 * empty containers, dividers or blank text is no content (publishing is refused, the student area shows none).
 */
export function hasLessonContent(document: PageDocument | null): boolean {
  let shown = false;
  if (document) {
    walkBlocks(document, ({ type, props }) => {
      // A block lessons do not list never reaches a saved lesson; if one did, it would show something.
      shown ||= Object.hasOwn(SHOWS, type) ? SHOWS[type as LessonBlockType](props) : true;
    });
  }
  return shown;
}

/**
 * The templates of mockup NewCourse: "Kurs wideo", three modules of video lessons and a quiz at the end, and "Kurs z
 * certyfikatem", where a module with the exam follows them. The creator writes the questions. Titles are the
 * creator's starting content in the course's language, which the creator then edits, not interface text.
 */
type Template = Readonly<
  Record<CourseLanguage, readonly { module: string; lessons: readonly string[]; quiz?: string }[]>
>;
const VIDEO_TEMPLATE: Template = {
  pl: [
    { module: 'Wprowadzenie', lessons: ['Powitanie', 'Jak korzystać z kursu'] },
    { module: 'Główna część', lessons: ['Lekcja 1', 'Lekcja 2', 'Lekcja 3'] },
    { module: 'Podsumowanie', lessons: ['Podsumowanie i dalsze kroki'], quiz: 'Sprawdź się' },
  ],
  en: [
    { module: 'Introduction', lessons: ['Welcome', 'How to use this course'] },
    { module: 'Main part', lessons: ['Lesson 1', 'Lesson 2', 'Lesson 3'] },
    { module: 'Wrap-up', lessons: ['Summary and next steps'], quiz: 'Check yourself' },
  ],
};
export const COURSE_TEMPLATES: Readonly<Record<'video' | 'certificate', Template>> = {
  video: VIDEO_TEMPLATE,
  certificate: {
    pl: [...VIDEO_TEMPLATE.pl, { module: 'Egzamin', lessons: [], quiz: 'Egzamin końcowy' }],
    en: [...VIDEO_TEMPLATE.en, { module: 'Exam', lessons: [], quiz: 'Final exam' }],
  },
};

/** Currencies a course is sold in (PLAN 3): amounts are kept in minor units with their currency (invariant 8). */
export const COURSE_CURRENCIES = ['PLN', 'EUR'] as const;
export type CourseCurrency = (typeof COURSE_CURRENCIES)[number];

/**
 * The largest price, in minor units: the integer column's ceiling (21,474,836.47). The app sets no other limit: the
 * payment provider has its own (ADR 0032).
 */
export const PRICE_MAX = 2_147_483_647;
/** A course may be paid in 2 to 12 monthly installments. */
export const PRICE_INSTALLMENTS_MIN = 2;
export const PRICE_INSTALLMENTS_MAX = 12;

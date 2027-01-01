// Browser-safe: the assignment's editor, its grading and the student's screen (mockups AssignmentEditor, Grading,
// StudentAssignment; ADR 0056) import this file, so it takes only rules and types from the module, which checks
// everything again.
import type {
  AssignmentDetail,
  SaveAssignmentInput,
  SentWork,
  StudentAssignment,
  SubmissionDetail,
  WorkFile,
  WorkStatus,
} from '@openeduro/assignments';
import {
  ANSWER_MAX_LENGTH,
  ATTEMPTS_MAX,
  COMMENT_MAX_LENGTH,
  COMMENT_MIN_LENGTH,
  DEFAULT_SETTINGS,
  DUE_DAYS_MAX,
  INSTRUCTIONS_MAX_LENGTH,
  INSTRUCTIONS_MIN_LENGTH,
  MEGABYTES_MAX,
  MESSAGE_MAX_LENGTH,
  POINTS_MAX,
  passes,
  type Form,
  type Format,
} from '@openeduro/assignments/rules';
import {
  daysNumber,
  errorNamed,
  lengthError,
  optionalLengthError,
  wholeNumberError,
  type CourseFieldError,
} from './course-forms';

// ---- The editor ----------------------------------------------------------------------------------------------------

export interface AssignmentDraft {
  instructions: string;
  forms: Form[];
  formats: Format[];
  megabytes: string;
  points: string;
  pass: string;
  due: 'none' | 'days';
  dueDays: string;
  attempts: string;
  notify: boolean;
}

export function assignmentDraft(assignment: AssignmentDetail | null): AssignmentDraft {
  const settings = assignment?.settings ?? DEFAULT_SETTINGS;
  return {
    instructions: settings.instructions,
    forms: settings.forms,
    formats: settings.formats,
    megabytes: String(settings.megabytes),
    points: String(settings.points),
    pass: String(settings.pass),
    due: settings.dueDays === null ? 'none' : 'days',
    dueDays: settings.dueDays === null ? '' : String(settings.dueDays),
    attempts: String(settings.attempts),
    notify: settings.notify,
  };
}

/** The list with the item, or without it. */
export const toggled = <T extends string>(items: readonly T[], item: T, on: boolean): T[] =>
  on ? [...items.filter((each) => each !== item), item] : items.filter((each) => each !== item);

/** The error of a field: a shared one of the course screens, or one of the assignment's own. */
export type AssignmentFieldError =
  | (CourseFieldError & { own?: undefined })
  | {
      own:
        | 'chooseForm'
        | 'chooseFormat'
        | 'passAbovePoints'
        | 'noWork'
        | 'recordingOpen'
        | 'uploading';
    }
  | { own: 'commentShort'; values: { min: number } }
  | { own: 'keepPassed'; values: { pass: number } };

export type AssignmentField =
  'instructions' | 'forms' | 'formats' | 'megabytes' | 'points' | 'pass' | 'dueDays' | 'attempts';
export type AssignmentErrors = Partial<Record<AssignmentField, AssignmentFieldError>>;

const only = <F extends string>(
  errors: Record<F, AssignmentFieldError | undefined>,
): Partial<Record<F, AssignmentFieldError>> =>
  Object.fromEntries(Object.entries(errors).filter(([, error]) => error !== undefined)) as Partial<
    Record<F, AssignmentFieldError>
  >;

const takesFiles = ({ forms }: Pick<AssignmentDraft, 'forms'>): boolean =>
  forms.includes('file') || forms.includes('recording');

export function assignmentErrors(draft: AssignmentDraft): AssignmentErrors {
  const whole = (value: string, min: number, max: number) =>
    wholeNumberError(value, { min, max, unit: 'value' });
  const points = whole(draft.points, 1, POINTS_MAX);
  const pass = whole(draft.pass, 0, POINTS_MAX);
  return only({
    instructions: lengthError(draft.instructions, INSTRUCTIONS_MIN_LENGTH, INSTRUCTIONS_MAX_LENGTH),
    forms: draft.forms.length === 0 ? { own: 'chooseForm' } : undefined,
    formats:
      draft.forms.includes('file') && draft.formats.length === 0
        ? { own: 'chooseFormat' }
        : undefined,
    // Without files the field is hidden, and what it held last is saved if it still makes sense.
    megabytes: takesFiles(draft) ? whole(draft.megabytes, 1, MEGABYTES_MAX) : undefined,
    points,
    pass:
      pass ??
      (!points && daysNumber(draft.pass) > daysNumber(draft.points)
        ? { own: 'passAbovePoints' }
        : undefined),
    dueDays:
      draft.due === 'days'
        ? wholeNumberError(draft.dueDays, { min: 1, max: DUE_DAYS_MAX, unit: 'days' })
        : undefined,
    attempts: whole(draft.attempts, 1, ATTEMPTS_MAX),
  });
}

/** What `saveAssignment` gets, for a draft without errors. */
export function assignmentPayload(draft: AssignmentDraft): Omit<SaveAssignmentInput, 'revision'> {
  const megabytes = wholeNumberError(draft.megabytes, { min: 1, max: MEGABYTES_MAX, unit: 'value' })
    ? DEFAULT_SETTINGS.megabytes
    : daysNumber(draft.megabytes);
  return {
    instructions: draft.instructions.trim(),
    forms: draft.forms,
    formats: draft.formats,
    megabytes,
    points: daysNumber(draft.points),
    pass: daysNumber(draft.pass),
    dueDays: draft.due === 'days' ? daysNumber(draft.dueDays) : null,
    attempts: daysNumber(draft.attempts),
    notify: draft.notify,
  };
}

// ---- Refusals ------------------------------------------------------------------------------------------------------

const REFUSALS = [
  'not-found',
  'conflict',
  'not-available',
  'passed',
  'waiting',
  'no-attempts',
  'too-many',
  'invalid-type',
  'too-large',
  'empty',
  'incomplete',
  'invalid-points',
  'comment-required',
  'superseded',
  'not-needed',
] as const;
export type WorkRefusal =
  | (typeof REFUSALS)[number]
  | 'limit-reached'
  | 'invalid-file'
  | 'upload-failed'
  | 'cancelled'
  | 'unexpected';

/** The refusal of the assignments or files module, by name: this file cannot import their classes. */
export function workRefusal(error: unknown): WorkRefusal {
  if (errorNamed(error, 'UsageLimitReached')) return 'limit-reached';
  if (errorNamed(error, 'FileError')) return 'upload-failed';
  const code = errorNamed(error, 'AssignmentError')?.code;
  return REFUSALS.find((each) => each === code) ?? 'unexpected';
}

/** The page is out of date after these: another tab, or the creator, got further. */
export const isOutdated = (refusal: WorkRefusal): boolean =>
  refusal === 'passed' || refusal === 'waiting' || refusal === 'no-attempts';

// ---- The student's work --------------------------------------------------------------------------------------------

/** A file of the work with its signed, short-lived link (invariant 11). */
export interface WorkFileView extends WorkFile {
  url: string;
  /** How it is shown in place; null for a file that is only downloaded. */
  media: 'video' | 'audio' | 'image' | null;
}

export type SentWorkView = Omit<SentWork, 'file'> & { file: WorkFileView | null };
export type StudentAssignmentView = Omit<StudentAssignment, 'file' | 'sent'> & {
  file: WorkFileView | null;
  sent: SentWorkView[];
};
export type SubmissionView = Omit<SubmissionDetail, 'file' | 'earlier'> & {
  file: WorkFileView | null;
  earlier: SentWorkView[];
};

/** What work became: returned work can be sent again, unless that was the last attempt. */
export type WorkResult = WorkStatus | 'failed';

export const workResult = (status: WorkStatus, attemptsLeft: number): WorkResult =>
  status === 'returned' && attemptsLeft === 0 ? 'failed' : status;

export interface WorkDraft {
  text: string;
  message: string;
}
export type WorkErrors = Partial<Record<'work' | 'text' | 'message', AssignmentFieldError>>;

/** What keeps the work from being handed in: `file` is what happens with the file now. */
export function workErrors(
  { text, message }: WorkDraft,
  { forms, file }: { forms: readonly Form[]; file: 'none' | 'ready' | 'uploading' | 'recording' },
): WorkErrors {
  const answer = forms.includes('text') ? text.trim() : '';
  const work: AssignmentFieldError | undefined =
    file === 'uploading'
      ? { own: 'uploading' }
      : file === 'recording'
        ? { own: 'recordingOpen' }
        : file === 'none' && answer === '' && takesFiles({ forms: [...forms] })
          ? { own: 'noWork' }
          : undefined;
  return only({
    work,
    text: takesFiles({ forms: [...forms] })
      ? optionalLengthError(answer, ANSWER_MAX_LENGTH)
      : lengthError(answer, 1, ANSWER_MAX_LENGTH),
    message: optionalLengthError(message, MESSAGE_MAX_LENGTH),
  });
}

// ---- Recording -----------------------------------------------------------------------------------------------------

export type RecordingKind = 'video' | 'audio';

/** MP4 first, which every device plays; WebM where the browser makes only that. */
const RECORDING_TYPES: Record<RecordingKind, readonly { mime: string; extension: string }[]> = {
  video: [
    { mime: 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', extension: 'mp4' },
    { mime: 'video/webm;codecs="vp8,opus"', extension: 'webm' },
    { mime: 'video/webm', extension: 'webm' },
    { mime: 'video/mp4', extension: 'mp4' },
  ],
  audio: [
    { mime: 'audio/mp4;codecs="mp4a.40.2"', extension: 'm4a' },
    { mime: 'audio/webm;codecs=opus', extension: 'webm' },
    { mime: 'audio/webm', extension: 'webm' },
    { mime: 'audio/mp4', extension: 'm4a' },
  ],
};

/** How this browser records; undefined when it cannot. */
export const recordingType = (
  kind: RecordingKind,
  isSupported: (mime: string) => boolean,
): { mime: string; extension: string } | undefined =>
  RECORDING_TYPES[kind].find(({ mime }) => isSupported(mime));

/** A recording stops before its size gets too close to the assignment's limit. */
const SIZE_MARGIN = 0.97;

/** Whether the next pieces could take the recording over the limit; the last one arrives after it was stopped. */
export const nearLimit = (size: number, largestPiece: number, maxBytes: number): boolean =>
  size + 2 * largestPiece >= maxBytes * SIZE_MARGIN;

/** "nagranie-2027-01-31-1542.webm", in the device's time. */
export function recordingName(base: string, extension: string, at: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-');
  return `${base}-${day}-${two(at.getHours())}${two(at.getMinutes())}.${extension}`;
}

/** Why the camera or the microphone did not start, by the browser's error name. */
export function deviceProblem(name: string): 'denied' | 'missing' | 'busy' | 'failed' {
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return name === 'NotReadableError' || name === 'AbortError' ? 'busy' : 'failed';
}

// ---- Grading -------------------------------------------------------------------------------------------------------

export interface WorkGradeDraft {
  score: string;
  comment: string;
}
export type WorkGradeErrors = Partial<Record<'score' | 'comment', AssignmentFieldError>>;

interface Graded {
  points: number;
  pass: number;
  status: WorkStatus;
}

const scoreOf = (score: string, points: number): number | null =>
  wholeNumberError(score, { min: 0, max: points, unit: 'value' }) ? null : daysNumber(score);

/** What these points make of the work (D5); null until they are right. */
export function gradeResult(
  score: string,
  { points, pass, attemptsLeft }: Omit<Graded, 'status'> & { attemptsLeft: number },
): Exclude<WorkResult, 'waiting'> | null {
  const value = scoreOf(score, points);
  if (value === null) return null;
  if (passes(value, pass)) return 'passed';
  return attemptsLeft === 0 ? 'failed' : 'returned';
}

export function gradeErrors(
  { score, comment }: WorkGradeDraft,
  { points, pass, status }: Graded,
): WorkGradeErrors {
  const value = scoreOf(score, points);
  const below = value !== null && !passes(value, pass);
  const short = below && comment.trim().length < COMMENT_MIN_LENGTH;
  return only({
    score:
      wholeNumberError(score, { min: 0, max: points, unit: 'value' }) ??
      (below && status === 'passed' ? { own: 'keepPassed', values: { pass } } : undefined),
    comment:
      optionalLengthError(comment, COMMENT_MAX_LENGTH) ??
      (short ? { own: 'commentShort', values: { min: COMMENT_MIN_LENGTH } } : undefined),
  });
}

export const gradePayload = ({ score, comment }: WorkGradeDraft) => ({
  score: daysNumber(score),
  comment: comment.trim(),
});

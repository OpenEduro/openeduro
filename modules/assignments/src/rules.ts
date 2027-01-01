// Browser-safe: the assignment editor, the student's assignment and the grading import this file (ADR 0056).
import { fileTypeFor } from '@openeduro/files/rules';

/** What a student may hand in; the creator allows at least one of them. */
export const FORMS = ['file', 'recording', 'text'] as const;
export type Form = (typeof FORMS)[number];

/** The file types a creator can choose from, in the order the editor shows them. */
export const FORMATS = [
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'txt',
  'zip',
  'jpg',
  'png',
  'mp4',
  'mov',
  'webm',
  'mp3',
  'm4a',
] as const;
export type Format = (typeof FORMATS)[number];

/** What counts as a recording, made in the browser or sent as a file. */
export const VIDEO_FORMATS = ['mp4', 'mov', 'webm'] as const satisfies readonly Format[];
export const AUDIO_FORMATS = ['mp3', 'm4a'] as const satisfies readonly Format[];
export const RECORDING_FORMATS: readonly Format[] = [...VIDEO_FORMATS, ...AUDIO_FORMATS];

export const INSTRUCTIONS_MIN_LENGTH = 20;
export const INSTRUCTIONS_MAX_LENGTH = 5000;
export const MEGABYTES_MAX = 2048;
export const POINTS_MAX = 100;
export const DUE_DAYS_MAX = 90;
export const ATTEMPTS_MAX = 5;

export const ANSWER_MAX_LENGTH = 3000;
export const MESSAGE_MAX_LENGTH = 500;
export const COMMENT_MAX_LENGTH = 2000;
/** What a student reads when their work needs changes. */
export const COMMENT_MIN_LENGTH = 10;

/** The longest recording the browser makes. */
export const RECORDING_MAX_MINUTES = 10;
/** The most files one student may start to send for an assignment in an hour. */
export const UPLOADS_PER_HOUR = 20;
/** A file whose sending was never finished is deleted after this long. */
export const UNFINISHED_UPLOAD_HOURS = 24;

export interface AssignmentSettings {
  instructions: string;
  forms: Form[];
  /** The types of a file; a recording has its own (`RECORDING_FORMATS`). */
  formats: Format[];
  /** The largest file or recording. */
  megabytes: number;
  /** The most points a piece of work can get, and how many of them pass it. */
  points: number;
  pass: number;
  /** Days from the lesson's opening for the student; null without a due date. */
  dueDays: number | null;
  attempts: number;
  /** Whether the team gets an email about new work. */
  notify: boolean;
}

export const DEFAULT_SETTINGS: AssignmentSettings = {
  instructions: '',
  forms: ['file', 'recording'],
  formats: ['pdf', 'docx', 'jpg', 'png', 'mp4', 'mov', 'mp3'],
  megabytes: 500,
  points: 10,
  pass: 6,
  dueDays: null,
  attempts: 2,
  notify: true,
};

/** How a sent file is shown: a recording plays in place, anything else shows its name. */
export type FileKind = 'file' | 'video' | 'audio';
export const FILE_KINDS = ['file', 'video', 'audio'] as const satisfies readonly FileKind[];

/** The format of a file's name, `jpeg` counted as `jpg`; null for one no assignment takes. */
export function formatOf(name: string): Format | null {
  const extension = fileTypeFor('submission', name)?.extension;
  const format = extension === 'jpeg' ? 'jpg' : extension;
  return FORMATS.find((each) => each === format) ?? null;
}

/** Whether the file can be played in place: a recording, or a file that is one. */
export function mediaKindOf(name: string, kind: FileKind): 'video' | 'audio' | 'image' | null {
  if (kind !== 'file') return kind;
  const format = formatOf(name);
  if (VIDEO_FORMATS.some((each) => each === format)) return 'video';
  if (AUDIO_FORMATS.some((each) => each === format)) return 'audio';
  return format === 'jpg' || format === 'png' ? 'image' : null;
}

/** The formats a student may send: of the files the creator allows, and of recordings. */
export function acceptedFormats({
  forms,
  formats,
}: Pick<AssignmentSettings, 'forms' | 'formats'>): Format[] {
  return FORMATS.filter(
    (format) =>
      (forms.includes('file') && formats.includes(format)) ||
      (forms.includes('recording') && RECORDING_FORMATS.includes(format)),
  );
}

export type FileRefusal = 'invalid-type' | 'too-large' | 'empty';

/** Why the assignment does not take this file; null when it does. */
export function fileRefusal(
  settings: Pick<AssignmentSettings, 'forms' | 'formats' | 'megabytes'>,
  { name, size, kind }: { name: string; size: number; kind: FileKind },
): FileRefusal | null {
  const format = formatOf(name);
  const taken =
    format !== null &&
    (kind === 'file'
      ? acceptedFormats(settings).includes(format)
      : settings.forms.includes('recording') && RECORDING_FORMATS.includes(format));
  if (!taken) return 'invalid-type';
  if (size < 1) return 'empty';
  return size > settings.megabytes * 1024 * 1024 ? 'too-large' : null;
}

/** Whether these points pass. */
export const passes = (points: number, pass: number): boolean => points >= pass;

/** The last day work is in time: some days after the lesson opened, or after the assignment was written if later. */
export function dueOn(
  days: number | null,
  openedOn: string,
  writtenOn: string,
  addDays: (day: string, days: number) => string,
): string | null {
  if (days === null) return null;
  // `YYYY-MM-DD` sorts as text.
  return addDays(openedOn > writtenOn ? openedOn : writtenOn, days);
}

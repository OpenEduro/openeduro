// Browser-safe: the lesson editor, the video settings and the onboarding brand step import this file, so it takes
// only types from the modules and the rules from their browser-safe entry points.
import {
  FILE_RULES,
  fileTypeFor,
  multipartPartBytes,
  multipartPartCount,
  type FilePurpose,
} from '@openeduro/files/rules';
import type {
  VideoPlayback,
  VideoSettingsInput,
  VideoSettingsView,
  VideoSummary,
} from '@openeduro/video';
import {
  BUNNY_CDN_HOST,
  BUNNY_KEY_MAX_LENGTH,
  BUNNY_KEY_MIN_LENGTH,
  BUNNY_KEYS,
  BUNNY_LIBRARY_ID,
  VIDEO_RULES,
  videoTypeFor,
  type BunnyKey,
  type VideoProvider,
} from '@openeduro/video/rules';

// What the media screens (PLAN 2.2, mockups LessonEditor, SettingsVideo and the onboarding brand step) show for
// sizes, durations, files a module will refuse, and the refusals of the files, video and courses modules. Messages
// live under `web.media`; these helpers only pick the key. The modules check everything again.

/** A lesson's video as the editor shows it: its state and, once it plays, a signed way to play it. */
export interface LessonVideoView extends Omit<VideoSummary, 'createdAt'> {
  playback: VideoPlayback | null;
}

/** An uploaded file with a signed, short-lived link (invariant 11). */
export interface StoredFileView {
  id: string;
  name: string;
  size: number;
  url: string;
}

/** What the lesson editor shows of the lesson's media, and where a new video goes. */
export interface LessonMediaView {
  provider: VideoProvider;
  video: LessonVideoView | null;
  audio: StoredFileView | null;
  files: StoredFileView[];
}

/** The platform's logo in the onboarding brand step. */
export interface LogoView extends StoredFileView {
  width: number;
  height: number;
}

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

/** A size the way the mockups write it: "1,2 MB", "1,9 GB" (binary units, one decimal). */
export function formatBytes(bytes: number, locale: string): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: UNITS[unit],
    maximumFractionDigits: 1,
  }).format(value);
}

/** A duration the way players show it: "14:32", "1:02:03". */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

/** File types as people know them: "MP4, MOV, WebM". */
export function typeList(extensions: readonly string[]): string {
  return extensions
    .map((extension) => (extension === 'webm' ? 'WebM' : extension.toUpperCase()))
    .join(', ');
}

export type FileProblem = 'invalidType' | 'tooLarge' | 'empty';

interface PickedFile {
  name: string;
  size: number;
}

function sizeProblem(size: number, maxBytes: number): FileProblem | null {
  if (size < 1) return 'empty';
  return size > maxBytes ? 'tooLarge' : null;
}

/** Why the files module would refuse a file for `purpose`, checked before it is sent; null when it would not. */
export function fileProblem(purpose: FilePurpose, file: PickedFile): FileProblem | null {
  if (!fileTypeFor(purpose, file.name)) return 'invalidType';
  return sizeProblem(file.size, FILE_RULES[purpose].maxBytes);
}

/** Why the video module would refuse a video for the platform's provider; null when it would not. */
export function videoProblem(provider: VideoProvider, file: PickedFile): FileProblem | null {
  if (!videoTypeFor(provider, file.name)) return 'invalidType';
  return sizeProblem(file.size, VIDEO_RULES[provider].maxBytes);
}

/** A part of a multipart upload: its number and its bytes of the file. */
export interface FilePart {
  partNumber: number;
  start: number;
  end: number;
}

/**
 * The parts of a file of `size` that still have to be sent, in the sizes the server signs (`multipartPartBytes`),
 * and the ones storage already has in full, so an interrupted upload resumes.
 */
export function partsToSend(
  size: number,
  stored: readonly { partNumber: number; size: number; etag: string }[],
): { done: { partNumber: number; etag: string }[]; todo: FilePart[] } {
  const done: { partNumber: number; etag: string }[] = [];
  const todo: FilePart[] = [];
  let start = 0;
  for (let partNumber = 1; partNumber <= multipartPartCount(size); partNumber += 1) {
    const bytes = multipartPartBytes(size, partNumber) ?? 0;
    const kept = stored.find((part) => part.partNumber === partNumber && part.size === bytes);
    if (kept) done.push({ partNumber, etag: kept.etag });
    else todo.push({ partNumber, start, end: start + bytes });
    start += bytes;
  }
  return { done, todo };
}

// ---- Refusals --------------------------------------------------------------------------------------------------

export type MediaNotice =
  | 'invalidType'
  | 'tooLarge'
  | 'invalidFile'
  | 'notUploaded'
  | 'notFound'
  | 'tooManyFiles'
  | 'noAccount'
  | 'bunnyUnreachable'
  | 'limitReached'
  | 'uploadFailed'
  | 'cancelled'
  | 'unexpected';

/** What a media action answers: its value, or the notice to show. */
export type MediaResult<T = null> = { ok: true; value: T } | { ok: false; notice: MediaNotice };

/** How a transfer ended, for the screen reader's announcement. */
export type TransferEnd = 'done' | 'cancelled' | 'failed';

/** How a sent file's result ends its transfer: a cancel is not a failure (no alert). */
export function transferEnd(result: { ok: boolean; notice?: MediaNotice }): TransferEnd {
  if (result.ok) return 'done';
  return result.notice === 'cancelled' ? 'cancelled' : 'failed';
}

/** An error's own fields, when it is the named error (checked by name: this file cannot import the classes). */
function errorNamed(error: unknown, name: string): Record<string, unknown> | null {
  return error instanceof Error && error.name === name
    ? (error as Error & Record<string, unknown>)
    : null;
}

const NOTICES: Readonly<Record<string, Readonly<Record<string, MediaNotice>>>> = {
  FileError: {
    'invalid-type': 'invalidType',
    'too-large': 'tooLarge',
    'invalid-file': 'invalidFile',
    'not-uploaded': 'notUploaded',
    'invalid-part': 'notUploaded',
    'not-found': 'notFound',
    'not-pending': 'notFound',
  },
  VideoError: {
    'invalid-type': 'invalidType',
    'too-large': 'tooLarge',
    'not-found': 'notFound',
    'not-ready': 'notFound',
    'not-uploading': 'notFound',
    'not-uploaded': 'notUploaded',
    'no-account': 'noAccount',
    'bunny-unreachable': 'bunnyUnreachable',
    'bunny-rejected': 'noAccount',
  },
  CourseError: {
    'not-found': 'notFound',
    'invalid-media': 'notFound',
    'too-many-files': 'tooManyFiles',
    // An upload that is not a ready image of the lesson's content (PLAN 2.3c).
    'invalid-image': 'invalidFile',
  },
};

/** Turns what a media action caught into the notice the screen shows. */
export function mediaNotice(error: unknown): MediaNotice {
  if (errorNamed(error, 'UsageLimitReached')) return 'limitReached';
  for (const [name, codes] of Object.entries(NOTICES)) {
    const code = errorNamed(error, name)?.code;
    if (typeof code === 'string') return codes[code] ?? 'unexpected';
  }
  return 'unexpected';
}

/**
 * Bunny's transcoding issue codes by number (its API returns either form), and the failures the video module records
 * itself. Only these are shown to the creator; anything else gets the generic message.
 */
const FAILURE_CODES = [
  'Undefined',
  'StreamLengthsDifference',
  'TranscodingWarnings',
  'IncompatibleResolution',
  'InvalidFramerate',
  'VideoExceededMaxDuration',
  'AudioExceededMaxDuration',
  'OriginalCorrupted',
  'TranscriptionFailed',
  'JitIncompatible',
  'JitFailed',
] as const;
const OWN_FAILURES = ['EncodingFailed', 'UploadFailed', 'VideoDeleted'] as const;

/** The failure code to show for a failed video, by name; null when it is not one we know. */
export function failureCode(failure: string | null): string | null {
  if (failure === null) return null;
  const byNumber = /^\d+$/.test(failure) ? FAILURE_CODES[Number(failure)] : undefined;
  if (byNumber) return byNumber;
  const known: readonly string[] = [...FAILURE_CODES, ...OWN_FAILURES];
  return known.includes(failure) ? failure : null;
}

// ---- SettingsVideo ---------------------------------------------------------------------------------------------

export interface VideoSettingsValues {
  provider: VideoProvider;
  libraryId: string;
  cdnHost: string;
  apiKey: string;
  readOnlyKey: string;
  tokenKey: string;
}

export type VideoSettingsField = 'libraryId' | 'cdnHost' | BunnyKey;

export type VideoSettingsErrorKey =
  | 'required'
  | 'libraryId'
  | 'cdnHost'
  | 'apiKeyRequired'
  | 'readOnlyKeyRequired'
  | 'tokenKeyRequired'
  | 'minLength'
  | 'maxLength'
  | 'libraryInUse'
  | 'invalid';

export interface VideoSettingsError {
  key: VideoSettingsErrorKey;
  values?: Record<string, number>;
}

export type VideoSettingsErrors = Partial<Record<VideoSettingsField, VideoSettingsError>>;

const KEY_REQUIRED: Readonly<Record<BunnyKey, VideoSettingsErrorKey>> = {
  apiKey: 'apiKeyRequired',
  readOnlyKey: 'readOnlyKeyRequired',
  tokenKey: 'tokenKeyRequired',
};

function patternError(
  value: string,
  pattern: RegExp,
  key: VideoSettingsErrorKey,
): VideoSettingsError | undefined {
  if (value === '') return { key: 'required' };
  return pattern.test(value) ? undefined : { key };
}

/** A key typed by the creator; empty keeps the saved one, so it is required only before a library is saved. */
function keyError(key: BunnyKey, value: string, saved: boolean): VideoSettingsError | undefined {
  const text = value.trim();
  if (text === '') return saved ? undefined : { key: KEY_REQUIRED[key] };
  if (text.length < BUNNY_KEY_MIN_LENGTH) {
    return { key: 'minLength', values: { min: BUNNY_KEY_MIN_LENGTH } };
  }
  if (text.length > BUNNY_KEY_MAX_LENGTH) {
    return { key: 'maxLength', values: { max: BUNNY_KEY_MAX_LENGTH, count: text.length } };
  }
  return undefined;
}

/** The mockup's rules for a Bunny library; `keysSaved` when the platform has one, whose keys an empty field keeps. */
export function videoSettingsErrors(
  values: VideoSettingsValues,
  keysSaved: boolean,
): VideoSettingsErrors {
  if (values.provider !== 'bunny') return {};
  const errors: Record<VideoSettingsField, VideoSettingsError | undefined> = {
    libraryId: patternError(values.libraryId.trim(), BUNNY_LIBRARY_ID, 'libraryId'),
    cdnHost: patternError(values.cdnHost.trim().toLowerCase(), BUNNY_CDN_HOST, 'cdnHost'),
    apiKey: keyError('apiKey', values.apiKey, keysSaved),
    readOnlyKey: keyError('readOnlyKey', values.readOnlyKey, keysSaved),
    tokenKey: keyError('tokenKey', values.tokenKey, keysSaved),
  };
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as VideoSettingsErrors;
}

/** What `saveVideoSettings` gets; VIDEO_SETTINGS_SCHEMA checks it again. */
export function videoSettingsPayload(values: VideoSettingsValues): VideoSettingsInput {
  if (values.provider !== 'bunny') return { provider: 'storage' };
  return {
    provider: 'bunny',
    libraryId: values.libraryId.trim(),
    cdnHost: values.cdnHost.trim().toLowerCase(),
    apiKey: values.apiKey.trim(),
    readOnlyKey: values.readOnlyKey.trim(),
    tokenKey: values.tokenKey.trim(),
  };
}

/** The form's values from the saved settings; keys are never shown, so their fields start empty. */
export function videoSettingsValues(view: VideoSettingsView): VideoSettingsValues {
  return {
    provider: view.provider,
    libraryId: view.bunny?.libraryId ?? '',
    cdnHost: view.bunny?.cdnHost ?? '',
    apiKey: '',
    readOnlyKey: '',
    tokenKey: '',
  };
}

export type VideoSettingsNotice = 'bunnyRejected' | 'bunnyUnreachable' | 'unexpected';

/** How a refused save of the video settings is shown: under its fields, or above the form. */
export type VideoSettingsFailure =
  { kind: 'fields'; fields: VideoSettingsErrors } | { kind: 'notice'; notice: VideoSettingsNotice };

const SETTINGS_FIELDS: readonly string[] = ['libraryId', 'cdnHost', ...BUNNY_KEYS];

/** Turns what the save action caught (VideoError, ZodError or anything else) into its view. */
export function videoSettingsFailure(error: unknown): VideoSettingsFailure {
  const refusal = errorNamed(error, 'VideoError');
  if (refusal) {
    if (refusal.code === 'keys-required' && Array.isArray(refusal.fields)) {
      const keys = (refusal.fields as unknown[]).filter((key): key is BunnyKey =>
        BUNNY_KEYS.some((known) => known === key),
      );
      return {
        kind: 'fields',
        fields: Object.fromEntries(keys.map((key) => [key, { key: KEY_REQUIRED[key] }])),
      };
    }
    if (refusal.code === 'library-in-use') {
      return { kind: 'fields', fields: { libraryId: { key: 'libraryInUse' } } };
    }
    if (refusal.code === 'bunny-rejected') return { kind: 'notice', notice: 'bunnyRejected' };
    if (refusal.code === 'bunny-unreachable') {
      return { kind: 'notice', notice: 'bunnyUnreachable' };
    }
  }
  const issues = errorNamed(error, 'ZodError')?.issues;
  if (Array.isArray(issues)) {
    const fields = Object.fromEntries(
      (issues as { path: readonly PropertyKey[] }[])
        .map((issue) => issue.path[0])
        .filter((field): field is string => typeof field === 'string')
        .filter((field) => SETTINGS_FIELDS.includes(field))
        .map((field) => [field, { key: 'invalid' } satisfies VideoSettingsError]),
    );
    if (Object.keys(fields).length > 0) return { kind: 'fields', fields };
  }
  return { kind: 'notice', notice: 'unexpected' };
}

/** Where Bunny sends the platform's video webhooks: the address the creator pastes into the library's settings. */
export function bunnyWebhookUrl(appUrl: string, tenantId: string): string {
  return `${new URL(appUrl).origin}/api/webhooks/video/bunny/${encodeURIComponent(tenantId)}`;
}

/** The watch-hour counter's period: the current calendar month (UTC) until now, with its number for the label. */
export function watchPeriod(now: Date): { from: Date; to: Date; month: number } {
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    to: now,
    month: now.getUTCMonth() + 1,
  };
}

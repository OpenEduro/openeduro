/**
 * What can be uploaded, per purpose (mockups LessonEditor and the onboarding brand step, ADR 0025; products, PLAN 3).
 * Browser-safe: the screens check a file before sending it, and the module checks it again.
 */
export const FILE_PURPOSES = [
  'attachment',
  'audio',
  'image',
  'lesson-image',
  'logo',
  'product',
  'submission',
  'video',
] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

/** Purposes whose files are images with a size in pixels, shown by the page builder. */
export type ImagePurpose = Extract<FilePurpose, 'image' | 'lesson-image'>;

export const FILE_STATUSES = ['pending', 'ready', 'discarded'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

const MB = 1024 * 1024;

export interface FileRule {
  /** Allowed extensions and the content type each is stored and served with. */
  types: Readonly<Record<string, string>>;
  maxBytes: number;
  /** Sent in parts, so a large file can resume. */
  multipart: boolean;
}

/** Images shown in a builder document: formats every browser shows and none that can hold a script (no SVG). */
const BUILDER_IMAGE: FileRule = {
  types: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' },
  maxBytes: 10 * MB,
  multipart: false,
};

export const FILE_RULES: Readonly<Record<FilePurpose, FileRule>> = {
  attachment: {
    types: {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      zip: 'application/zip',
      mp3: 'audio/mpeg',
    },
    maxBytes: 100 * MB,
    multipart: false,
  },
  audio: { types: { mp3: 'audio/mpeg' }, maxBytes: 500 * MB, multipart: false },
  // A page's image (PLAN 4, ADR 0027): public under `/media`, since published pages show it to anyone.
  image: BUILDER_IMAGE,
  // A lesson's image (ADR 0031): the same files, but its own purpose, so `/media` never serves it; students reach it
  // through their access to its lesson (signed, short-lived links, CLAUDE.md invariant 11).
  'lesson-image': BUILDER_IMAGE,
  logo: { types: { png: 'image/png', svg: 'image/svg+xml' }, maxBytes: 2 * MB, multipart: false },
  // A downloadable product's file (PLAN 3): never public, downloaded only through a signed, short-lived link.
  product: {
    types: {
      pdf: 'application/pdf',
      epub: 'application/epub+zip',
      zip: 'application/zip',
      mp3: 'audio/mpeg',
    },
    maxBytes: 2 * 1024 * MB,
    multipart: true,
  },
  // What a student hands in for an assignment (ADR 0056): never public, and deleted with their account. No HTML or SVG,
  // which could hold a script, and always served as a download.
  submission: {
    types: {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      zip: 'application/zip',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      txt: 'text/plain',
    },
    maxBytes: 2 * 1024 * MB,
    multipart: true,
  },
  // Played from storage without adaptive bitrate (ADR 0007): only formats browsers play.
  video: {
    types: { mp4: 'video/mp4', webm: 'video/webm' },
    maxBytes: 20 * 1024 * MB,
    multipart: true,
  },
};

/** Parts of a multipart upload: at least 8 MiB (S3 needs 5 MiB), and at most 10 000 of them. */
const MIN_PART_BYTES = 8 * MB;
const MAX_PARTS = 10_000;

/**
 * The size of every part of a multipart upload but the last, which holds the rest. Fixed by the total, so the server
 * signs each part for its exact size and the parts can never add up to more than was announced.
 */
export function multipartPartSize(totalBytes: number): number {
  return Math.max(MIN_PART_BYTES, Math.ceil(totalBytes / MAX_PARTS / MB) * MB);
}

export function multipartPartCount(totalBytes: number): number {
  return Math.max(1, Math.ceil(totalBytes / multipartPartSize(totalBytes)));
}

/** The exact size of part `partNumber` of a file of `totalBytes`; null when the file has no such part. */
export function multipartPartBytes(totalBytes: number, partNumber: number): number | null {
  const count = multipartPartCount(totalBytes);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) return null;
  const size = multipartPartSize(totalBytes);
  return partNumber < count ? size : totalBytes - size * (count - 1);
}

/** A logo's smallest side in pixels. */
export const LOGO_MIN_PIXELS = 256;
/** A page image's largest side in pixels. */
export const IMAGE_MAX_PIXELS = 20_000;
/** A page image's most pixels: visitors' browsers decode it whole, whatever its compressed size. */
export const IMAGE_MAX_AREA = 50_000_000;
export const FILE_NAME_MAX_LENGTH = 200;

/** The type of `name` for `purpose`, from its extension; null when the purpose does not allow it. */
export function fileTypeFor(
  purpose: FilePurpose,
  name: string,
): { extension: string; contentType: string } | null {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = name.slice(dot + 1).toLowerCase();
  const contentType = FILE_RULES[purpose].types[extension];
  return contentType ? { extension, contentType } : null;
}

/**
 * The name as shown and offered for download: the last part of a path, without control characters or direction
 * overrides (which can disguise an extension), shortened by whole characters.
 */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
  const characters = Array.from(clean);
  if (characters.length <= FILE_NAME_MAX_LENGTH) return clean;
  const dot = characters.lastIndexOf('.');
  const extension = dot > 0 && characters.length - dot <= 10 ? characters.slice(dot) : [];
  return [...characters.slice(0, FILE_NAME_MAX_LENGTH - extension.length), ...extension].join('');
}

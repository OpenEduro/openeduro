/**
 * What can be uploaded, per purpose (mockups LessonEditor and the onboarding brand step, ADR 0024). Browser-safe:
 * the screens check a file before sending it, and the module checks it again.
 */
export const FILE_PURPOSES = ['attachment', 'audio', 'logo', 'video'] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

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
  logo: { types: { png: 'image/png', svg: 'image/svg+xml' }, maxBytes: 2 * MB, multipart: false },
  // Played from storage without adaptive bitrate (ADR 0007): only formats browsers play.
  video: {
    types: { mp4: 'video/mp4', webm: 'video/webm' },
    maxBytes: 20 * 1024 * MB,
    multipart: true,
  },
};

/** A logo's smallest side in pixels. */
export const LOGO_MIN_PIXELS = 256;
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

/** The name as shown and offered for download: the last part of a path, without control characters, shortened. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (clean.length <= FILE_NAME_MAX_LENGTH) return clean;
  const dot = clean.lastIndexOf('.');
  const extension = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
  return clean.slice(0, FILE_NAME_MAX_LENGTH - extension.length) + extension;
}

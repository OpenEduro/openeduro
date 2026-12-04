/**
 * Video rules shared by the module and the screens (mockups SettingsVideo and LessonEditor, ADR 0025). Browser-safe.
 */

/**
 * Where videos are stored and played from:
 * - `storage`: the installation's own file storage, MP4 or WebM without adaptive bitrate (ADR 0007's free fallback),
 *   the default;
 * - `bunny`: the creator's own Bunny Stream library.
 */
export const VIDEO_PROVIDERS = ['storage', 'bunny'] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

/** `discarded` until a background job deletes the video from its provider. */
export const VIDEO_STATUSES = ['uploading', 'processing', 'ready', 'failed', 'discarded'] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

const GB = 1024 * 1024 * 1024;

/** Mockup LessonEditor: "MP4, MOV, WebM · do 20 GB"; storage plays only what browsers play. */
export const VIDEO_RULES: Readonly<
  Record<VideoProvider, { types: Readonly<Record<string, string>>; maxBytes: number }>
> = {
  storage: { types: { mp4: 'video/mp4', webm: 'video/webm' }, maxBytes: 20 * GB },
  bunny: {
    types: { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' },
    maxBytes: 20 * GB,
  },
};

/** The type of a video file for a provider, from its extension; null when the provider does not take it. */
export function videoTypeFor(provider: VideoProvider, name: string): string | null {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return VIDEO_RULES[provider].types[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** Mockup SettingsVideo. */
export const BUNNY_LIBRARY_ID = /^\d{3,10}$/;
export const BUNNY_CDN_HOST = /^vz-[a-z0-9-]+\.b-cdn\.net$/;
export const BUNNY_KEY_MIN_LENGTH = 30;
export const BUNNY_KEY_MAX_LENGTH = 200;
/** The three keys of a Bunny library: API (managing videos), read-only (signs webhooks) and token (signs playback). */
export const BUNNY_KEYS = ['apiKey', 'readOnlyKey', 'tokenKey'] as const;
export type BunnyKey = (typeof BUNNY_KEYS)[number];

/** The longest a video may last, in seconds (Bunny: 72 hours). */
export const VIDEO_MAX_SECONDS = 72 * 60 * 60;

/** Most seconds one heartbeat of the student player adds to the watch time of videos played from storage. */
export const WATCH_HEARTBEAT_MAX_SECONDS = 30;

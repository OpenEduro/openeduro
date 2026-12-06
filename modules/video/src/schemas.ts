import { z } from 'zod';
import {
  BUNNY_CDN_HOST,
  BUNNY_KEY_MAX_LENGTH,
  BUNNY_KEY_MIN_LENGTH,
  BUNNY_LIBRARY_ID,
  VIDEO_MAX_SECONDS,
} from './rules';

/** A key, or empty to keep the saved one (the screen never shows saved keys). */
const key = z
  .string()
  .trim()
  .refine((value) => value === '' || value.length >= BUNNY_KEY_MIN_LENGTH, 'too-short')
  .refine((value) => value.length <= BUNNY_KEY_MAX_LENGTH, 'too-long');

/** Mockup SettingsVideo: where new videos go, with the Bunny library's address and keys. */
export const VIDEO_SETTINGS_SCHEMA = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('storage') }),
  z.object({
    provider: z.literal('bunny'),
    libraryId: z.string().trim().regex(BUNNY_LIBRARY_ID),
    cdnHost: z.string().trim().toLowerCase().regex(BUNNY_CDN_HOST),
    apiKey: key,
    readOnlyKey: key,
    tokenKey: key,
  }),
]);
export type VideoSettingsInput = z.input<typeof VIDEO_SETTINGS_SCHEMA>;

export const VIDEO_UPLOAD_SCHEMA = z.object({ name: z.string().max(1000), size: z.number().int() });
export type VideoUploadInput = z.input<typeof VIDEO_UPLOAD_SCHEMA>;

export const VIDEO_COMPLETE_SCHEMA = z.object({
  parts: z
    .array(z.object({ partNumber: z.number().int(), etag: z.string() }))
    .max(10_000)
    .optional(),
  /** Read by the browser from the file, for videos played from storage. */
  durationSeconds: z.number().min(0).max(VIDEO_MAX_SECONDS).optional(),
});
export type VideoCompleteInput = z.input<typeof VIDEO_COMPLETE_SCHEMA>;

/** A heartbeat of the student player: the video, and the seconds played since the last heartbeat (clamped). */
export const STORAGE_PLAYBACK_SCHEMA = z.object({
  videoId: z.string(),
  seconds: z.number(),
  now: z.date().optional(),
});
export type StoragePlaybackInput = z.input<typeof STORAGE_PLAYBACK_SCHEMA>;

import { randomUUID } from 'node:crypto';
import { raw } from '@mikro-orm/core';
import { cleanFileName } from '@openeduro/files';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { verifyBunnySignature, type ProviderState } from './bunny';
import { Video, VideoAccount, VideoSettings, VideoWatch } from './entity';
import { VideoError } from './errors';
import { videoDiscarded } from './events';
import {
  adapterFor,
  bunnyAccess,
  keyContext,
  type VideoDeps,
  type VideoPlayback,
  type VideoRow,
  type VideoUpload,
} from './providers';
import {
  BUNNY_KEYS,
  VIDEO_RULES,
  WATCH_HEARTBEAT_MAX_SECONDS,
  videoTypeFor,
  type BunnyKey,
  type VideoProvider,
  type VideoStatus,
} from './rules';
import {
  STORAGE_PLAYBACK_SCHEMA,
  VIDEO_COMPLETE_SCHEMA,
  VIDEO_SETTINGS_SCHEMA,
  VIDEO_UPLOAD_SCHEMA,
  type StoragePlaybackInput,
  type VideoCompleteInput,
  type VideoSettingsInput,
  type VideoUploadInput,
} from './schemas';

export interface VideoSettingsView {
  provider: VideoProvider;
  /** The platform's Bunny library, without its keys; null when it has none. */
  bunny: { libraryId: string; cdnHost: string; hasKeys: true } | null;
}

export interface VideoSummary {
  id: string;
  provider: VideoProvider;
  name: string;
  size: number;
  status: VideoStatus;
  durationSeconds: number | null;
  resolutions: string[];
  failure: string | null;
  createdAt: Date;
}

export type WebhookResult = 'updated' | 'ignored' | 'invalid-signature' | 'no-account';

function summary(video: VideoRow): VideoSummary {
  return {
    id: video.id,
    provider: video.provider as VideoProvider,
    name: video.name,
    size: video.size,
    status: video.status as VideoStatus,
    durationSeconds: video.durationSeconds ?? null,
    resolutions: video.resolutions ? video.resolutions.split(',') : [],
    failure: video.failure ?? null,
    createdAt: video.createdAt,
  };
}

/** How far a video has come: a late message of an earlier step never moves it back. */
const PROGRESS: Record<ProviderState['status'], number> = {
  uploading: 0,
  processing: 1,
  ready: 2,
  failed: 2,
};

/** What the provider reports when it no longer has the video. */
const GONE: ProviderState = {
  status: 'failed',
  durationSeconds: null,
  resolutions: [],
  failure: 'VideoDeleted',
};

function apply(video: VideoRow, state: ProviderState): void {
  const current = video.status as VideoStatus;
  if (current !== 'discarded' && PROGRESS[state.status] < PROGRESS[current]) return;
  video.status = state.status;
  video.durationSeconds = state.durationSeconds;
  video.resolutions = state.resolutions.length > 0 ? state.resolutions.join(',') : null;
  video.failure = state.failure?.slice(0, 64) ?? null;
}

/** A video of this platform that was not discarded. */
async function requireRow({ em }: TenantContext, id: string): Promise<VideoRow> {
  if (!z.uuid().safeParse(id).success) throw new VideoError('not-found');
  const video = await em.findOne(Video, { id });
  if (!video || video.status === 'discarded') throw new VideoError('not-found');
  return video;
}

async function activeProvider({ em }: TenantContext): Promise<VideoProvider> {
  const settings = await em.findOne(VideoSettings, {});
  return (settings?.provider as VideoProvider | undefined) ?? 'storage';
}

/** Mockup SettingsVideo: where new videos go and the platform's Bunny library (never its keys). */
export async function getVideoSettings(context: TenantContext): Promise<VideoSettingsView> {
  const account = await context.em.findOne(VideoAccount, { provider: 'bunny' });
  return {
    provider: await activeProvider(context),
    bunny: account
      ? { libraryId: account.libraryId, cdnHost: account.cdnHost, hasKeys: true }
      : null,
  };
}

async function saveBunnyAccount(
  context: TenantContext,
  deps: VideoDeps,
  data: Extract<z.output<typeof VIDEO_SETTINGS_SCHEMA>, { provider: 'bunny' }>,
): Promise<void> {
  const saved = await bunnyAccess(context, deps);
  const current = await context.em.findOne(VideoAccount, { provider: 'bunny' });
  if (current && current.libraryId !== data.libraryId) {
    const inUse = await context.em.count(Video, {
      provider: 'bunny',
      status: { $ne: 'discarded' },
    });
    // Earlier videos are played and deleted through the saved library (ADR 0025).
    if (inUse > 0) throw new VideoError('library-in-use');
  }
  const keys = Object.fromEntries(
    BUNNY_KEYS.map((key) => [key, data[key] || saved?.[key] || '']),
  ) as Record<BunnyKey, string>;
  const missing = BUNNY_KEYS.filter((key) => !keys[key]);
  if (missing.length > 0) throw new VideoError('keys-required', missing);

  const check = await deps.bunny.checkLibrary({ libraryId: data.libraryId, apiKey: keys.apiKey });
  if (check === 'rejected') throw new VideoError('bunny-rejected');
  if (check === 'unreachable') throw new VideoError('bunny-unreachable');

  const sealed = Object.fromEntries(
    BUNNY_KEYS.map((key) => [key, deps.box.seal(keys[key], keyContext(context.tenantId, key))]),
  ) as Record<BunnyKey, string>;
  const fields = { libraryId: data.libraryId, cdnHost: data.cdnHost, ...sealed };
  const account = await context.em.findOne(VideoAccount, { provider: 'bunny' });
  if (account) Object.assign(account, fields);
  else
    context.em.create(VideoAccount, { tenantId: context.tenantId, provider: 'bunny', ...fields });
}

/**
 * Saves where new videos go. A Bunny library is checked with its API key and its keys are sealed; keys left empty
 * keep the saved ones. Earlier videos stay at their provider and keep playing (developer's decision, ADR 0025).
 */
export async function saveVideoSettings(
  context: TenantContext,
  deps: VideoDeps,
  input: VideoSettingsInput,
): Promise<void> {
  const data = VIDEO_SETTINGS_SCHEMA.parse(input);
  if (data.provider === 'bunny') await saveBunnyAccount(context, deps, data);
  const settings = await context.em.findOne(VideoSettings, {});
  if (settings) settings.provider = data.provider;
  else context.em.create(VideoSettings, { tenantId: context.tenantId, provider: data.provider });
  await context.em.flush();
}

/**
 * Starts the upload of a new video to the platform's provider and tells the browser how to send it. A video played
 * from storage counts against the storage limit (ADR 0018) through the files module.
 */
export async function startVideoUpload(
  context: TenantContext,
  deps: VideoDeps,
  usage: UsageGate,
  input: VideoUploadInput,
): Promise<{ videoId: string; upload: VideoUpload }> {
  const { name: given, size } = VIDEO_UPLOAD_SCHEMA.parse(input);
  const provider = await activeProvider(context);
  const name = cleanFileName(given);
  const contentType = name ? videoTypeFor(provider, name) : null;
  if (!contentType) throw new VideoError('invalid-type');
  if (size < 1 || size > VIDEO_RULES[provider].maxBytes) throw new VideoError('too-large');

  const adapter = await adapterFor(context, deps, provider);
  const { externalId, fileId } = await adapter.create({ name, size, contentType }, usage);
  try {
    const video = context.em.create(Video, {
      tenantId: context.tenantId,
      provider,
      externalId,
      fileId,
      name,
      size,
      status: 'uploading',
      durationSeconds: null,
      resolutions: null,
      failure: null,
    });
    await context.em.flush();
    return { videoId: video.id, upload: await adapter.upload(video) };
  } catch (error) {
    // The provider already has the video; without its row nothing would ever delete it.
    await adapter.abandon({ externalId });
    throw error;
  }
}

async function requireUploading(context: TenantContext, id: string): Promise<VideoRow> {
  const video = await requireRow(context, id);
  if (video.status !== 'uploading') throw new VideoError('not-uploading');
  return video;
}

/** A new ticket for a video still uploading, so the browser resumes where it stopped. */
export async function resumeVideoUpload(
  context: TenantContext,
  deps: VideoDeps,
  id: string,
): Promise<VideoUpload> {
  const video = await requireUploading(context, id);
  return (await adapterFor(context, deps, video.provider as VideoProvider)).upload(video);
}

/** The browser finished sending: a stored video is ready, a Bunny video starts processing. */
export async function completeVideoUpload(
  context: TenantContext,
  deps: VideoDeps,
  id: string,
  input: VideoCompleteInput,
): Promise<VideoSummary> {
  const data = VIDEO_COMPLETE_SCHEMA.parse(input);
  const video = await requireUploading(context, id);
  const adapter = await adapterFor(context, deps, video.provider as VideoProvider);
  apply(video, await adapter.complete(video, data));
  await context.em.flush();
  return summary(video);
}

/** The video's state; one still uploading or processing at its provider is asked again first. */
export async function refreshVideo(
  context: TenantContext,
  deps: VideoDeps,
  id: string,
): Promise<VideoSummary> {
  const video = await requireRow(context, id);
  if (video.status === 'uploading' || video.status === 'processing') {
    const adapter = await adapterFor(context, deps, video.provider as VideoProvider);
    apply(video, (await adapter.state(video)) ?? GONE);
    await context.em.flush();
  }
  return summary(video);
}

/** The video, or null when the platform has none with this id (or it was discarded). */
export async function getVideo(context: TenantContext, id: string): Promise<VideoSummary | null> {
  try {
    return summary(await requireRow(context, id));
  } catch (error) {
    if (error instanceof VideoError) return null;
    throw error;
  }
}

/** For another module that attaches a video (e.g. a lesson). */
export async function requireVideo(context: TenantContext, id: string): Promise<VideoSummary> {
  return summary(await requireRow(context, id));
}

/** A signed, short-lived way to play a ready video: Bunny's embedded player, or a link to the stored file. */
export async function videoPlayback(
  context: TenantContext,
  deps: VideoDeps,
  id: string,
): Promise<VideoPlayback> {
  const video = await requireRow(context, id);
  if (video.status !== 'ready') throw new VideoError('not-ready');
  return (await adapterFor(context, deps, video.provider as VideoProvider)).playback(video);
}

/**
 * Discards a video in the caller's transaction: it no longer plays, and the video module deletes it from its
 * provider in the background once the transaction commits.
 */
export async function discardVideo(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  const video = await requireRow(context, id);
  video.status = 'discarded';
  await context.em.flush();
  await events.emit(context, videoDiscarded, { videoId: video.id });
}

/** The job of `videoDiscarded`: deletes the video at its provider, then its row; a retry does nothing more. */
export async function purgeDiscardedVideo(
  context: TenantContext,
  deps: VideoDeps,
  id: string,
): Promise<void> {
  const video = await context.em.findOne(Video, { id });
  if (video?.status !== 'discarded') return;
  try {
    await (await adapterFor(context, deps, video.provider as VideoProvider)).remove(video);
  } catch (error) {
    // Without the account there is nothing left to delete it from; anything else is retried.
    if (!(error instanceof VideoError && error.code === 'no-account')) throw error;
  }
  context.em.remove(video);
  await context.em.flush();
}

const WEBHOOK_SCHEMA = z.object({
  VideoLibraryId: z.union([z.number(), z.string()]),
  VideoGuid: z.string().min(1).max(64),
});

function parseWebhook(body: string): z.output<typeof WEBHOOK_SCHEMA> | null {
  try {
    const parsed = WEBHOOK_SCHEMA.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * A status webhook from the platform's Bunny library (invariant 11): its signature is checked with the library's
 * read-only key, and the video's state is then read from Bunny's API rather than taken from the message.
 */
export async function handleBunnyWebhook(
  context: TenantContext,
  deps: VideoDeps,
  body: string,
  headers: Headers,
): Promise<WebhookResult> {
  const access = await bunnyAccess(context, deps);
  if (!access) return 'no-account';
  if (!verifyBunnySignature(body, headers, access.readOnlyKey)) return 'invalid-signature';
  const message = parseWebhook(body);
  if (!message || String(message.VideoLibraryId) !== access.libraryId) return 'ignored';
  const video = await context.em.findOne(Video, {
    provider: 'bunny',
    externalId: message.VideoGuid,
  });
  if (!video || video.status === 'discarded') return 'ignored';
  const state = await deps.bunny.getVideo(
    { libraryId: access.libraryId, apiKey: access.apiKey },
    message.VideoGuid,
  );
  apply(video, state ?? GONE);
  await context.em.flush();
  return 'updated';
}

/** The UTC calendar month (`YYYY-MM`) of `date`. */
const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/**
 * A heartbeat of the student player for a video of the platform: a video played from storage adds the seconds played
 * since the last one (0–{@link WATCH_HEARTBEAT_MAX_SECONDS}) to the month of `now`, in one atomic statement so
 * heartbeats at once add up. A Bunny video adds nothing (Bunny counts it); an unknown or discarded one is `not-found`.
 *
 * This module does not check who plays or how much time passed: callers pass only the `countedSeconds` that the
 * enrolments module's `recordWatch` returned for the same heartbeat, which bounds them by real time and by the
 * student's access to the lesson. Never pass seconds taken from the request.
 */
export async function recordStoragePlayback(
  context: TenantContext,
  input: StoragePlaybackInput,
): Promise<void> {
  const { videoId, seconds, now = new Date() } = STORAGE_PLAYBACK_SCHEMA.parse(input);
  const video = await requireRow(context, videoId);
  if (video.provider !== 'storage') return;
  const added = Math.round(Math.min(Math.max(seconds, 0), WATCH_HEARTBEAT_MAX_SECONDS));
  if (added === 0) return;
  await context.em
    .createQueryBuilder(VideoWatch)
    .insert({ id: randomUUID(), tenantId: context.tenantId, month: monthOf(now), seconds: added })
    .onConflict(['tenantId', 'month'])
    .merge({ seconds: raw('video_watch.seconds + excluded.seconds') })
    .execute();
}

/** Seconds of videos played from storage in the months of the period; null when none were recorded. */
async function storageWatchSeconds(
  { em }: TenantContext,
  { from, to }: { from: Date; to: Date },
): Promise<number | null> {
  const months = await em.find(VideoWatch, {
    month: { $gte: monthOf(from), $lte: monthOf(to) },
  });
  return months.length === 0 ? null : months.reduce((sum, month) => sum + month.seconds, 0);
}

/**
 * Hours watched on the platform in a period, to one decimal place (PLAN 2.2: the watch-hour counter): the Bunny
 * library's statistics plus the months of the period recorded for videos played from storage (PLAN 2.3b). Null when
 * the platform has neither a library nor storage watch time in the period.
 */
export async function watchHours(
  context: TenantContext,
  deps: VideoDeps,
  period: { from: Date; to: Date },
): Promise<number | null> {
  const stored = await storageWatchSeconds(context, period);
  const access = await bunnyAccess(context, deps);
  if (!access && stored === null) return null;
  const bunny = access
    ? await deps.bunny.watchSeconds(
        { libraryId: access.libraryId, apiKey: access.apiKey },
        period.from,
        period.to,
      )
    : 0;
  return Math.round(((bunny + (stored ?? 0)) / 3600) * 10) / 10;
}

/** The platform's videos for its data export, without keys or links. */
export async function exportVideos(context: TenantContext): Promise<VideoSummary[]> {
  const videos = await context.em.find(
    Video,
    { status: { $ne: 'discarded' } },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  return videos.map(summary);
}

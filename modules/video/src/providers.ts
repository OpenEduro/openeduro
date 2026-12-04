import type { InferEntity } from '@mikro-orm/core';
import {
  FileError,
  cleanFileName,
  completeUpload,
  deleteFile,
  fileUrl,
  startUpload,
  type FileStorage,
} from '@openeduro/files';
import type { SecretBox, TenantContext, UsageGate } from '@openeduro/platform';
import {
  BUNNY_TUS_URL,
  embedUrl,
  tusSignature,
  type BunnyClient,
  type ProviderState,
} from './bunny';
import { Video, VideoAccount } from './entity';
import { VideoError } from './errors';
import { BUNNY_KEYS, videoTypeFor, type BunnyKey, type VideoProvider } from './rules';
import type { VideoCompleteInput } from './schemas';

export type VideoRow = InferEntity<typeof Video>;

/** What the video module needs from the outside: storage, ENCRYPTION_KEY's box and the Bunny client. */
export interface VideoDeps {
  storage: FileStorage;
  box: SecretBox;
  bunny: BunnyClient;
}

/**
 * How the browser sends a video: in parts to the installation's storage (through the files module's signed parts),
 * or with TUS straight to Bunny, authorised by a signature instead of the API key.
 */
export type VideoUpload =
  | { kind: 'storage'; fileId: string }
  | {
      kind: 'tus';
      endpoint: string;
      headers: Record<string, string>;
      metadata: Record<string, string>;
    };

/** A signed, short-lived way to play a ready video (invariant 11). */
export type VideoPlayback =
  { kind: 'embed'; url: string } | { kind: 'file'; url: string; contentType: string };

/** A TUS ticket lives a day: an interrupted upload resumes within it. A playback link lives six hours. */
const TUS_TICKET_SECONDS = 24 * 60 * 60;
export const PLAYBACK_SECONDS = 6 * 60 * 60;

export interface BunnyAccess {
  libraryId: string;
  cdnHost: string;
  apiKey: string;
  readOnlyKey: string;
  tokenKey: string;
}

/** The sealing context of a key: bound to its platform, provider and field. */
export const keyContext = (tenantId: string, key: BunnyKey) =>
  `video-account:${tenantId}:bunny:${key}`;

/**
 * The platform's Bunny library with its keys opened, or null when it has none, or when its keys no longer open (e.g.
 * after ENCRYPTION_KEY changed): then the creator enters them again (ADR 0025).
 */
export async function bunnyAccess(
  context: TenantContext,
  { box }: Pick<VideoDeps, 'box'>,
): Promise<BunnyAccess | null> {
  const account = await context.em.findOne(VideoAccount, { provider: 'bunny' });
  if (!account) return null;
  try {
    const keys = Object.fromEntries(
      BUNNY_KEYS.map((key) => [key, box.open(account[key], keyContext(context.tenantId, key))]),
    ) as Record<BunnyKey, string>;
    return { libraryId: account.libraryId, cdnHost: account.cdnHost, ...keys };
  } catch {
    return null;
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * One provider's handling of a video (ADR 0007): upload, completion, state, playback and removal are written against
 * this interface, never against a provider directly.
 */
export interface VideoAdapter {
  create(
    file: { name: string; size: number; contentType: string },
    usage: UsageGate,
  ): Promise<{ externalId: string | null; fileId: string | null }>;
  upload(video: VideoRow): Promise<VideoUpload>;
  complete(video: VideoRow, input: VideoCompleteInput): Promise<ProviderState>;
  /** The provider's current state; null when the provider no longer has the video. */
  state(video: VideoRow): Promise<ProviderState | null>;
  playback(video: VideoRow): Promise<VideoPlayback>;
  remove(video: VideoRow): Promise<void>;
  /** Undoes `create` at the provider when the video could not be recorded (best effort). */
  abandon(created: { externalId: string | null }): Promise<void>;
}

/** The files module's refusals, as the video module's: callers handle one kind of error. */
async function asVideo<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof FileError)) throw error;
    const code = error.code;
    if (code === 'invalid-type' || code === 'too-large' || code === 'not-found') {
      throw new VideoError(code);
    }
    if (code === 'not-uploaded' || code === 'invalid-part') throw new VideoError('not-uploaded');
    if (code === 'not-pending') throw new VideoError('not-uploading');
    throw error;
  }
}

function storageAdapter(context: TenantContext, { storage }: VideoDeps): VideoAdapter {
  const fileOf = (video: VideoRow) => {
    if (!video.fileId) throw new VideoError('not-found');
    return video.fileId;
  };
  return {
    async create({ name, size }, usage) {
      const plan = await asVideo(() =>
        startUpload(context, storage, usage, { purpose: 'video', name, size }),
      );
      return { externalId: null, fileId: plan.fileId };
    },
    upload: (video) => Promise.resolve({ kind: 'storage', fileId: fileOf(video) }),
    async complete(video, { parts, durationSeconds }) {
      const result = await asVideo(() => completeUpload(context, storage, fileOf(video), parts));
      if (!result.ok) {
        return { status: 'failed', durationSeconds: null, resolutions: [], failure: result.code };
      }
      return {
        status: 'ready',
        durationSeconds: durationSeconds === undefined ? null : Math.round(durationSeconds),
        resolutions: [],
        failure: null,
      };
    },
    // Storage does not process videos: the state is what completing the upload left.
    state: (video) =>
      Promise.resolve({
        status: video.status === 'discarded' ? 'failed' : video.status,
        durationSeconds: video.durationSeconds ?? null,
        resolutions: [],
        failure: video.failure ?? null,
      } as ProviderState),
    async playback(video) {
      const url = await fileUrl(context, storage, fileOf(video), {
        expiresInSeconds: PLAYBACK_SECONDS,
      });
      return { kind: 'file', url, contentType: videoTypeFor('storage', video.name) ?? 'video/mp4' };
    },
    async remove(video) {
      if (video.fileId) await deleteFile(context, storage, video.fileId);
    },
    // The pending file goes with the transaction; a part upload left open is an accepted leftover (ADR 0025).
    abandon: () => Promise.resolve(),
  };
}

function bunnyAdapter(access: BunnyAccess, { bunny }: VideoDeps): VideoAdapter {
  const library = { libraryId: access.libraryId, apiKey: access.apiKey };
  const guidOf = (video: VideoRow) => {
    if (!video.externalId) throw new VideoError('not-found');
    return video.externalId;
  };
  return {
    async create({ name }) {
      return { externalId: await bunny.createVideo(library, name), fileId: null };
    },
    upload(video) {
      const videoId = guidOf(video);
      const expires = nowSeconds() + TUS_TICKET_SECONDS;
      const type = videoTypeFor('bunny', video.name) ?? 'video/mp4';
      return Promise.resolve({
        kind: 'tus',
        endpoint: BUNNY_TUS_URL,
        headers: {
          AuthorizationSignature: tusSignature({ ...library, expires, videoId }),
          AuthorizationExpire: String(expires),
          VideoId: videoId,
          LibraryId: access.libraryId,
        },
        metadata: { filetype: type, title: cleanFileName(video.name) },
      });
    },
    async complete(video) {
      const state = await bunny.getVideo(library, guidOf(video));
      if (!state)
        return {
          status: 'failed',
          durationSeconds: null,
          resolutions: [],
          failure: 'UploadFailed',
        };
      // The browser finished sending: Bunny may not have noticed yet, but the upload is no longer ours to do.
      return state.status === 'uploading' ? { ...state, status: 'processing' } : state;
    },
    state: (video) => bunny.getVideo(library, guidOf(video)),
    playback(video) {
      return Promise.resolve({
        kind: 'embed',
        url: embedUrl({
          libraryId: access.libraryId,
          videoId: guidOf(video),
          tokenKey: access.tokenKey,
          expires: nowSeconds() + PLAYBACK_SECONDS,
        }),
      });
    },
    async remove(video) {
      if (video.externalId) await bunny.deleteVideo(library, video.externalId);
    },
    async abandon({ externalId }) {
      if (externalId) await bunny.deleteVideo(library, externalId).catch(() => undefined);
    },
  };
}

/** The adapter of a provider for this platform; Bunny needs the platform's library. */
export async function adapterFor(
  context: TenantContext,
  deps: VideoDeps,
  provider: VideoProvider,
): Promise<VideoAdapter> {
  if (provider === 'storage') return storageAdapter(context, deps);
  const access = await bunnyAccess(context, deps);
  if (!access) throw new VideoError('no-account');
  return bunnyAdapter(access, deps);
}

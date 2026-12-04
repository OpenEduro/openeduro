import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { VideoStatus } from './rules';

/** Bunny Stream (docs.bunny.net, checked 2026-12-04; ADR 0007, 0025). */
export const BUNNY_API_URL = 'https://video.bunnycdn.com';
export const BUNNY_TUS_URL = 'https://video.bunnycdn.com/tusupload';
export const BUNNY_EMBED_URL = 'https://player.mediadelivery.net/embed';

export interface BunnyLibrary {
  libraryId: string;
  apiKey: string;
}

/** A video as its provider sees it. */
export interface ProviderState {
  status: Exclude<VideoStatus, 'discarded'>;
  durationSeconds: number | null;
  /** Highest first, e.g. `['1080p', '720p']`. */
  resolutions: string[];
  /** The provider's reason when it failed, e.g. `OriginalCorrupted`. */
  failure: string | null;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** `AuthorizationSignature` of a TUS upload: sha256(library id + API key + expiry + video id). */
export function tusSignature({
  libraryId,
  apiKey,
  expires,
  videoId,
}: BunnyLibrary & { expires: number; videoId: string }): string {
  return sha256(`${libraryId}${apiKey}${expires}${videoId}`);
}

/** The embedded player's address, signed with the library's token key ("Embed view token authentication"). */
export function embedUrl({
  libraryId,
  videoId,
  tokenKey,
  expires,
}: {
  libraryId: string;
  videoId: string;
  tokenKey: string;
  expires: number;
}): string {
  const url = new URL(
    `${BUNNY_EMBED_URL}/${encodeURIComponent(libraryId)}/${encodeURIComponent(videoId)}`,
  );
  url.searchParams.set('token', sha256(`${tokenKey}${videoId}${expires}`));
  url.searchParams.set('expires', String(expires));
  return url.toString();
}

/**
 * A webhook is Bunny's when `X-BunnyStream-Signature` is the hex HMAC-SHA256 of its raw body under the library's
 * read-only API key (version v1).
 */
export function verifyBunnySignature(body: string, headers: Headers, readOnlyKey: string): boolean {
  if (headers.get('x-bunnystream-signature-version') !== 'v1') return false;
  if (headers.get('x-bunnystream-signature-algorithm') !== 'hmac-sha256') return false;
  const given = headers.get('x-bunnystream-signature') ?? '';
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac('sha256', readOnlyKey).update(body).digest();
  return timingSafeEqual(Buffer.from(given, 'hex'), expected);
}

const VIDEO_SCHEMA = z.object({
  status: z.number(),
  length: z.number().nullish(),
  availableResolutions: z.string().nullish(),
  transcodingMessages: z
    .array(
      z.object({
        level: z.number().nullish(),
        issueCode: z.union([z.string(), z.number()]).nullish(),
      }),
    )
    .nullish(),
});

const resolutionHeight = (resolution: string) => Number.parseInt(resolution, 10) || 0;

/**
 * Bunny's video statuses: 0 created (not uploaded yet), 1 uploaded, 2 processing, 3 transcoding, 4 finished,
 * 5 error, 6 upload failed, 7 JIT segmenting, 8 JIT playlists created (playable). Anything else is still processing.
 */
export function bunnyState(video: unknown): ProviderState {
  const data = VIDEO_SCHEMA.parse(video);
  const resolutions = (data.availableResolutions ?? '')
    .split(',')
    .map((each) => each.trim())
    .filter(Boolean)
    .sort((a, b) => resolutionHeight(b) - resolutionHeight(a));
  const base = {
    durationSeconds: data.length ? Math.round(data.length) : null,
    resolutions,
    failure: null,
  };
  switch (data.status) {
    case 0:
      return { ...base, status: 'uploading' };
    case 4:
    case 8:
      return { ...base, status: 'ready' };
    case 5: {
      const issue = data.transcodingMessages?.find((message) => message.issueCode != null);
      return { ...base, status: 'failed', failure: String(issue?.issueCode ?? 'EncodingFailed') };
    }
    case 6:
      return { ...base, status: 'failed', failure: 'UploadFailed' };
    default:
      return { ...base, status: 'processing' };
  }
}

export type LibraryCheck = 'ok' | 'rejected' | 'unreachable';

export interface BunnyClient {
  /** Whether the library accepts its API key. */
  checkLibrary(library: BunnyLibrary): Promise<LibraryCheck>;
  /** Creates an empty video to upload into; returns its id (guid). */
  createVideo(library: BunnyLibrary, title: string): Promise<string>;
  /** The video's state, or null when the library has no such video. */
  getVideo(library: BunnyLibrary, videoId: string): Promise<ProviderState | null>;
  /** Deletes a video; one already gone is fine. */
  deleteVideo(library: BunnyLibrary, videoId: string): Promise<void>;
  /** Seconds watched in the library between two days (statistics, last year only). */
  watchSeconds(library: BunnyLibrary, from: Date, to: Date): Promise<number>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const STATISTICS_SCHEMA = z.object({ watchTimeChart: z.record(z.string(), z.number()).nullish() });
const CREATED_SCHEMA = z.object({ guid: z.string().min(1) });

const day = (date: Date) => date.toISOString().slice(0, 10);

/** `apiUrl` lets tests and e2e point the client at a fake Bunny. */
export function createBunnyClient({
  apiUrl = BUNNY_API_URL,
  fetch = globalThis.fetch,
}: { apiUrl?: string; fetch?: Fetch } = {}): BunnyClient {
  async function call(
    library: BunnyLibrary,
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Response> {
    const url = `${apiUrl}/library/${encodeURIComponent(library.libraryId)}${path}`;
    return fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        AccessKey: library.apiKey,
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15_000),
    });
  }

  async function json(response: Response, what: string): Promise<unknown> {
    // The status only: the URL holds the library id and the request held the key.
    if (!response.ok) throw new Error(`Bunny Stream refused to ${what}: HTTP ${response.status}`);
    return response.json();
  }

  return {
    async checkLibrary(library) {
      try {
        const response = await call(library, '/videos?page=1&itemsPerPage=1');
        return response.ok ? 'ok' : 'rejected';
      } catch {
        return 'unreachable';
      }
    },
    async createVideo(library, title) {
      const response = await call(library, '/videos', { method: 'POST', body: { title } });
      return CREATED_SCHEMA.parse(await json(response, 'create a video')).guid;
    },
    async getVideo(library, videoId) {
      const response = await call(library, `/videos/${encodeURIComponent(videoId)}`);
      if (response.status === 404) return null;
      return bunnyState(await json(response, 'read a video'));
    },
    async deleteVideo(library, videoId) {
      const response = await call(library, `/videos/${encodeURIComponent(videoId)}`, {
        method: 'DELETE',
      });
      if (!response.ok && response.status !== 404) {
        throw new Error(`Bunny Stream refused to delete a video: HTTP ${response.status}`);
      }
    },
    async watchSeconds(library, from, to) {
      const response = await call(
        library,
        `/statistics?dateFrom=${day(from)}&dateTo=${day(to)}&hourly=false`,
      );
      const { watchTimeChart } = STATISTICS_SCHEMA.parse(await json(response, 'read statistics'));
      return Object.values(watchTimeChart ?? {}).reduce((sum, seconds) => sum + seconds, 0);
    },
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The client for the app. `BUNNY_STREAM_API_URL` replaces Bunny's address for the e2e stub only: it must be on this
 * machine, so a misconfigured setting can never send a creator's API key to another host.
 */
export function bunnyClientFromEnv(
  env: Record<string, string | undefined> = process.env,
): BunnyClient {
  const override = env.BUNNY_STREAM_API_URL;
  if (!override) return createBunnyClient();
  const url = URL.canParse(override) ? new URL(override) : null;
  if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) {
    throw new Error(
      'BUNNY_STREAM_API_URL may only point at a local stub (http://localhost:<port>)',
    );
  }
  return createBunnyClient({ apiUrl: url.origin });
}

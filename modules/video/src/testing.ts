import { randomUUID } from 'node:crypto';
import { BUNNY_API_URL, type BunnyLibrary } from './bunny';

export interface FakeBunnyRequest {
  method: string;
  url: string;
  accessKey: string | null;
  body: unknown;
}

/**
 * Bunny Stream's library API in memory, for module tests and the e2e stub server: one library, its API key, its
 * videos and statistics. Requests with another library or key are refused with 401, like Bunny does.
 */
export interface FakeBunny {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  handle(request: Request): Promise<Response>;
  requests: FakeBunnyRequest[];
  videos: Map<string, Record<string, unknown>>;
  /** Marks a video encoded (status 4) with these fields. */
  finish(videoId: string, fields?: Record<string, unknown>): void;
  /** Marks a video failed (status 5) with an issue code. */
  fail(videoId: string, issueCode: string): void;
  /** The statistics' watch time chart (seconds per day). */
  watchTime(chart: Record<string, number>): void;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeBunny(
  library: BunnyLibrary,
  { apiUrl = BUNNY_API_URL }: { apiUrl?: string } = {},
): FakeBunny {
  const requests: FakeBunnyRequest[] = [];
  const videos = new Map<string, Record<string, unknown>>();
  let chart: Record<string, number> = {};
  const base = new URL(apiUrl).pathname.replace(/\/$/, '');

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const text =
      request.method === 'GET' || request.method === 'DELETE' ? '' : await request.text();
    const accessKey = request.headers.get('AccessKey');
    requests.push({
      method: request.method,
      url: request.url,
      accessKey,
      body: text ? (JSON.parse(text) as unknown) : undefined,
    });
    const match = url.pathname
      .slice(base.length)
      .match(/^\/library\/([^/]+)\/(videos|statistics)(?:\/([^/]+))?$/);
    if (!match) return json({ message: 'Not found' }, 404);
    const [, libraryId, resource, videoId] = match;
    if (libraryId !== library.libraryId || accessKey !== library.apiKey) {
      return json({ message: 'Unauthorized' }, 401);
    }
    if (resource === 'statistics') return json({ watchTimeChart: chart, viewsChart: {} });
    if (!videoId && request.method === 'GET') {
      return json({ totalItems: videos.size, items: [...videos.values()] });
    }
    if (!videoId && request.method === 'POST') {
      const guid = randomUUID();
      const { title } = JSON.parse(text || '{}') as { title?: string };
      videos.set(guid, { guid, title, status: 0, length: 0, availableResolutions: null });
      return json(videos.get(guid));
    }
    const video = videoId ? videos.get(videoId) : undefined;
    if (!videoId || !video) return json({ message: 'Video not found' }, 404);
    if (request.method === 'DELETE') {
      videos.delete(videoId);
      return json({ success: true });
    }
    return json(video);
  }

  return {
    handle,
    fetch: (input, init) => handle(new Request(input, init)),
    requests,
    videos,
    finish(videoId, fields = {}) {
      const video = videos.get(videoId);
      if (video)
        Object.assign(video, { status: 4, length: 60, availableResolutions: '720p' }, fields);
    },
    fail(videoId, issueCode) {
      const video = videos.get(videoId);
      if (video)
        Object.assign(video, { status: 5, transcodingMessages: [{ level: 2, issueCode }] });
    },
    watchTime(next) {
      chart = next;
    },
  };
}

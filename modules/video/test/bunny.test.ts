import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUNNY_TUS_URL,
  bunnyClientFromEnv,
  bunnyState,
  createBunnyClient,
  embedUrl,
  tusSignature,
  verifyBunnySignature,
} from '../src/bunny';
import { createFakeBunny } from '../src/testing';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const library = { libraryId: '123456', apiKey: 'a'.repeat(36) };

describe('Bunny Stream signatures (docs.bunny.net, ADR 0007, 0025)', () => {
  it('signs a TUS upload as sha256(library id + API key + expiry + video id)', () => {
    expect(tusSignature({ ...library, expires: 1_800_000_000, videoId: 'guid-1' })).toBe(
      sha256(`123456${'a'.repeat(36)}1800000000guid-1`),
    );
    expect(BUNNY_TUS_URL).toBe('https://video.bunnycdn.com/tusupload');
  });

  it('signs the embedded player with the token key, the video and the expiry', () => {
    const url = new URL(
      embedUrl({
        libraryId: '123456',
        videoId: 'guid-1',
        tokenKey: 'token-key',
        expires: 1_800_000_000,
      }),
    );

    expect(url.origin + url.pathname).toBe('https://player.mediadelivery.net/embed/123456/guid-1');
    expect(url.searchParams.get('token')).toBe(sha256('token-keyguid-11800000000'));
    expect(url.searchParams.get('expires')).toBe('1800000000');
  });

  it('accepts a webhook only with the HMAC-SHA256 of its raw body under the read-only key', () => {
    const body = '{"VideoLibraryId":123456,"VideoGuid":"guid-1","Status":3}';
    const signature = createHmac('sha256', 'read-only-key').update(body).digest('hex');
    const headers = {
      'x-bunnystream-signature-version': 'v1',
      'x-bunnystream-signature-algorithm': 'hmac-sha256',
      'x-bunnystream-signature': signature,
    };

    expect(verifyBunnySignature(body, new Headers(headers), 'read-only-key')).toBe(true);
    expect(verifyBunnySignature(`${body} `, new Headers(headers), 'read-only-key')).toBe(false);
    expect(verifyBunnySignature(body, new Headers(headers), 'another-key')).toBe(false);
    expect(
      verifyBunnySignature(
        body,
        new Headers({ ...headers, 'x-bunnystream-signature-version': 'v2' }),
        'read-only-key',
      ),
    ).toBe(false);
    expect(
      verifyBunnySignature(
        body,
        new Headers({ ...headers, 'x-bunnystream-signature': 'zz' }),
        'read-only-key',
      ),
    ).toBe(false);
    expect(verifyBunnySignature(body, new Headers(), 'read-only-key')).toBe(false);
  });
});

describe('the Bunny client of the app', () => {
  it("talks to Bunny, and to a stub only on this machine: a creator's keys never go elsewhere", async () => {
    const stub = createFakeBunny(library, { apiUrl: 'http://localhost:3102' });
    const seen: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      seen.push(String(input));
      return stub.fetch(String(input), init);
    };
    try {
      await bunnyClientFromEnv({ BUNNY_STREAM_API_URL: 'http://localhost:3102' }).checkLibrary(
        library,
      );
    } finally {
      globalThis.fetch = original;
    }

    expect(seen[0]).toMatch(/^http:\/\/localhost:3102\/library\/123456\//);
    expect(() => bunnyClientFromEnv({})).not.toThrow();
    for (const elsewhere of [
      'https://evil.example',
      'http://10.0.0.5:3102',
      'http://localhost.evil.example',
      'not a url',
    ]) {
      expect(() => bunnyClientFromEnv({ BUNNY_STREAM_API_URL: elsewhere }), elsewhere).toThrow(
        /BUNNY_STREAM_API_URL/,
      );
    }
  });
});

describe("a Bunny video's state", () => {
  it('maps the video statuses: created is still uploading, finished is ready, errors fail with their issue', () => {
    expect(bunnyState({ status: 0 }).status).toBe('uploading');
    for (const status of [1, 2, 3, 7]) expect(bunnyState({ status }).status).toBe('processing');
    expect(bunnyState({ status: 4, length: 872, availableResolutions: '360p,1080p,720p' })).toEqual(
      {
        status: 'ready',
        durationSeconds: 872,
        resolutions: ['1080p', '720p', '360p'],
        failure: null,
      },
    );
    expect(bunnyState({ status: 8, length: 60 }).status).toBe('ready');
    expect(
      bunnyState({
        status: 5,
        transcodingMessages: [{ level: 2, issueCode: 'OriginalCorrupted' }],
      }),
    ).toMatchObject({ status: 'failed', failure: 'OriginalCorrupted' });
    expect(bunnyState({ status: 6 })).toMatchObject({ status: 'failed', failure: 'UploadFailed' });
    expect(bunnyState({ status: 99 }).status).toBe('processing');
  });
});

describe('the Bunny client', () => {
  it('checks a library with its API key: accepted, refused, or out of reach', async () => {
    const bunny = createFakeBunny(library);
    const client = createBunnyClient({ fetch: bunny.fetch });

    expect(await client.checkLibrary(library)).toBe('ok');
    expect(await client.checkLibrary({ ...library, apiKey: 'b'.repeat(36) })).toBe('rejected');
    expect(await client.checkLibrary({ ...library, libraryId: '999' })).toBe('rejected');
    const down = createBunnyClient({ fetch: () => Promise.reject(new TypeError('fetch failed')) });
    expect(await down.checkLibrary(library)).toBe('unreachable');
    expect(bunny.requests[0]).toMatchObject({
      method: 'GET',
      accessKey: library.apiKey,
      url: 'https://video.bunnycdn.com/library/123456/videos?page=1&itemsPerPage=1',
    });
  });

  it('creates, reads and deletes a video, and sums the watch time of a period', async () => {
    const bunny = createFakeBunny(library);
    const client = createBunnyClient({ fetch: bunny.fetch });

    const guid = await client.createVideo(library, 'lekcja.mp4');
    expect(await client.getVideo(library, guid)).toMatchObject({ status: 'uploading' });
    bunny.finish(guid, { length: 120, availableResolutions: '720p' });
    expect(await client.getVideo(library, guid)).toMatchObject({
      status: 'ready',
      durationSeconds: 120,
    });
    await client.deleteVideo(library, guid);
    await client.deleteVideo(library, guid);
    expect(await client.getVideo(library, guid)).toBeNull();

    bunny.watchTime({ '2026-12-01T00:00:00Z': 3600, '2026-12-02T00:00:00Z': 1800 });
    expect(await client.watchSeconds(library, new Date('2026-12-01'), new Date('2026-12-31'))).toBe(
      5400,
    );
    expect(bunny.requests.at(-1)?.url).toContain('/library/123456/statistics?dateFrom=2026-12-01');
  });

  it('turns an unexpected answer into an error without the key in it', async () => {
    const client = createBunnyClient({
      fetch: () => Promise.resolve(new Response('nope', { status: 500 })),
    });

    const error = await client.createVideo(library, 'x.mp4').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain('500');
    expect(String(error)).not.toContain(library.apiKey);
  });
});

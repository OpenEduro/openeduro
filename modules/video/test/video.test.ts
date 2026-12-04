import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, deleteTenantFiles, getFile, signUploadPart } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { createBunnyClient, tusSignature } from '../src/bunny';
import {
  Video,
  VideoAccount,
  VideoError,
  VideoSettings,
  VideoWatch,
  completeVideoUpload,
  discardVideo,
  exportVideos,
  getVideo,
  getVideoSettings,
  handleBunnyWebhook,
  recordStoragePlayback,
  refreshVideo,
  requireVideo,
  resumeVideoUpload,
  saveVideoSettings,
  startVideoUpload,
  videoDiscarded,
  videoModule,
  videoPlayback,
  watchHours,
  type VideoDeps,
} from '../src/index';
import { createFakeBunny, type FakeBunny } from '../src/testing';

let db: TestDatabase;
const storage = testStorage();
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
const tenants: string[] = [];

const KEYS = {
  apiKey: 'api-key-0123456789-0123456789-abcdef',
  readOnlyKey: 'read-only-0123456789-0123456789-abcd',
  tokenKey: 'token-key-0123456789-0123456789-abcd',
};
const LIBRARY = { libraryId: '123456', cdnHost: 'vz-abc123.b-cdn.net' };

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [StoredFile, Video, VideoAccount, VideoSettings, VideoWatch],
  });
});

afterAll(async () => {
  for (const tenantId of tenants) await deleteTenantFiles(storage, tenantId);
  await db?.drop();
});

function setup(): { tenantId: string; bunny: FakeBunny; deps: VideoDeps } {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  const bunny = createFakeBunny({ libraryId: LIBRARY.libraryId, apiKey: KEYS.apiKey });
  return {
    tenantId,
    bunny,
    deps: { storage, box, bunny: createBunnyClient({ fetch: bunny.fetch }) },
  };
}

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

function recordingBus(): EventBus & { emitted: { name: string; payload: unknown }[] } {
  const emitted: { name: string; payload: unknown }[] = [];
  return {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

const bunnySettings = (extra: Record<string, string> = {}) => ({
  provider: 'bunny' as const,
  ...LIBRARY,
  ...KEYS,
  ...extra,
});

async function withBunny(tenantId: string, deps: VideoDeps) {
  await inTenant(tenantId, (ctx) => saveVideoSettings(ctx, deps, bunnySettings()));
}

/** A video uploaded to the fake Bunny library; returns its id and Bunny's. */
async function bunnyVideo(tenantId: string, deps: VideoDeps) {
  return inTenant(tenantId, async (ctx) => {
    const { videoId, upload } = await startVideoUpload(ctx, deps, usage, {
      name: 'lekcja.mov',
      size: 1000,
    });
    if (upload.kind !== 'tus') throw new Error('expected a TUS upload');
    await completeVideoUpload(ctx, deps, videoId, {});
    return { videoId, guid: upload.headers.VideoId ?? '' };
  });
}

function signed(body: string, key = KEYS.readOnlyKey): Headers {
  return new Headers({
    'x-bunnystream-signature-version': 'v1',
    'x-bunnystream-signature-algorithm': 'hmac-sha256',
    'x-bunnystream-signature': createHmac('sha256', key).update(body).digest('hex'),
  });
}

describe('video settings (mockup SettingsVideo, ADR 0025)', () => {
  it("plays from the installation's storage until a Bunny library is set", async () => {
    const { tenantId } = setup();

    expect(await inTenant(tenantId, getVideoSettings)).toEqual({
      provider: 'storage',
      bunny: null,
    });
  });

  it('saves a Bunny library after checking its API key; the keys are sealed and never read back', async () => {
    const { tenantId, deps } = setup();

    await withBunny(tenantId, deps);

    expect(await inTenant(tenantId, getVideoSettings)).toEqual({
      provider: 'bunny',
      bunny: { ...LIBRARY, hasKeys: true },
    });
    const row = await inTenant(tenantId, (ctx) => ctx.em.findOneOrFail(VideoAccount, {}));
    for (const key of ['apiKey', 'readOnlyKey', 'tokenKey'] as const) {
      expect(row[key]).toMatch(/^v1\./);
      expect(row[key]).not.toContain(KEYS[key]);
    }
  });

  it('needs the three keys the first time, and keeps the saved keys when they are left empty later', async () => {
    const { tenantId, deps } = setup();

    const missing = await inTenant(tenantId, (ctx) =>
      saveVideoSettings(ctx, deps, bunnySettings({ tokenKey: '' })),
    ).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(VideoError);
    expect(missing).toMatchObject({ code: 'keys-required', fields: ['tokenKey'] });

    await withBunny(tenantId, deps);
    await inTenant(tenantId, (ctx) =>
      saveVideoSettings(ctx, deps, {
        provider: 'bunny',
        libraryId: LIBRARY.libraryId,
        cdnHost: 'vz-other.b-cdn.net',
        apiKey: '',
        readOnlyKey: '',
        tokenKey: '',
      }),
    );

    expect((await inTenant(tenantId, getVideoSettings)).bunny?.cdnHost).toBe('vz-other.b-cdn.net');
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    expect(guid).not.toBe('');
    expect(videoId).toBeTruthy();
  });

  it('refuses a library whose key Bunny refuses, says when Bunny is out of reach, and saves nothing then', async () => {
    const { tenantId, deps } = setup();
    const down = {
      ...deps,
      bunny: createBunnyClient({ fetch: () => Promise.reject(new Error('x')) }),
    };

    await expect(
      inTenant(tenantId, (ctx) =>
        saveVideoSettings(ctx, deps, bunnySettings({ apiKey: 'x'.repeat(36) })),
      ),
    ).rejects.toMatchObject({ code: 'bunny-rejected' });
    await expect(
      inTenant(tenantId, (ctx) => saveVideoSettings(ctx, down, bunnySettings())),
    ).rejects.toMatchObject({ code: 'bunny-unreachable' });
    expect(await inTenant(tenantId, getVideoSettings)).toEqual({
      provider: 'storage',
      bunny: null,
    });
  });

  it('refuses another library while videos of the saved one are in use, so they keep playing', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    await bunnyVideo(tenantId, deps);
    bunny.videos.clear();

    await expect(
      inTenant(tenantId, (ctx) =>
        saveVideoSettings(ctx, deps, bunnySettings({ libraryId: '654321' })),
      ),
    ).rejects.toMatchObject({ code: 'library-in-use' });
    await expect(
      inTenant(tenantId, (ctx) =>
        saveVideoSettings(ctx, deps, bunnySettings({ cdnHost: 'vz-new.b-cdn.net' })),
      ),
    ).resolves.toBeUndefined();
  });

  it('lets the creator enter the keys again once ENCRYPTION_KEY changed, and treats them as missing meanwhile', async () => {
    const { tenantId, deps } = setup();
    await withBunny(tenantId, deps);
    const rotated = { ...deps, box: createSecretBox(randomBytes(32)) };
    const body = '{}';

    expect(
      await inTenant(tenantId, (ctx) => handleBunnyWebhook(ctx, rotated, body, signed(body))),
    ).toBe('no-account');
    expect(
      await inTenant(tenantId, (ctx) =>
        watchHours(ctx, rotated, { from: new Date('2026-12-01'), to: new Date('2026-12-31') }),
      ),
    ).toBeNull();
    await expect(
      inTenant(tenantId, (ctx) =>
        saveVideoSettings(ctx, rotated, {
          ...bunnySettings(),
          apiKey: '',
          readOnlyKey: '',
          tokenKey: '',
        }),
      ),
    ).rejects.toMatchObject({
      code: 'keys-required',
      fields: ['apiKey', 'readOnlyKey', 'tokenKey'],
    });
    await inTenant(tenantId, (ctx) => saveVideoSettings(ctx, rotated, bunnySettings()));

    const { videoId } = await bunnyVideo(tenantId, rotated);
    expect(videoId).toBeTruthy();
  });

  it("checks the fields with the mockup's rules", async () => {
    const { tenantId, deps } = setup();
    const mistakes: Record<string, string>[] = [
      { libraryId: 'abc' },
      { libraryId: '12' },
      { cdnHost: 'https://vz-abc.b-cdn.net' },
      { cdnHost: 'example.com' },
      { apiKey: 'short' },
    ];
    for (const wrong of mistakes) {
      await expect(
        inTenant(tenantId, (ctx) => saveVideoSettings(ctx, deps, bunnySettings(wrong))),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it('keeps the library when switching back to storage, so its videos still play', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    bunny.finish(guid);

    await inTenant(tenantId, (ctx) => saveVideoSettings(ctx, deps, { provider: 'storage' }));

    expect(await inTenant(tenantId, getVideoSettings)).toEqual({
      provider: 'storage',
      bunny: { ...LIBRARY, hasKeys: true },
    });
    const playback = await inTenant(tenantId, async (ctx) => {
      await refreshVideo(ctx, deps, videoId);
      return videoPlayback(ctx, deps, videoId);
    });
    expect(playback.kind).toBe('embed');
  });
});

describe('uploading to storage (ADR 0007: MP4 from storage, without adaptive bitrate)', () => {
  it('uploads in parts, is ready at once with the duration the browser read, and plays from a signed link', async () => {
    const { tenantId, deps } = setup();
    const body = new TextEncoder().encode('not really an mp4');

    const video = await inTenant(tenantId, async (ctx) => {
      const { videoId, upload } = await startVideoUpload(ctx, deps, usage, {
        name: 'lekcja.mp4',
        size: body.length,
      });
      if (upload.kind !== 'storage') throw new Error('expected a storage upload');
      const target = await signUploadPart(ctx, storage, upload.fileId, {
        partNumber: 1,
        size: body.length,
      });
      const part = await fetch(target.url, { method: 'PUT', headers: target.headers, body });
      return completeVideoUpload(ctx, deps, videoId, {
        parts: [{ partNumber: 1, etag: part.headers.get('etag') ?? '' }],
        durationSeconds: 872.4,
      });
    });

    expect(video).toMatchObject({
      provider: 'storage',
      name: 'lekcja.mp4',
      status: 'ready',
      durationSeconds: 872,
    });
    const playback = await inTenant(tenantId, (ctx) => videoPlayback(ctx, deps, video.id));
    expect(playback.kind).toBe('file');
    const response = await fetch(playback.url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('not really an mp4');
  });

  it('refuses what browsers cannot play from storage, and files above 20 GB', async () => {
    const { tenantId, deps } = setup();
    await inTenant(tenantId, async (ctx) => {
      await expect(
        startVideoUpload(ctx, deps, usage, { name: 'lekcja.mov', size: 10 }),
      ).rejects.toMatchObject({ code: 'invalid-type' });
      await expect(
        startVideoUpload(ctx, deps, usage, { name: 'lekcja.mp4', size: 20 * 1024 ** 3 + 1 }),
      ).rejects.toMatchObject({ code: 'too-large' });
      expect(await ctx.em.count(Video, {})).toBe(0);
    });
  });

  it('fails a video whose upload storage did not get whole', async () => {
    const { tenantId, deps } = setup();
    const video = await inTenant(tenantId, async (ctx) => {
      const { videoId } = await startVideoUpload(ctx, deps, usage, { name: 'a.webm', size: 10 });
      return completeVideoUpload(ctx, deps, videoId, { parts: [{ partNumber: 1, etag: '"x"' }] });
    }).catch((error: unknown) => error);

    expect(video).toBeInstanceOf(VideoError);
    expect(video).toMatchObject({ code: 'not-uploaded' });
  });
});

describe('uploading to Bunny (resumable TUS straight from the browser)', () => {
  it('hands out a signed TUS ticket for a new Bunny video, then follows its encoding until ready', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const before = Math.floor(Date.now() / 1000);

    const { videoId, upload } = await inTenant(tenantId, (ctx) =>
      startVideoUpload(ctx, deps, usage, { name: 'lekcja-2-3.mov', size: 4_100_000_000 }),
    );

    if (upload.kind !== 'tus') throw new Error('expected a TUS upload');
    const guid = upload.headers.VideoId ?? '';
    expect(bunny.videos.get(guid)?.title).toBe('lekcja-2-3.mov');
    expect(upload.endpoint).toBe('https://video.bunnycdn.com/tusupload');
    expect(upload.metadata).toEqual({ filetype: 'video/quicktime', title: 'lekcja-2-3.mov' });
    const expires = Number(upload.headers.AuthorizationExpire);
    expect(expires).toBeGreaterThanOrEqual(before + 24 * 3600);
    expect(upload.headers.LibraryId).toBe(LIBRARY.libraryId);
    expect(upload.headers.AuthorizationSignature).toBe(
      tusSignature({ libraryId: LIBRARY.libraryId, apiKey: KEYS.apiKey, expires, videoId: guid }),
    );
    expect(JSON.stringify(upload)).not.toContain(KEYS.apiKey);

    const processing = await inTenant(tenantId, (ctx) =>
      completeVideoUpload(ctx, deps, videoId, {}),
    );
    expect(processing.status).toBe('processing');
    bunny.finish(guid, { length: 872, availableResolutions: '480p,1080p,720p' });
    const ready = await inTenant(tenantId, (ctx) => refreshVideo(ctx, deps, videoId));
    expect(ready).toMatchObject({
      status: 'ready',
      durationSeconds: 872,
      resolutions: ['1080p', '720p', '480p'],
    });

    const playback = await inTenant(tenantId, (ctx) => videoPlayback(ctx, deps, videoId));
    expect(playback.kind).toBe('embed');
    const url = new URL(playback.url);
    expect(url.pathname).toBe(`/embed/${LIBRARY.libraryId}/${guid}`);
    expect(Number(url.searchParams.get('expires'))).toBeGreaterThan(before);
  });

  it('gives a new ticket for the same Bunny video, so the browser resumes an interrupted upload', async () => {
    const { tenantId, deps } = setup();
    await withBunny(tenantId, deps);
    const { videoId, upload } = await inTenant(tenantId, (ctx) =>
      startVideoUpload(ctx, deps, usage, { name: 'a.mp4', size: 10 }),
    );

    const again = await inTenant(tenantId, (ctx) => resumeVideoUpload(ctx, deps, videoId));

    expect(again.kind === 'tus' && again.headers.VideoId).toBe(
      upload.kind === 'tus' && upload.headers.VideoId,
    );
  });

  it("reports a failed encoding with Bunny's reason", async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);

    bunny.fail(guid, 'OriginalCorrupted');
    const failed = await inTenant(tenantId, (ctx) => refreshVideo(ctx, deps, videoId));

    expect(failed).toMatchObject({ status: 'failed', failure: 'OriginalCorrupted' });
    await expect(
      inTenant(tenantId, (ctx) => videoPlayback(ctx, deps, videoId)),
    ).rejects.toMatchObject({
      code: 'not-ready',
    });
  });
});

describe("Bunny's webhooks (invariant 11: signatures verified)", () => {
  it('updates a video from a signed webhook, taking its state from Bunny rather than the message', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    bunny.finish(guid, { length: 30 });
    // The message says "failed"; the video's state comes from Bunny's API.
    const body = JSON.stringify({ VideoLibraryId: 123456, VideoGuid: guid, Status: 5 });

    const result = await inTenant(tenantId, (ctx) =>
      handleBunnyWebhook(ctx, deps, body, signed(body)),
    );

    expect(result).toBe('updated');
    expect(await inTenant(tenantId, (ctx) => getVideo(ctx, videoId))).toMatchObject({
      status: 'ready',
      durationSeconds: 30,
    });
  });

  it('never moves a video back: a late webhook of an earlier step leaves a ready video ready', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    bunny.finish(guid);
    await inTenant(tenantId, (ctx) => refreshVideo(ctx, deps, videoId));
    const video = bunny.videos.get(guid);
    if (video) video.status = 0;
    const body = JSON.stringify({ VideoLibraryId: 123456, VideoGuid: guid, Status: 0 });

    await inTenant(tenantId, (ctx) => handleBunnyWebhook(ctx, deps, body, signed(body)));

    expect((await inTenant(tenantId, (ctx) => getVideo(ctx, videoId)))?.status).toBe('ready');
  });

  it('fails a video that Bunny no longer has, whether a webhook or the editor finds out', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);

    bunny.videos.delete(guid);
    const refreshed = await inTenant(tenantId, (ctx) => refreshVideo(ctx, deps, videoId));

    expect(refreshed).toMatchObject({ status: 'failed', failure: 'VideoDeleted' });
  });

  it('refuses a wrong signature and ignores other libraries and unknown videos', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    bunny.finish(guid);
    const body = (library: number, video: string) =>
      JSON.stringify({ VideoLibraryId: library, VideoGuid: video, Status: 3 });

    await inTenant(tenantId, async (ctx) => {
      const ours = body(123456, guid);
      expect(await handleBunnyWebhook(ctx, deps, ours, signed(ours, 'another-key'))).toBe(
        'invalid-signature',
      );
      const other = body(999, guid);
      expect(await handleBunnyWebhook(ctx, deps, other, signed(other))).toBe('ignored');
      const unknown = body(123456, randomUUID());
      expect(await handleBunnyWebhook(ctx, deps, unknown, signed(unknown))).toBe('ignored');
      expect(await handleBunnyWebhook(ctx, deps, 'not json', signed('not json'))).toBe('ignored');
    });
    expect((await inTenant(tenantId, (ctx) => getVideo(ctx, videoId)))?.status).toBe('processing');
  });

  it('answers that a platform without a Bunny library has no webhooks', async () => {
    const { tenantId, deps } = setup();
    const body = '{}';

    expect(
      await inTenant(tenantId, (ctx) => handleBunnyWebhook(ctx, deps, body, signed(body))),
    ).toBe('no-account');
  });
});

const DECEMBER = new Date('2026-12-15T12:00:00Z');

/** A video row of the platform, without uploading anything. */
const videoRow = (tenantId: string, provider: 'storage' | 'bunny', status = 'ready') =>
  inTenant(tenantId, async (ctx) => {
    const id = randomUUID();
    await ctx.em.insert(Video, {
      id,
      tenantId,
      provider,
      name: 'lekcja.mp4',
      size: 1,
      status,
      durationSeconds: 600,
    });
    return id;
  });

const played = (tenantId: string, videoId: string, seconds: number, now = DECEMBER) =>
  inTenant(tenantId, (ctx) => recordStoragePlayback(ctx, { videoId, seconds, now }));

const storedSeconds = (tenantId: string) =>
  inTenant(tenantId, async (ctx) =>
    (await ctx.em.find(VideoWatch, {}, { orderBy: { month: 'asc' } })).map(({ month, seconds }) => [
      month,
      seconds,
    ]),
  );

describe('watch time of videos played from storage (PLAN 2.3b, ADR 0025)', () => {
  it("adds the student player's seconds to the month, at most 30 per heartbeat", async () => {
    const { tenantId } = setup();
    const videoId = await videoRow(tenantId, 'storage');

    await played(tenantId, videoId, 15);
    await played(tenantId, videoId, 600);
    await played(tenantId, videoId, -20);
    await played(tenantId, videoId, 14.6);
    // The last second of the year is December's; the next one is January's (UTC).
    await played(tenantId, videoId, 10, new Date('2026-12-31T23:59:59Z'));
    await played(tenantId, videoId, 5, new Date('2027-01-01T00:00:00Z'));

    expect(await storedSeconds(tenantId)).toEqual([
      ['2026-12', 70],
      ['2027-01', 5],
    ]);
  });

  it('loses no seconds when heartbeats arrive at once', async () => {
    const { tenantId } = setup();
    const videoId = await videoRow(tenantId, 'storage');

    await Promise.all(Array.from({ length: 8 }, () => played(tenantId, videoId, 30)));

    expect(await storedSeconds(tenantId)).toEqual([['2026-12', 240]]);
  });

  it('counts only videos of the platform played from storage', async () => {
    const { tenantId } = setup();
    const bunny = await videoRow(tenantId, 'bunny');
    const discarded = await videoRow(tenantId, 'storage', 'discarded');
    const foreign = await videoRow(setup().tenantId, 'storage');

    // Bunny counts its own videos.
    await played(tenantId, bunny, 30);
    for (const videoId of [discarded, foreign, randomUUID(), 'nie-uuid']) {
      const refused = await played(tenantId, videoId, 30).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(VideoError);
      expect(refused).toMatchObject({ code: 'not-found' });
    }
    expect(await storedSeconds(tenantId)).toEqual([]);
  });

  it("adds storage's watch time to Bunny's statistics, and counts it without a library", async () => {
    const both = setup();
    const storageOnly = setup();
    const neither = setup();
    await withBunny(both.tenantId, both.deps);
    both.bunny.watchTime({ '2026-12-01T00:00:00Z': 3600 });
    for (const { tenantId } of [both, storageOnly]) {
      const videoId = await videoRow(tenantId, 'storage');
      for (let beat = 0; beat < 60; beat++) await played(tenantId, videoId, 30);
      // Another month is outside the period.
      await played(tenantId, videoId, 30, new Date('2026-11-30T23:59:59Z'));
    }
    const month = { from: new Date('2026-12-01'), to: new Date('2026-12-31') };
    const hours = ({ tenantId, deps }: ReturnType<typeof setup>) =>
      inTenant(tenantId, (ctx) => watchHours(ctx, deps, month));

    expect(await hours(both)).toBe(1.5);
    expect(await hours(storageOnly)).toBe(0.5);
    expect(await hours(neither)).toBeNull();
  });
});

describe('discarding, watch hours, export and tenancy', () => {
  it('discards a video at once and deletes it from its provider in the background, idempotently', async () => {
    const { tenantId, deps, bunny } = setup();
    await withBunny(tenantId, deps);
    const { videoId, guid } = await bunnyVideo(tenantId, deps);
    const bus = recordingBus();

    await inTenant(tenantId, (ctx) => discardVideo(ctx, bus, videoId));

    expect(bus.emitted).toEqual([{ name: videoDiscarded.name, payload: { videoId } }]);
    await expect(inTenant(tenantId, (ctx) => requireVideo(ctx, videoId))).rejects.toMatchObject({
      code: 'not-found',
    });
    const listener = videoModule({ deps: () => deps }).listens?.find(
      (each) => each.event === videoDiscarded,
    );
    if (!listener) throw new Error('video listens to its discards');
    expect(listener.delivery).toBe('job');
    await inTenant(tenantId, (ctx) => listener.handle({ videoId }, ctx));
    await inTenant(tenantId, (ctx) => listener.handle({ videoId }, ctx));

    expect(bunny.videos.has(guid)).toBe(false);
    expect(await inTenant(tenantId, (ctx) => getVideo(ctx, videoId))).toBeNull();
  });

  it("deletes a stored video's file with it", async () => {
    const { tenantId, deps } = setup();
    const { videoId, upload } = await inTenant(tenantId, (ctx) =>
      startVideoUpload(ctx, deps, usage, { name: 'a.mp4', size: 5 }),
    );
    if (upload.kind !== 'storage') throw new Error('expected a storage upload');
    const listener = videoModule({ deps: () => deps }).listens?.[0];

    await inTenant(tenantId, (ctx) => discardVideo(ctx, recordingBus(), videoId));
    await inTenant(tenantId, (ctx) => listener?.handle({ videoId }, ctx) ?? Promise.resolve());

    expect(await inTenant(tenantId, (ctx) => getFile(ctx, upload.fileId))).toBeNull();
  });

  it("counts watch hours from the Bunny library's statistics, and none without a library", async () => {
    const withLibrary = setup();
    const without = setup();
    await withBunny(withLibrary.tenantId, withLibrary.deps);
    withLibrary.bunny.watchTime({ '2026-12-01T00:00:00Z': 3600, '2026-12-02T00:00:00Z': 1800 });
    const month = { from: new Date('2026-12-01'), to: new Date('2026-12-31') };

    expect(
      await inTenant(withLibrary.tenantId, (ctx) => watchHours(ctx, withLibrary.deps, month)),
    ).toBe(1.5);
    expect(
      await inTenant(without.tenantId, (ctx) => watchHours(ctx, without.deps, month)),
    ).toBeNull();
  });

  it('exports the videos without keys or links', async () => {
    const { tenantId, deps } = setup();
    await withBunny(tenantId, deps);
    await bunnyVideo(tenantId, deps);

    const videos = await inTenant(tenantId, (ctx) => exportVideos(ctx));

    expect(videos).toEqual([
      expect.objectContaining({ provider: 'bunny', name: 'lekcja.mov', status: 'processing' }),
    ]);
    expect(JSON.stringify(videos)).not.toContain(KEYS.apiKey);
  });

  it("never reaches another platform's videos or library", async () => {
    const anna = setup();
    const bob = setup();
    await withBunny(anna.tenantId, anna.deps);
    const { videoId } = await bunnyVideo(anna.tenantId, anna.deps);

    await inTenant(bob.tenantId, async (ctx) => {
      expect(await getVideo(ctx, videoId)).toBeNull();
      await expect(refreshVideo(ctx, bob.deps, videoId)).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(videoPlayback(ctx, bob.deps, videoId)).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(discardVideo(ctx, recordingBus(), videoId)).rejects.toMatchObject({
        code: 'not-found',
      });
      expect((await getVideoSettings(ctx)).bunny).toBeNull();
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Video,
      makeData: () => ({ provider: 'storage', name: 'a.mp4', size: 1, status: 'ready' }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: VideoSettings,
      makeData: () => ({ provider: 'storage' }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: VideoWatch,
      makeData: () => ({ month: '2026-12', seconds: 30 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: VideoAccount,
      makeData: () => ({
        provider: 'bunny',
        libraryId: '123',
        cdnHost: 'vz-a.b-cdn.net',
        apiKey: 'v1.a',
        readOnlyKey: 'v1.b',
        tokenKey: 'v1.c',
      }),
    });
  });
});

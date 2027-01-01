import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import {
  createRegistry,
  usageGate,
  UsageLimitReached,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FileError,
  StoredFile,
  abortUpload,
  completeUpload,
  deleteFile,
  deleteTenantFiles,
  discardFile,
  exportFiles,
  fileDiscarded,
  fileKey,
  fileUrl,
  filesModule,
  getFile,
  listUploadParts,
  requireReadyFile,
  signUploadPart,
  startUpload,
  multipartPartSize,
  openImage,
  readyImages,
  type FileStorage,
  type UploadTarget,
} from '../src/index';
import { testStorage } from '../src/testing';
import { jpeg, png, webp } from './fixtures';

let db: TestDatabase;
let storage: FileStorage;
const usage = usageGate(createRegistry([]));
const tenants: string[] = [];

beforeAll(async () => {
  db = await createTestDatabase({ entities: [StoredFile] });
  storage = testStorage();
});

afterAll(async () => {
  for (const tenantId of tenants) await deleteTenantFiles(storage, tenantId);
  await db?.drop();
});

const newTenant = () => {
  const id = randomUUID();
  tenants.push(id);
  return id;
};

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** Sends a body to an upload target the way a browser does. */
async function send(target: UploadTarget, body: Uint8Array | string): Promise<Response> {
  return fetch(target.url, { method: target.method, headers: target.headers, body });
}

/** Records emitted events instead of queueing them. */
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

async function uploaded(
  tenantId: string,
  purpose: 'attachment' | 'logo' | 'audio' | 'image' | 'lesson-image',
  name: string,
  body: Uint8Array | string,
) {
  const size = typeof body === 'string' ? Buffer.byteLength(body) : body.length;
  const result = await inTenant(tenantId, async (ctx) => {
    const plan = await startUpload(ctx, storage, usage, { purpose, name, size });
    if (plan.method !== 'single') throw new Error('expected a single upload');
    expect((await send(plan.target, body)).status).toBe(200);
    return completeUpload(ctx, storage, plan.fileId);
  });
  // Thrown outside the transaction, so the refusal's clean-up stays committed.
  if (!result.ok) throw new FileError(result.code);
  return result.file;
}

describe('files (ADR 0025)', () => {
  it('uploads an attachment straight to storage and hands out a short-lived download link', async () => {
    const anna = newTenant();

    const file = await uploaded(anna, 'attachment', 'Karta pracy.pdf', '%PDF-1.7 hello');

    expect(file).toMatchObject({
      purpose: 'attachment',
      name: 'Karta pracy.pdf',
      size: 14,
      contentType: 'application/pdf',
      status: 'ready',
    });
    const url = await inTenant(anna, (ctx) => fileUrl(ctx, storage, file.id));
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900');
    const download = await fetch(url);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain('attachment');
    expect(download.headers.get('content-disposition')).toContain("UTF-8''Karta%20pracy.pdf");
    expect(await download.text()).toBe('%PDF-1.7 hello');
  });

  it('refuses a type the purpose does not allow, an empty or too large file and a name without letters', async () => {
    const anna = newTenant();
    await inTenant(anna, async (ctx) => {
      const start = (purpose: 'attachment' | 'logo', name: string, size: number) =>
        startUpload(ctx, storage, usage, { purpose, name, size });

      await expect(start('attachment', 'prezentacja.key', 10)).rejects.toMatchObject({
        code: 'invalid-type',
      });
      await expect(start('logo', 'logo.jpg', 10)).rejects.toMatchObject({ code: 'invalid-type' });
      await expect(start('attachment', 'karta.pdf', 100 * 1024 * 1024 + 1)).rejects.toMatchObject({
        code: 'too-large',
      });
      await expect(start('attachment', 'karta.pdf', 0)).rejects.toMatchObject({
        code: 'too-large',
      });
      await expect(start('attachment', '   ', 10)).rejects.toMatchObject({ code: 'invalid-type' });
      expect(await ctx.em.count(StoredFile, {})).toBe(0);
    });
  });

  it('signs the size and the type: storage refuses another length or type than announced', async () => {
    const anna = newTenant();
    await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'attachment',
        name: 'karta.pdf',
        size: 5,
      });
      if (plan.method !== 'single') throw new Error('expected a single upload');

      expect((await send(plan.target, 'hello, more')).status).toBe(403);
      expect(
        (
          await fetch(plan.target.url, {
            method: 'PUT',
            headers: { ...plan.target.headers, 'content-type': 'text/html' },
            body: 'hello',
          })
        ).status,
      ).toBe(403);
      await expect(completeUpload(ctx, storage, plan.fileId)).rejects.toMatchObject({
        code: 'not-uploaded',
      });
      expect((await getFile(ctx, plan.fileId))?.status).toBe('pending');
    });
  });

  it('asks the usage gate with the size before anything is created (ADR 0018)', async () => {
    const anna = newTenant();
    await inTenant(anna, async (ctx) => {
      const refusing = refusingUsageGate({ used: 10, limit: 10 });

      await expect(
        startUpload(ctx, storage, refusing, { purpose: 'attachment', name: 'a.pdf', size: 3 }),
      ).rejects.toBeInstanceOf(UsageLimitReached);
      expect(await ctx.em.count(StoredFile, {})).toBe(0);
    });
  });

  it('uploads a large video in parts that can be listed to resume, then completes it', async () => {
    const anna = newTenant();
    await inTenant(anna, async (ctx) => {
      const first = new Uint8Array(multipartPartSize(1)).fill(7);
      const last = new TextEncoder().encode('tail');
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'video',
        name: 'lekcja.mp4',
        size: first.length + last.length,
      });
      expect(plan.method).toBe('multipart');

      const one = await send(
        await signUploadPart(ctx, storage, plan.fileId, { partNumber: 1, size: first.length }),
        first,
      );
      expect(one.status).toBe(200);
      expect(await listUploadParts(ctx, storage, plan.fileId)).toEqual([
        { partNumber: 1, size: first.length, etag: one.headers.get('etag') },
      ]);
      const two = await send(
        await signUploadPart(ctx, storage, plan.fileId, { partNumber: 2, size: last.length }),
        last,
      );

      const completed = await completeUpload(ctx, storage, plan.fileId, [
        { partNumber: 1, etag: one.headers.get('etag') ?? '' },
        { partNumber: 2, etag: two.headers.get('etag') ?? '' },
      ]);
      expect(completed.ok && completed.file).toMatchObject({
        status: 'ready',
        size: first.length + 4,
        contentType: 'video/mp4',
      });
      await expect(
        signUploadPart(ctx, storage, plan.fileId, { partNumber: 3, size: 1 }),
      ).rejects.toMatchObject({ code: 'not-pending' });
    });
  });

  it('fixes the size of each part, so parts never add up to more than announced', async () => {
    const anna = newTenant();
    const partSize = multipartPartSize(1);
    await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'video',
        name: 'lekcja.mp4',
        size: partSize + 10,
      });
      const sign = (partNumber: number, size: number) =>
        signUploadPart(ctx, storage, plan.fileId, { partNumber, size });

      await expect(sign(1, partSize)).resolves.toMatchObject({ method: 'PUT' });
      await expect(sign(2, 10)).resolves.toMatchObject({ method: 'PUT' });
      for (const [partNumber, size] of [
        [1, partSize - 1],
        [1, 10],
        [2, partSize],
        [3, 10],
      ] as const) {
        await expect(sign(partNumber, size)).rejects.toMatchObject({ code: 'invalid-part' });
      }
    });
  });

  it('refuses to join parts that do not add up to the announced size, or repeat a part', async () => {
    const anna = newTenant();
    const partSize = multipartPartSize(1);
    await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'video',
        name: 'lekcja.mp4',
        size: partSize + 4,
      });
      const one = await send(
        await signUploadPart(ctx, storage, plan.fileId, { partNumber: 1, size: partSize }),
        new Uint8Array(partSize),
      );
      const etag = one.headers.get('etag') ?? '';

      await expect(
        completeUpload(ctx, storage, plan.fileId, [{ partNumber: 1, etag }]),
      ).rejects.toMatchObject({ code: 'not-uploaded' });
      await expect(
        completeUpload(ctx, storage, plan.fileId, [
          { partNumber: 1, etag },
          { partNumber: 1, etag },
        ]),
      ).rejects.toMatchObject({ code: 'not-uploaded' });
      expect((await getFile(ctx, plan.fileId))?.status).toBe('pending');
    });
  });

  it('completes a multipart upload that storage already joined on an earlier attempt', async () => {
    const anna = newTenant();
    const partSize = multipartPartSize(1);
    const fileId = await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'video',
        name: 'lekcja.mp4',
        size: partSize,
      });
      return plan.fileId;
    });
    const part = await inTenant(anna, async (ctx) => {
      const one = await send(
        await signUploadPart(ctx, storage, fileId, { partNumber: 1, size: partSize }),
        new Uint8Array(partSize),
      );
      return { partNumber: 1, etag: one.headers.get('etag') ?? '' };
    });
    // The first attempt joined the parts in storage, then its transaction failed.
    const row = await inTenant(anna, (ctx) => ctx.em.findOneOrFail(StoredFile, { id: fileId }));
    await storage.completeMultipart(fileKey(anna, 'video', fileId), row.uploadId ?? '', [part]);

    const completed = await inTenant(anna, (ctx) => completeUpload(ctx, storage, fileId, [part]));

    expect(completed.ok && completed.file.status).toBe('ready');
  });

  it("does not let a single upload's link change the file once it is complete", async () => {
    const anna = newTenant();
    const file = await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'attachment',
        name: 'karta.pdf',
        size: 5,
      });
      if (plan.method !== 'single') throw new Error('expected a single upload');
      await send(plan.target, 'first');
      const completed = await completeUpload(ctx, storage, plan.fileId);
      // The same link, used again after the file was checked.
      expect((await send(plan.target, 'later')).status).toBe(200);
      return completed.ok ? completed.file : null;
    });

    const url = await inTenant(anna, (ctx) => fileUrl(ctx, storage, file?.id ?? ''));
    expect(await (await fetch(url)).text()).toBe('first');
  });

  it('refuses part numbers and sizes outside what storage accepts', async () => {
    const anna = newTenant();
    await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'video',
        name: 'lekcja.webm',
        size: 100,
      });
      for (const part of [
        { partNumber: 0, size: 1 },
        { partNumber: 10_001, size: 1 },
        { partNumber: 1, size: 0 },
        { partNumber: 1, size: 101 },
      ]) {
        await expect(signUploadPart(ctx, storage, plan.fileId, part)).rejects.toThrow();
      }
      await abortUpload(ctx, storage, plan.fileId);
      expect(await getFile(ctx, plan.fileId)).toBeNull();
    });
  });

  it('uploads a downloadable product in parts however small, and hands it out only through a short-lived link (PLAN 3)', async () => {
    const anna = newTenant();
    const body = new TextEncoder().encode('PK epub');

    const product = await inTenant(anna, async (ctx) => {
      const plan = await startUpload(ctx, storage, usage, {
        purpose: 'product',
        name: 'Poradnik.epub',
        size: body.length,
      });
      // No link for a single upload: a product arrives only in parts.
      expect(plan).toEqual({ fileId: plan.fileId, method: 'multipart' });
      await expect(completeUpload(ctx, storage, plan.fileId)).rejects.toMatchObject({
        code: 'not-uploaded',
      });
      const one = await send(
        await signUploadPart(ctx, storage, plan.fileId, { partNumber: 1, size: body.length }),
        body,
      );
      const completed = await completeUpload(ctx, storage, plan.fileId, [
        { partNumber: 1, etag: one.headers.get('etag') ?? '' },
      ]);
      if (!completed.ok) throw new FileError(completed.code);
      return completed.file;
    });

    expect(product).toMatchObject({
      purpose: 'product',
      name: 'Poradnik.epub',
      contentType: 'application/epub+zip',
      status: 'ready',
    });
    await inTenant(anna, async (ctx) => {
      await expect(requireReadyFile(ctx, product.id, 'product')).resolves.toMatchObject({
        id: product.id,
      });
      await expect(requireReadyFile(ctx, product.id, 'attachment')).rejects.toMatchObject({
        code: 'not-found',
      });
      // Never public: only page images are served under /media.
      expect(await openImage(ctx, storage, product.id)).toBeNull();
      expect(await readyImages(ctx, [product.id])).toEqual([]);
    });
    const url = await inTenant(anna, (ctx) => fileUrl(ctx, storage, product.id));
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900');
    const download = await fetch(url);
    expect(download.headers.get('content-disposition')).toContain("UTF-8''Poradnik.epub");
    expect(download.headers.get('content-type')).toBe('application/epub+zip');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(body);
  });

  it('refuses a product of another type or above 2 GB, and asks the usage gate for its bytes', async () => {
    const anna = newTenant();
    const GB = 1024 * 1024 * 1024;
    await inTenant(anna, async (ctx) => {
      const start = (name: string, size: number, gate = usage) =>
        startUpload(ctx, storage, gate, { purpose: 'product', name, size });

      await expect(start('karta.docx', 10)).rejects.toMatchObject({ code: 'invalid-type' });
      await expect(start('lekcja.mp4', 10)).rejects.toMatchObject({ code: 'invalid-type' });
      await expect(start('kurs.zip', 2 * GB + 1)).rejects.toMatchObject({ code: 'too-large' });
      await expect(
        start('kurs.zip', 2 * GB, refusingUsageGate({ used: 0, limit: 1 })),
      ).rejects.toMatchObject({ kind: 'file', amount: 2 * GB });
      expect(await ctx.em.count(StoredFile, {})).toBe(0);

      const largest = await start('kurs.zip', 2 * GB);
      expect(largest.method).toBe('multipart');
      await abortUpload(ctx, storage, largest.fileId);
    });
  });

  it('checks a logo: a PNG or a safe SVG of at least 256×256 px, keeping its size', async () => {
    const anna = newTenant();

    const logo = await uploaded(anna, 'logo', 'logo-akademia.png', png(412, 412));
    expect(logo).toMatchObject({ status: 'ready', width: 412, height: 412 });
    const vector = await uploaded(
      anna,
      'logo',
      'logo.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle r="9"/></svg>',
    );
    expect(vector).toMatchObject({ width: 512, height: 512 });

    for (const [name, body] of [
      ['small.png', png(100, 400)],
      ['fake.png', '<svg viewBox="0 0 300 300"/>'],
      ['script.svg', '<svg viewBox="0 0 300 300"><script>alert(1)</script></svg>'],
    ] as const) {
      await expect(uploaded(anna, 'logo', name, body)).rejects.toMatchObject({
        code: 'invalid-file',
      });
    }
    // A script past the first megabyte is still found: a logo is read whole.
    const padded = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><desc>${'x'.repeat(
      1024 * 1024 + 10,
    )}</desc><script>alert(1)</script></svg>`;
    await expect(uploaded(anna, 'logo', 'padded.svg', padded)).rejects.toMatchObject({
      code: 'invalid-file',
    });
    // A refused upload leaves nothing behind.
    const left = await inTenant(anna, (ctx) => ctx.em.count(StoredFile, {}));
    expect(left).toBe(2);
  });

  it("checks a page's image: a JPEG, PNG or WebP whose size it keeps, at most 20,000 px a side", async () => {
    const anna = newTenant();

    const photo = await uploaded(
      anna,
      'image',
      'Zdjęcie.JPG',
      jpeg(1200, 800, { exifBytes: 2000 }),
    );
    expect(photo).toMatchObject({
      purpose: 'image',
      contentType: 'image/jpeg',
      status: 'ready',
      width: 1200,
      height: 800,
    });
    expect(await uploaded(anna, 'image', 'a.webp', webp(640, 360, 'lossless'))).toMatchObject({
      width: 640,
      height: 360,
    });
    for (const [name, body] of [
      ['fake.jpg', png(10, 10)],
      ['huge.png', png(20_001, 10)],
      // Within the side limit, but too many pixels for a visitor's browser to decode.
      ['bomb.png', png(10_000, 10_000)],
      ['short.webp', 'RIFF'],
    ] as const) {
      await expect(uploaded(anna, 'image', name, body)).rejects.toMatchObject({
        code: 'invalid-file',
      });
    }
    await expect(uploaded(anna, 'image', 'logo.svg', '<svg/>')).rejects.toMatchObject({
      code: 'invalid-type',
    });
  });

  it('serves a ready page image by id, and nothing else', async () => {
    const anna = newTenant();
    const bob = newTenant();
    const bytes = png(40, 30);
    const image = await uploaded(anna, 'image', 'a.png', bytes);
    const attachment = await uploaded(anna, 'attachment', 'a.pdf', '%PDF');

    const opened = await inTenant(anna, (ctx) => openImage(ctx, storage, image.id));
    expect(opened).toMatchObject({ contentType: 'image/png', size: bytes.length });
    expect(new Uint8Array(await new Response(opened?.body).arrayBuffer())).toEqual(
      new Uint8Array(bytes),
    );
    expect(await inTenant(anna, (ctx) => openImage(ctx, storage, attachment.id))).toBeNull();
    expect(await inTenant(anna, (ctx) => openImage(ctx, storage, 'not-a-uuid'))).toBeNull();
    expect(await inTenant(bob, (ctx) => openImage(ctx, storage, image.id))).toBeNull();
    await inTenant(anna, (ctx) => discardFile(ctx, recordingBus(), image.id));
    expect(await inTenant(anna, (ctx) => openImage(ctx, storage, image.id))).toBeNull();
  });

  it('finds the ready page images among ids, with their sizes', async () => {
    const anna = newTenant();
    const image = await uploaded(anna, 'image', 'a.png', png(10, 20));
    const attachment = await uploaded(anna, 'attachment', 'b.pdf', 'x');
    const lessonImage = await uploaded(anna, 'lesson-image', 'c.png', png(30, 40));

    const found = await inTenant(anna, (ctx) =>
      readyImages(ctx, [image.id, attachment.id, lessonImage.id, 'not-a-uuid', randomUUID()]),
    );
    expect(found.map(({ id, width, height }) => ({ id, width, height }))).toEqual([
      { id: image.id, width: 10, height: 20 },
    ]);
  });

  it("checks a lesson's image like a page image (PLAN 2.3c)", async () => {
    const anna = newTenant();

    expect(await uploaded(anna, 'lesson-image', 'Schemat.JPG', jpeg(1200, 800))).toMatchObject({
      purpose: 'lesson-image',
      contentType: 'image/jpeg',
      status: 'ready',
      width: 1200,
      height: 800,
    });
    for (const [name, body] of [
      ['fake.jpg', png(10, 10)],
      ['bomb.png', png(10_000, 10_000)],
    ] as const) {
      await expect(uploaded(anna, 'lesson-image', name, body)).rejects.toMatchObject({
        code: 'invalid-file',
      });
    }
    await expect(uploaded(anna, 'lesson-image', 'a.svg', '<svg/>')).rejects.toMatchObject({
      code: 'invalid-type',
    });
  });

  it('finds the ready lesson images among ids when asked for them, and never serves them publicly', async () => {
    const anna = newTenant();
    const lessonImage = await uploaded(anna, 'lesson-image', 'a.png', png(30, 40));
    const pageImage = await uploaded(anna, 'image', 'b.png', png(10, 20));

    const found = await inTenant(anna, (ctx) =>
      readyImages(ctx, [lessonImage.id, pageImage.id], 'lesson-image'),
    );
    expect(found.map(({ id, width, height }) => ({ id, width, height }))).toEqual([
      { id: lessonImage.id, width: 30, height: 40 },
    ]);
    // `/media` serves page images only: a lesson's image is reached through its lesson's access check.
    expect(await inTenant(anna, (ctx) => openImage(ctx, storage, lessonImage.id))).toBeNull();
  });

  it('lets another module require a ready file of a purpose', async () => {
    const anna = newTenant();
    const file = await uploaded(anna, 'attachment', 'a.zip', 'PK');

    await inTenant(anna, async (ctx) => {
      await expect(requireReadyFile(ctx, file.id, 'attachment')).resolves.toMatchObject({
        id: file.id,
      });
      await expect(requireReadyFile(ctx, file.id, 'audio')).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(requireReadyFile(ctx, 'not-a-uuid', 'attachment')).rejects.toMatchObject({
        code: 'not-found',
      });
    });
  });

  it("never reaches another platform's file", async () => {
    const anna = newTenant();
    const bob = newTenant();
    const file = await uploaded(anna, 'attachment', 'a.pdf', 'x');

    await inTenant(bob, async (ctx) => {
      expect(await getFile(ctx, file.id)).toBeNull();
      await expect(fileUrl(ctx, storage, file.id)).rejects.toMatchObject({ code: 'not-found' });
      await expect(completeUpload(ctx, storage, file.id)).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(discardFile(ctx, recordingBus(), file.id)).rejects.toMatchObject({
        code: 'not-found',
      });
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: StoredFile,
      makeData: () => ({
        purpose: 'attachment',
        name: 'x.pdf',
        contentType: 'application/pdf',
        size: 1,
        status: 'ready',
      }),
    });
  });

  it('discards a file at once and deletes it from storage in the background, idempotently', async () => {
    const anna = newTenant();
    const file = await uploaded(anna, 'attachment', 'a.pdf', 'x');
    const bus = recordingBus();

    await inTenant(anna, (ctx) => discardFile(ctx, bus, file.id));

    expect(bus.emitted).toEqual([{ name: fileDiscarded.name, payload: { fileId: file.id } }]);
    await inTenant(anna, async (ctx) => {
      expect((await getFile(ctx, file.id))?.status).toBe('discarded');
      await expect(fileUrl(ctx, storage, file.id)).rejects.toMatchObject({ code: 'not-found' });
    });
    const key = `tenants/${anna}/attachment/${file.id}`;
    expect(await storage.stat(key)).not.toBeNull();
    const listener = filesModule({ storage: () => storage }).listens?.find(
      (each) => each.event === fileDiscarded,
    );
    if (!listener) throw new Error('files listens to its discards');
    expect(listener.delivery).toBe('job');

    await inTenant(anna, (ctx) => listener.handle({ fileId: file.id }, ctx));
    await inTenant(anna, (ctx) => listener.handle({ fileId: file.id }, ctx));

    await inTenant(anna, async (ctx) => expect(await getFile(ctx, file.id)).toBeNull());
    expect(await storage.stat(key)).toBeNull();
  });

  it('deletes a file at once for another module, and does nothing for one already gone', async () => {
    const anna = newTenant();
    const file = await uploaded(anna, 'attachment', 'a.pdf', 'x');

    await inTenant(anna, (ctx) => deleteFile(ctx, storage, file.id));
    await inTenant(anna, (ctx) => deleteFile(ctx, storage, file.id));

    await inTenant(anna, async (ctx) => expect(await getFile(ctx, file.id)).toBeNull());
    expect(await storage.stat(fileKey(anna, 'attachment', file.id))).toBeNull();
  });

  it("deletes every file of a platform from storage, and nothing of another's", async () => {
    const anna = newTenant();
    const bob = newTenant();
    const annas = await uploaded(anna, 'attachment', 'a.pdf', 'a');
    const bobs = await uploaded(bob, 'attachment', 'b.pdf', 'b');

    await deleteTenantFiles(storage, anna);

    expect(await storage.stat(`tenants/${anna}/attachment/${annas.id}`)).toBeNull();
    expect(await storage.stat(`tenants/${bob}/attachment/${bobs.id}`)).not.toBeNull();
  });

  it('exports the ready files of the platform without links', async () => {
    const anna = newTenant();
    await uploaded(anna, 'attachment', 'a.pdf', 'a');
    await inTenant(anna, (ctx) =>
      startUpload(ctx, storage, usage, { purpose: 'attachment', name: 'b.pdf', size: 1 }),
    );

    const files = await inTenant(anna, (ctx) => exportFiles(ctx));

    expect(files).toEqual([
      expect.objectContaining({ name: 'a.pdf', purpose: 'attachment', size: 1, status: 'ready' }),
    ]);
  });

  it('prepares a bucket for uploads from the app: created if missing, CORS for its addresses only', async () => {
    // Its own bucket: CORS is per bucket, and the development bucket's must stay as it is.
    const bucket = testStorage(process.env, 'openeduro-test-cors');
    const endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:8333';
    const preflight = (origin: string) =>
      fetch(`${endpoint}/openeduro-test-cors/x`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'PUT' },
      });

    const origins = ['http://localhost:3999', 'http://*.localhost:3999'];
    await bucket.prepareBucket(origins);
    await bucket.prepareBucket(origins);

    const allowed = await preflight('http://localhost:3999');
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:3999');
    // A student area's address (ADR 0056).
    const area = await preflight('http://anna.localhost:3999');
    expect(area.headers.get('access-control-allow-origin')).toBe('http://anna.localhost:3999');
    for (const origin of ['https://elsewhere.example', 'http://anna.localhost:4000']) {
      expect((await preflight(origin)).headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('is an error type modules can tell apart', () => {
    expect(new FileError('not-found')).toBeInstanceOf(Error);
  });
});

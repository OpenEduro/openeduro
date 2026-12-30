import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, fileDiscarded } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OrganizationProfile,
  getProfile,
  CATALOGUE_TEXT_SCHEMA,
  saveCatalogueText,
  setCataloguePhoto,
} from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [OrganizationProfile, StoredFile] });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

function recordingBus(): EventBus & { discarded: string[] } {
  const discarded: string[] = [];
  return {
    discarded,
    emit: (_context, event, payload) => {
      if (event.name === fileDiscarded.name) {
        discarded.push((payload as { fileId: string }).fileId);
      }
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

async function file(tenantId: string, purpose: string, status = 'ready'): Promise<string> {
  return inTenant(tenantId, async ({ em }) => {
    const row = em.create(StoredFile, {
      tenantId,
      purpose,
      name: 'anna.png',
      contentType: 'image/png',
      size: 10,
      status,
      width: 412,
      height: 412,
    });
    await em.flush();
    return row.id;
  });
}

describe("the catalogue's photo and texts (mockup Storefront, ADR 0041)", () => {
  it('sets an uploaded photo, replaces it and removes it, discarding the one it no longer uses', async () => {
    const tenantId = randomUUID();
    const first = await file(tenantId, 'image');
    const second = await file(tenantId, 'image');
    const bus = recordingBus();

    await inTenant(tenantId, (ctx) => setCataloguePhoto(ctx, bus, first));
    expect((await inTenant(tenantId, getProfile)).cataloguePhotoFileId).toBe(first);
    await inTenant(tenantId, (ctx) => setCataloguePhoto(ctx, bus, second));
    await inTenant(tenantId, (ctx) => setCataloguePhoto(ctx, bus, second));
    await inTenant(tenantId, (ctx) => setCataloguePhoto(ctx, bus, null));

    expect((await inTenant(tenantId, getProfile)).cataloguePhotoFileId).toBeNull();
    expect(bus.discarded).toEqual([first, second]);
  });

  it('keeps no unused photo when two changes come at once', async () => {
    const tenantId = randomUUID();
    const [first, second, third] = await Promise.all([1, 2, 3].map(() => file(tenantId, 'image')));
    const bus = recordingBus();
    await inTenant(tenantId, (ctx) => setCataloguePhoto(ctx, bus, first ?? null));

    // Both have read the profile before either commits, unless the second waits for the first.
    const slowly = (fileId: string | null | undefined) =>
      inTenant(tenantId, async (ctx) => {
        await setCataloguePhoto(ctx, bus, fileId ?? null);
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
    await Promise.all([slowly(second), slowly(third)]);

    const kept = (await inTenant(tenantId, getProfile)).cataloguePhotoFileId;
    expect([...bus.discarded, kept].sort()).toEqual([first, second, third].sort());
  });

  it("refuses a file that is not a ready image, or another platform's", async () => {
    const anna = randomUUID();
    const logo = await file(anna, 'logo');
    const pending = await file(anna, 'image', 'pending');
    const bobs = await file(randomUUID(), 'image');

    for (const fileId of [logo, pending, bobs, 'not-a-uuid']) {
      await expect(
        inTenant(anna, (ctx) => setCataloguePhoto(ctx, recordingBus(), fileId)),
      ).rejects.toMatchObject({ code: 'not-found' });
    }
    expect((await inTenant(anna, getProfile)).cataloguePhotoFileId).toBeNull();
  });

  it('keeps trimmed texts for one platform, and none when they are empty', async () => {
    const anna = randomUUID();
    const bob = randomUUID();
    await inTenant(anna, (ctx) =>
      saveCatalogueText(ctx, { headline: '  Pewność siebie w pracy ', tagline: 'Anna Kowalska' }),
    );
    expect(await inTenant(anna, getProfile)).toMatchObject({
      catalogueHeadline: 'Pewność siebie w pracy',
      catalogueTagline: 'Anna Kowalska',
    });
    expect((await inTenant(bob, getProfile)).catalogueHeadline).toBeNull();

    await inTenant(anna, (ctx) => saveCatalogueText(ctx, { headline: ' ', tagline: '' }));
    expect(await inTenant(anna, getProfile)).toMatchObject({
      catalogueHeadline: null,
      catalogueTagline: null,
    });
  });

  it('limits both texts', () => {
    const text = (headline: number, tagline: number) =>
      CATALOGUE_TEXT_SCHEMA.safeParse({
        headline: 'a'.repeat(headline),
        tagline: 'a'.repeat(tagline),
      }).success;
    expect(text(100, 160)).toBe(true);
    expect(text(101, 0)).toBe(false);
    expect(text(0, 161)).toBe(false);
  });
});

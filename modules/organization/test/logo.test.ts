import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, fileDiscarded } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganizationProfile, getProfile, setLogo } from '../src/index';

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
      name: 'logo-akademia.png',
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

describe('the platform logo (onboarding brand step, ADR 0014, 0025)', () => {
  it('sets an uploaded logo, replaces it and removes it, discarding the one it no longer uses', async () => {
    const tenantId = randomUUID();
    const first = await file(tenantId, 'logo');
    const second = await file(tenantId, 'logo');
    const bus = recordingBus();

    await inTenant(tenantId, (ctx) => setLogo(ctx, bus, first));
    expect((await inTenant(tenantId, getProfile)).logoFileId).toBe(first);
    await inTenant(tenantId, (ctx) => setLogo(ctx, bus, second));
    await inTenant(tenantId, (ctx) => setLogo(ctx, bus, second));
    await inTenant(tenantId, (ctx) => setLogo(ctx, bus, null));

    expect((await inTenant(tenantId, getProfile)).logoFileId).toBeNull();
    expect(bus.discarded).toEqual([first, second]);
  });

  it("refuses a file that is not a ready logo, or another platform's", async () => {
    const anna = randomUUID();
    const sheet = await file(anna, 'attachment');
    const pending = await file(anna, 'logo', 'pending');
    const bobs = await file(randomUUID(), 'logo');

    for (const fileId of [sheet, pending, bobs, 'not-a-uuid']) {
      await expect(
        inTenant(anna, (ctx) => setLogo(ctx, recordingBus(), fileId)),
      ).rejects.toMatchObject({ code: 'not-found' });
    }
    expect((await inTenant(anna, getProfile)).logoFileId).toBeNull();
  });
});

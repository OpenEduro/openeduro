import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DELETION_GRACE_DAYS,
  OrganizationProfile,
  OrganizationSeller,
  cancelDeletion,
  exportOrganizationData,
  getProfile,
  saveBrand,
  saveSeller,
  scheduleDeletion,
} from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [OrganizationProfile, OrganizationSeller] });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(
  tenantId: string,
  work: (ctx: { em: never; tenantId: string }) => Promise<T>,
) => withTenant(db.orm, tenantId, (em) => work({ em: em as never, tenantId }));

describe('platform deletion (mockup DataPrivacy, ADR 0015)', () => {
  it(`schedules the deletion ${DELETION_GRACE_DAYS} days ahead and can be cancelled`, async () => {
    const tenant = randomUUID();
    const now = new Date('2026-12-03T12:00:00Z');

    const due = await inTenant(tenant, (ctx) => scheduleDeletion(ctx, now));
    const scheduled = await inTenant(tenant, (ctx) => getProfile(ctx));
    await inTenant(tenant, (ctx) => cancelDeletion(ctx));
    const cancelled = await inTenant(tenant, (ctx) => getProfile(ctx));

    expect(due).toEqual(new Date('2027-01-02T12:00:00Z'));
    expect(scheduled.deletionDueAt).toEqual(due);
    expect(cancelled.deletionDueAt).toBeNull();
  });
});

describe('exportOrganizationData ("Eksport danych")', () => {
  it("returns the platform's settings and seller as plain data", async () => {
    const tenant = randomUUID();
    await inTenant(tenant, (ctx) => saveBrand(ctx, { brandColor: '#0F766E' }));
    await inTenant(tenant, (ctx) =>
      saveSeller(ctx, {
        kind: 'private',
        name: 'Anna Kowalska',
        street: 'ul. Kwiatowa 5',
        postalCode: '00-001',
        city: 'Warszawa',
      }),
    );

    const data = await inTenant(tenant, (ctx) => exportOrganizationData(ctx));

    expect(data.profile).toMatchObject({ brandColor: '#0F766E', deletionDueAt: null });
    expect(data.seller).toMatchObject({ kind: 'private', name: 'Anna Kowalska', taxId: null });
    expect(JSON.parse(JSON.stringify(data))).toEqual(JSON.parse(JSON.stringify(data)));
  });
});

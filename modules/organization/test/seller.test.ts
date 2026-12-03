import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OrganizationProfile,
  OrganizationSeller,
  getProfile,
  getSeller,
  hideSetupList,
  saveBrand,
  saveSeller,
  setupTasks,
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

const ADDRESS = { street: 'ul. Kwiatowa 5', postalCode: '00-001', city: 'Warszawa' };
const SOLE_TRADER = {
  kind: 'sole_trader',
  name: 'Anna Kowalska Szkolenia',
  taxId: '123-456-32-18',
  vatStatus: 'exempt',
  ...ADDRESS,
} as const;

describe('brand (step "Marka", ADR 0014)', () => {
  it('stores a colour that white text can be read on', async () => {
    const tenant = randomUUID();

    await inTenant(tenant, (ctx) => saveBrand(ctx, { brandColor: '#0f766e' }));

    expect((await inTenant(tenant, (ctx) => getProfile(ctx))).brandColor).toBe('#0F766E');
  });

  it('never hands out a stored value that is not a #RRGGBB colour (it ends up in inline styles)', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, (ctx) => saveBrand(ctx, { brandColor: '#0F766E' }));
    await withTenant(db.orm, tenant, (em) =>
      em.nativeUpdate(OrganizationProfile, { tenantId: tenant }, { brandColor: 'url(x)' }),
    );

    expect((await inTenant(tenant, (ctx) => getProfile(ctx))).brandColor).toBeNull();
  });

  it.each(['#777777', '#FFFF00', 'red', '#12345'])('refuses %j', async (brandColor) => {
    await expect(
      inTenant(randomUUID(), (ctx) => saveBrand(ctx, { brandColor })),
    ).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ['brandColor'] })] });
  });
});

describe('seller (step "Dane do faktur")', () => {
  it('stores a sole trader with a normalised NIP', async () => {
    const tenant = randomUUID();

    await inTenant(tenant, (ctx) => saveSeller(ctx, SOLE_TRADER));

    expect(await inTenant(tenant, (ctx) => getSeller(ctx))).toEqual({
      ...SOLE_TRADER,
      taxId: '1234563218',
    });
  });

  it('stores a private person without a NIP, always exempt from VAT (unregistered activity)', async () => {
    const tenant = randomUUID();

    await inTenant(tenant, (ctx) =>
      saveSeller(ctx, { kind: 'private', name: 'Anna Kowalska', ...ADDRESS }),
    );

    expect(await inTenant(tenant, (ctx) => getSeller(ctx))).toEqual({
      kind: 'private',
      name: 'Anna Kowalska',
      taxId: null,
      vatStatus: 'exempt',
      ...ADDRESS,
    });
  });

  it.each([
    [{ ...SOLE_TRADER, taxId: '1234563217' }, 'taxId'],
    [{ ...SOLE_TRADER, postalCode: '00001' }, 'postalCode'],
    [{ ...SOLE_TRADER, name: 'A' }, 'name'],
    [{ ...SOLE_TRADER, vatStatus: 'unknown' }, 'vatStatus'],
    [{ ...SOLE_TRADER, city: 'W' }, 'city'],
  ])('refuses %j', async (input, field) => {
    await expect(
      inTenant(randomUUID(), (ctx) => saveSeller(ctx, input as never)),
    ).rejects.toMatchObject({ issues: [expect.objectContaining({ path: [field] })] });
  });

  it('has no seller until the step is saved', async () => {
    expect(await inTenant(randomUUID(), (ctx) => getSeller(ctx))).toBeNull();
  });

  it('never shows one tenant the seller of another (CLAUDE.md invariant 3)', async () => {
    await expect(
      expectTenantIsolation({
        orm: db.orm,
        entity: OrganizationSeller,
        makeData: () => ({
          kind: 'private',
          name: 'Anna Kowalska',
          vatStatus: 'exempt',
          ...ADDRESS,
        }),
      }),
    ).resolves.toBeUndefined();
  });
});

describe('setupTasks ("Dokończ konfigurację")', () => {
  it('lists the brand colour and the invoice data until they are saved, and can be hidden', async () => {
    const tenant = randomUUID();

    const before = await inTenant(tenant, (ctx) => setupTasks(ctx));
    await inTenant(tenant, (ctx) => saveBrand(ctx, { brandColor: '#4F46E5' }));
    const afterBrand = await inTenant(tenant, (ctx) => setupTasks(ctx));
    await inTenant(tenant, (ctx) => saveSeller(ctx, SOLE_TRADER));
    const afterSeller = await inTenant(tenant, (ctx) => setupTasks(ctx));
    await inTenant(tenant, (ctx) => hideSetupList(ctx));
    const hidden = await inTenant(tenant, (ctx) => setupTasks(ctx));

    expect(before).toEqual({
      hidden: false,
      tasks: [
        { id: 'brand', done: false },
        { id: 'invoiceData', done: false },
      ],
    });
    expect(afterBrand.tasks).toEqual([
      { id: 'brand', done: true },
      { id: 'invoiceData', done: false },
    ]);
    expect(afterSeller.tasks.every((task) => task.done)).toBe(true);
    expect(hidden.hidden).toBe(true);
  });
});

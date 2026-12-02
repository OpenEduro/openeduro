import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MessageOverride,
  exportOverrides,
  importOverrides,
  listOverrideLocales,
  listOverrides,
  removeOverride,
  setOverride,
} from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [MessageOverride] });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(
  tenantId: string,
  work: (ctx: { em: never; tenantId: string }) => Promise<T>,
) => withTenant(db.orm, tenantId, (em) => work({ em: em as never, tenantId }));

describe('message overrides (ADR 0011)', () => {
  it('sets, updates and removes an override for one tenant', async () => {
    const tenant = randomUUID();
    const item = { locale: 'pl', namespace: 'web', key: 'home.subtitle', value: 'Pierwsza' };

    await inTenant(tenant, (ctx) => setOverride(ctx, item));
    await inTenant(tenant, (ctx) => setOverride(ctx, { ...item, value: 'Druga' }));
    const afterUpdate = await inTenant(tenant, (ctx) => listOverrides(ctx, 'pl'));
    await inTenant(tenant, (ctx) => removeOverride(ctx, item));
    const afterRemove = await inTenant(tenant, (ctx) => listOverrides(ctx, 'pl'));

    expect(afterUpdate).toEqual([{ namespace: 'web', key: 'home.subtitle', value: 'Druga' }]);
    expect(afterRemove).toEqual([]);
  });

  it('adds a language the code does not ship (a new locale per tenant)', async () => {
    const tenant = randomUUID();

    await inTenant(tenant, (ctx) =>
      setOverride(ctx, { locale: 'de', namespace: 'web', key: 'home.title', value: 'Willkommen' }),
    );
    const locales = await inTenant(tenant, async (ctx) => Object.keys(await exportOverrides(ctx)));

    expect(locales).toEqual(['de']);
    expect(await inTenant(tenant, (ctx) => listOverrideLocales(ctx))).toEqual(['de']);
  });

  it('exports and imports overrides as nested next-intl JSON', async () => {
    const source = randomUUID();
    const target = randomUUID();
    await inTenant(source, (ctx) =>
      setOverride(ctx, { locale: 'en', namespace: 'web', key: 'home.subtitle', value: 'Soon' }),
    );

    const exported = await inTenant(source, (ctx) => exportOverrides(ctx));
    await inTenant(target, (ctx) => importOverrides(ctx, exported));

    expect(exported).toEqual({ en: { web: { home: { subtitle: 'Soon' } } } });
    expect(await inTenant(target, (ctx) => exportOverrides(ctx))).toEqual(exported);
  });

  it.each([
    { locale: 'polish', namespace: 'web', key: 'a', value: 'x' },
    { locale: 'pl', namespace: 'Web Space', key: 'a', value: 'x' },
    { locale: 'pl', namespace: 'web', key: 'a..b', value: 'x' },
    { locale: 'pl', namespace: 'web', key: 'a', value: 'x'.repeat(5001) },
  ])('rejects an invalid override %j', async (item) => {
    await expect(inTenant(randomUUID(), (ctx) => setOverride(ctx, item))).rejects.toThrow();
  });

  it.each([
    ['a value that is not text', { pl: { web: { count: 5 } } }],
    [
      'nesting deeper than 6 levels',
      { pl: { web: { a: { b: { c: { d: { e: { f: 'x' } } } } } } } },
    ],
    [
      'more than 20 languages',
      Object.fromEntries(
        Array.from({ length: 21 }, (_, i) => [
          `a${String.fromCharCode(97 + (i % 26))}`.slice(0, 2) + (i < 26 ? '' : ''),
          {},
        ]).concat([['zz', {}]]),
      ),
    ],
    [
      'more than 5000 entries',
      { pl: { web: Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`k${i}`, 'v'])) } },
    ],
  ])('rejects an import file with %s, writing nothing', async (_case, file) => {
    const tenant = randomUUID();

    await expect(inTenant(tenant, (ctx) => importOverrides(ctx, file as never))).rejects.toThrow();
    expect(await inTenant(tenant, (ctx) => exportOverrides(ctx))).toEqual({});
  });

  it('keeps every tenant’s overrides to itself', async () => {
    await expect(
      expectTenantIsolation({
        orm: db.orm,
        entity: MessageOverride,
        makeData: () => ({
          locale: 'pl',
          namespace: 'web',
          key: `k${randomUUID().slice(0, 8)}`,
          value: 'v',
        }),
      }),
    ).resolves.toBeUndefined();
  });
});

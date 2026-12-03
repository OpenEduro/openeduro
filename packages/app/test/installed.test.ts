import { createRegistry, schemaDrift, usageGate, type TenantContext } from '@openeduro/platform';
import { expectRlsCoverage, expectTenantIsolation } from '@openeduro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { installedModules } from '../src/index';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

let db: PlatformTestDatabase | undefined;

afterAll(async () => {
  await db?.drop();
});

describe('installed open-source modules', () => {
  it('limit nothing: a self-hosted installation is never limited (ADR 0018)', async () => {
    const registry = createRegistry(installedModules);
    // Unused on purpose: with no limits there is nothing to count.
    const context = { em: undefined, tenantId: 'any' } as unknown as TenantContext;

    expect(registry.usageLimits).toBeUndefined();
    await expect(
      usageGate(registry).assertCanCreate(context, 'seat', 1_000_000),
    ).resolves.toBeUndefined();
  });

  it('migrate cleanly and leave no table without tenant RLS (CLAUDE.md invariant 3)', async () => {
    db = await createPlatformTestDatabase(installedModules);

    await expect(expectRlsCoverage(db.adminUrl)).resolves.toBeUndefined();
  });

  it('match their entities: after the migrations there is no schema drift (ADR 0023)', async () => {
    db ??= await createPlatformTestDatabase(installedModules);

    expect(await schemaDrift({ adminUrl: db.adminUrl, registry: db.registry })).toEqual([]);
  });

  it('isolate tenants for every tenant-scoped entity they register', async () => {
    db ??= await createPlatformTestDatabase(installedModules);
    for (const entity of db.registry.entities) {
      if (!('tenantId' in entity.meta.properties)) continue;
      // Every module's tenant entity gets the isolation proof automatically; text fields get short sample values.
      const required = Object.entries(entity.meta.properties).filter(
        ([name, p]) => !p.nullable && !p.primary && name !== 'tenantId' && !p.onCreate,
      );
      const makeData = () => Object.fromEntries(required.map(([name]) => [name, `x-${name}`]));
      await expect(
        expectTenantIsolation({
          orm: db.orm,
          entity: entity as never,
          makeData: makeData as never,
        }),
      ).resolves.toBeUndefined();
    }
  });
});

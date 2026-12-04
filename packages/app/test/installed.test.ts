import { createRegistry, schemaDrift, usageGate, type TenantContext } from '@openeduro/platform';
import { expectRlsCoverage, expectTenantIsolation } from '@openeduro/testing';
import { randomUUID } from 'node:crypto';
import type { EntityManager, EntityMetadata, EntityProperty } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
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
    const orm = db.orm;
    for (const entity of db.registry.entities) {
      if (!('tenantId' in entity.meta.properties)) continue;
      // Every module's tenant entity gets the isolation proof automatically, with sample values for its required
      // columns; a child entity's parents are planted for the same owner first.
      const owner = randomUUID();
      // The discovered metadata: relation kinds and targets are only known after discovery.
      const meta = orm.getMetadata().get(entity);
      const data = await withTenant(orm, owner, (em) => sampleRow(em, meta, owner));
      await expect(
        expectTenantIsolation({
          orm,
          entity: entity as never,
          owner,
          makeData: (() => data) as never,
        }),
      ).resolves.toBeUndefined();
    }
  });
});

/** A sample value for a required scalar column: ids are UUIDs, text fits its length, numbers and flags are plain. */
function sampleScalar(name: string, property: EntityProperty): unknown {
  if (property.columnTypes.includes('uuid')) return randomUUID();
  switch (property.runtimeType) {
    case 'number':
      return 1;
    case 'boolean':
      return false;
    case 'Date':
      return new Date();
    default:
      return `x-${name}`.slice(0, property.length ?? undefined);
  }
}

/** Required data of a row of `meta`, planting a parent row for each required many-to-one relation. */
async function sampleRow(
  em: EntityManager,
  meta: EntityMetadata,
  owner: string,
): Promise<Record<string, unknown>> {
  const data: Record<string, unknown> = {};
  for (const [name, property] of Object.entries<EntityProperty>(meta.properties)) {
    const optional =
      property.nullable ||
      property.primary ||
      property.onCreate ||
      property.default !== undefined ||
      property.defaultRaw !== undefined;
    if (optional || name === 'tenantId') continue;
    if (property.kind === 'm:1' && property.targetMeta) {
      const parent = property.targetMeta;
      const id = randomUUID();
      const parentData = await sampleRow(em, parent, owner);
      await em.insert(parent.class, { ...parentData, id, tenantId: owner });
      data[name] = id;
    } else if (property.kind === 'scalar') {
      data[name] = sampleScalar(name, property);
    }
  }
  return data;
}

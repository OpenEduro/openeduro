import { randomUUID } from 'node:crypto';
import type { EntityData, EntitySchema, FilterQuery, RequiredEntityData } from '@mikro-orm/core';
import type { MikroORM } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';

export class TenantIsolationError extends Error {
  override name = 'TenantIsolationError';
}

interface TenantRow {
  id: string;
  tenantId: string;
}

function fail(entity: string, problem: string): never {
  throw new TenantIsolationError(`Tenant isolation broken for ${entity}: ${problem}`);
}

/**
 * True only for PostgreSQL's row-level security violation. SQLSTATE 42501 alone is not enough: it also means
 * "permission denied" (a missing GRANT), which must not count as proof of isolation.
 */
function isRlsViolation(error: unknown): boolean {
  const { message } = (error ?? {}) as { message?: string };
  return /violates row-level security policy/i.test(message ?? '');
}

/** Resolves to true when `work` is rejected by RLS; rethrows any other error. */
async function rejectedByRls(work: Promise<unknown>): Promise<boolean> {
  try {
    await work;
    return false;
  } catch (error) {
    if (isRlsViolation(error)) return true;
    throw error;
  }
}

/**
 * Asserts that rows of one tenant are invisible and untouchable for another tenant, at the ORM and at the
 * database level, and that a tenant cannot hand its rows over to another tenant. Every module calls this for
 * every tenant-scoped entity (CLAUDE.md, invariant 3).
 */
export async function expectTenantIsolation<T extends TenantRow>({
  orm,
  entity,
  makeData,
  owner = randomUUID(),
}: {
  orm: MikroORM;
  entity: EntitySchema<T>;
  /** Data for a valid row, without `id` and `tenantId`. */
  makeData: () => Omit<RequiredEntityData<T>, 'id' | 'tenantId'>;
  /**
   * The tenant that owns the row, when the test prepared rows of its own for it: a child entity's parent must
   * belong to the same tenant, as MikroORM applies the tenant filter to the parent it joins. Random by default.
   */
  owner?: string;
}): Promise<void> {
  const name = entity.meta.className;
  const table = entity.meta.tableName;
  const intruder = randomUUID();
  const id = randomUUID();
  // The generic entity type cannot prove that spreading `makeData()` with `id` and `tenantId` is complete.
  const row = { ...makeData(), id, tenantId: owner } as unknown as RequiredEntityData<T>;
  // `{ id }` is a valid filter for every TenantRow, but TypeScript cannot narrow FilterQuery<T> for a generic T.
  const byId = { id } as FilterQuery<T>;
  // Same limitation: `{ tenantId }` is valid update data for every TenantRow.
  const handOver = (tenantId: string) => ({ tenantId }) as unknown as EntityData<T>;

  await withTenant(orm, owner, (em) => em.insert(entity, row));

  await withTenant(orm, intruder, async (em) => {
    if ((await em.find(entity, {})).length > 0) fail(name, 'another tenant can list its rows');
    const raw = await em.execute(`select id from "${table}" where id = ?`, [id]);
    if (raw.length > 0) fail(name, 'another tenant can read its rows with raw SQL');
    if ((await em.nativeUpdate(entity, byId, handOver(intruder), { filters: false })) > 0) {
      fail(name, 'another tenant can update its rows');
    }
    if ((await em.nativeDelete(entity, byId, { filters: false })) > 0) {
      fail(name, 'another tenant can delete its rows');
    }
  });

  const planted = withTenant(orm, intruder, (em) =>
    em.insert(entity, { ...row, id: randomUUID() } as RequiredEntityData<T>),
  );
  if (!(await rejectedByRls(planted))) {
    fail(name, 'a tenant can write rows that belong to another tenant');
  }

  const movedAway = withTenant(orm, owner, (em) =>
    em.nativeUpdate(entity, byId, handOver(intruder)),
  );
  if (!(await rejectedByRls(movedAway))) {
    fail(name, 'a tenant can move its rows to another tenant');
  }

  await withTenant(orm, owner, async (em) => {
    const kept = await em.findOne(entity, byId);
    if (!kept || kept.tenantId !== owner)
      fail(name, "the owner's row was changed by another tenant");
    await em.nativeDelete(entity, byId);
  });
}

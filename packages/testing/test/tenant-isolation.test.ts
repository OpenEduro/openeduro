import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { APP_ROLE, connectApp, tenantProperties, tenantScoped, withTenant } from '@openeduro/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase,
  expectTenantIsolation,
  testDatabaseUrl,
  type TestDatabase,
} from '../src/index';

/** Test-only tenant-scoped table: the reference for how module entities are defined. */
const IsolationProbe = defineEntity({
  name: 'IsolationProbe',
  tableName: 'isolation_probe',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    label: p.string(),
  },
});

/** Test-only table that has a tenant column but no tenant scoping: the helper must catch it. */
const LeakyProbe = defineEntity({
  name: 'LeakyProbe',
  tableName: 'leaky_probe',
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    label: p.string(),
  },
});

const tenantA = randomUUID();
const tenantB = randomUUID();
let db: TestDatabase;
let rowOfA: { id: string };

beforeAll(async () => {
  // One pooled connection: every transaction reuses it, so leftover tenant state would show up.
  db = await createTestDatabase({
    entities: [IsolationProbe, LeakyProbe],
    pool: { min: 1, max: 1 },
  });
  rowOfA = await withTenant(db.orm, tenantA, async (em) => {
    const row = em.create(IsolationProbe, { tenantId: tenantA, label: 'belongs to A' });
    await em.flush();
    return row;
  });
});

afterAll(async () => {
  await db?.drop();
});

describe('withTenant + row level security (ADR 0002, 0008)', () => {
  it('lets a tenant read its own rows', async () => {
    const rows = await withTenant(db.orm, tenantA, (em) => em.find(IsolationProbe, {}));

    expect(rows.map((row) => row.id)).toEqual([rowOfA.id]);
  });

  it("hides another tenant's rows from the ORM", async () => {
    const [all, byId] = await withTenant(db.orm, tenantB, async (em) => [
      await em.find(IsolationProbe, {}),
      await em.findOne(IsolationProbe, { id: rowOfA.id }),
    ]);

    expect(all).toEqual([]);
    expect(byId).toBeNull();
  });

  it("hides another tenant's rows at the database level, with ORM filters off", async () => {
    const [ormRows, rawRows] = await withTenant(db.orm, tenantB, async (em) => [
      await em.find(IsolationProbe, {}, { filters: false }),
      await em.execute('select id from isolation_probe'),
    ]);

    expect(ormRows).toEqual([]);
    expect(rawRows).toEqual([]);
  });

  it("cannot update or delete another tenant's rows", async () => {
    const [updated, deleted] = await withTenant(db.orm, tenantB, async (em) => [
      await em.nativeUpdate(
        IsolationProbe,
        { id: rowOfA.id },
        { label: 'hijacked' },
        { filters: false },
      ),
      await em.nativeDelete(IsolationProbe, { id: rowOfA.id }, { filters: false }),
    ]);
    const stillThere = await withTenant(db.orm, tenantA, (em) =>
      em.findOneOrFail(IsolationProbe, { id: rowOfA.id }),
    );

    expect(updated).toBe(0);
    expect(deleted).toBe(0);
    expect(stillThere.label).toBe('belongs to A');
  });

  it('rejects writing a row that belongs to another tenant', async () => {
    const write = withTenant(db.orm, tenantB, (em) =>
      em.insert(IsolationProbe, { id: randomUUID(), tenantId: tenantA, label: 'planted' }),
    );

    await expect(write).rejects.toThrow(/row-level security/i);
  });

  it('refuses tenant-scoped queries without a tenant context', async () => {
    const query = db.orm.em.fork().find(IsolationProbe, {});

    await expect(query).rejects.toThrow(/filter 'tenant'/);
  });

  it('refuses tenant-scoped queries when the tenant filter has no tenant id', async () => {
    const em = db.orm.em.fork();
    em.setFilterParams('tenant', {});

    await expect(em.find(IsolationProbe, {})).rejects.toThrow(/No tenant context/);
  });

  it("rejects moving the tenant's own row to another tenant", async () => {
    const move = withTenant(db.orm, tenantA, (em) =>
      em.nativeUpdate(IsolationProbe, { id: rowOfA.id }, { tenantId: tenantB }),
    );

    await expect(move).rejects.toThrow(/row-level security/i);
  });

  it('rolls back the whole transaction when the work fails', async () => {
    const failing = withTenant(db.orm, tenantA, async (em) => {
      em.create(IsolationProbe, { tenantId: tenantA, label: 'rolled back' });
      await em.flush();
      throw new Error('boom');
    });

    await expect(failing).rejects.toThrow('boom');
    const labels = await withTenant(db.orm, tenantA, async (em) =>
      (await em.find(IsolationProbe, {})).map((row) => row.label),
    );
    expect(labels).not.toContain('rolled back');
  });

  it('keeps concurrent transactions of different tenants apart', async () => {
    const reads = await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        const tenant = i % 2 === 0 ? tenantA : tenantB;
        return withTenant(db.orm, tenant, async (em) => ({
          tenant,
          owners: (await em.find(IsolationProbe, {})).map((row) => row.tenantId),
        }));
      }),
    );

    for (const { tenant, owners } of reads) {
      expect(owners.every((owner) => owner === tenant)).toBe(true);
    }
  });

  it('cannot escape the restricted role with reset role', async () => {
    const rows = await withTenant(db.orm, tenantB, async (em) => {
      await em.execute('reset role');
      return em.execute('select id from isolation_probe');
    });

    expect(rows).toEqual([]);
  });

  it('fails closed on raw SQL outside withTenant', async () => {
    const query = db.orm.em.getConnection().execute('select id from isolation_probe');

    await expect(query).rejects.toThrow(/app\.tenant_id|invalid input syntax for type uuid/);
  });

  it('refuses to connect the application as a superuser', async () => {
    await expect(connectApp({ clientUrl: testDatabaseUrl(), entities: [] })).rejects.toThrow(
      /must not connect as a privileged role/,
    );
  });

  it('leaves no tenant setting behind on the pooled connection', async () => {
    await withTenant(db.orm, tenantA, (em) => em.find(IsolationProbe, {}));
    const [state] = await db.orm.em
      .getConnection()
      .execute("select current_setting('app.tenant_id', true) as tenant, current_user as name");

    expect(state?.tenant ?? '').toBe('');
    expect(state?.name).toBe(APP_ROLE);
  });

  it('rejects a tenant id that is not a UUID before touching the database', async () => {
    const work = withTenant(db.orm, "x' or 1=1 --", (em) => em.find(IsolationProbe, {}));

    await expect(work).rejects.toThrow(/UUID/);
  });

  it('runs tenant transactions as the restricted application login role', async () => {
    const [who, role, table] = await withTenant(db.orm, tenantA, async (em) => [
      await em.execute('select current_user as name'),
      await em.execute(
        'select rolcanlogin, rolbypassrls, rolsuper from pg_roles where rolname = ?',
        [APP_ROLE],
      ),
      await em.execute(
        "select relrowsecurity, relforcerowsecurity from pg_class where relname = 'isolation_probe'",
      ),
    ]);

    expect(who).toEqual([{ name: APP_ROLE }]);
    expect(role).toEqual([{ rolcanlogin: true, rolbypassrls: false, rolsuper: false }]);
    expect(table).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });
});

describe('expectTenantIsolation helper', () => {
  it('passes for a tenant-scoped entity', async () => {
    await expect(
      expectTenantIsolation({
        orm: db.orm,
        entity: IsolationProbe,
        makeData: () => ({ label: 'x' }),
      }),
    ).resolves.toBeUndefined();
  });

  it('fails for an entity without tenant scoping', async () => {
    await expect(
      expectTenantIsolation({ orm: db.orm, entity: LeakyProbe, makeData: () => ({ label: 'x' }) }),
    ).rejects.toThrow(/tenant isolation/i);
  });

  it("plants the row for a given owner, whose own rows (e.g. a child's parent) the test prepared", async () => {
    const owner = randomUUID();
    await withTenant(db.orm, owner, async (em) => {
      em.create(IsolationProbe, { tenantId: owner, label: 'parent' });
      await em.flush();
    });

    await expect(
      expectTenantIsolation({
        orm: db.orm,
        entity: IsolationProbe,
        owner,
        makeData: () => ({ label: 'child' }),
      }),
    ).resolves.toBeUndefined();
    // The helper deletes only its own row.
    expect(
      await withTenant(db.orm, owner, (em) => em.find(IsolationProbe, {})).then((rows) =>
        rows.map((row) => row.label),
      ),
    ).toEqual(['parent']);
  });
});

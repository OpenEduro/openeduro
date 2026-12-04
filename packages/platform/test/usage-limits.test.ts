import { randomUUID } from 'node:crypto';
import type { EntityManager } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRegistry,
  defineModule,
  usageGate,
  UsageLimitReached,
  type LimitedCreation,
  type TenantContext,
  type UsageGate,
  type UsageLimits,
} from '../src/index';
import { refusingUsageGate } from '../src/testing';
import { Note, countNotes, notesModule } from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0018: the open-source app is never limited. Only a hosted edition installs a module with `usageLimits`, and
// it can only refuse creating something new, never access to what exists.

/** A context whose entity manager fails on any use: proof that a check needed no database. */
const untouchable: TenantContext = {
  em: new Proxy({} as EntityManager, {
    get() {
      throw new Error('The usage check must not touch the database');
    },
  }),
  tenantId: randomUUID(),
};

/** What the hosted edition's provider was asked, in order. */
const asked: { tenantId: string; used: number; amount: number }[] = [];

/** A hosted edition's plan in miniature: two notes per tenant, counted through the notes module's public function. */
const twoPerTenant: UsageLimits = async (context, { amount }) => {
  const used = await countNotes(context);
  asked.push({ tenantId: context.tenantId, used, amount });
  return used + amount <= 2 ? { allowed: true } : { allowed: false, used, limit: 2 };
};
const plansModule = defineModule({
  id: 'plans',
  version: '1.0.0',
  dependsOn: ['notes'],
  usageLimits: twoPerTenant,
});

/** How a module's creating function uses the gate (Phase 2 on): check first, then create. */
async function createNote(context: TenantContext, usage: UsageGate, title: string): Promise<void> {
  await usage.assertCanCreate(context, 'course');
  context.em.create(Note, { tenantId: context.tenantId, title });
  await context.em.flush();
}

describe('usage limits without a provider (the open-source app)', () => {
  const registry = createRegistry([notesModule]);
  const usage = usageGate(registry);

  it('has no provider', () => {
    expect(registry.usageLimits).toBeUndefined();
  });

  it('allows creating any amount without touching the database', async () => {
    await expect(usage.assertCanCreate(untouchable, 'course')).resolves.toBeUndefined();
    await expect(
      usage.assertCanCreate(untouchable, 'file', Number.MAX_SAFE_INTEGER),
    ).resolves.toBeUndefined();
    await expect(usage.assertCanCreate(untouchable, 'file', 0)).resolves.toBeUndefined();
  });

  it('answers a list that it can create, without touching the database', async () => {
    await expect(usage.canCreate(untouchable, 'course')).resolves.toEqual({ allowed: true });
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects the amount %s, a bug in the calling module',
    async (amount) => {
      await expect(usage.assertCanCreate(untouchable, 'file', amount)).rejects.toThrow(RangeError);
    },
  );

  it('limits only creating, and needs the size of a file (asserted by `pnpm typecheck`)', () => {
    // @ts-expect-error watching what exists is never limited
    const watching: LimitedCreation = 'watchHours';
    // @ts-expect-error students keep their access
    const students: LimitedCreation = 'activeStudents';
    // @ts-expect-error without its size, any file would pass a storage limit
    const unsized = () => usage.assertCanCreate(untouchable, 'file');

    expect([watching, students, unsized]).toHaveLength(3);
  });
});

describe('defineModule with usageLimits', () => {
  it('refuses a provider that is not a function, instead of quietly limiting nothing', () => {
    expect(() =>
      defineModule({
        id: 'plans',
        version: '1.0.0',
        usageLimits: { allowed: true } as unknown as UsageLimits,
      }),
    ).toThrow(/usageLimits of module "plans" must be a function/);
  });

  it('accepts only one provider', () => {
    const second = defineModule({ id: 'other-plans', version: '1.0.0', usageLimits: twoPerTenant });

    expect(() => createRegistry([notesModule, plansModule, second])).toThrow(
      /usage limits come from one module.*"plans".*"other-plans"/,
    );
  });
});

describe('usage limits with a hosted edition provider', () => {
  let db: PlatformTestDatabase;
  let usage: UsageGate;

  beforeAll(async () => {
    db = await createPlatformTestDatabase([notesModule, plansModule]);
    usage = usageGate(db.registry);
  });

  beforeEach(() => {
    asked.length = 0;
  });

  afterAll(async () => {
    await db?.drop();
  });

  const notesOf = (tenantId: string) => withTenant(db.orm, tenantId, (em) => em.count(Note, {}));
  const create = (tenantId: string, title: string) =>
    withTenant(db.orm, tenantId, (em) => createNote({ em, tenantId }, usage, title));

  it('asks before each creation and refuses past the limit, so nothing is saved', async () => {
    const tenantId = randomUUID();
    await create(tenantId, 'first');
    await create(tenantId, 'second');

    const refused = await create(tenantId, 'third').catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(UsageLimitReached);
    expect(refused).toMatchObject({ kind: 'course', amount: 1, used: 2, limit: 2 });
    // Asked before each note was written: 0, 1 and 2 existing notes, never 3.
    expect(asked.map(({ used }) => used)).toEqual([0, 1, 2]);
    expect(await notesOf(tenantId)).toBe(2);
  });

  it('tells a list before the creator tries whether one more can be created, creating nothing', async () => {
    const tenantId = randomUUID();
    const canCreate = () =>
      withTenant(db.orm, tenantId, (em) => usage.canCreate({ em, tenantId }, 'course'));
    await create(tenantId, 'first');

    expect(await canCreate()).toEqual({ allowed: true });
    await create(tenantId, 'second');
    expect(await canCreate()).toEqual({ allowed: false, used: 2, limit: 2 });
    expect(await notesOf(tenantId)).toBe(2);
  });

  it("asks with the creating tenant's context, so one tenant's usage never counts for another", async () => {
    const full = randomUUID();
    const empty = randomUUID();
    await create(full, 'a');
    await create(full, 'b');

    await create(empty, 'mine');

    expect(asked).toEqual([
      { tenantId: full, used: 0, amount: 1 },
      { tenantId: full, used: 1, amount: 1 },
      { tenantId: empty, used: 0, amount: 1 },
    ]);
    expect(await notesOf(empty)).toBe(1);
  });

  it("refuses a context whose tenant is not the transaction's, or that has no transaction", async () => {
    const tenantId = randomUUID();

    // Each promise is awaited as soon as it exists: a refusal must never be left unhandled.
    await expect(
      withTenant(db.orm, tenantId, (em) =>
        usage.assertCanCreate({ em, tenantId: randomUUID() }, 'course'),
      ),
    ).rejects.toThrow(/not the tenant of the withTenant\(\) transaction/);
    await expect(
      usage.assertCanCreate({ em: db.orm.em.fork(), tenantId }, 'course'),
    ).rejects.toThrow(/inside withTenant\(\)/);

    expect(asked).toEqual([]);
  });

  it('passes the size of a file, asks nothing for an empty one, and checks amounts first', async () => {
    const limits = vi.fn<UsageLimits>(async () => ({ allowed: true }));
    const files = usageGate(
      createRegistry([defineModule({ id: 'plans', version: '1.0.0', usageLimits: limits })]),
    );
    const tenantId = randomUUID();

    await withTenant(db.orm, tenantId, async (em) => {
      await files.assertCanCreate({ em, tenantId }, 'file', 5_000_000);
      await files.assertCanCreate({ em, tenantId }, 'file', 0);
      await expect(files.assertCanCreate({ em, tenantId }, 'file', -1)).rejects.toThrow(RangeError);
    });

    expect(limits.mock.calls.map(([, request]) => request)).toEqual([
      { kind: 'file', amount: 5_000_000 },
    ]);
  });
});

describe('refusing usage gate (for module tests: the open-source app never refuses)', () => {
  it('refuses every creation with UsageLimitReached and tells lists so, touching nothing', async () => {
    const gate = refusingUsageGate({ used: 25, limit: 25 });

    const refused = await gate
      .assertCanCreate(untouchable, 'course')
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(UsageLimitReached);
    expect(refused).toMatchObject({ kind: 'course', amount: 1, used: 25, limit: 25 });
    await expect(gate.canCreate(untouchable, 'course')).resolves.toEqual({
      allowed: false,
      used: 25,
      limit: 25,
    });
  });
});

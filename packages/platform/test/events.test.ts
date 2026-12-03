import { randomUUID } from 'node:crypto';
import { createOrm, withTenant } from '@openeduro/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createEventBus, defineEvent, startWorker, type EventBus, type Worker } from '../src/index';
import {
  ActivityEntry,
  Note,
  activityModule,
  jobAttempts,
  noteCreated,
  notesModule,
  plannedFailures,
} from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

const JOB_QUEUE = 'activity/notes.note-created';

let db: PlatformTestDatabase;
let bus: EventBus;
let worker: Worker;

async function messagesOf(tenantId: string): Promise<string[]> {
  return withTenant(db.orm, tenantId, async (em) =>
    (await em.find(ActivityEntry, {}, { orderBy: { message: 'asc' } })).map((e) => e.message),
  );
}

/** Polls until `done` holds; fails with a clear message after about 10 seconds. */
async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  let value = await read();
  for (let attempt = 0; attempt < 100 && !done(value); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    value = await read();
  }
  if (!done(value)) throw new Error(`Timed out waiting; last value: ${JSON.stringify(value)}`);
  return value;
}

/** Jobs in the queue whose payload has this title, read as the owner. */
async function queuedJobs(title: string): Promise<number> {
  const admin = await createOrm({ clientUrl: db.adminUrl, entities: [] });
  try {
    const [row] = await admin.em
      .getConnection()
      .execute<{ count: number }[]>(
        "select count(*)::int as count from pgboss.job where name = ? and data->'payload'->>'title' = ?",
        [JOB_QUEUE, title],
      );
    return row?.count ?? 0;
  } finally {
    await admin.close(true);
  }
}

/** When the queued job for this title may start, read as the owner. */
async function startAfterOf(title: string): Promise<number | undefined> {
  const admin = await createOrm({ clientUrl: db.adminUrl, entities: [] });
  try {
    const [row] = await admin.em
      .getConnection()
      .execute<{ start_after: string }[]>(
        "select start_after from pgboss.job where name = ? and data->'payload'->>'title' = ?",
        [JOB_QUEUE, title],
      );
    return row ? new Date(row.start_after).getTime() : undefined;
  } finally {
    await admin.close(true);
  }
}

async function createNote(tenantId: string, title: string, fail = false): Promise<void> {
  await withTenant(db.orm, tenantId, async (em) => {
    const note = em.create(Note, { tenantId, title });
    await em.flush();
    await bus.emit({ em, tenantId }, noteCreated, { noteId: note.id, title });
    if (fail) throw new Error('roll back');
  });
}

beforeAll(async () => {
  db = await createPlatformTestDatabase([notesModule, activityModule]);
  bus = await createEventBus({ registry: db.registry, databaseUrl: db.appUrl });
  worker = await startWorker({ registry: db.registry, databaseUrl: db.appUrl });
});

afterAll(async () => {
  await Promise.allSettled([worker?.stop(), bus?.close()]);
  await db?.drop();
});

describe('event bus (ADR 0010)', () => {
  it('runs sync listeners in the emitting transaction, for the same tenant', async () => {
    const tenant = randomUUID();

    await createNote(tenant, 'first');

    expect(await messagesOf(tenant)).toContain('sync: first');
  });

  it('rolls back sync listeners and queued jobs together with the emitter', async () => {
    const tenant = randomUUID();

    await expect(createNote(tenant, 'never', true)).rejects.toThrow('roll back');
    // Positive control: a committed event right after it is processed, so the worker is polling.
    await createNote(tenant, 'control');
    await eventually(
      () => messagesOf(tenant),
      (m) => m.includes('job: control'),
    );

    expect(await queuedJobs('never')).toBe(0);
    expect(await messagesOf(tenant)).toEqual(['job: control', 'sync: control']);
  });

  it('rejects a payload that does not match the event schema, with no side effects', async () => {
    const tenant = randomUUID();

    const emit = withTenant(db.orm, tenant, (em) =>
      bus.emit({ em, tenantId: tenant }, noteCreated, { noteId: 'not-a-uuid', title: 'bad' }),
    );

    await expect(emit).rejects.toBeInstanceOf(z.ZodError);
    expect(await messagesOf(tenant)).toEqual([]);
    expect(await queuedJobs('bad')).toBe(0);
  });

  it('delays a job until startAfter (e.g. a deletion due in 30 days, ADR 0015)', async () => {
    const tenant = randomUUID();
    const due = new Date(Date.now() + 60 * 60 * 1000);

    await withTenant(db.orm, tenant, async (em) => {
      const note = em.create(Note, { tenantId: tenant, title: 'later' });
      await em.flush();
      await bus.emit(
        { em, tenantId: tenant },
        noteCreated,
        { noteId: note.id, title: 'later' },
        {
          startAfter: due,
        },
      );
    });
    await createNote(tenant, 'now');
    await eventually(
      () => messagesOf(tenant),
      (m) => m.includes('job: now'),
    );

    const startAfter = await startAfterOf('later');
    expect(startAfter).toBeDefined();
    expect(Math.abs((startAfter ?? 0) - due.getTime())).toBeLessThan(1000);
    expect(await messagesOf(tenant)).not.toContain('job: later');
  });

  it('refuses to emit outside a tenant transaction', async () => {
    const emit = bus.emit({ em: db.orm.em.fork(), tenantId: randomUUID() }, noteCreated, {
      noteId: randomUUID(),
      title: 'x',
    });

    await expect(emit).rejects.toThrow(/withTenant/);
  });

  it("refuses a tenant id that is not the transaction's tenant", async () => {
    const tenant = randomUUID();

    const emit = withTenant(db.orm, tenant, (em) =>
      bus.emit({ em, tenantId: randomUUID() }, noteCreated, { noteId: randomUUID(), title: 'x' }),
    );

    await expect(emit).rejects.toThrow(/tenant/i);
  });

  it('refuses an event that no installed module emits', async () => {
    const stranger = defineEvent(
      'notes.note-created',
      z.object({ noteId: z.uuid(), title: z.string() }),
    );
    const tenant = randomUUID();

    const emit = withTenant(db.orm, tenant, (em) =>
      bus.emit({ em, tenantId: tenant }, stranger, { noteId: randomUUID(), title: 'x' }),
    );

    await expect(emit).rejects.toThrow(/not the registered definition/);
  });

  it('a second module reacts in a background job, in the right tenant (PLAN 1.3 done-when)', async () => {
    const tenant = randomUUID();
    const other = randomUUID();

    await createNote(tenant, 'hello');
    const messages = await eventually(
      () => messagesOf(tenant),
      (m) => m.includes('job: hello'),
    );

    expect(messages).toEqual(['job: hello', 'sync: hello']);
    expect(await messagesOf(other)).toEqual([]);
  });

  it('retries a failing job', async () => {
    const tenant = randomUUID();
    plannedFailures.set('retried', 1);

    await createNote(tenant, 'retried');
    await eventually(
      () => messagesOf(tenant),
      (m) => m.includes('job: retried'),
    );

    expect(jobAttempts.get('retried')).toBe(2);
  });

  it('logs a failed attempt with its queue and job id, never its payload or error message (ADR 0021)', async () => {
    const tenant = randomUUID();
    plannedFailures.set('logged-failure', 1);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await createNote(tenant, 'logged-failure');
      await eventually(
        () => messagesOf(tenant),
        (m) => m.includes('job: logged-failure'),
      );

      const logged = errors.mock.calls.map((call) => call.join(' '));
      expect(logged).toEqual(
        expect.arrayContaining([
          expect.stringMatching(new RegExp(`Job [0-9a-f-]{36} on queue ${JOB_QUEUE} failed`)),
        ]),
      );
      for (const line of logged) {
        expect(line).not.toContain('logged-failure');
        expect(line).not.toContain('planned failure');
      }
    } finally {
      errors.mockRestore();
    }
  });
});

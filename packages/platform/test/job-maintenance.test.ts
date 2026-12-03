import { randomUUID } from 'node:crypto';
import { APP_ROLE, createOrm, withTenant } from '@openeduro/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventBus, migrateAll, startJobQueue, startWorker } from '../src/index';
import { activityModule, Note, noteCreated, notesModule } from './fixtures';
import { createPlatformTestDatabase, eventually, type PlatformTestDatabase } from './harness';

const JOB_QUEUE = 'activity/notes.note-created';
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const opened: PlatformTestDatabase[] = [];

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map((db) => db.drop()));
});

/** Every test gets its own database: pg-boss claims a queue's maintenance for an interval once it ran. */
async function database(): Promise<PlatformTestDatabase> {
  const db = await createPlatformTestDatabase([notesModule, activityModule]);
  opened.push(db);
  return db;
}

/** Queues one job per title through the event bus, as a module would, and returns the job id of a title. */
async function queueJobs(
  db: PlatformTestDatabase,
  titles: string[],
): Promise<(title: string) => string> {
  const bus = await createEventBus({ registry: db.registry, databaseUrl: db.appUrl });
  try {
    const tenantId = randomUUID();
    for (const title of titles) {
      await withTenant(db.orm, tenantId, async (em) => {
        const note = em.create(Note, { tenantId, title });
        await em.flush();
        await bus.emit({ em, tenantId }, noteCreated, { noteId: note.id, title });
      });
    }
  } finally {
    await bus.close();
  }
  const rows = await asOwner<{ id: string; title: string }[]>(
    db,
    "select id, data->'payload'->>'title' as title from pgboss.job where name = ?",
    [JOB_QUEUE],
  );
  const ids = new Map(rows.map((row) => [row.title, row.id]));
  return (title) => {
    const id = ids.get(title);
    if (!id) throw new Error(`No job queued for "${title}"`);
    return id;
  };
}

/** Test setup and checks read and write pg-boss's tables as the owner, never as the application role. */
async function asOwner<T extends object[] = object[]>(
  db: PlatformTestDatabase,
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const admin = await createOrm({ clientUrl: db.adminUrl, entities: [] });
  try {
    return await admin.em.getConnection().execute<T>(sql, params);
  } finally {
    await admin.close(true);
  }
}

async function jobState(db: PlatformTestDatabase, id: string): Promise<string | undefined> {
  const [row] = await asOwner<{ state: string }[]>(
    db,
    'select state from pgboss.job where id = ?',
    [id],
  );
  return row?.state;
}

/** One maintenance pass by the worker's job queue, connected as the application role (ADR 0021). */
async function superviseAsApp(db: PlatformTestDatabase): Promise<void> {
  const boss = await startJobQueue(db.appUrl, { maintenance: true });
  try {
    await boss.supervise();
  } finally {
    await boss.stop({ graceful: false });
  }
}

describe('job queue maintenance (ADR 0021)', () => {
  it('gives every queue the platform retention when it is created', async () => {
    const db = await database();

    const [queue] = await asOwner<
      { expire_seconds: number; retention_seconds: number; deletion_seconds: number }[]
    >(
      db,
      'select expire_seconds, retention_seconds, deletion_seconds from pgboss.queue where name = ?',
      [JOB_QUEUE],
    );

    expect(queue).toEqual({
      expire_seconds: 15 * 60,
      retention_seconds: 14 * DAY,
      deletion_seconds: DAY,
    });
  });

  it('brings a queue created with another retention to the platform one on the next migrate, keeping its other settings', async () => {
    const db = await database();
    // Queues created by earlier versions of the app have pg-boss's defaults (or any older retention).
    await asOwner(
      db,
      'update pgboss.queue set expire_seconds = ?, retention_seconds = ?, deletion_seconds = ?, retry_limit = ? where name = ?',
      [HOUR, DAY, 7 * DAY, 9, JOB_QUEUE],
    );

    await migrateAll({ adminUrl: db.adminUrl, appUrl: db.appUrl, registry: db.registry });

    const [queue] = await asOwner<
      {
        expire_seconds: number;
        retention_seconds: number;
        deletion_seconds: number;
        retry_limit: number;
      }[]
    >(
      db,
      'select expire_seconds, retention_seconds, deletion_seconds, retry_limit from pgboss.queue where name = ?',
      [JOB_QUEUE],
    );
    expect(queue).toEqual({
      expire_seconds: 15 * 60,
      retention_seconds: 14 * DAY,
      deletion_seconds: DAY,
      retry_limit: 9,
    });
  });

  it('retries a job left active by a worker that stopped, once it is past its expiry', async () => {
    const db = await database();
    const jobs = await queueJobs(db, ['stuck', 'running']);
    await asOwner(
      db,
      "update pgboss.job set state = 'active', started_on = now() - make_interval(secs => ?) where id = ?",
      [HOUR, jobs('stuck')],
    );
    await asOwner(
      db,
      "update pgboss.job set state = 'active', started_on = now() - make_interval(secs => ?) where id = ?",
      [60, jobs('running')],
    );

    await superviseAsApp(db);

    expect(await jobState(db, jobs('stuck'))).toBe('retry');
    expect(await jobState(db, jobs('running'))).toBe('active');
  });

  it('makes a starting worker retry the jobs whose expiry passed while no worker ran, logging no errors', async () => {
    const db = await database();
    const jobs = await queueJobs(db, ['left-by-crash']);
    // A long retry delay keeps the retried job waiting, so the worker cannot run it before the check.
    await asOwner(
      db,
      "update pgboss.job set state = 'active', started_on = now() - make_interval(secs => ?), retry_delay = ? where id = ?",
      [HOUR, HOUR, jobs('left-by-crash')],
    );

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const worker = await startWorker({ registry: db.registry, databaseUrl: db.appUrl });
    try {
      await eventually(
        () => jobState(db, jobs('left-by-crash')),
        (state) => state === 'retry',
      );
      // pg-boss's background polls run meanwhile; none may need a right the application role lacks.
      await new Promise((resolve) => setTimeout(resolve, 1000));

      expect(errors).not.toHaveBeenCalled();
    } finally {
      await worker.stop();
      errors.mockRestore();
    }
  });

  it('starts the worker and logs the failure when a maintenance pass fails (e.g. before db:migrate granted it)', async () => {
    const db = await database();
    await asOwner(db, `revoke update on pgboss.queue from ${APP_ROLE}`);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const worker = await startWorker({ registry: db.registry, databaseUrl: db.appUrl });
      await eventually(
        async () => errors.mock.calls.length,
        (calls) => calls > 0,
      );
      await worker.stop();

      expect(errors).toHaveBeenCalledWith(
        'Job queue maintenance failed:',
        expect.stringContaining('permission denied'),
      );
    } finally {
      errors.mockRestore();
    }
  });

  it("logs pg-boss's warnings by their message only, never their data (SQL values)", async () => {
    const db = await database();
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const boss = await startJobQueue(db.appUrl, { maintenance: true });
    try {
      boss.emit('warning', {
        message: 'Warning: slow query',
        data: { sql: 'select …', values: ['anna@example.com'] },
      });

      expect(warnings).toHaveBeenCalledWith('Job queue warning:', 'Warning: slow query');
      expect(JSON.stringify(warnings.mock.calls)).not.toContain('anna@example.com');
    } finally {
      warnings.mockRestore();
      await boss.stop({ graceful: false });
    }
  });

  it('deletes completed, failed and cancelled jobs a day after they finished and keeps newer ones', async () => {
    const db = await database();
    const jobs = await queueJobs(db, ['old-completed', 'old-failed', 'old-cancelled', 'recent']);
    const finish = (title: string, state: string, secondsAgo: number) =>
      asOwner(
        db,
        'update pgboss.job set state = ?, completed_on = now() - make_interval(secs => ?) where id = ?',
        [state, secondsAgo, jobs(title)],
      );
    await finish('old-completed', 'completed', DAY + HOUR);
    await finish('old-failed', 'failed', DAY + HOUR);
    await finish('old-cancelled', 'cancelled', DAY + HOUR);
    await finish('recent', 'completed', HOUR);

    await superviseAsApp(db);

    expect(await jobState(db, jobs('old-completed'))).toBeUndefined();
    expect(await jobState(db, jobs('old-failed'))).toBeUndefined();
    expect(await jobState(db, jobs('old-cancelled'))).toBeUndefined();
    expect(await jobState(db, jobs('recent'))).toBe('completed');
  });
});

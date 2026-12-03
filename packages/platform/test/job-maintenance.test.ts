import { randomUUID } from 'node:crypto';
import { createOrm, withTenant } from '@openeduro/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, migrateAll, startJobQueue, startWorker } from '../src/index';
import { activityModule, Note, noteCreated, notesModule } from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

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

  it('brings a queue created before this change to the platform retention on the next migrate', async () => {
    const db = await database();
    // pg-boss's own defaults, as queues created by earlier versions of the app have them.
    await asOwner(
      db,
      'update pgboss.queue set expire_seconds = ?, retention_seconds = ?, deletion_seconds = ? where name = ?',
      [15 * 60, 14 * DAY, 7 * DAY, JOB_QUEUE],
    );

    await migrateAll({ adminUrl: db.adminUrl, appUrl: db.appUrl, registry: db.registry });

    const [queue] = await asOwner<{ deletion_seconds: number }[]>(
      db,
      'select deletion_seconds from pgboss.queue where name = ?',
      [JOB_QUEUE],
    );
    expect(queue?.deletion_seconds).toBe(DAY);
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

  it('makes the worker retry the jobs a stopped worker left active as soon as it starts', async () => {
    const db = await database();
    const jobs = await queueJobs(db, ['left-by-crash']);
    await asOwner(
      db,
      "update pgboss.job set state = 'active', started_on = now() - make_interval(secs => ?) where id = ?",
      [HOUR, jobs('left-by-crash')],
    );

    const worker = await startWorker({ registry: db.registry, databaseUrl: db.appUrl });
    try {
      expect(await jobState(db, jobs('left-by-crash'))).toBe('retry');
    } finally {
      await worker.stop();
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

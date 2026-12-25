import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  StudentImport,
  StudentImportRow,
  StudentProfile,
  addStudentTags,
  closeImport,
  exportStudentProfiles,
  finishImport,
  finishImportRow,
  importRefusals,
  importStatus,
  openedImportAccesses,
  saveStudentProfile,
  startImport,
  studentIdsByTag,
  studentImportQueued,
  studentProfiles,
  waitingImportRows,
  type NewImport,
} from '../src/index';

let db: TestDatabase;
let emitted: { name: string; payload: unknown }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload) => {
    emitted.push({ name: event.name, payload });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

beforeAll(async () => {
  db = await createTestDatabase({ entities: [StudentProfile, StudentImport, StudentImportRow] });
});
beforeEach(() => {
  emitted = [];
});
afterAll(async () => {
  await db?.drop();
});

const NOW = new Date('2026-12-25T12:00:00Z');
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error as { code?: unknown }).code,
  );

describe('tags and the private note', () => {
  it('saves them per student and reads them back; others are left out', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [randomUUID(), randomUUID()];

    await inTenant(tenant, (ctx) =>
      saveStudentProfile(ctx, { userId: ola, tags: ['vip'], note: '  Pyta o pakiet.  ' }),
    );
    await inTenant(tenant, (ctx) =>
      saveStudentProfile(ctx, { userId: ola, tags: ['vip', 'żółty'], note: '' }),
    );

    expect(await inTenant(tenant, (ctx) => studentProfiles(ctx, [ola, jan]))).toEqual(
      new Map([[ola, { tags: ['vip', 'żółty'], note: '' }]]),
    );
    expect(await inTenant(tenant, (ctx) => exportStudentProfiles(ctx))).toEqual([
      { userId: ola, tags: ['vip', 'żółty'], note: '' },
    ]);
    expect(await inTenant(randomUUID(), (ctx) => studentProfiles(ctx, [ola]))).toEqual(new Map());
  });

  it('refuses tags and notes out of the rules', async () => {
    const tenant = randomUUID();
    const save = (fields: { tags?: string[]; note?: string }) =>
      inTenant(tenant, (ctx) =>
        saveStudentProfile(ctx, { userId: randomUUID(), tags: [], note: '', ...fields }),
      );

    await expect(save({ tags: ['zły tag'] })).rejects.toThrow();
    await expect(save({ note: 'a'.repeat(1001) })).rejects.toThrow();
    await expect(save({ note: 'a'.repeat(1000) })).resolves.toBeUndefined();
  });

  it('adds tags to those there, keeping the note, and refuses past the limit', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();
    const tags = Array.from({ length: 19 }, (_, index) => `t${index}`);
    await inTenant(tenant, (ctx) => saveStudentProfile(ctx, { userId, tags, note: 'Notatka' }));

    await inTenant(tenant, (ctx) => addStudentTags(ctx, userId, ['t1', 'nowy']));
    const refused = await codeOf(inTenant(tenant, (ctx) => addStudentTags(ctx, userId, ['x'])));

    expect(refused).toBe('too-many-tags');
    expect(await inTenant(tenant, (ctx) => studentProfiles(ctx, [userId]))).toEqual(
      new Map([[userId, { tags: [...tags, 'nowy'], note: 'Notatka' }]]),
    );
  });

  it('finds students by part of a tag, on this platform, never by a pattern', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [randomUUID(), randomUUID()];
    await inTenant(tenant, async (ctx) => {
      await addStudentTags(ctx, ola, ['wiosna-2026']);
      await addStudentTags(ctx, jan, ['lato']);
    });
    const find = (query: string, id = tenant) => inTenant(id, (ctx) => studentIdsByTag(ctx, query));

    expect(await find('WIOSNA')).toEqual([ola]);
    for (const query of ['%', '_', '"', ',', '[', ' ', 'zima']) {
      expect(await find(query), query).toEqual([]);
    }
    expect(await find('wiosna', randomUUID())).toEqual([]);
  });
});

describe('an import (ADR 0038)', () => {
  const row = (line: number) => ({
    line,
    email: `s${line}@example.com`,
    name: null,
    tags: ['import'],
  });
  const input = (count: number, fields: Partial<NewImport> = {}): NewImport => ({
    rows: Array.from({ length: count }, (_, index) => row(index + 2)),
    target: null,
    welcome: false,
    ...fields,
  });
  const start = (tenant: string, value: NewImport, now = NOW) =>
    inTenant(tenant, (ctx) => startImport(ctx, bus, value, now));

  it('keeps the rows, queues the work with ids only, and shows its progress', async () => {
    const tenant = randomUUID();
    const target = { kind: 'course' as const, refId: randomUUID(), title: 'Nawyki' };

    const id = await start(tenant, input(3, { target, welcome: true }));

    expect(emitted).toEqual([{ name: studentImportQueued.name, payload: { importId: id } }]);
    expect(await inTenant(tenant, (ctx) => importStatus(ctx, NOW))).toEqual({
      id,
      state: 'running',
      target,
      welcome: true,
      total: 3,
      added: 0,
      updated: 0,
      refused: 0,
    });
    expect(await inTenant(tenant, (ctx) => waitingImportRows(ctx, id, 2))).toMatchObject([
      { line: 2, email: 's2@example.com', tags: ['import'] },
      { line: 3 },
    ]);
    expect(await inTenant(randomUUID(), (ctx) => importStatus(ctx, NOW))).toBeNull();
  });

  it('refuses a second import while one runs, unless that one stopped moving', async () => {
    const tenant = randomUUID();
    await start(tenant, input(1));

    expect(await codeOf(start(tenant, input(1), minutes(5)))).toBe('import-running');
    expect(await inTenant(tenant, (ctx) => importStatus(ctx, minutes(61)))).toMatchObject({
      state: 'stalled',
    });
    expect(await codeOf(start(tenant, input(1), minutes(61)))).toBe('resolved');
  });

  it('lets exactly one of two imports started at once run', async () => {
    const tenant = randomUUID();
    const results = await Promise.all([
      codeOf(start(tenant, input(1))),
      codeOf(start(tenant, input(1))),
    ]);
    expect(results.sort()).toEqual(['import-running', 'resolved']);
  });

  it('forgets the personal data of finished rows and keeps the refused ones for the report', async () => {
    const tenant = randomUUID();
    const id = await start(tenant, input(3, { welcome: true }));
    const access = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const [first, second, third] = await waitingImportRows(ctx, id, 50);
      if (!first || !second || !third) throw new Error('No rows');
      await finishImportRow(ctx, first.id, { result: 'added', accessId: access }, NOW);
      await finishImportRow(ctx, second.id, { result: 'updated', accessId: null }, NOW);
      await finishImportRow(ctx, third.id, { result: 'refused', reason: 'course-full' }, NOW);
    });

    expect(await inTenant(tenant, (ctx) => waitingImportRows(ctx, id, 50))).toEqual([]);
    expect(await inTenant(tenant, (ctx) => openedImportAccesses(ctx, id))).toBe(1);
    await inTenant(tenant, (ctx) => finishImport(ctx, id, NOW));
    expect(await inTenant(tenant, (ctx) => importStatus(ctx, NOW))).toMatchObject({
      state: 'done',
      added: 1,
      updated: 1,
      refused: 1,
    });
    expect(await inTenant(tenant, (ctx) => importRefusals(ctx))).toEqual([
      { line: 4, email: 's4@example.com', name: null, tags: ['import'], reason: 'course-full' },
    ]);
    const stored = await inTenant(tenant, ({ em }) =>
      em.find(StudentImportRow, { status: { $ne: 'refused' } }),
    );
    expect(stored.every((each) => each.email === null && each.tags === null)).toBe(true);
  });

  it('closes a finished report with everything in it, never a running import', async () => {
    const tenant = randomUUID();
    const id = await start(tenant, input(1));
    expect(await codeOf(inTenant(tenant, (ctx) => closeImport(ctx, NOW)))).toBe('import-running');
    await inTenant(tenant, (ctx) => finishImport(ctx, id, NOW));

    await inTenant(tenant, (ctx) => closeImport(ctx, NOW));

    expect(await inTenant(tenant, (ctx) => importStatus(ctx, NOW))).toBeNull();
    expect(await inTenant(tenant, ({ em }) => em.count(StudentImportRow, {}))).toBe(0);
    expect(await codeOf(inTenant(tenant, (ctx) => closeImport(ctx, NOW)))).toBe('resolved');
  });

  it('refuses rows that did not go through the file reader', async () => {
    const tenant = randomUUID();
    await expect(start(tenant, input(0))).rejects.toThrow();
    await expect(
      start(tenant, input(1, { rows: [{ ...row(2), email: 'nie-email' }] })),
    ).rejects.toThrow();
  });
});

it("isolates each platform's profiles and imports", async () => {
  await expectTenantIsolation({
    orm: db.orm,
    entity: StudentProfile,
    owner: randomUUID(),
    makeData: () => ({ userId: randomUUID(), tags: ['vip'], note: '' }),
  });
});

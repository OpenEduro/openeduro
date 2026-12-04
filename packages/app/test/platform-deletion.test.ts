import { randomUUID } from 'node:crypto';
import { createAuth, type Auth, type EmailMessage } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import {
  completeUpload,
  fileKey,
  filesModule,
  startUpload,
  type FileStorage,
} from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { i18nModule, listOverrides, setOverride } from '@openeduro/i18n';
import {
  deletionCancelled,
  deletionDue,
  deletionScheduled,
  getSeller,
  organizationModule,
  saveLocaleSettings,
  saveSeller,
  scheduleDeletion,
} from '@openeduro/organization';
import { createRegistry, usageGate } from '@openeduro/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformDeletionModule } from '../src/platform-deletion';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0015, 0017: the platform is deleted when the scheduled time comes, unless the deletion was cancelled; its
// owners hear about the request and the cancellation right away.

let db: PlatformTestDatabase;
let auth: Auth;
const storage: FileStorage = testStorage();
const DAY = 24 * 60 * 60 * 1000;
const outbox: EmailMessage[] = [];

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    i18nModule,
    organizationModule,
    filesModule({ storage: () => storage }),
    platformDeletionModule({
      registry: () => db.registry,
      auth: () => auth,
      storage: () => storage,
    }),
  ]);
  auth = createAuth({
    databaseUrl: db.appUrl,
    baseURL: 'http://localhost:3000',
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
    organizationPolicy: () => true,
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

/** A creator with a platform that has data in three modules, one of them a file in storage. */
async function platformWithData(): Promise<{
  tenantId: string;
  userId: string;
  email: string;
  fileKey: string;
}> {
  const email = `owner-${randomUUID()}@example.com`;
  const { user } = await auth.api.signUpEmail({
    body: { name: 'Anna Kowalska', email, password: 'Correct horse 42' },
  });
  const organization = await auth.api.createOrganization({
    body: { name: 'Akademia', slug: `gone-${randomUUID().slice(0, 8)}`, userId: user.id },
  });
  const tenantId = organization?.id ?? '';
  await withTenant(db.orm, tenantId, async (em) => {
    const context = { em, tenantId };
    await setOverride(context, { locale: 'pl', namespace: 'web', key: 'home.title', value: 'x' });
    await saveSeller(context, {
      kind: 'private',
      name: 'Anna Kowalska',
      street: 'ul. Kwiatowa 5',
      postalCode: '00-001',
      city: 'Warszawa',
    });
  });
  const file = await withTenant(db.orm, tenantId, async (em) => {
    const context = { em, tenantId };
    const plan = await startUpload(context, storage, usageGate(createRegistry([])), {
      purpose: 'attachment',
      name: 'karta.pdf',
      size: 3,
    });
    if (plan.method !== 'single') throw new Error('expected a single upload');
    await fetch(plan.target.url, { method: 'PUT', headers: plan.target.headers, body: 'pdf' });
    return completeUpload(context, storage, plan.fileId);
  });
  if (!file.ok) throw new Error('the file was refused');
  return {
    tenantId,
    userId: user.id,
    email,
    fileKey: fileKey(tenantId, 'attachment', file.file.id),
  };
}

/** Runs this module's job listener for an event the way the worker would, for the tenant that emitted it. */
async function runJob(eventName: string, tenantId: string, payload: unknown = {}): Promise<void> {
  const entry = db.registry
    .listenersOf(eventName)
    .find((candidate) => candidate.moduleId === 'platform-deletion');
  if (!entry) throw new Error(`No platform-deletion listener for ${eventName}`);
  await withTenant(db.orm, tenantId, (em) => entry.listener.handle(payload, { em, tenantId }));
}

const runDeletionJob = (tenantId: string) => runJob(deletionDue.name, tenantId);

async function remains(tenantId: string, userId: string, key: string) {
  const ctx = await auth.$context;
  return withTenant(db.orm, tenantId, async (em) => ({
    file: (await storage.stat(key)) !== null,
    seller: await getSeller({ em, tenantId }),
    overrides: (await listOverrides({ em, tenantId }, 'pl')).length,
    organization: await ctx.adapter.findOne({
      model: 'organization',
      where: [{ field: 'id', value: tenantId }],
    }),
    user: await ctx.internalAdapter.findUserById(userId),
  }));
}

describe('platform deletion job (ADR 0015)', () => {
  it("deletes every module's tenant data, the organization and its owner once due", async () => {
    const { tenantId, userId, fileKey: key } = await platformWithData();
    await withTenant(db.orm, tenantId, (em) =>
      scheduleDeletion({ em, tenantId }, new Date(Date.now() - 31 * DAY)),
    );

    await runDeletionJob(tenantId);
    const left = await remains(tenantId, userId, key);

    expect(left).toEqual({
      file: false,
      seller: null,
      overrides: 0,
      organization: null,
      user: null,
    });
  });

  it('does nothing when the deletion was cancelled or is not due yet', async () => {
    const cancelled = await platformWithData();
    const early = await platformWithData();
    await withTenant(db.orm, early.tenantId, (em) =>
      scheduleDeletion({ em, tenantId: early.tenantId }),
    );

    await runDeletionJob(cancelled.tenantId);
    await runDeletionJob(early.tenantId);

    for (const { tenantId, userId, fileKey: key } of [cancelled, early]) {
      const left = await remains(tenantId, userId, key);
      expect(left.file).toBe(true);
      expect(left.seller).not.toBeNull();
      expect(left.overrides).toBe(1);
      expect(left.organization).not.toBeNull();
      expect(left.user).not.toBeNull();
    }
  });

  it('counts a deletion due within a few minutes as due, so a slow worker clock cannot skip it', async () => {
    const { tenantId, userId, fileKey: key } = await platformWithData();
    await withTenant(db.orm, tenantId, (em) =>
      scheduleDeletion({ em, tenantId }, new Date(Date.now() - 30 * DAY + 60 * 1000)),
    );

    await runDeletionJob(tenantId);

    expect((await remains(tenantId, userId, key)).organization).toBeNull();
  });

  it('retries hourly for about a day, without growing delays', () => {
    const [entry] = db.registry.listenersOf(deletionDue.name);

    expect(entry?.listener.job).toEqual({
      retryLimit: 24,
      retryDelaySeconds: 60 * 60,
      retryBackoff: false,
    });
  });

  it('finishes the accounts on a retry after a run that stopped half-way', async () => {
    const { tenantId, userId, fileKey: key } = await platformWithData();
    const ctx = await auth.$context;
    // The first run deleted the owner, then failed before the organization.
    await ctx.internalAdapter.deleteUser(userId);
    await withTenant(db.orm, tenantId, (em) =>
      scheduleDeletion({ em, tenantId }, new Date(Date.now() - 31 * DAY)),
    );

    await runDeletionJob(tenantId);

    expect(await remains(tenantId, userId, key)).toEqual({
      file: false,
      seller: null,
      overrides: 0,
      organization: null,
      user: null,
    });
  });
});

describe('deletion notices (ADR 0017)', () => {
  it('emails the owner when the deletion is requested, with the date in the platform time zone', async () => {
    const { tenantId, email } = await platformWithData();
    // Due on 2 January 2027, 11:00 UTC: 12:00 in Warsaw.
    await withTenant(db.orm, tenantId, async (em) => {
      await saveLocaleSettings(
        { em, tenantId },
        { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' },
      );
      await scheduleDeletion({ em, tenantId }, new Date('2026-12-03T11:00:00Z'));
    });
    const sentBefore = outbox.length;

    await runJob(deletionScheduled.name, tenantId);

    const [notice, ...more] = outbox.slice(sentBefore);
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ to: email, subject: 'Zlecono usunięcie platformy Akademia' });
    expect(notice?.text).toContain('2 stycznia 2027 12:00');
  });

  it('emails the owner when the deletion is cancelled', async () => {
    const { tenantId, email } = await platformWithData();
    const sentBefore = outbox.length;

    await runJob(deletionCancelled.name, tenantId);

    expect(outbox.slice(sentBefore)).toMatchObject([
      { to: email, subject: 'Anulowano usunięcie platformy Akademia' },
    ]);
  });

  it('sends no stale notice when the deletion changed before the job ran', async () => {
    const cancelled = await platformWithData();
    const scheduledAgain = await platformWithData();
    await withTenant(db.orm, scheduledAgain.tenantId, (em) =>
      scheduleDeletion({ em, tenantId: scheduledAgain.tenantId }),
    );
    const sentBefore = outbox.length;

    // Requested, then cancelled before the request's notice went out.
    await runJob(deletionScheduled.name, cancelled.tenantId);
    // Cancelled, then requested again before the cancellation's notice went out.
    await runJob(deletionCancelled.name, scheduledAgain.tenantId);

    expect(outbox.slice(sentBefore)).toEqual([]);
  });
});

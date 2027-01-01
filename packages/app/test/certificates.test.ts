import { randomUUID } from 'node:crypto';
import {
  certificateDue,
  certificateIssued,
  certificateRevoked,
  certificatesModule,
  courseCertificates,
  listCertificates,
  revokeCertificate,
  saveCourseCertificate,
  studentCertificates,
  waitsForName,
  type CertificateIssuing,
} from '@openeduro/certificates';
import { defaultCertificate } from '@openeduro/certificates/rules';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { StudentEmail } from '@openeduro/email';
import {
  completeLesson,
  enrolStudent,
  enrolmentsModule,
  lessonCompleted,
} from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  certificateIssuingModule,
  claimCertificate,
  issueCertificateByHand,
  type CertificateServices,
} from '../src/certificates';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0057: certificates as courses are completed, by hand and for a name that was missing, and their emails.

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));
const emitted: { name: string; payload: unknown }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload) => {
    emitted.push({ name: event.name, payload });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

interface Account {
  userId: string;
  name: string;
  email: string;
}
const accounts = new Map<string, Account>();
const named: [string, string][] = [];
const mail: StudentEmail[] = [];
const auth = {
  studentOf: (_tenantId: string, userId: string) => Promise.resolve(accounts.get(userId) ?? null),
  studentsOf: (_tenantId: string, { query = '' }: { query?: string }) =>
    Promise.resolve([...accounts.values()].filter(({ email }) => email.includes(query))),
  nameNewStudent: (userId: string, name: string) => {
    named.push([userId, name]);
    return Promise.resolve();
  },
  sendToStudent: ({
    userId,
    build,
  }: Parameters<CertificateServices['auth']['sendToStudent']>[0]) => {
    const account = accounts.get(userId);
    mail.push(
      build({
        locale: 'pl',
        to: account?.email ?? '',
        name: account?.name ?? '',
        origin: 'https://anna.example.com',
        brand: { platform: 'Akademia Anny', color: '#C2410C', seller: null },
      } as Parameters<typeof build>[0]) as StudentEmail,
    );
    return Promise.resolve(true);
  },
} as unknown as CertificateServices['auth'];
const issuing = certificateIssuingModule({
  auth: () => auth,
  events: () => Promise.resolve(bus),
});

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
  ]);
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(() => {
  emitted.length = 0;
  mail.length = 0;
  named.length = 0;
});

/** A published course of one lesson that issues certificates. */
async function course(how: CertificateIssuing = 'auto', enabled = true) {
  const tenantId = randomUUID();
  const inTenant = <T>(work: (ctx: TenantContext) => Promise<T>) =>
    withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
  const ids = await inTenant(async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: 'kurs',
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Moduł', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Start', kind: 'audio' });
    await publishCourse(ctx, courseId);
    const from = { issuer: 'Akademia Anny', signer: 'Anna Kowalska' };
    const settings = defaultCertificate({ title: 'Pewność siebie', ...from });
    await saveCourseCertificate(ctx, courseId, {
      ...settings,
      enabled,
      issuing: how,
      revision: 0,
    });
    return { courseId, lessonId };
  });
  const hear = (event: { name: string }, payload: object) =>
    inTenant(async (ctx) => {
      const listener = issuing.listens.find((each) => each.event.name === event.name);
      await listener?.handle(payload, ctx);
    });
  /** Runs the jobs the events before asked for. */
  const work = async () => {
    for (const event of emitted.splice(0)) await hear(event, event.payload as object);
  };
  const student = async (name: string, { completed = true } = {}) => {
    const userId = randomUUID();
    accounts.set(userId, { userId, name, email: `ola.${userId.slice(0, 8)}@example.com` });
    await inTenant(async (ctx) => {
      const { courseId, lessonId } = ids;
      await enrolStudent(ctx, bus, { courseId, userId, accessUntil: null, welcome: false });
      if (completed)
        await completeLesson(ctx, bus, { userId, courseId, lessonId, timeZone: 'UTC' });
    });
    return { userId, email: accounts.get(userId)?.email ?? '' };
  };
  const certificatesOf = (userId: string) => inTenant((ctx) => studentCertificates(ctx, userId));
  const services = { auth, orm: db.orm, events: bus } as CertificateServices;
  const byHand = (email: string, name = '', anyway = false) =>
    issueCertificateByHand(services, tenantId, { courseId: ids.courseId, email, name, anyway });
  return { ...ids, tenantId, inTenant, hear, work, student, certificatesOf, services, byHand };
}

describe('once the course is completed', () => {
  it('the student gets the certificate and an email, once', async () => {
    const { student, work, certificatesOf, inTenant, courseId } = await course();
    const { userId } = await student('Ola Nowak');
    const completions = emitted.filter(({ name }) => name === lessonCompleted.name);
    await work();
    await work();
    const [certificate] = await certificatesOf(userId);
    expect(certificate).toMatchObject({ name: 'Ola Nowak', issuer: 'Akademia Anny' });
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).toBe('Gratulacje! Twój certyfikat: Pewność siebie');
    expect(mail[0]?.text).toContain(
      `https://anna.example.com/learn/certificates/${certificate?.id}`,
    );
    expect(mail[0]?.text).toContain(`https://anna.example.com/c/${certificate?.code}`);

    // A job run again issues nothing, nor does it bring back a revoked one.
    await inTenant((ctx) =>
      revokeCertificate(ctx, bus, {
        certificateId: certificate?.id ?? '',
        reason: 'other',
        note: 'Zła data kursu',
      }),
    );
    emitted.push(...completions);
    await work();
    expect(mail.at(-1)?.text).toContain('Powód: Zła data kursu.');
    expect(mail).toHaveLength(2);
    expect(
      (await inTenant((ctx) => listCertificates(ctx, { courseId, page: 1, pageSize: 10 }))).total,
    ).toBe(1);
  });

  it.each([
    ['manual', true],
    ['auto', false],
  ] as const)('nothing is issued with %s issuing, switched on: %s', async (how, enabled) => {
    const { student, work, certificatesOf } = await course(how, enabled);
    const { userId } = await student('Ola Nowak');
    await work();
    expect(await certificatesOf(userId)).toEqual([]);
  });

  it('waits for the name of an account that has none, which the student then types', async () => {
    const made = await course();
    const { courseId, tenantId, inTenant, services, work, certificatesOf } = made;
    const { userId } = await made.student('ola');
    await work();
    expect(mail).toEqual([]);
    const person = { courseId, userId };
    expect(await inTenant((ctx) => waitsForName(ctx, person))).toBe(true);
    await claimCertificate(services, tenantId, { ...person, name: ' Ola Nowak ' });
    expect(named).toEqual([[userId, 'Ola Nowak']]);
    expect(await certificatesOf(userId)).toMatchObject([{ name: 'Ola Nowak' }]);
    await expect(
      claimCertificate(services, tenantId, { ...person, name: 'Ktoś Inny' }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('by the creator', () => {
  it('goes to everybody who completed the course before', async () => {
    const { student, hear, inTenant, courseId, certificatesOf } = await course('manual');
    const ola = await student('Ola Nowak');
    await student('kuba');
    for (const userId of (await inTenant((ctx) => courseCertificates(ctx, courseId))).missing) {
      await hear(certificateDue, { courseId, userId });
    }
    expect(await certificatesOf(ola.userId)).toHaveLength(1);
    expect(await inTenant((ctx) => courseCertificates(ctx, courseId))).toEqual({
      issued: 1,
      waiting: 1,
      missing: [],
    });
  });

  it('is issued by hand, with a name or a confirmation where one is missing', async () => {
    const { student, byHand } = await course('manual');
    expect(await byHand('nikt@example.com')).toEqual({ ok: false, reason: 'not-student' });
    const ola = await student('ola');
    expect(await byHand(ola.email)).toEqual({ ok: false, reason: 'needs-name' });
    expect(await byHand(ola.email.toUpperCase(), 'Ola Nowak')).toMatchObject({
      ok: true,
      certificate: { name: 'Ola Nowak' },
    });
    const jan = await student('Jan Kot', { completed: false });
    expect(await byHand(jan.email)).toEqual({ ok: false, reason: 'not-completed' });
    expect(await byHand(jan.email, '', true)).toMatchObject({ ok: true });
    await expect(byHand(jan.email, '', true)).rejects.toMatchObject({ code: 'already-issued' });
  });

  it('tells nobody about a certificate that is gone', async () => {
    const { hear } = await course();
    await hear(certificateIssued, { certificateId: randomUUID() });
    await hear(certificateRevoked, { certificateId: randomUUID() });
    expect(mail).toEqual([]);
  });
});

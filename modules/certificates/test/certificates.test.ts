import { randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
  publishCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  Enrolment,
  LessonProgress,
  StudentActivity,
  completeLesson,
  enrolStudent,
} from '@openeduro/enrolments';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Certificate,
  CertificateCounter,
  CertificateTemplateSettings,
  CertificateWait,
  awaitName,
  certificateByCode,
  certificateByNumber,
  copyCourseCertificate,
  courseCertificates,
  deleteStudentCertificates,
  exportCertificates,
  exportCourseCertificates,
  getCertificate,
  getCourseCertificate,
  hadCertificate,
  issueCertificate,
  issueMissing,
  listCertificates,
  renameCertificate,
  revokeCertificate,
  saveCourseCertificate,
  studentCertificates,
  waitsForName,
  type CertificateSettings,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      Course,
      CourseModule,
      CourseLesson,
      CourseLessonFile,
      CourseLessonImage,
      Enrolment,
      StudentActivity,
      LessonProgress,
      CertificateTemplateSettings,
      CertificateCounter,
      Certificate,
      CertificateWait,
    ],
  });
});

afterAll(async () => {
  await db?.drop();
});

const NOW = new Date('2027-01-10T12:00:00Z');
const TIME_ZONE = 'Europe/Warsaw';
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

const announced: { name: string; payload: unknown }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload) => {
    announced.push({ name: event.name, payload });
    return Promise.resolve();
  },
} as EventBus;

const SETTINGS: CertificateSettings = {
  enabled: true,
  template: 'classic',
  heading: 'Pewność siebie w pracy',
  issuer: 'Akademia Anny',
  signer: 'Anna Kowalska',
  prefix: 'PSP',
  validMonths: null,
  issuing: 'auto',
};

/** A published course with one lesson that issues certificates. */
async function place(settings: Partial<CertificateSettings> = {}) {
  const tenant = randomUUID();
  return inTenant(tenant, async (ctx) => {
    const courseId = await createCourse(ctx, usage, {
      title: 'Pewność siebie w pracy',
      slug: `kurs-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Moduł', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Wprowadzenie', kind: 'audio' });
    await publishCourse(ctx, courseId);
    await saveCourseCertificate(ctx, courseId, { revision: 0, ...SETTINGS, ...settings });
    return { tenant, courseId, lessonId };
  });
}
type Place = Awaited<ReturnType<typeof place>>;

async function student(p: Place, { completed = true } = {}): Promise<string> {
  const userId = randomUUID();
  await inTenant(p.tenant, async (ctx) => {
    await enrolStudent(ctx, bus, {
      courseId: p.courseId,
      userId,
      accessUntil: null,
      welcome: false,
      now: NOW,
    });
    if (!completed) return;
    await completeLesson(ctx, bus, {
      userId,
      courseId: p.courseId,
      lessonId: p.lessonId,
      timeZone: TIME_ZONE,
      now: NOW,
    });
  });
  return userId;
}

const issue = (p: Place, userId: string, name = 'Marta Wiśniewska', now = NOW) =>
  inTenant(p.tenant, (ctx) =>
    issueCertificate(ctx, bus, {
      courseId: p.courseId,
      userId,
      name,
      color: '#4F46E5',
      timeZone: TIME_ZONE,
      now,
    }),
  );
const told = (name: string) => announced.filter((each) => each.name === name);

describe('the certificate of a course', () => {
  it('is saved whole, and not over a newer save', async () => {
    const p = await place();
    const save = (revision: number, change: Partial<CertificateSettings> = {}) =>
      inTenant(p.tenant, (ctx) =>
        saveCourseCertificate(ctx, p.courseId, { revision, ...SETTINGS, ...change }),
      );
    expect(await save(1, { prefix: 'MKN', validMonths: 24 })).toBe(2);
    expect(await refusal(save(1))).toMatchObject({ code: 'conflict' });
    expect(await inTenant(p.tenant, (ctx) => getCourseCertificate(ctx, p.courseId))).toMatchObject({
      revision: 2,
      settings: { prefix: 'MKN', validMonths: 24 },
    });
    expect(await refusal(save(2, { prefix: 'psp' }))).toBeInstanceOf(ZodError);
    expect(await refusal(save(2, { heading: ' ' }))).toBeInstanceOf(ZodError);
    expect(await refusal(save(2, { validMonths: 121 }))).toBeInstanceOf(ZodError);
  });

  it('goes with a copy of the course, without the issued ones', async () => {
    const p = await place({ template: 'warm' });
    await issue(p, await student(p));
    const copyId = await inTenant(p.tenant, async (ctx) => {
      const id = await createCourse(ctx, usage, {
        title: 'Kopia',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: p.courseId,
      });
      await copyCourseCertificate(ctx, { sourceId: p.courseId, copyId: id });
      return id;
    });
    await inTenant(p.tenant, async (ctx) => {
      expect(await getCourseCertificate(ctx, copyId)).toMatchObject({
        revision: 1,
        settings: { template: 'warm', enabled: true },
      });
      expect(await courseCertificates(ctx, copyId)).toEqual({ issued: 0, waiting: 0, missing: [] });
      expect(await exportCourseCertificates(ctx)).toHaveLength(2);
    });
  });
});

describe('issuing', () => {
  it('numbers the certificates of a prefix within a year, and keeps what they show', async () => {
    const p = await place({ validMonths: 12 });
    const first = await issue(p, await student(p));
    expect(first).toMatchObject({
      number: 'PSP-2027-000001',
      name: 'Marta Wiśniewska',
      courseTitle: 'Pewność siebie w pracy',
      issuedOn: '2027-01-10',
      expiresOn: '2028-01-10',
      language: 'pl',
    });
    expect(first.code).toMatch(/^[2-9A-Z]{16}$/);
    expect(told('certificates.issued')).toContainEqual({
      name: 'certificates.issued',
      payload: { certificateId: first.id },
    });
    await inTenant(p.tenant, (ctx) =>
      saveCourseCertificate(ctx, p.courseId, { revision: 1, ...SETTINGS, heading: 'Inny' }),
    );
    expect(await issue(p, await student(p))).toMatchObject({
      number: 'PSP-2027-000002',
      heading: 'Inny',
      expiresOn: null,
    });
    const kept = await inTenant(p.tenant, (ctx) => getCertificate(ctx, first.id));
    expect(kept).toMatchObject({ heading: SETTINGS.heading, expiresOn: '2028-01-10' });
    // In Warsaw the new year has begun.
    const late = await issue(p, await student(p), 'Jan Kot', new Date('2027-12-31T23:30:00Z'));
    expect(late.number).toBe('PSP-2028-000001');
  });

  it('gives everybody their own number when several are issued at once', async () => {
    const p = await place();
    const people = await Promise.all(Array.from({ length: 5 }, () => student(p)));
    const issued = await Promise.all(people.map((userId) => issue(p, userId)));
    expect(issued.map(({ number }) => number).sort()).toEqual(
      [1, 2, 3, 4, 5].map((n) => `PSP-2027-00000${n}`),
    );
  });

  it('leaves no second valid certificate, even when asked twice at once', async () => {
    const p = await place({ validMonths: 1 });
    const userId = await student(p);
    const both = await Promise.allSettled([issue(p, userId), issue(p, userId)]);
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await refusal(issue(p, userId))).toMatchObject({ code: 'already-issued' });
    // Once it expired, another may follow.
    const again = await issue(p, userId, 'Marta Wiśniewska', new Date('2027-02-11T12:00:00Z'));
    expect(again.number).toBe('PSP-2027-000002');
  });

  it('needs a course that issues them', async () => {
    const p = await place({ enabled: false });
    const userId = await student(p);
    expect(await refusal(issue(p, userId))).toMatchObject({ code: 'not-enabled' });
    expect(
      await refusal(inTenant(p.tenant, (ctx) => issueMissing(ctx, bus, p.courseId))),
    ).toMatchObject({ code: 'not-enabled' });
  });

  it('asks for those who completed the course before, once each', async () => {
    const p = await place();
    const [done, other] = [await student(p), await student(p)];
    await student(p, { completed: false });
    await issue(p, other);
    const before = told('certificates.due').length;
    expect(await inTenant(p.tenant, (ctx) => issueMissing(ctx, bus, p.courseId))).toBe(1);
    expect(told('certificates.due').slice(before)).toEqual([
      { name: 'certificates.due', payload: { courseId: p.courseId, userId: done } },
    ]);
    // A certificate that waits for a name is not missing.
    const person = { courseId: p.courseId, userId: done };
    await inTenant(p.tenant, (ctx) => awaitName(ctx, person));
    await inTenant(p.tenant, (ctx) => awaitName(ctx, person));
    await inTenant(p.tenant, async (ctx) => {
      expect(await courseCertificates(ctx, p.courseId)).toEqual({
        issued: 1,
        waiting: 1,
        missing: [],
      });
      expect(await waitsForName(ctx, person)).toBe(true);
    });
    await issue(p, done, 'Ola Nowak');
    await inTenant(p.tenant, async (ctx) => {
      expect(await waitsForName(ctx, person)).toBe(false);
      expect(await hadCertificate(ctx, person)).toBe(true);
    });
  });
});

describe('somebody the certificate is not for', () => {
  it('gets none outside the course, e.g. once their account was deleted', async () => {
    const p = await place();
    const userId = randomUUID();
    const person = { courseId: p.courseId, userId };
    expect(await refusal(issue(p, userId))).toMatchObject({ code: 'not-found' });
    await inTenant(p.tenant, (ctx) => awaitName(ctx, person));
    expect(await inTenant(p.tenant, (ctx) => waitsForName(ctx, person))).toBe(false);
  });

  it('is not asked for a name once they had one, so a revoked one does not come back', async () => {
    const p = await place();
    const userId = await student(p);
    const person = { courseId: p.courseId, userId };
    const { id } = await issue(p, userId);
    await inTenant(p.tenant, (ctx) =>
      revokeCertificate(ctx, bus, { certificateId: id, reason: 'refund', note: '', now: NOW }),
    );
    await inTenant(p.tenant, (ctx) => awaitName(ctx, person));
    expect(await inTenant(p.tenant, (ctx) => waitsForName(ctx, person))).toBe(false);
  });
});

describe('an issued certificate', () => {
  it('is found by a part of the name or the number, the newest first', async () => {
    const p = await place();
    await issue(p, await student(p), 'Łucja Żak');
    await issue(p, await student(p), 'Jan 100% Kot');
    const find = async (query: string) =>
      (
        await inTenant(p.tenant, (ctx) =>
          listCertificates(ctx, { courseId: p.courseId, query, page: 1, pageSize: 10 }),
        )
      ).certificates.map(({ name }) => name);
    expect(await find('')).toEqual(['Jan 100% Kot', 'Łucja Żak']);
    expect(await find('lucja')).toEqual(['Łucja Żak']);
    expect(await find('PSP-2027-000002')).toEqual(['Jan 100% Kot']);
    expect(await find('%')).toEqual(['Jan 100% Kot']);
    expect(await find('nikt')).toEqual([]);
  });

  it('keeps its number when the name is corrected', async () => {
    const p = await place();
    const { id, number, code } = await issue(p, await student(p), 'Marta Wisniewska');
    await inTenant(p.tenant, (ctx) =>
      renameCertificate(ctx, { certificateId: id, name: ' Marta Wiśniewska-Żak ' }),
    );
    expect(await inTenant(p.tenant, (ctx) => certificateByCode(ctx, code))).toMatchObject({
      number,
      name: 'Marta Wiśniewska-Żak',
    });
  });

  it('is revoked for good, and another may be issued', async () => {
    const p = await place();
    const userId = await student(p);
    const { id } = await issue(p, userId);
    const revoke = (reason: 'refund' | 'other', note = '') =>
      inTenant(p.tenant, (ctx) =>
        revokeCertificate(ctx, bus, { certificateId: id, reason, note, now: NOW }),
      );
    expect(await refusal(revoke('other', 'x'))).toBeInstanceOf(ZodError);
    await revoke('refund');
    expect(told('certificates.revoked').at(-1)?.payload).toEqual({ certificateId: id });
    expect(await refusal(revoke('refund'))).toMatchObject({ code: 'revoked' });
    expect(
      await refusal(
        inTenant(p.tenant, (ctx) => renameCertificate(ctx, { certificateId: id, name: 'Jan Kot' })),
      ),
    ).toMatchObject({ code: 'revoked' });
    expect((await issue(p, userId)).number).toBe('PSP-2027-000002');
  });

  it('is checked by its link or its number, also typed loosely', async () => {
    const p = await place();
    const { code, id } = await issue(p, await student(p));
    await inTenant(p.tenant, async (ctx) => {
      expect(await certificateByCode(ctx, code)).toMatchObject({ id });
      expect(await certificateByNumber(ctx, 'psp-2027-000001 ')).toMatchObject({ id });
      expect(await certificateByCode(ctx, 'AAAAAAAAAAAAAAAA')).toBeNull();
      expect(await certificateByCode(ctx, "' or 1=1")).toBeNull();
      expect(await certificateByNumber(ctx, 'PSP-2027-000099')).toBeNull();
    });
  });

  it('leaves with the account of its student, and its number does not come back', async () => {
    const p = await place();
    const [gone, stays] = [await student(p), await student(p)];
    const { code } = await issue(p, gone);
    await issue(p, stays, 'Jan Kot');
    const options = { timeZone: TIME_ZONE, now: NOW };
    await inTenant(p.tenant, async (ctx) => {
      expect(await exportCertificates(ctx, { ...options, userId: gone })).toMatchObject([
        { number: 'PSP-2027-000001', status: 'valid' },
      ]);
      await deleteStudentCertificates(ctx, gone);
      expect(await certificateByCode(ctx, code)).toBeNull();
      expect(await studentCertificates(ctx, gone)).toEqual([]);
      expect(await exportCertificates(ctx, options)).toHaveLength(1);
    });
    expect((await issue(p, await student(p))).number).toBe('PSP-2027-000003');
  });
});

describe('tenant isolation', () => {
  it('keeps every table to its platform', async () => {
    const owner = randomUUID();
    const values = () => ({ courseId: randomUUID(), userId: randomUUID() });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CertificateWait,
      owner,
      makeData: () => ({ ...values() }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CertificateCounter,
      owner,
      makeData: () => ({
        prefix: 'PSP',
        year: '2027',
        last: 1,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: CertificateTemplateSettings,
      owner,
      makeData: () => ({
        ...SETTINGS,
        courseId: randomUUID(),
        revision: 1,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Certificate,
      owner,
      makeData: () => ({
        ...values(),
        number: 'PSP-2027-000001',
        code: 'A'.repeat(16),
        name: 'Jan Kot',
        searchKey: 'jan kot',
        courseTitle: 'Kurs',
        language: 'pl',
        template: 'classic',
        color: '#4F46E5',
        heading: 'Kurs',
        issuer: 'Akademia',
        signer: 'Anna',
        issuedAt: NOW,
        issuedOn: '2027-01-10',
        expiresOn: null,
        revokedAt: null,
        revokeReason: null,
        revokeNote: '',
      }),
    });
  });
});

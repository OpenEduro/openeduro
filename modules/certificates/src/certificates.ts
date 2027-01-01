import { randomBytes, randomUUID } from 'node:crypto';
import { LockMode, type InferEntity } from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import { searchKey, type CourseLanguage } from '@openeduro/courses/rules';
import { calendarDateIn, courseCompletions, isEnrolled } from '@openeduro/enrolments';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Certificate, CertificateWait } from './entity';
import { CertificateError, isId } from './errors';
import { certificateDue, certificateIssued, certificateRevoked } from './events';
import {
  CERTIFICATE_NUMBER,
  addMonths,
  certificateNumber,
  certificateStatus,
  normalizeNumber,
  type CertificateStatus,
  type CertificateTemplate,
  type RevokeReason,
} from './rules';
import {
  ISSUE_SCHEMA,
  PERSON_NAME_SCHEMA,
  REVOKE_SCHEMA,
  type IssueInput,
  type RevokeInput,
} from './schemas';
import { getCourseCertificate } from './settings';

type CertificateRow = InferEntity<typeof Certificate>;

/** Everything a certificate shows, and what became of it. */
export interface CertificateDetail {
  id: string;
  courseId: string;
  userId: string;
  number: string;
  code: string;
  name: string;
  courseTitle: string;
  language: CourseLanguage;
  template: CertificateTemplate;
  color: string;
  heading: string;
  issuer: string;
  signer: string;
  issuedOn: string;
  expiresOn: string | null;
  revokedAt: Date | null;
  revokeReason: RevokeReason | null;
  revokeNote: string;
}

const detailOf = (row: CertificateRow): CertificateDetail => ({
  id: row.id,
  courseId: row.courseId,
  userId: row.userId,
  number: row.number,
  code: row.code,
  name: row.name,
  courseTitle: row.courseTitle,
  language: row.language as CourseLanguage,
  template: row.template as CertificateTemplate,
  color: row.color,
  heading: row.heading,
  issuer: row.issuer,
  signer: row.signer,
  issuedOn: row.issuedOn,
  expiresOn: row.expiresOn ?? null,
  revokedAt: row.revokedAt ?? null,
  revokeReason: (row.revokeReason ?? null) as RevokeReason | null,
  revokeNote: row.revokeNote,
});

const keyOf = (name: string, number: string) => `${searchKey(name)} ${number.toLowerCase()}`;

/** 80 random bits: a link nobody guesses, which is what lets it show a name (D7). */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = (): string =>
  [...randomBytes(16)].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');

/** The next number of the prefix in this year; the counter's row stays locked until the transaction ends. */
async function takeNumber(
  { em, tenantId }: TenantContext,
  prefix: string,
  year: string,
): Promise<string> {
  const [row] = await em.execute<{ last: number }[]>(
    `insert into "certificate_counter" ("id", "tenant_id", "prefix", "year", "last")
     values (?, ?, ?, ?, 1)
     on conflict ("tenant_id", "prefix", "year")
     do update set "last" = "certificate_counter"."last" + 1
     returning "last"`,
    [randomUUID(), tenantId, prefix, year],
  );
  if (!row) throw new Error('No certificate number');
  return certificateNumber(prefix, year, row.last);
}

/** A student's certificates are issued, awaited and deleted one after another. */
async function lockStudent({ em, tenantId }: TenantContext, userId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `certificate:${tenantId}:${userId}`,
  ]);
}

/**
 * Issues the course's certificate to a student, under the name given, as the course and its settings are now. Whether
 * the student completed the course is the caller's question (D2). A student has one valid certificate of a course; one
 * that expired or was revoked may be followed by another. Somebody who is not in the course, e.g. whose account was
 * deleted a moment ago, gets none.
 */
export async function issueCertificate(
  context: TenantContext,
  events: EventBus,
  input: IssueInput,
): Promise<CertificateDetail> {
  const { courseId, userId, name, color, timeZone, now = new Date() } = ISSUE_SCHEMA.parse(input);
  await lockStudent(context, userId);
  const course = await getCourse(context, courseId);
  const certificate = await getCourseCertificate(context, courseId);
  if (!course || !(await isEnrolled(context, userId, courseId))) {
    throw new CertificateError('not-found');
  }
  if (!certificate?.settings.enabled) throw new CertificateError('not-enabled');
  const { em, tenantId } = context;
  const today = calendarDateIn(now, timeZone);
  const earlier = await em.find(Certificate, { courseId, userId }, { refresh: true });
  if (earlier.some((row) => certificateStatus(detailOf(row), today) === 'valid')) {
    throw new CertificateError('already-issued');
  }
  const { template, heading, issuer, signer, prefix, validMonths } = certificate.settings;
  const number = await takeNumber(context, prefix, today.slice(0, 4));
  const row = em.create(Certificate, {
    tenantId,
    courseId,
    userId,
    number,
    code: newCode(),
    name,
    searchKey: keyOf(name, number),
    courseTitle: course.title,
    language: course.language,
    template,
    color,
    heading,
    issuer,
    signer,
    issuedAt: now,
    issuedOn: today,
    expiresOn: validMonths === null ? null : addMonths(today, validMonths),
    revokedAt: null,
    revokeReason: null,
    revokeNote: '',
  });
  await em.nativeDelete(CertificateWait, { courseId, userId });
  await em.flush();
  await events.emit(context, certificateIssued, { certificateId: row.id });
  return detailOf(row);
}

/** Notes that the student gets their first certificate of the course once they have given their name (D3). */
export async function awaitName(
  context: TenantContext,
  { courseId, userId }: { courseId: string; userId: string },
): Promise<void> {
  await lockStudent(context, userId);
  const { em, tenantId } = context;
  if (await hadCertificate(context, { courseId, userId })) return;
  if (!(await isEnrolled(context, userId, courseId))) return;
  if ((await em.count(CertificateWait, { courseId, userId })) > 0) return;
  em.create(CertificateWait, { tenantId, courseId, userId });
  await em.flush();
}

/** Whether the course ever gave this student a certificate: nothing issues a second one by itself, e.g. once revoked. */
export async function hadCertificate(
  { em }: TenantContext,
  { courseId, userId }: { courseId: string; userId: string },
): Promise<boolean> {
  return (await em.count(Certificate, { courseId, userId })) > 0;
}

export interface CourseCertificates {
  issued: number;
  /** Students who completed the course and were never given its certificate. */
  missing: string[];
  /** How many certificates wait for the student's name. */
  waiting: number;
}

/** How a course's certificates stand, for its tab "Certyfikat". */
export async function courseCertificates(
  context: TenantContext,
  courseId: string,
): Promise<CourseCertificates> {
  const { em } = context;
  const completions = await courseCompletions(context, courseId);
  const issued = await em.find(Certificate, { courseId }, { fields: ['userId'] });
  const waits = await em.find(CertificateWait, { courseId }, { fields: ['userId'] });
  const settled = new Set([...issued, ...waits].map(({ userId }) => userId));
  return {
    issued: issued.length,
    waiting: waits.length,
    missing: completions.map(({ userId }) => userId).filter((userId) => !settled.has(userId)),
  };
}

/**
 * "Wydaj im certyfikaty" (D2): asks for the certificate of everybody who completed the course without getting one. The
 * app issues them one by one in the background. Answers how many were asked for.
 */
export async function issueMissing(
  context: TenantContext,
  events: EventBus,
  courseId: string,
): Promise<number> {
  if (!(await getCourseCertificate(context, courseId))?.settings.enabled) {
    throw new CertificateError('not-enabled');
  }
  const { missing } = await courseCertificates(context, courseId);
  for (const userId of missing) await events.emit(context, certificateDue, { courseId, userId });
  return missing.length;
}

async function certificateRow(
  { em }: TenantContext,
  id: string,
  { lock = false } = {},
): Promise<CertificateRow> {
  const row = isId(id)
    ? await em.findOne(
        Certificate,
        { id },
        lock ? { refresh: true, lockMode: LockMode.PESSIMISTIC_WRITE } : {},
      )
    : null;
  if (!row) throw new CertificateError('not-found');
  return row;
}

/** Corrects the name on a certificate; its number, date and link stay (D3). */
export async function renameCertificate(
  context: TenantContext,
  input: { certificateId: string; name: string },
): Promise<void> {
  const name = PERSON_NAME_SCHEMA.parse(input.name);
  const row = await certificateRow(context, input.certificateId, { lock: true });
  if (row.revokedAt) throw new CertificateError('revoked');
  row.name = name;
  row.searchKey = keyOf(name, row.number);
  await context.em.flush();
}

/** "Odwołaj": for good (D8). */
export async function revokeCertificate(
  context: TenantContext,
  events: EventBus,
  input: RevokeInput,
): Promise<void> {
  const { certificateId, reason, note, now = new Date() } = REVOKE_SCHEMA.parse(input);
  const row = await certificateRow(context, certificateId, { lock: true });
  if (row.revokedAt) throw new CertificateError('revoked');
  Object.assign(row, { revokedAt: now, revokeReason: reason, revokeNote: note });
  await context.em.flush();
  await events.emit(context, certificateRevoked, { certificateId });
}

export const CERTIFICATES_PAGE_SIZE_MAX = 100;

/** `query` as plain text for ILIKE: `%`, `_` and `\\` lose their meaning. */
const containsPattern = (query: string) => `%${searchKey(query).replace(/[\\%_]/g, '\\$&')}%`;

const LIST_SCHEMA = z.object({
  courseId: z.uuid(),
  query: z.string().max(200).default(''),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(CERTIFICATES_PAGE_SIZE_MAX),
});

/** A course's certificates, the newest first, by part of a name or a number (mockup CertificatesIssued). */
export async function listCertificates(
  { em }: TenantContext,
  options: z.input<typeof LIST_SCHEMA>,
): Promise<{ certificates: CertificateDetail[]; total: number }> {
  const { courseId, query, page, pageSize } = LIST_SCHEMA.parse(options);
  const [rows, total] = await em.findAndCount(
    Certificate,
    {
      courseId,
      ...(query.trim() ? { searchKey: { $ilike: containsPattern(query.trim()) } } : {}),
    },
    {
      orderBy: { issuedAt: 'desc', number: 'desc' },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  return { certificates: rows.map(detailOf), total };
}

export async function getCertificate(
  context: TenantContext,
  id: string,
): Promise<CertificateDetail | null> {
  const row = isId(id) ? await context.em.findOne(Certificate, { id }) : null;
  return row && detailOf(row);
}

/** The student's own certificates, the newest first. */
export async function studentCertificates(
  { em }: TenantContext,
  userId: string,
): Promise<CertificateDetail[]> {
  return (
    await em.find(Certificate, { userId }, { orderBy: { issuedAt: 'desc', number: 'desc' } })
  ).map(detailOf);
}

/** The certificate a student has of a course: a valid or expired one before a revoked one, then the newest. */
export const currentCertificate = <T extends Pick<CertificateDetail, 'courseId' | 'revokedAt'>>(
  certificates: readonly T[],
  courseId: string,
): T | null => {
  const own = certificates.filter((each) => each.courseId === courseId);
  return own.find((each) => each.revokedAt === null) ?? own[0] ?? null;
};

/** Whether the platform ever issued a certificate: its public pages then link to the verification. */
export async function hasCertificates({ em }: TenantContext): Promise<boolean> {
  return (await em.findOne(Certificate, {}, { fields: ['id'] })) !== null;
}

/** Whether a certificate of the course waits for this student's name. */
export async function waitsForName(
  { em }: TenantContext,
  { courseId, userId }: { courseId: string; userId: string },
): Promise<boolean> {
  return (await em.count(CertificateWait, { courseId, userId })) > 0;
}

/** The certificate its link or QR code names (D7). */
export async function certificateByCode(
  { em }: TenantContext,
  code: string,
): Promise<CertificateDetail | null> {
  if (!/^[0-9A-Z]{16}$/.test(code)) return null;
  const row = await em.findOne(Certificate, { code });
  return row && detailOf(row);
}

/** The certificate with this number, as somebody typed it. Callers show its name as initials only (D7). */
export async function certificateByNumber(
  { em }: TenantContext,
  typed: string,
): Promise<CertificateDetail | null> {
  const number = normalizeNumber(typed);
  if (!CERTIFICATE_NUMBER.test(number)) return null;
  const row = await em.findOne(Certificate, { number });
  return row && detailOf(row);
}

export type ExportedCertificate = CertificateDetail & { status: CertificateStatus };

/** Every certificate of the platform, or of one student, for the exports of data (ADR 0015, 0041). */
export async function exportCertificates(
  { em }: TenantContext,
  { userId, timeZone, now = new Date() }: { userId?: string; timeZone: string; now?: Date },
): Promise<ExportedCertificate[]> {
  const today = calendarDateIn(now, timeZone);
  const rows = await em.find(Certificate, userId === undefined ? {} : { userId }, {
    orderBy: { issuedAt: 'asc', number: 'asc' },
  });
  return rows.map((row) => {
    const detail = detailOf(row);
    return { ...detail, status: certificateStatus(detail, today) };
  });
}

/** Deletes a student's certificates with their account: their links then find nothing, and no number comes back (D9). */
export async function deleteStudentCertificates(
  context: TenantContext,
  userId: string,
): Promise<void> {
  await lockStudent(context, userId);
  const { em } = context;
  await em.nativeDelete(Certificate, { userId });
  await em.nativeDelete(CertificateWait, { userId });
}

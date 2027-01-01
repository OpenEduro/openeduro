import type { MikroORM } from '@mikro-orm/postgresql';
import type { Auth } from '@openeduro/auth';
import {
  CertificateError,
  PERSON_NAME_SCHEMA,
  awaitName,
  certificateDue,
  certificateIssued,
  certificateRevoked,
  getCertificate,
  getCourseCertificate,
  hadCertificate,
  issueCertificate,
  waitsForName,
  type CertificateDetail,
} from '@openeduro/certificates';
import { needsFullName, verifyPath } from '@openeduro/certificates/rules';
import { withTenant } from '@openeduro/db';
import { certificateEmail, certificateRevokedEmail } from '@openeduro/email';
import {
  courseCompletedAt,
  getEnrolment,
  lessonCompleted,
  isEnrolled,
} from '@openeduro/enrolments';
import { getProfile } from '@openeduro/organization';
import { DEFAULT_BRAND_COLOR } from '@openeduro/organization/rules';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';
import { platformTimeZone } from './invoices';
import { studentBrand } from './student-brand';

// Certificates composed over the modules (ADR 0057): who gets one is enrolments' answer, the name is the account's and
// the colour the platform's.

interface Person {
  courseId: string;
  userId: string;
}

/** Issues with the platform's colour and time zone of this moment. */
async function issueTo(
  context: TenantContext,
  events: EventBus,
  person: Person & { name: string },
): Promise<CertificateDetail> {
  const { brandColor } = await getProfile(context);
  return issueCertificate(context, events, {
    ...person,
    color: brandColor ?? DEFAULT_BRAND_COLOR,
    timeZone: await platformTimeZone(context),
  });
}

/**
 * Gives a student who completed the course its certificate, or notes that it waits for their name when the account has
 * none (D3). Nothing happens for somebody who ever had one, so a job may run again.
 */
async function issueOrAwait(
  context: TenantContext,
  { auth, events }: { auth: Pick<Auth, 'studentOf'>; events: EventBus },
  person: Person,
): Promise<void> {
  if (await hadCertificate(context, person)) return;
  const student = await auth.studentOf(context.tenantId, person.userId);
  // The account was deleted since, or it is the team's.
  if (!student) return;
  const name = PERSON_NAME_SCHEMA.safeParse(student.name);
  if (!name.success || needsFullName(name.data, student.email)) await awaitName(context, person);
  else await issueTo(context, events, { ...person, name: name.data });
}

/** Issues certificates as courses are completed, and tells students about theirs. A failed send is retried. */
export function certificateIssuingModule({
  auth,
  events,
}: {
  auth: () => Pick<Auth, 'sendToStudent' | 'studentOf'>;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'certificate-issuing',
    version: '1.0.0',
    dependsOn: ['organization', 'enrolments', 'certificates'],
    listens: [
      on(lessonCompleted, 'job', async ({ enrolmentId }, context) => {
        const enrolment = await getEnrolment(context, enrolmentId);
        if (!enrolment) return;
        const { courseId, userId } = enrolment;
        const certificate = await getCourseCertificate(context, courseId);
        if (!certificate?.settings.enabled || certificate.settings.issuing !== 'auto') return;
        if (!(await courseCompletedAt(context, userId, courseId))) return;
        await issueOrAwait(context, { auth: auth(), events: await events() }, { courseId, userId });
      }),
      on(certificateDue, 'job', async (person, context) => {
        const certificate = await getCourseCertificate(context, person.courseId);
        // Switched off since.
        if (!certificate?.settings.enabled) return;
        await issueOrAwait(context, { auth: auth(), events: await events() }, person);
      }),
      on(certificateIssued, 'job', async ({ certificateId }, context) => {
        const certificate = await getCertificate(context, certificateId);
        if (!certificate || certificate.revokedAt) return;
        const { id, userId, code, name, number, heading, courseTitle, expiresOn } = certificate;
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId,
          brand: await studentBrand(context),
          build: ({ origin, ...recipient }) =>
            certificateEmail({
              ...recipient,
              name,
              number,
              title: heading,
              course: courseTitle,
              expiresOn,
              url: `${origin}/learn/certificates/${id}`,
              verifyUrl: `${origin}${verifyPath(code)}`,
            }),
        });
      }),
      on(certificateRevoked, 'job', async ({ certificateId }, context) => {
        const certificate = await getCertificate(context, certificateId);
        if (!certificate?.revokeReason) return;
        const { userId, name, number, courseTitle, revokeReason, revokeNote } = certificate;
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId,
          brand: await studentBrand(context),
          build: (recipient) =>
            certificateRevokedEmail({
              ...recipient,
              name,
              number,
              course: courseTitle,
              reason: revokeReason,
              note: revokeNote,
            }),
        });
      }),
    ],
  });
}

export interface CertificateServices {
  auth: Auth;
  orm: MikroORM;
  events: EventBus;
}

/**
 * The student typed the name for a certificate that waited for it (D3). An account that had no name of its own gets it
 * too. Refused with `not-found` when none waits.
 */
export async function claimCertificate(
  { auth, orm, events }: CertificateServices,
  tenantId: string,
  { name, ...person }: Person & { name: string },
): Promise<CertificateDetail> {
  const certificate = await withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    if (!(await waitsForName(context, person))) throw new CertificateError('not-found');
    return issueTo(context, events, { ...person, name });
  });
  await auth.nameNewStudent(person.userId, certificate.name);
  return certificate;
}

/**
 * - `not-student`: nobody with this email is in the course;
 * - `needs-name`: the account has no whole name, so the creator types one;
 * - `not-completed`: the creator has to confirm that they issue it anyway (D2).
 */
export type IssueByHandResult =
  | { ok: true; certificate: CertificateDetail }
  | { ok: false; reason: 'not-student' | 'needs-name' | 'not-completed' };

/** "Wydaj ręcznie" (mockup CertificatesIssued): to one student of the course, by email. */
export async function issueCertificateByHand(
  { auth, orm, events }: CertificateServices,
  tenantId: string,
  input: {
    courseId: string;
    email: string;
    /** Empty for the account's own name. */
    name: string;
    /** Also to somebody who did not complete the course. */
    anyway: boolean;
  },
): Promise<IssueByHandResult> {
  const { courseId } = input;
  const email = input.email.trim().toLowerCase();
  const student = (await auth.studentsOf(tenantId, { query: email })).find(
    (each) => each.email.toLowerCase() === email,
  );
  return withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    if (!student || !(await isEnrolled(context, student.userId, courseId))) {
      return { ok: false, reason: 'not-student' };
    }
    const { userId } = student;
    const name = input.name.trim() || student.name;
    if (!input.name.trim() && needsFullName(name, student.email)) {
      return { ok: false, reason: 'needs-name' };
    }
    if (!input.anyway && !(await courseCompletedAt(context, userId, courseId))) {
      return { ok: false, reason: 'not-completed' };
    }
    return { ok: true, certificate: await issueTo(context, events, { courseId, userId, name }) };
  });
}

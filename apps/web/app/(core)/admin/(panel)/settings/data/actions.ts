'use server';

import { exportAssignments, exportSubmissions } from '@openeduro/assignments';
import { exportCertificates, exportCourseCertificates } from '@openeduro/certificates';
import type { Auth } from '@openeduro/auth';
import { exportBookings, getAvailability, meetingTypes } from '@openeduro/booking';
import { exportComments, type ExportedComment } from '@openeduro/comments';
import { exportConsents, getLegalLinks } from '@openeduro/consents';
import { exportCoupons } from '@openeduro/coupons';
import { exportCourses } from '@openeduro/courses';
import { exportOrders } from '@openeduro/payments';
import { exportProducts } from '@openeduro/products';
import { withTenant } from '@openeduro/db';
import { exportEnrolments, type ExportedEnrolment } from '@openeduro/enrolments';
import { exportFiles } from '@openeduro/files';
import { exportAlerts, exportFunnels, exportNotices } from '@openeduro/funnels';
import { exportInvoicing } from '@openeduro/invoicing';
import { exportPages, getPageTheme } from '@openeduro/pages';
import {
  cancelDeletion,
  deletionCancelled,
  deletionDue,
  deletionScheduled,
  exportOrganizationData,
  scheduleDeletion,
} from '@openeduro/organization';
import { exportAttempts, exportQuizzes } from '@openeduro/quizzes';
import type { TenantContext } from '@openeduro/platform';
import { exportStudentProfiles } from '@openeduro/students';
import { exportVideos } from '@openeduro/video';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../lib/auth';
import { getBus } from '../../../../../../lib/bus';
import { getOrm } from '../../../../../../lib/db';
import {
  DATA_SETTINGS_PATH,
  platformProfile,
  platformTimeZone,
  requirePlatform,
} from '../../../../../../lib/platform';
import { deletionErrors, type DeletionErrors } from '../../../../../../lib/privacy-forms';

export type DeletionResult =
  { ok: true } | { ok: false; fields: DeletionErrors } | { ok: false; failure: 'forbidden' };

/** Only the owner may delete the platform or take the deletion back (ADR 0015). */
async function ownerTenant(): Promise<{
  tenantId: string;
  requestHeaders: Headers;
  deletionDueAt: Date | null;
} | null> {
  const { tenantId, profile } = await requirePlatform({ whileDeleting: true });
  const requestHeaders = await headers();
  if (!(await getAuth().canDeleteOrganization(requestHeaders))) return null;
  return { tenantId, requestHeaders, deletionDueAt: profile.deletionDueAt };
}

/**
 * "Zleć usunięcie konta": the platform closes now and its data is deleted after the grace period by a delayed job
 * in the worker (ADR 0015); the owners are emailed right away (ADR 0017). The jobs are queued in the same
 * transaction as the date, so neither exists alone.
 */
export async function requestDeletion(values: {
  confirmName: string;
  acknowledged: boolean;
}): Promise<DeletionResult> {
  const owner = await ownerTenant();
  if (!owner) return { ok: false, failure: 'forbidden' };
  // Already scheduled (a second tab, a repeated request): the first date stands.
  if (owner.deletionDueAt) return { ok: true };
  const organization = await getAuth().api.getFullOrganization({
    headers: owner.requestHeaders,
    query: { organizationId: owner.tenantId },
  });
  if (!organization) return { ok: false, failure: 'forbidden' };
  const fields = deletionErrors(
    { confirmName: String(values.confirmName), acknowledged: values.acknowledged === true },
    organization.name,
  );
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  const bus = await getBus();
  await withTenant(await getOrm(), owner.tenantId, async (em) => {
    const context = { em, tenantId: owner.tenantId };
    const due = await scheduleDeletion(context);
    await bus.emit(context, deletionScheduled, {});
    await bus.emit(context, deletionDue, {}, { startAfter: due });
  });
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

/** "Anuluj usunięcie": the platform opens again, the owners are told; the queued job then finds nothing to do. */
export async function cancelPlatformDeletion(): Promise<DeletionResult> {
  const owner = await ownerTenant();
  if (!owner) return { ok: false, failure: 'forbidden' };
  if (!owner.deletionDueAt) return { ok: true };
  const bus = await getBus();
  await withTenant(await getOrm(), owner.tenantId, async (em) => {
    const context = { em, tenantId: owner.tenantId };
    await cancelDeletion(context);
    await bus.emit(context, deletionCancelled, {});
  });
  revalidatePath(DATA_SETTINGS_PATH);
  return { ok: true };
}

/** `studentsOf` answers at most this many people at a time. */
const PEOPLE_PER_READ = 500;

/** The names and emails of the platform's people with these ids, which live with the accounts (ADR 0028). */
async function peopleOf(
  auth: Auth,
  tenantId: string,
  ids: readonly string[],
): Promise<Map<string, { name: string; email: string }>> {
  const userIds = [...new Set(ids)];
  const people = new Map<string, { name: string; email: string }>();
  for (let start = 0; start < userIds.length; start += PEOPLE_PER_READ) {
    const found = await auth.studentsOf(tenantId, {
      userIds: userIds.slice(start, start + PEOPLE_PER_READ),
    });
    for (const person of found) people.set(person.userId, person);
  }
  return people;
}

/** Every enrolment with its student's name and email (ADR 0028). */
async function withStudents(
  auth: Auth,
  tenantId: string,
  enrolments: ExportedEnrolment[],
): Promise<(ExportedEnrolment & { name: string | null; email: string | null })[]> {
  const people = await peopleOf(
    auth,
    tenantId,
    enrolments.map((enrolment) => enrolment.userId),
  );
  return enrolments.map((enrolment) => ({
    ...enrolment,
    name: people.get(enrolment.userId)?.name ?? null,
    email: people.get(enrolment.userId)?.email ?? null,
  }));
}

/** Every student of the platform with the creator's tags and note, also those without a course (ADR 0038). */
async function allStudents(
  auth: Auth,
  tenantId: string,
  profiles: { userId: string; tags: string[]; note: string }[],
) {
  const profileOf = new Map(profiles.map((profile) => [profile.userId, profile]));
  const students = [];
  for (let page = 1; ; page += 1) {
    const found = await auth.studentPage(tenantId, { page, pageSize: PEOPLE_PER_READ });
    for (const student of found.students) {
      const profile = profileOf.get(student.userId);
      students.push({ ...student, tags: profile?.tags ?? [], note: profile?.note ?? '' });
    }
    if (found.students.length < PEOPLE_PER_READ) return students;
  }
}

/** Every comment under the platform's lessons with its author's name (ADR 0029). */
async function withAuthors(
  auth: Auth,
  tenantId: string,
  comments: ExportedComment[],
): Promise<(ExportedComment & { authorName: string | null })[]> {
  const people = await peopleOf(
    auth,
    tenantId,
    comments.map((comment) => comment.userId),
  );
  return comments.map((comment) => ({
    ...comment,
    authorName: people.get(comment.userId)?.name ?? null,
  }));
}

/** The meetings and the packages of everybody, under names of their own. */
async function bookingsData(context: TenantContext) {
  const { bookings, packages } = await exportBookings(context);
  return { bookings, meetingPackages: packages };
}

/** Bumped when the file's shape changes, so an import can tell versions apart. */
const EXPORT_VERSION = 1;

export type ExportResult = { ok: true; filename: string; json: string } | { ok: false };

/**
 * "Pobierz dane (JSON)" (PLAN 1.7): the account, the platform, its organization data and its courses with their
 * programs (PLAN 2.1), its files and videos (PLAN 2.2), its enrolments with the students' names (PLAN 2.3a) and the
 * comments under its lessons with their authors' names (PLAN 2.3b) as one file, for owners and admins, also while a
 * deletion is scheduled. The ZIP with courses, students and files replaces it in Phase 7 (ADR 0015). A server action,
 * not a route handler: route handlers are bundled apart from the pages, and the shared ORM would not know their
 * copies of the entity classes.
 */
export async function exportData(): Promise<ExportResult> {
  const { session, tenantId } = await requirePlatform({ whileDeleting: true });
  const requestHeaders = await headers();
  const auth = getAuth();
  if (!(await auth.canManageOrganization(requestHeaders))) return { ok: false };
  const organization = await auth.api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  if (!organization) return { ok: false };
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const data = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      ...(await exportOrganizationData(context)),
      courses: await exportCourses(context),
      // Each page's draft and published versions (PLAN 4).
      pages: await exportPages(context),
      pageTheme: await getPageTheme(context),
      // Names, types and sizes, without links (PLAN 2.2); the files themselves come with the ZIP export (ADR 0015).
      files: await exportFiles(context),
      videos: await exportVideos(context),
      enrolments: await exportEnrolments(context),
      comments: await exportComments(context),
      // Quizzes with their right answers, and every student's attempts (ADR 0055).
      quizzes: await exportQuizzes(context),
      quizAttempts: await exportAttempts(context),
      // Assignments and the students' work for them (ADR 0056); their files are among `files`.
      assignments: await exportAssignments(context),
      // How each course issues certificates, and the ones it issued (ADR 0057).
      certificateSettings: await exportCourseCertificates(context),
      certificates: await exportCertificates(context, { timeZone }),
      submissions: await exportSubmissions(context),
      studentProfiles: await exportStudentProfiles(context),
      // What was sold and to whom (PLAN 3): the products, and the orders with their items and payments.
      products: await exportProducts(context),
      orders: await exportOrders(context),
      // Coupons with their uses, and the offers of courses and products (ADR 0034).
      coupons: await exportCoupons(context),
      // The invoicing service (never its keys), VAT settings, buyers' billing data and documents (ADR 0033).
      invoicing: await exportInvoicing(context),
      // The creator's documents and what each person agreed to, with the text they saw (ADR 0042).
      legalLinks: await getLegalLinks(context),
      consents: await exportConsents(context),
      // Funnels with their versions and who went through them (ADR 0046).
      funnels: await exportFunnels(context),
      funnelNotices: await exportNotices(context),
      funnelAlerts: await exportAlerts(context),
      // The open hours, the meeting types, and every meeting and package with its client (ADR 0058).
      bookingAvailability: await getAvailability(context),
      meetingTypes: await meetingTypes(context),
      ...(await bookingsData(context)),
    };
  });
  const enrolments = await withStudents(auth, tenantId, data.enrolments);
  const { studentProfiles, ...moduleData } = data;
  const students = await allStudents(auth, tenantId, studentProfiles);
  const comments = await withAuthors(auth, tenantId, data.comments);
  const exportedAt = new Date();
  const user = session.user as typeof session.user & { locale?: string | null };
  const body = {
    format: 'openeduro-export',
    version: EXPORT_VERSION,
    exportedAt: exportedAt.toISOString(),
    account: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      locale: user.locale ?? null,
      createdAt: user.createdAt,
    },
    platform: {
      id: organization.id,
      name: organization.name,
      address: organization.slug,
      createdAt: organization.createdAt,
      ...moduleData,
      students,
      // Each student's name and email with their enrolments (PLAN 2.3a).
      enrolments,
      // The comments under lessons with their authors' names (PLAN 2.3b).
      comments,
    },
  };
  // Platform addresses are [a-z0-9-] already (ADR 0014); filtering again keeps the file name safe whatever is stored.
  const slug = organization.slug.replace(/[^a-z0-9-]/g, '');
  return {
    ok: true,
    filename: `openeduro-${slug}-${exportedAt.toISOString().slice(0, 10)}.json`,
    json: JSON.stringify(body, null, 2),
  };
}

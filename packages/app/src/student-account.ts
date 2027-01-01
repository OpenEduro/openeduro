import {
  deleteStudentSubmissions,
  exportStudentSubmissions,
  type ExportedSubmission,
} from '@openeduro/assignments';
import {
  deleteStudentBookings,
  exportBookings,
  type ExportedBooking,
  type ExportedPackage,
} from '@openeduro/booking';
import {
  deleteStudentCertificates,
  exportCertificates,
  type ExportedCertificate,
} from '@openeduro/certificates';
import { deleteStudentComments, exportComments, type ExportedComment } from '@openeduro/comments';
import { deleteStudentConsents, exportConsents, type ConsentView } from '@openeduro/consents';
import {
  deletePersonalCoupons,
  exportPersonalCoupons,
  type ExportedPersonalCoupon,
} from '@openeduro/coupons';
import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { deleteAccountEmail } from '@openeduro/email';
import {
  deleteStudentLearning,
  exportEnrolments,
  type ExportedEnrolment,
} from '@openeduro/enrolments';
import {
  deleteStudentFunnels,
  exportAlerts,
  exportNotices,
  exportStudentFunnels,
  type ExportedRun,
  type Notice,
} from '@openeduro/funnels';
import { orderDocuments, type DocumentSummary } from '@openeduro/invoicing';
import { deleteStudentMailing, exportStudentMailing } from '@openeduro/mailing';
import { hasRunningPlan, listOrders, type OrderDetail } from '@openeduro/payments';
import { accessSuspendedAt } from '@openeduro/payments/rules';
import type { TenantContext } from '@openeduro/platform';
import {
  deleteStudentProducts,
  studentProductAccesses,
  type StudentProductAccess,
} from '@openeduro/products';
import {
  deleteStudentAttempts,
  exportStudentAttempts,
  type ExportedAttempt,
} from '@openeduro/quizzes';
import { deleteStudentRecords } from '@openeduro/students';
import { platformTimeZone } from './invoices';
import type { StudentPanelServices } from './student-access';

// The student's own screens (mockups StudentPurchases, StudentAccount; ADR 0041), composed over the modules.

export const PURCHASES_PAGE_SIZE = 10;
/** The most orders in the copy of a student's data. */
const EXPORTED_ORDERS_MAX = 10_000;

/** A purchase's document as the student sees it: only once the invoicing service issued it. */
export interface PurchaseDocument {
  kind: DocumentSummary['kind'];
  number: string | null;
  correction: boolean;
  /** Its page at the invoicing service, when that has one. */
  link: string | null;
}

export interface Purchase {
  order: OrderDetail;
  documents: PurchaseDocument[];
  /** With an unpaid installment: since when access is, or will be, suspended (ADR 0039). */
  suspendedAt: Date | null;
}

export interface Purchases {
  purchases: Purchase[];
  total: number;
  /** The page shown: a page past the end shows the last one. */
  page: number;
}

/** The student's own orders, the newest first, without abandoned checkouts. */
export async function studentPurchases(
  context: TenantContext,
  userId: string,
  { query = '', page = 1 }: { query?: string; page?: number } = {},
): Promise<Purchases> {
  const read = (shown: number) =>
    listOrders(context, {
      buyerUserId: userId,
      query,
      page: shown,
      pageSize: PURCHASES_PAGE_SIZE,
    });
  let shown = Math.max(1, page);
  let found = await read(shown);
  const last = Math.max(1, Math.ceil(found.total / PURCHASES_PAGE_SIZE));
  if (shown > last) {
    shown = last;
    found = await read(shown);
  }
  const documents = await orderDocuments(
    context,
    found.orders.map((order) => order.id),
  );
  return {
    total: found.total,
    page: shown,
    purchases: found.orders.map((order) => ({
      order,
      documents: (documents.get(order.id) ?? [])
        .filter((document) => document.status === 'issued')
        .map(({ kind, number, sequence, link }) => ({
          kind,
          number,
          correction: sequence > 0,
          link,
        })),
      suspendedAt: order.overdueSince ? accessSuspendedAt(order.overdueSince) : null,
    })),
  };
}

/** What the platform keeps about a student, for "Pobierz dane": never the creator's note and tags. */
export interface StudentData {
  orders: OrderDetail[];
  courses: (Omit<ExportedEnrolment, 'userId'> & { title: string | null })[];
  products: StudentProductAccess[];
  comments: Omit<ExportedComment, 'userId'>[];
  /** Every attempt at a quiz, with the answers given (ADR 0055). */
  quizAttempts: Omit<ExportedAttempt, 'userId'>[];
  /** All work for assignments, with the names of its files (ADR 0056). */
  assignments: (Omit<ExportedSubmission, 'userId'> & { file: string | null })[];
  certificates: Omit<ExportedCertificate, 'userId'>[];
  /** Meetings with the creator and packages of them (ADR 0058). */
  meetings: { bookings: ExportedBooking[]; packages: Omit<ExportedPackage, 'userId'>[] };
  consents: ConsentView[];
  /** The creator's funnels the student is or was in (ADR 0046). */
  funnels: Omit<ExportedRun, 'userId'>[];
  /** What the funnels told the student (ADR 0054). */
  notices: Omit<Notice, 'userId'>[];
  /** What the funnels told the platform's team about the student, until the next such email. */
  alerts: Omit<Awaited<ReturnType<typeof exportAlerts>>[number], 'userId'>[];
  /** The codes funnels gave the student (ADR 0053). */
  coupons: ExportedPersonalCoupon[];
  /** The creator's mailing service the student was sent to (ADR 0049). */
  mailing: { provider: string; state: string } | null;
}

function withoutUserId<Row extends { userId: string }>(row: Row): Omit<Row, 'userId'> {
  const copy: Partial<Row> = { ...row };
  delete copy.userId;
  return copy as Omit<Row, 'userId'>;
}

export async function studentData(context: TenantContext, userId: string): Promise<StudentData> {
  const courses: StudentData['courses'] = [];
  for (const enrolment of (await exportEnrolments(context, { userId })).map(withoutUserId)) {
    const course = await getCourse(context, enrolment.courseId);
    courses.push({ ...enrolment, title: course?.title ?? null });
  }
  const { orders } = await listOrders(context, {
    buyerUserId: userId,
    pageSize: EXPORTED_ORDERS_MAX,
  });
  const meetings = await exportBookings(context, { userId });
  return {
    orders,
    courses,
    products: await studentProductAccesses(context, userId),
    comments: (await exportComments(context, { userId })).map(withoutUserId),
    quizAttempts: (await exportStudentAttempts(context, userId)).map(withoutUserId),
    assignments: (await exportStudentSubmissions(context, userId)).map(withoutUserId),
    certificates: (
      await exportCertificates(context, { userId, timeZone: await platformTimeZone(context) })
    ).map(withoutUserId),
    meetings: { ...meetings, packages: meetings.packages.map(withoutUserId) },
    consents: (await exportConsents(context, { userId })).map(withoutUserId),
    funnels: (await exportStudentFunnels(context, userId)).map(withoutUserId),
    notices: (await exportNotices(context, { userId })).map(withoutUserId),
    alerts: (await exportAlerts(context, { userId })).map(withoutUserId),
    coupons: await exportPersonalCoupons(context, userId),
    mailing: await exportStudentMailing(context, userId),
  };
}

/**
 * - `not-student`: the team's accounts are not deleted here;
 * - `unpaid-plan`: installments are still to be paid;
 * - `too-many`: enough links were sent for now;
 * - `bad-link`: the link is not this person's, was used, or is too old.
 */
export type AccountDeletionRefusal = 'not-student' | 'unpaid-plan' | 'too-many' | 'bad-link';

type Services = Pick<StudentPanelServices, 'auth' | 'orm'>;

/** Why this person's account cannot be deleted now, or null. */
export async function accountDeletionRefusal(
  { auth, orm }: Services,
  tenantId: string,
  userId: string,
): Promise<'not-student' | 'unpaid-plan' | null> {
  if (!(await auth.studentOf(tenantId, userId))) return 'not-student';
  const running = await withTenant(orm, tenantId, (em) => hasRunningPlan({ em, tenantId }, userId));
  return running ? 'unpaid-plan' : null;
}

/** Emails the link that confirms the deletion; nothing is deleted yet. Null when it was sent. */
export async function requestAccountDeletion(
  services: Services,
  tenantId: string,
  userId: string,
): Promise<AccountDeletionRefusal | null> {
  const refusal = await accountDeletionRefusal(services, tenantId, userId);
  if (refusal) return refusal;
  const token = await services.auth.createDeletionToken(tenantId, userId);
  if (!token) return 'too-many';
  try {
    await services.auth.sendToStudent({
      organizationId: tenantId,
      userId,
      build: ({ origin, ...recipient }) =>
        deleteAccountEmail({ ...recipient, url: `${origin}/learn/account/delete?token=${token}` }),
    });
  } catch (error) {
    await services.auth.discardDeletionToken(token);
    throw error;
  }
  return null;
}

/**
 * Deletes the student's account on the platform, confirmed with the emailed link (ADR 0041). The account goes last,
 * inside the transaction, so a failure there keeps the modules' rows. Orders and their documents stay.
 */
export async function deleteStudentAccount(
  { auth, orm, events }: Services & Pick<StudentPanelServices, 'events'>,
  tenantId: string,
  userId: string,
  token: string,
): Promise<AccountDeletionRefusal | null> {
  const student = await auth.studentOf(tenantId, userId);
  if (!student) return 'not-student';
  if (!(await auth.isDeletionToken(tenantId, userId, token))) return 'bad-link';
  return withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    if (await hasRunningPlan(context, userId)) return 'unpaid-plan';
    const person = { userId, email: student.email };
    // In the order the jobs lock them: the funnels, the mailing, the consents.
    await deleteStudentFunnels(context, userId);
    await deleteStudentMailing(context, events, person);
    await deletePersonalCoupons(context, userId);
    await deleteStudentLearning(context, userId);
    await deleteStudentProducts(context, person);
    await deleteStudentComments(context, userId);
    await deleteStudentAttempts(context, userId);
    await deleteStudentSubmissions(context, events, userId);
    await deleteStudentCertificates(context, userId);
    await deleteStudentBookings(context, events, person);
    await deleteStudentRecords(context, person);
    await deleteStudentConsents(context, userId);
    await auth.removeStudent(tenantId, userId);
    return null;
  });
}

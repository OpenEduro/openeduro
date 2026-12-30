import type { PlatformStudent } from '@openeduro/auth';
import { marketingConsents, marketingUserIds } from '@openeduro/consents';
import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  activeStudentIds,
  lastSeen,
  lastingCourseCounts,
  monthOf,
  studentCourses,
} from '@openeduro/enrolments';
import {
  listOrders,
  overdueBuyerIds,
  spentByBuyers,
  type OrderDetail,
  type Revenue,
} from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import { getProduct, lastingProductCounts, studentProductAccesses } from '@openeduro/products';
import { addStudentTags, studentIdsByTag, studentProfiles } from '@openeduro/students';
import {
  StudentAccessError,
  isPaidFor,
  openAccess,
  type AccessTarget,
  type StudentPanelServices,
} from './student-access';

// The students screens (mockups Students, StudentDetail; ADR 0038): names and emails come from the accounts, the rest
// from the modules by user id. The modules say who matches, the accounts page them, the modules fill in the rows.

export const STUDENT_TABS = ['all', 'active', 'inactive', 'overdue', 'marketing'] as const;
export type StudentTab = (typeof STUDENT_TABS)[number];
/** Most students in one read: a page, or a part of the CSV. */
export const STUDENT_ROWS_MAX = 500;

type Services = Pick<StudentPanelServices, 'auth' | 'orm'>;

export interface StudentListRow {
  userId: string;
  name: string;
  email: string;
  joinedAt: Date;
  /** Courses and products whose access lasts. */
  items: number;
  /** Paid less refunds, per currency. */
  spent: Revenue[];
  tags: string[];
  /** Since when they agree to news and offers (ADR 0042); null without a consent. */
  marketingSince: Date | null;
  lastSeen: Date | null;
  /** Signed in or learned this (UTC) month. */
  active: boolean;
}

export interface StudentList {
  rows: StudentListRow[];
  /** The page shown: the last one when the asked one is past the end. */
  page: number;
  /** How many students the tab and the search find. */
  total: number;
  counts: { all: number; active: number };
}

async function rowsOf(
  context: TenantContext,
  students: readonly PlatformStudent[],
  active: ReadonlySet<string>,
  now: Date,
): Promise<StudentListRow[]> {
  const ids = students.map((student) => student.userId);
  const courses = await lastingCourseCounts(context, ids, now);
  const products = await lastingProductCounts(context, ids, now);
  const spent = await spentByBuyers(context, ids);
  const profiles = await studentProfiles(context, ids);
  const marketing = await marketingConsents(context, ids);
  const seen = await lastSeen(context, ids);
  return students.map((student) => ({
    ...student,
    items: (courses.get(student.userId) ?? 0) + (products.get(student.userId) ?? 0),
    spent: spent.get(student.userId) ?? [],
    tags: profiles.get(student.userId)?.tags ?? [],
    marketingSince: marketing.get(student.userId)?.givenAt ?? null,
    lastSeen: seen.get(student.userId) ?? null,
    active: active.has(student.userId),
  }));
}

export async function studentList(
  { auth, orm }: Services,
  tenantId: string,
  {
    tab = 'all',
    query = '',
    page,
    pageSize,
  }: { tab?: StudentTab; query?: string; page: number; pageSize: number },
  now: Date = new Date(),
): Promise<StudentList> {
  const size = Math.min(Math.max(pageSize, 1), STUDENT_ROWS_MAX);
  const { activeIds, tagged, overdueIds, marketingIds } = await withTenant(
    orm,
    tenantId,
    async (em) => ({
      activeIds: await activeStudentIds({ em, tenantId }, monthOf(now)),
      tagged: query.trim() ? await studentIdsByTag({ em, tenantId }, query) : [],
      // With an unpaid installment (ADR 0039).
      overdueIds: tab === 'overdue' ? await overdueBuyerIds({ em, tenantId }) : [],
      marketingIds: tab === 'marketing' ? await marketingUserIds({ em, tenantId }) : [],
    }),
  );
  const filter = {
    query,
    orUserIds: tagged,
    ...(tab === 'active' ? { onlyUserIds: activeIds } : {}),
    ...(tab === 'inactive' ? { exceptUserIds: activeIds } : {}),
    ...(tab === 'overdue' ? { onlyUserIds: overdueIds } : {}),
    ...(tab === 'marketing' ? { onlyUserIds: marketingIds } : {}),
    pageSize: size,
  };
  let shown = Math.max(page, 1);
  let found = await auth.studentPage(tenantId, { ...filter, page: shown });
  const last = Math.max(1, Math.ceil(found.total / size));
  if (shown > last) {
    shown = last;
    found = await auth.studentPage(tenantId, { ...filter, page: shown });
  }
  // Counted among the students: the team may use the student area too.
  const count = async (only?: string[]) =>
    (
      await auth.studentPage(tenantId, {
        page: 1,
        pageSize: 1,
        ...(only ? { onlyUserIds: only } : {}),
      })
    ).total;
  return {
    rows: await withTenant(orm, tenantId, (em) =>
      rowsOf({ em, tenantId }, found.students, new Set(activeIds), now),
    ),
    page: shown,
    total: found.total,
    counts: { all: await count(), active: await count(activeIds) },
  };
}

/** The students the panel search finds by name, email or tag. */
export async function findStudents(
  { auth, orm }: Services,
  tenantId: string,
  query: string,
  limit: number,
): Promise<PlatformStudent[]> {
  if (!query.trim()) return [];
  const orUserIds = await withTenant(orm, tenantId, (em) =>
    studentIdsByTag({ em, tenantId }, query),
  );
  return (await auth.studentPage(tenantId, { query, orUserIds, page: 1, pageSize: limit }))
    .students;
}

export interface AddStudentToPlatformInput {
  email: string;
  name: string;
  tags: string[];
  /** The course or product they get; null for a contact without access. */
  target: AccessTarget | null;
  /** Email the access; nothing is sent without one. */
  notify: boolean;
}

/**
 * "Dodaj kursanta" (mockup Students). The account is made outside the tenant's transaction, so the item is checked
 * first; an access refused later (a full course) leaves a contact, as ADR 0028 accepts.
 */
export async function addStudent(
  { auth, orm, events }: StudentPanelServices,
  tenantId: string,
  { email, name, tags, target, notify }: AddStudentToPlatformInput,
): Promise<{ userId: string }> {
  if (target) {
    const exists = await withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      return target.kind === 'course'
        ? getCourse(context, target.refId)
        : getProduct(context, target.refId);
    });
    if (!exists) throw new StudentAccessError('item-gone');
  }
  const { userId, joined } = await auth.ensureStudent(tenantId, email, { name });
  if (!joined) throw new StudentAccessError('already-student');
  await withTenant(orm, tenantId, (em) => addStudentTags({ em, tenantId }, userId, tags));
  if (target) {
    await withTenant(orm, tenantId, (em) =>
      openAccess({ em, tenantId }, events, { userId, target, notify }),
    );
  }
  return { userId };
}

/** An access on the student page, also one that ended. */
export interface StudentAccessRow extends AccessTarget {
  title: string;
  /** Percent of the course's lessons completed; null for a product. */
  progress: number | null;
  grantedAt: Date | null;
  accessUntil: Date | null;
  lasts: boolean;
  /** Whether "Odbierz" is offered: it lasts, and no order pays for it. */
  revocable: boolean;
}

export interface StudentView extends PlatformStudent {
  spent: Revenue[];
  lastSeen: Date | null;
  active: boolean;
  tags: string[];
  /** Since when they agree to news and offers (ADR 0042); null without a consent. */
  marketingSince: Date | null;
  note: string;
  accesses: StudentAccessRow[];
  /** The newest first, without abandoned checkouts; at most ORDERS_SHOWN. */
  orders: OrderDetail[];
  orderTotal: number;
}

const ORDERS_SHOWN = 100;

async function accessesOf(
  context: TenantContext,
  userId: string,
  now: Date,
): Promise<StudentAccessRow[]> {
  const rows: StudentAccessRow[] = [];
  for (const own of await studentCourses(context, userId, { now })) {
    const target = { kind: 'course' as const, refId: own.courseId };
    rows.push({
      ...target,
      title: (await getCourse(context, own.courseId))?.title ?? '',
      progress: own.percent,
      grantedAt: null,
      accessUntil: own.accessUntil,
      lasts: own.hasAccess,
      revocable:
        own.hasAccess &&
        own.source !== 'purchase' &&
        !(await isPaidFor(context, userId, target, now)),
    });
  }
  for (const own of await studentProductAccesses(context, userId)) {
    const target = { kind: 'product' as const, refId: own.productId };
    const lasts = own.accessUntil === null || own.accessUntil > now;
    rows.push({
      ...target,
      title: own.title,
      progress: null,
      grantedAt: own.grantedAt,
      accessUntil: own.accessUntil,
      lasts,
      revocable: lasts && own.source !== 'purchase' && !(await isPaidFor(context, userId, target)),
    });
  }
  return rows;
}

/** The student page (mockup StudentDetail); null for anyone who is not a student of the platform. */
export async function studentView(
  { auth, orm }: Services,
  tenantId: string,
  userId: string,
  now: Date = new Date(),
): Promise<StudentView | null> {
  const student = await auth.studentOf(tenantId, userId);
  if (!student) return null;
  return withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    const active = await activeStudentIds(context, monthOf(now));
    const profile = (await studentProfiles(context, [userId])).get(userId);
    const orders = await listOrders(context, { buyerUserId: userId, pageSize: ORDERS_SHOWN });
    return {
      ...student,
      spent: (await spentByBuyers(context, [userId])).get(userId) ?? [],
      lastSeen: (await lastSeen(context, [userId])).get(userId) ?? null,
      active: active.includes(userId),
      tags: profile?.tags ?? [],
      marketingSince: (await marketingConsents(context, [userId])).get(userId)?.givenAt ?? null,
      note: profile?.note ?? '',
      accesses: await accessesOf(context, userId, now),
      orders: orders.orders,
      orderTotal: orders.total,
    };
  });
}

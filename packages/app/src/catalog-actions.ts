import type { MikroORM } from '@mikro-orm/postgresql';
import type { Auth } from '@openeduro/auth';
import { itemReferences } from '@openeduro/coupons';
import {
  CourseError,
  archiveCourse,
  createCourse,
  deleteCourse,
  freeCourseSlug,
  getCourse,
  publishCourse,
  restoreCourse,
  unpublishCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { EnrolmentError, courseStudents, enrolStudent, lockCourse } from '@openeduro/enrolments';
import { hasOrdersFor, itemPayments, type ItemPayment } from '@openeduro/payments';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import {
  ProductError,
  archiveProduct,
  bundlesContaining,
  deleteProduct,
  duplicateProduct,
  freeProductSlug,
  getProduct,
  grantProductAccess,
  lockBundles,
  productBuyers,
  restoreProduct,
  setProductStatus,
  type AccessSource,
} from '@openeduro/products';

// The products panel's row and bulk actions (ADR 0035): each one composed over the modules' public functions, so the
// panel's server actions only check who asks and call these.

/** A row of the panel: a course or a product, by id. */
export interface CatalogItemRef {
  kind: 'course' | 'product';
  id: string;
}

/** Why an item cannot be deleted; it can be archived instead. */
export type DeleteRefusal =
  /** Someone bought, was given or is enrolled in it, or an order names it. */
  | { reason: 'has-buyers' }
  /** Bundles (by title), coupons that have not ended (by code) or offers still hold it. */
  | { reason: 'in-use'; bundles: string[]; coupons: string[]; offers: number }
  /** Another course requires it. */
  | { reason: 'is-prerequisite' };

/** Whether anyone has, had or ordered the item. */
async function hasBuyers(context: TenantContext, ref: CatalogItemRef): Promise<boolean> {
  if (await hasOrdersFor(context, { kind: ref.kind, refId: ref.id })) return true;
  if (ref.kind === 'product') return (await productBuyers(context, ref.id)).length > 0;
  const students = await courseStudents(context, ref.id, { page: 1, pageSize: 1 });
  return students.total > 0;
}

/** The titles of the bundles that hold the item. */
async function bundleTitles(context: TenantContext, ref: CatalogItemRef): Promise<string[]> {
  const ids = await bundlesContaining(context, { kind: ref.kind, refId: ref.id });
  const titles: string[] = [];
  // One read after another: they share the transaction's connection.
  for (const id of ids) {
    const bundle = await getProduct(context, id);
    if (bundle) titles.push(bundle.title);
  }
  return titles;
}

/**
 * Deletes a course or product that nothing names (ADR 0035), with its program or content and the media no other item
 * uses; or says why not. Unknown items are `not-found` from their module.
 */
export async function deleteCatalogItem(
  context: TenantContext,
  events: EventBus,
  ref: CatalogItemRef,
  now: Date = new Date(),
): Promise<DeleteRefusal | null> {
  // From the checks to the delete, no bundle takes the item and no one enrols in the course: those writers wait for
  // these locks and then find the item gone. Prerequisites wait in `deleteCourse`.
  await lockBundles(context);
  if (ref.kind === 'course') await lockCourse(context, ref.id);
  if (await hasBuyers(context, ref)) return { reason: 'has-buyers' };
  const bundles = await bundleTitles(context, ref);
  const { coupons, offers } = await itemReferences(context, { kind: ref.kind, refId: ref.id }, now);
  if (bundles.length > 0 || coupons.length > 0 || offers > 0) {
    return { reason: 'in-use', bundles, coupons, offers };
  }
  try {
    if (ref.kind === 'course') await deleteCourse(context, events, ref.id);
    else await deleteProduct(context, events, ref.id, now);
  } catch (error) {
    if (error instanceof CourseError && error.code === 'is-prerequisite') {
      return { reason: 'is-prerequisite' };
    }
    if (error instanceof ProductError && error.code === 'has-buyers') {
      return { reason: 'has-buyers' };
    }
    // A bundle took it in between the check above and the delete.
    if (error instanceof ProductError && error.code === 'in-bundle') {
      return {
        reason: 'in-use',
        bundles: await bundleTitles(context, ref),
        coupons: [],
        offers: 0,
      };
    }
    throw error;
  }
  return null;
}

/**
 * A draft copy of the item named `title` (the screen writes "(kopia)" in the creator's language), at the free address
 * its name suggests. A course copies its program and settings, a product its content; media are shared (ADR 0025,
 * 0035). The usage gate is asked by the module.
 */
export async function duplicateCatalogItem(
  context: TenantContext,
  usage: UsageGate,
  ref: CatalogItemRef,
  { title }: { title: string },
): Promise<string> {
  if (ref.kind === 'product') {
    return duplicateProduct(context, usage, ref.id, {
      title,
      slug: await freeProductSlug(context, title),
    });
  }
  const source = await getCourse(context, ref.id);
  if (!source) throw new CourseError('not-found');
  return createCourse(context, usage, {
    title,
    slug: await freeCourseSlug(context, title),
    language: source.language,
    start: 'copy',
    sourceId: source.id,
  });
}

/** What a row's status menu or the bulk bar does (ADR 0035). */
export const CATALOG_STATUS_ACTIONS = ['publish', 'draft', 'retire', 'archive', 'restore'] as const;
export type CatalogStatusAction = (typeof CATALOG_STATUS_ACTIONS)[number];

/**
 * Changes the item's status: publish (a course published, a product active), back to draft, retire (products only),
 * archive or restore. The modules refuse what cannot be done (an empty course or product); retiring a course is a
 * `RangeError`, as the menu never offers it.
 */
export async function changeCatalogStatus(
  context: TenantContext,
  ref: CatalogItemRef,
  action: CatalogStatusAction,
  now: Date = new Date(),
): Promise<void> {
  if (!CATALOG_STATUS_ACTIONS.includes(action)) throw new RangeError('Invalid status action');
  if (ref.kind === 'course') {
    if (action === 'publish') return publishCourse(context, ref.id);
    if (action === 'draft') return unpublishCourse(context, ref.id);
    if (action === 'archive') return archiveCourse(context, ref.id, now);
    if (action === 'restore') return restoreCourse(context, ref.id);
    throw new RangeError('A course is not retired');
  }
  if (action === 'archive') return archiveProduct(context, ref.id, now);
  if (action === 'restore') return restoreProduct(context, ref.id);
  const status = action === 'publish' ? 'active' : action === 'draft' ? 'draft' : 'retired';
  return setProductStatus(context, ref.id, status);
}

export interface BuyerServices {
  auth: Auth;
  orm: MikroORM;
  events: EventBus;
}

/**
 * "Przyznaj dostęp" (mockup ProductBuyers): the email's person becomes a student of the platform and gets the
 * product by hand, emailed unless `notify` is false; no order, no invoice. A bundle's courses open too, as with a
 * purchase; a course the person already has stays as it is.
 */
export async function grantProductByHand(
  { auth, orm, events }: BuyerServices,
  tenantId: string,
  input: { productId: string; email: string; notify: boolean },
  now: Date = new Date(),
): Promise<{ userId: string }> {
  // A product that is gone makes no account: the account is made outside the tenant's transaction, so nothing
  // would undo it.
  const found = await withTenant(orm, tenantId, (em) =>
    getProduct({ em, tenantId }, input.productId),
  );
  if (!found) throw new ProductError('not-found');
  // Whether the account existed is not passed on (ADR 0028).
  const { userId } = await auth.ensureStudent(tenantId, input.email);
  await withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    const product = await getProduct(context, input.productId);
    if (!product) throw new ProductError('not-found');
    await grantProductAccess(
      context,
      events,
      { productId: product.id, userId, notify: input.notify },
      now,
    );
    for (const item of product.items) {
      if (item.kind !== 'course') continue;
      await enrolStudent(context, events, {
        courseId: item.refId,
        userId,
        accessUntil: null,
        welcome: false,
        now,
      }).catch((error: unknown) => {
        if (!(error instanceof EnrolmentError && error.code === 'already-enrolled')) throw error;
      });
    }
  });
  return { userId };
}

/** A row of the buyers screen: who, how they got it, until when, and what they paid. */
export interface ProductBuyerRow {
  accessId: string;
  userId: string;
  name: string;
  email: string;
  source: AccessSource;
  grantedAt: Date;
  accessUntil: Date | null;
  /** The latest paying order's payment for the product; null for access given by hand or for free. */
  payment: ItemPayment | null;
}

/** Everyone who has or had the product, newest first, with their names, emails and payments (hundreds at most). */
export async function productBuyerRows(
  { auth, orm }: Pick<BuyerServices, 'auth' | 'orm'>,
  tenantId: string,
  productId: string,
): Promise<ProductBuyerRow[]> {
  const { buyers, payments } = await withTenant(orm, tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      buyers: await productBuyers(context, productId),
      payments: await itemPayments(context, { kind: 'product', refId: productId }),
    };
  });
  if (buyers.length === 0) return [];
  const people = new Map(
    (await auth.studentsOf(tenantId, { userIds: buyers.map((buyer) => buyer.userId) })).map(
      (person) => [person.userId, person],
    ),
  );
  return buyers.map((buyer) => ({
    ...buyer,
    name: people.get(buyer.userId)?.name ?? '',
    email: people.get(buyer.userId)?.email ?? '',
    // Payments come newest first: the first one of the buyer is the latest.
    payment: payments.find((payment) => payment.userId === buyer.userId) ?? null,
  }));
}

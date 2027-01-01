import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { Product, ProductAccess, ProductBundleItem, ProductFile, ProductFreeClaim } from './entity';
import { ProductError, assertId, isId } from './errors';
import { productAccessGranted } from './events';
import { ACCESS_SOURCES, PRODUCT_KINDS, type AccessSource, type ProductKind } from './rules';
import {
  fileSummary,
  findProduct,
  freeOnSale,
  oneOf,
  productFiles,
  requireProduct,
  type ProductFileSummary,
  type ProductRow,
} from './rows';

type AccessRow = InferEntity<typeof ProductAccess>;

/** A product a buyer bought, as payments sees it now (ADR 0030). */
export interface PurchasedProduct {
  productId: string;
  userId: string;
  /** When the latest order that still pays for the product was paid; null when none does any more. */
  paidAt: Date | null;
}

/** A file product the student can download, with its files in order. */
export interface StudentProduct {
  productId: string;
  title: string;
  slug: string;
  files: ProductFileSummary[];
}

/** Access changes of one user and product run one after another until their transactions end. */
async function lockAccess(
  { em, tenantId }: TenantContext,
  productId: string,
  userId: string,
): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-access:${tenantId}:${productId}:${userId}`,
  ]);
}

const lasting = (access: AccessRow, now: Date) =>
  access.accessUntil == null || access.accessUntil > now;

/**
 * Opens access of `source` from `grantedAt` and announces it: a new row, or one whose access ended. Access that
 * lasts is `has-access`, or kept as it is with `keep`; a product of meetings is given anew instead of refused.
 */
async function open(
  context: TenantContext,
  events: EventBus,
  {
    product,
    userId,
    source,
    grantedAt,
    notify = true,
  }: {
    product: ProductRow;
    userId: string;
    source: AccessSource;
    grantedAt: Date;
    notify?: boolean;
  },
  lasts: 'has-access' | 'keep',
): Promise<string> {
  await lockAccess(context, product.id, userId);
  const { em, tenantId } = context;
  const existing = await em.findOne(ProductAccess, { product: product.id, userId });
  // Meetings are used up, so they can be given again (ADR 0058).
  const again = lasts === 'has-access' && product.kind === 'meetings';
  if (existing && lasting(existing, grantedAt) && !again) {
    if (lasts === 'has-access') throw new ProductError('has-access');
    return existing.id;
  }
  const access =
    existing ?? em.create(ProductAccess, { tenantId, product, userId, source, grantedAt });
  access.source = source;
  access.grantedAt = grantedAt;
  access.accessUntil = null;
  await em.flush();
  await events.emit(context, productAccessGranted, { accessId: access.id, notify });
  return access.id;
}

/**
 * Follows a purchase of a product (ADR 0030), run by the jobs of the payments' order events, so again and in any
 * order, as enrolments' `followPurchase` does for courses:
 * - a product paid for opens to its buyer (`purchase`, announced) without an end, or opens again after it ended;
 * - a product nothing pays for any more closes at `now` when a purchase opened it; access given otherwise stays.
 */
export async function followProductPurchase(
  context: TenantContext,
  events: EventBus,
  { productId, userId, paidAt }: PurchasedProduct,
  now: Date = new Date(),
): Promise<void> {
  const product = await findProduct(context, productId);
  if (!product) return;
  await lockAccess(context, product.id, userId);
  const { em, tenantId } = context;
  const access = await em.findOne(ProductAccess, { product: product.id, userId });

  if (paidAt === null) {
    if (access?.source !== 'purchase' || !lasting(access, now)) return;
    access.accessUntil = now;
    await em.flush();
    return;
  }
  if (access) {
    if (access.accessUntil != null) {
      // What the purchase reopens is the purchase's: its refund closes it (ADR 0038).
      if (!lasting(access, now)) access.source = 'purchase';
      access.accessUntil = null;
      await em.flush();
    }
    return;
  }
  const created = em.create(ProductAccess, {
    tenantId,
    product,
    userId,
    source: 'purchase',
    grantedAt: paidAt,
    accessUntil: null,
  });
  await em.flush();
  await events.emit(context, productAccessGranted, { accessId: created.id, notify: true });
}

/**
 * Gives a user access to a product by hand (mockup ProductBuyers), whatever its status, without an end; announced,
 * with its email unless `notify` is false. A user whose access lasts is `has-access`. The caller makes the user a
 * student of the platform first.
 */
export async function grantProductAccess(
  context: TenantContext,
  events: EventBus,
  { productId, userId, notify = true }: { productId: string; userId: string; notify?: boolean },
  now: Date = new Date(),
): Promise<string> {
  const product = await requireProduct(context, productId);
  return open(
    context,
    events,
    { product, userId, source: 'manual', grantedAt: now, notify },
    'has-access',
  );
}

/**
 * Gives a free product that is for sale (`not-for-sale` otherwise) to a user who claimed it, once: a user who has it
 * keeps the access they have. Called after `requestFreeClaim` (or `confirmFreeClaim`) in the same transaction.
 */
export async function grantFreeProduct(
  context: TenantContext,
  events: EventBus,
  { productId, userId }: { productId: string; userId: string },
  now: Date = new Date(),
): Promise<string> {
  const product = await requireProduct(context, productId);
  if (!freeOnSale(product, now)) throw new ProductError('not-for-sale');
  return open(context, events, { product, userId, source: 'free', grantedAt: now }, 'keep');
}

/** The products a user can open at `now`: those they have access to, and the file products of such bundles. */
async function accessibleProductIds(
  { em }: TenantContext,
  userId: string,
  now: Date,
): Promise<Set<string>> {
  if (!isId(userId)) return new Set();
  const rows = await em.find(ProductAccess, {
    userId,
    $or: [{ accessUntil: null }, { accessUntil: { $gt: now } }],
  });
  const direct = rows.map((row) => row.product.id);
  const bundled =
    direct.length === 0
      ? []
      : await em.find(ProductBundleItem, { bundle: { $in: direct }, kind: 'product' });
  return new Set([...direct, ...bundled.map((item) => item.refId)]);
}

/** Whether the user can open the product at `now`, directly or through a bundle. */
export async function hasProductAccess(
  context: TenantContext,
  productId: string,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return isId(productId) && (await accessibleProductIds(context, userId, now)).has(productId);
}

/** The file products the user can download at `now`, by title, with their files: the student area's list. */
export async function studentProducts(
  context: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<StudentProduct[]> {
  const ids = await accessibleProductIds(context, userId, now);
  if (ids.size === 0) return [];
  const products = await context.em.find(
    Product,
    { id: { $in: [...ids] }, kind: 'file' },
    { orderBy: { searchKey: 'asc', id: 'asc' } },
  );
  const files = Map.groupBy(
    await productFiles(
      context,
      products.map((product) => product.id),
    ),
    (file) => file.product.id,
  );
  return products.map((product) => ({
    productId: product.id,
    title: product.title,
    slug: product.slug,
    files: (files.get(product.id) ?? []).map(fileSummary),
  }));
}

/**
 * The file to hand out (files module id) when the user can open the product at `now` and the file is one of its
 * files; null otherwise. The caller then signs a short-lived link to it.
 */
export async function productFileForStudent(
  context: TenantContext,
  productId: string,
  fileId: string,
  userId: string,
  now: Date = new Date(),
): Promise<string | null> {
  if (!isId(fileId) || !(await hasProductAccess(context, productId, userId, now))) return null;
  const file = await context.em.findOne(ProductFile, { product: productId, fileId });
  return file?.fileId ?? null;
}

/** An access as its email tells it (the job of `products.access-granted`): the product, its title, whose, until when. */
export async function productAccess(
  { em }: TenantContext,
  accessId: string,
): Promise<{
  productId: string;
  userId: string;
  title: string;
  kind: ProductKind;
  source: string;
  grantedAt: Date;
  accessUntil: Date | null;
} | null> {
  if (!isId(accessId)) return null;
  const access = await em.findOne(ProductAccess, { id: accessId }, { populate: ['product'] });
  if (!access) return null;
  return {
    productId: access.product.id,
    userId: access.userId,
    title: access.product.title,
    kind: oneOf(PRODUCT_KINDS, access.product.kind),
    source: access.source,
    grantedAt: access.grantedAt,
    accessUntil: access.accessUntil ?? null,
  };
}

/** A buyer's access to a product, as the order history tells it (ADR 0037). */
export interface ProductAccessDates {
  productId: string;
  /** `purchase`, or how else it was given. */
  source: string;
  grantedAt: Date;
  /** The end of access; null is access without an end. */
  accessUntil: Date | null;
}

/** When the user's access to each of these products opened and until when; products they have none to are left out. */
export async function productAccessOf(
  { em }: TenantContext,
  userId: string,
  productIds: readonly string[],
): Promise<ProductAccessDates[]> {
  const ids = productIds.filter(isId);
  if (!isId(userId) || ids.length === 0) return [];
  const rows = await em.find(
    ProductAccess,
    { userId, product: { $in: ids } },
    { orderBy: { grantedAt: 'asc', id: 'asc' } },
  );
  return rows.map((row) => ({
    productId: row.product.id,
    source: row.source,
    grantedAt: row.grantedAt,
    accessUntil: row.accessUntil ?? null,
  }));
}

/** One of a student's products in the panel (mockup StudentDetail "Dostępy"), also one whose access ended. */
export interface StudentProductAccess {
  productId: string;
  title: string;
  kind: ProductRow['kind'];
  source: AccessSource;
  grantedAt: Date;
  /** When the access ended or ends; null is access without an end. */
  accessUntil: Date | null;
}

/** Every product the user was given or bought, the latest first (ADR 0038). */
export async function studentProductAccesses(
  { em }: TenantContext,
  userId: string,
): Promise<StudentProductAccess[]> {
  if (!isId(userId)) return [];
  const rows = await em.find(
    ProductAccess,
    { userId },
    { populate: ['product'], orderBy: { grantedAt: 'desc', id: 'asc' } },
  );
  return rows.map((row) => ({
    productId: row.product.id,
    title: row.product.title,
    kind: row.product.kind,
    source: oneOf(ACCESS_SOURCES, row.source),
    grantedAt: row.grantedAt,
    accessUntil: row.accessUntil ?? null,
  }));
}

/** How many products each of these users has at `now`; those who have none are left out (ADR 0038). */
export async function lastingProductCounts(
  { em }: TenantContext,
  userIds: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const ids = userIds.filter(isId);
  if (ids.length === 0) return new Map();
  const rows = await em.find(
    ProductAccess,
    { userId: { $in: ids }, $or: [{ accessUntil: null }, { accessUntil: { $gt: now } }] },
    { fields: ['userId'] },
  );
  return new Map([...Map.groupBy(rows, (row) => row.userId)].map(([id, own]) => [id, own.length]));
}

/** Deletes a student's product accesses and free claims, when they delete their account (ADR 0041). */
export async function deleteStudentProducts(
  { em }: TenantContext,
  { userId, email }: { userId: string; email: string },
): Promise<void> {
  assertId(userId);
  await em.nativeDelete(ProductAccess, { userId });
  await em.nativeDelete(ProductFreeClaim, { email: email.trim().toLowerCase() });
}

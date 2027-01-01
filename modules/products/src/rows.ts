import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { Product, ProductBundleItem, ProductFile } from './entity';
import { ProductError, assertId, isId } from './errors';
import {
  BUNDLE_ITEM_KINDS,
  PRODUCT_CURRENCIES,
  PRODUCT_STATUSES,
  isOnSale,
  type BundleItemKind,
  type ProductCurrency,
  type PromoState,
} from './rules';
import type { ProductMeetings } from './schemas';

// The module's own reads, shared by its parts.

export type ProductRow = InferEntity<typeof Product>;

export interface ProductPrice {
  /** Minor units; 0 is free. */
  amount: number;
  currency: ProductCurrency;
  compareAt: number | null;
  installments: number | null;
}

export interface BundleItem {
  kind: BundleItemKind;
  /** A course (courses module) or a product, by id. */
  refId: string;
}

export interface ProductFileSummary {
  /** The file in the files module. */
  fileId: string;
  name: string;
}

/** A stored value if it is one of `allowed`; rows are only written through the schemas, so the fallback is moot. */
export function oneOf<T extends string>(allowed: readonly [T, ...T[]], value: string): T {
  return allowed.find((item) => item === value) ?? allowed[0];
}

export function priceOf(row: ProductRow): ProductPrice | null {
  const currency = PRODUCT_CURRENCIES.find((code) => code === row.priceCurrency);
  if (row.priceAmount == null || !currency) return null;
  return {
    amount: row.priceAmount,
    currency,
    compareAt: row.compareAtAmount ?? null,
    installments: row.installments ?? null,
  };
}

/** What a product of meetings gives, or null while it is not set, and for the other kinds. */
export const meetingsOf = (row: ProductRow): ProductMeetings | null =>
  row.meetingTypeId && row.meetingCount != null
    ? { typeId: row.meetingTypeId, count: row.meetingCount }
    : null;

/** Whether the product sells at `now` (rule `isOnSale`). */
export function onSale(row: ProductRow, now: Date): boolean {
  return isOnSale(
    {
      status: oneOf(PRODUCT_STATUSES, row.status),
      hasPrice: priceOf(row) !== null,
      saleStartsAt: row.saleStartsAt ?? null,
      saleEndsAt: row.saleEndsAt ?? null,
      archived: row.archivedAt != null,
    },
    now,
  );
}

/** The product's promo, or null when it has none. */
export function promoOf(row: ProductRow): PromoState | null {
  if (row.promoAmount == null || row.promoStartsAt == null || row.promoEndsAt == null) return null;
  return { amount: row.promoAmount, startsAt: row.promoStartsAt, endsAt: row.promoEndsAt };
}

/**
 * File changes of one platform run one after another until their transactions end: counting a file's products
 * before discarding it, and attaching it to a product, must never interleave. Covers count too (ADR 0035).
 */
export async function lockFiles({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-files:${tenantId}`,
  ]);
}

/** Whether the product is given for free at `now`: for sale at a price of 0. */
export const freeOnSale = (row: ProductRow, now: Date): boolean =>
  onSale(row, now) && row.priceAmount === 0;

/**
 * The product, or `not-found` for an id that is not one of the platform's products. `lock` holds its row until the
 * transaction ends, so changes of its content and status run one after another.
 */
export async function requireProduct(
  { em }: TenantContext,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<ProductRow> {
  assertId(id);
  const product = await em.findOne(
    Product,
    { id },
    lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : {},
  );
  if (!product) throw new ProductError('not-found');
  return product;
}

/** The product, or null when the platform has no such product. */
export async function findProduct({ em }: TenantContext, id: string): Promise<ProductRow | null> {
  return isId(id) ? em.findOne(Product, { id }) : null;
}

/** The files of `productIds`, each product's in order. */
export function productFiles({ em }: TenantContext, productIds: readonly string[]) {
  return productIds.length === 0
    ? Promise.resolve([])
    : em.find(
        ProductFile,
        { product: { $in: [...productIds] } },
        { orderBy: { position: 'asc', id: 'asc' } },
      );
}

/** The items of `bundleIds`, each bundle's in order. */
export function bundleItems({ em }: TenantContext, bundleIds: readonly string[]) {
  return bundleIds.length === 0
    ? Promise.resolve([])
    : em.find(
        ProductBundleItem,
        { bundle: { $in: [...bundleIds] } },
        { orderBy: { position: 'asc', id: 'asc' } },
      );
}

export const fileSummary = (file: InferEntity<typeof ProductFile>): ProductFileSummary => ({
  fileId: file.fileId,
  name: file.name,
});

export const itemSummary = (item: InferEntity<typeof ProductBundleItem>): BundleItem => ({
  kind: oneOf(BUNDLE_ITEM_KINDS, item.kind),
  refId: item.refId,
});

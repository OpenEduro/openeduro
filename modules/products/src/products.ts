import { UniqueConstraintViolationException } from '@mikro-orm/core';
import { searchKey } from '@openeduro/courses/rules';
import { FileError, requireReadyFile } from '@openeduro/files';
import { sanitizeRichTextHtml } from '@openeduro/page-document/rich-text';
import type { TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { Product, ProductBundleItem } from './entity';
import { ProductError } from './errors';
import {
  BUNDLE_ITEMS_MIN,
  PRODUCT_KINDS,
  PRODUCT_STATUSES,
  effectivePrice,
  isPromoActive,
  type ProductKind,
  type ProductStatus,
  type PromoState,
} from './rules';
import {
  bundleItems,
  fileSummary,
  findProduct,
  itemSummary,
  meetingsOf,
  oneOf,
  onSale,
  priceOf,
  productFiles,
  promoOf,
  requireProduct,
  type BundleItem,
  type ProductFileSummary,
  type ProductPrice,
  type ProductRow,
} from './rows';
import {
  LIST_PRODUCTS_SCHEMA,
  NEW_PRODUCT_SCHEMA,
  PRODUCT_SCHEMA,
  type ListProductsInput,
  type NewProductInput,
  type ProductInput,
  type ProductMeetings,
} from './schemas';

/** The editor's view of a product: its summary with every field, files and bundle items. */
export interface ProductDetail extends ProductSummary {
  description: string | null;
  requireConfirmation: boolean;
  /** Rich text HTML after the allowlist (ADR 0035). */
  longDescription: string | null;
  promo: PromoState | null;
  /** A file product's files, in order. */
  files: ProductFileSummary[];
  /** A bundle's items, in order. */
  items: BundleItem[];
  /** What a product of meetings gives; null until it is set. */
  meetings: ProductMeetings | null;
}

export interface ProductSummary {
  id: string;
  kind: ProductKind;
  title: string;
  slug: string;
  status: ProductStatus;
  leadMagnet: boolean;
  /** The regular price; `forSale` and the sale's price may differ during a promo. */
  price: ProductPrice | null;
  /** An image of the files module (ADR 0035). */
  coverFileId: string | null;
  archivedAt: Date | null;
  /** Whether it sells now (rule `isOnSale`), for the list's "W sprzedaży teraz". */
  forSale: boolean;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  createdAt: Date;
}

/** What the catalogue and the checkout read of a product to show and sell it. */
export interface ProductSale {
  productId: string;
  kind: ProductKind;
  title: string;
  slug: string;
  description: string | null;
  status: ProductStatus;
  /** Active, not archived, with a price, within its sale window, at the time asked. */
  forSale: boolean;
  leadMagnet: boolean;
  requireConfirmation: boolean;
  /** The price it sells at, at the time asked: the promo while that applies (ADR 0035). */
  price: ProductPrice | null;
  /** The promo that applies at the time asked, for "Promocja kończy się za …"; null otherwise. */
  promo: { amount: number; endsAt: Date } | null;
  coverFileId: string | null;
  /** A bundle's courses and products, in order. */
  items?: BundleItem[];
  /** What a product of meetings gives. */
  meetings?: ProductMeetings;
}

type ProductFields = z.output<typeof PRODUCT_SCHEMA>;

/** Writes the editor's fields onto the row. */
function apply(row: ProductRow, data: ProductFields): void {
  row.title = data.title;
  row.searchKey = searchKey(data.title);
  row.slug = data.slug;
  row.description = data.description;
  row.priceAmount = data.price?.amount ?? null;
  row.priceCurrency = data.price?.currency ?? null;
  row.compareAtAmount = data.price?.compareAt ?? null;
  row.installments = data.price?.installments ?? null;
  row.leadMagnet = data.leadMagnet;
  row.requireConfirmation = data.requireConfirmation;
  row.saleStartsAt = data.saleStartsAt;
  row.saleEndsAt = data.saleEndsAt;
  row.longDescription = data.longDescription
    ? sanitizeRichTextHtml(data.longDescription, { headings: true }) || null
    : null;
  row.promoAmount = data.promo?.amount ?? null;
  row.promoStartsAt = data.promo?.startsAt ?? null;
  row.promoEndsAt = data.promo?.endsAt ?? null;
}

async function assertSlugFree(
  { em }: TenantContext,
  slug: string,
  exceptId?: string,
): Promise<void> {
  const taken = await em.count(Product, { slug, ...(exceptId ? { id: { $ne: exceptId } } : {}) });
  if (taken > 0) throw new ProductError('slug-taken');
}

/** Flushes, turning a lost race for the same address into `slug-taken`. */
async function flushProduct({ em }: TenantContext): Promise<void> {
  try {
    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) throw new ProductError('slug-taken');
    throw error;
  }
}

/** Creates a draft product. The usage gate is asked first, in the same transaction (ADR 0018). */
export async function createProduct(
  context: TenantContext,
  usage: UsageGate,
  input: NewProductInput,
): Promise<string> {
  const { kind, ...data } = NEW_PRODUCT_SCHEMA.parse(input);
  await usage.assertCanCreate(context, 'product');
  await assertSlugFree(context, data.slug);
  const { em, tenantId } = context;
  const row = em.create(Product, {
    tenantId,
    kind,
    title: data.title,
    slug: data.slug,
    searchKey: searchKey(data.title),
    status: 'draft',
  });
  apply(row, data);
  await flushProduct(context);
  return row.id;
}

/** Saves the editor's form; the kind stays. An active product keeps a price (`not-ready`). */
export async function updateProduct(
  context: TenantContext,
  id: string,
  input: ProductInput,
): Promise<void> {
  const data = PRODUCT_SCHEMA.parse(input);
  const row = await requireProduct(context, id, { lock: true });
  if (row.status === 'active' && data.price === null) throw new ProductError('not-ready');
  await assertSlugFree(context, data.slug, row.id);
  apply(row, data);
  await flushProduct(context);
}

/** Whether a file product still has a ready file of its own (the files module may have discarded one). */
async function hasReadyFile(context: TenantContext, row: ProductRow): Promise<boolean> {
  for (const file of await productFiles(context, [row.id])) {
    const ready = await requireReadyFile(context, file.fileId, 'product').then(
      () => true,
      (error: unknown) => {
        if (error instanceof FileError) return false;
        throw error;
      },
    );
    if (ready) return true;
  }
  return false;
}

async function hasContent(context: TenantContext, row: ProductRow): Promise<boolean> {
  if (row.kind === 'meetings') return meetingsOf(row) !== null;
  if (row.kind === 'bundle') {
    return (await context.em.count(ProductBundleItem, { bundle: row.id })) >= BUNDLE_ITEMS_MIN;
  }
  return hasReadyFile(context, row);
}

/** An active product sells: it needs a price, and a ready file, two bundle items or its meetings (`not-ready`). */
async function assertSellable(context: TenantContext, row: ProductRow): Promise<void> {
  if (priceOf(row) === null || !(await hasContent(context, row))) {
    throw new ProductError('not-ready');
  }
}

/** Moves a product to draft, active (when it can sell) or retired. Access already given stays. */
export async function setProductStatus(
  context: TenantContext,
  id: string,
  status: ProductStatus,
): Promise<void> {
  const next = z.enum(PRODUCT_STATUSES).parse(status);
  const row = await requireProduct(context, id, { lock: true });
  if (next === 'active') await assertSellable(context, row);
  row.status = next;
  await context.em.flush();
}

function summaryOf(row: ProductRow, now: Date = new Date()): ProductSummary {
  return {
    id: row.id,
    kind: oneOf(PRODUCT_KINDS, row.kind),
    title: row.title,
    slug: row.slug,
    status: oneOf(PRODUCT_STATUSES, row.status),
    leadMagnet: row.leadMagnet,
    price: priceOf(row),
    coverFileId: row.coverFileId ?? null,
    archivedAt: row.archivedAt ?? null,
    forSale: onSale(row, now),
    saleStartsAt: row.saleStartsAt ?? null,
    saleEndsAt: row.saleEndsAt ?? null,
    createdAt: row.createdAt,
  };
}

/** The product with its files and bundle items, or null when the platform has no such product. */
export async function getProduct(
  context: TenantContext,
  id: string,
): Promise<ProductDetail | null> {
  const row = await findProduct(context, id);
  if (!row) return null;
  return {
    ...summaryOf(row),
    description: row.description ?? null,
    longDescription: row.longDescription ?? null,
    promo: promoOf(row),
    requireConfirmation: row.requireConfirmation,
    files: (await productFiles(context, [row.id])).map(fileSummary),
    items: (await bundleItems(context, [row.id])).map(itemSummary),
    meetings: meetingsOf(row),
  };
}

/** A NUL cannot be in a title, and PostgreSQL refuses it in a text parameter: such a query matches nothing. */
const matchesNothing = (query: string) => query.includes('\u0000');

/** `query` as plain text for ILIKE: `%`, `_` and `\` lose their meaning. */
const containsPattern = (query: string) => `%${searchKey(query).replace(/[\\%_]/g, '\\$&')}%`;

/** The platform's products by kind, status and title (without case or diacritics), a page at a time. */
export async function listProducts(
  context: TenantContext,
  options: ListProductsInput,
): Promise<{ products: ProductSummary[]; total: number }> {
  const { kind, status, query, page, pageSize } = LIST_PRODUCTS_SCHEMA.parse(options);
  if (query && matchesNothing(query)) return { products: [], total: 0 };
  const text = query?.trim();
  const [rows, total] = await context.em.findAndCount(
    Product,
    {
      ...(kind ? { kind } : {}),
      ...(status ? { status } : {}),
      ...(text ? { searchKey: { $ilike: containsPattern(text) } } : {}),
    },
    { orderBy: { searchKey: 'asc', id: 'asc' }, limit: pageSize, offset: (page - 1) * pageSize },
  );
  return { products: rows.map((row) => summaryOf(row)), total };
}

async function saleOf(context: TenantContext, row: ProductRow, now: Date): Promise<ProductSale> {
  const kind = oneOf(PRODUCT_KINDS, row.kind);
  const price = priceOf(row);
  const promo = promoOf(row);
  const meetings = meetingsOf(row);
  const promoApplies = price !== null && isPromoActive(promo, now);
  return {
    productId: row.id,
    kind,
    title: row.title,
    slug: row.slug,
    description: row.description ?? null,
    status: oneOf(PRODUCT_STATUSES, row.status),
    forSale: onSale(row, now),
    leadMagnet: row.leadMagnet,
    requireConfirmation: row.requireConfirmation,
    price: price && effectivePrice(price, promo, now),
    promo: promoApplies && promo ? { amount: promo.amount, endsAt: promo.endsAt } : null,
    coverFileId: row.coverFileId ?? null,
    ...(kind === 'bundle'
      ? { items: (await bundleItems(context, [row.id])).map(itemSummary) }
      : {}),
    ...(meetings ? { meetings } : {}),
  };
}

/** The product as the catalogue and checkout sell it at `now`, or null when the platform has no such product. */
export async function productSale(
  context: TenantContext,
  id: string,
  now: Date = new Date(),
): Promise<ProductSale | null> {
  const row = await findProduct(context, id);
  return row ? saleOf(context, row, now) : null;
}

/** The product at its address, as `productSale`. */
export async function productSaleBySlug(
  context: TenantContext,
  slug: string,
  now: Date = new Date(),
): Promise<ProductSale | null> {
  if (matchesNothing(slug)) return null;
  const row = await context.em.findOne(Product, { slug });
  return row ? saleOf(context, row, now) : null;
}

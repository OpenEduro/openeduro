import { UniqueConstraintViolationException } from '@mikro-orm/core';
import { courseSlug, numberedCourseSlug, searchKey } from '@openeduro/courses/rules';
import { FileError, requireReadyFile } from '@openeduro/files';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { lockBundles, releaseFiles } from './content';
import { Product, ProductAccess, ProductBundleItem, ProductFile, ProductFreeClaim } from './entity';
import { ProductError, assertId } from './errors';
import {
  PRODUCT_SLUG,
  PRODUCT_SLUG_MAX_LENGTH,
  PRODUCT_TITLE_MAX_LENGTH,
  PRODUCT_TITLE_MIN_LENGTH,
} from './rules';
import { bundleItems, lockFiles, productFiles, requireProduct } from './rows';

// The products panel as a workspace (ADR 0035): archive, duplicate, delete and the cover.

/** The address a new product's title suggests, numbered `-2`, `-3`, … while the platform has it. */
const PLAIN_PRODUCT_SLUG = 'product';

/** A duplicate's name and address, chosen by the screen in the creator's language. */
const DUPLICATE_SCHEMA = z.object({
  title: z.string().trim().min(PRODUCT_TITLE_MIN_LENGTH).max(PRODUCT_TITLE_MAX_LENGTH),
  slug: z.string().max(PRODUCT_SLUG_MAX_LENGTH).regex(PRODUCT_SLUG),
});
export type DuplicateProductInput = z.input<typeof DUPLICATE_SCHEMA>;

/** Archives a product: it sells no more and leaves the list's default view; access and status stay. */
export async function archiveProduct(
  context: TenantContext,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  const row = await requireProduct(context, id, { lock: true });
  row.archivedAt ??= now;
  await context.em.flush();
}

/** Brings an archived product back as it was. */
export async function restoreProduct(context: TenantContext, id: string): Promise<void> {
  const row = await requireProduct(context, id, { lock: true });
  row.archivedAt = null;
  await context.em.flush();
}

/** A free address for `title` among the platform's products (one at a time per platform). */
export async function freeProductSlug(
  { em, tenantId }: TenantContext,
  title: string,
): Promise<string> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-slug:${tenantId}`,
  ]);
  const slug = courseSlug(title) || PLAIN_PRODUCT_SLUG;
  let candidate = slug;
  for (let number = 2; (await em.count(Product, { slug: candidate })) > 0; number += 1) {
    candidate = numberedCourseSlug(slug, number);
  }
  return candidate;
}

/**
 * A draft copy of the product under a new name and address: its price, descriptions, settings, cover and content
 * (files or bundle items). Files and cover are shared, not copied (ADR 0035). Never its buyers, claims or archive.
 * The usage gate is asked first, in the same transaction (ADR 0018).
 */
export async function duplicateProduct(
  context: TenantContext,
  usage: UsageGate,
  id: string,
  input: DuplicateProductInput,
): Promise<string> {
  const data = DUPLICATE_SCHEMA.parse(input);
  await lockFiles(context);
  const source = await requireProduct(context, id);
  await usage.assertCanCreate(context, 'product');
  const { em, tenantId } = context;
  if ((await em.count(Product, { slug: data.slug })) > 0) throw new ProductError('slug-taken');
  const copy = em.create(Product, {
    tenantId,
    kind: source.kind,
    title: data.title,
    slug: data.slug,
    searchKey: searchKey(data.title),
    status: 'draft',
    description: source.description ?? null,
    priceAmount: source.priceAmount ?? null,
    priceCurrency: source.priceCurrency ?? null,
    compareAtAmount: source.compareAtAmount ?? null,
    installments: source.installments ?? null,
    leadMagnet: source.leadMagnet,
    requireConfirmation: source.requireConfirmation,
    saleStartsAt: source.saleStartsAt ?? null,
    saleEndsAt: source.saleEndsAt ?? null,
    coverFileId: source.coverFileId ?? null,
    longDescription: source.longDescription ?? null,
    archivedAt: null,
    promoAmount: source.promoAmount ?? null,
    promoStartsAt: source.promoStartsAt ?? null,
    promoEndsAt: source.promoEndsAt ?? null,
    meetingCount: source.meetingCount ?? null,
    meetingTypeId: source.meetingTypeId ?? null,
  });
  for (const file of await productFiles(context, [source.id])) {
    em.create(ProductFile, {
      tenantId,
      product: copy,
      fileId: file.fileId,
      name: file.name,
      position: file.position,
    });
  }
  for (const item of await bundleItems(context, [source.id])) {
    em.create(ProductBundleItem, {
      tenantId,
      bundle: copy,
      kind: item.kind,
      refId: item.refId,
      position: item.position,
    });
  }
  try {
    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) throw new ProductError('slug-taken');
    throw error;
  }
  return copy.id;
}

/**
 * Deletes a product that nobody has or had, and that no emailed free claim still waits on (`has-buyers`; it can be
 * archived instead), and that no bundle holds (`in-bundle`), with its files and cover unless another product uses them. Orders, coupons and offers that name it
 * are checked by the app first (ADR 0035).
 */
export async function deleteProduct(
  context: TenantContext,
  events: EventBus,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await lockBundles(context);
  await lockFiles(context);
  const row = await requireProduct(context, id, { lock: true });
  const { em } = context;
  if ((await em.count(ProductAccess, { product: row.id })) > 0) {
    throw new ProductError('has-buyers');
  }
  const waiting = await em.count(ProductFreeClaim, {
    product: row.id,
    confirmedAt: null,
    expiresAt: { $gt: now },
  });
  if (waiting > 0) throw new ProductError('has-buyers');
  if ((await em.count(ProductBundleItem, { kind: 'product', refId: row.id })) > 0) {
    throw new ProductError('in-bundle');
  }
  const files = await productFiles(context, [row.id]);
  const fileIds = [
    ...files.map((file) => file.fileId),
    ...(row.coverFileId ? [row.coverFileId] : []),
  ];
  await em.nativeDelete(ProductFreeClaim, { product: row.id });
  em.remove([...files, ...(await bundleItems(context, [row.id])), row]);
  await em.flush();
  await releaseFiles(context, events, fileIds);
}

/**
 * Sets the product's cover to a ready image uploaded on the platform (`invalid-file`), or removes it with null. The
 * cover it replaces is discarded once no product uses it.
 */
export async function setProductCover(
  context: TenantContext,
  events: EventBus,
  id: string,
  fileId: string | null,
): Promise<void> {
  if (fileId !== null) assertFileId(fileId);
  await lockFiles(context);
  const row = await requireProduct(context, id, { lock: true });
  if (fileId !== null) {
    await requireReadyFile(context, fileId, 'image').catch((error: unknown) => {
      if (error instanceof FileError) throw new ProductError('invalid-file');
      throw error;
    });
  }
  const previous = row.coverFileId ?? null;
  if (previous === fileId) return;
  row.coverFileId = fileId;
  await context.em.flush();
  if (previous) await releaseFiles(context, events, [previous]);
}

/** A file id from a form: anything but a UUID is no file of the platform. */
function assertFileId(fileId: string): void {
  try {
    assertId(fileId);
  } catch {
    throw new ProductError('invalid-file');
  }
}

import { getCourse } from '@openeduro/courses';
import { FileError, discardFile, requireReadyFile } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Product, ProductBundleItem, ProductFile } from './entity';
import { ProductError, isId } from './errors';
import { PRODUCT_FILES_MAX } from './rules';
import { lockFiles, productFiles, requireProduct, type ProductRow } from './rows';
import {
  BUNDLE_ITEMS_SCHEMA,
  PRODUCT_MEETINGS_SCHEMA,
  PRODUCT_FILE_NAME_SCHEMA,
  PRODUCT_FILE_SCHEMA,
  type BundleItemsInput,
  type ProductFileInput,
  type ProductMeetings,
} from './schemas';

/** The file product, locked; files belong to file products only (`wrong-kind`). */
async function requireFileProduct(context: TenantContext, id: string): Promise<ProductRow> {
  const product = await requireProduct(context, id, { lock: true });
  if (product.kind !== 'file') throw new ProductError('wrong-kind');
  return product;
}

/** The product's files in order, and the one with `fileId` (`not-found` when it has none). */
async function filesWith(context: TenantContext, productId: string, fileId: string) {
  const files = await productFiles(context, [productId]);
  const file = isId(fileId) ? files.find((item) => item.fileId === fileId) : undefined;
  if (!file) throw new ProductError('not-found');
  return { files, file };
}

/**
 * Adds a ready file uploaded for products at the end of the product's files, under its stored name unless named;
 * adding it twice changes nothing.
 */
export async function addProductFile(
  context: TenantContext,
  productId: string,
  input: ProductFileInput,
): Promise<void> {
  const data = PRODUCT_FILE_SCHEMA.parse(input);
  await lockFiles(context);
  const product = await requireFileProduct(context, productId);
  const stored = await requireReadyFile(context, data.fileId, 'product').catch((error: unknown) => {
    if (error instanceof FileError) throw new ProductError('invalid-file');
    throw error;
  });
  const files = await productFiles(context, [product.id]);
  if (files.some((file) => file.fileId === stored.id)) return;
  if (files.length >= PRODUCT_FILES_MAX) throw new ProductError('too-many-files');
  context.em.create(ProductFile, {
    tenantId: context.tenantId,
    product,
    fileId: stored.id,
    name: data.name ?? stored.name,
    position: (files.at(-1)?.position ?? -1) + 1,
  });
  await context.em.flush();
}

/** Shows a product's file under another name. */
export async function renameProductFile(
  context: TenantContext,
  productId: string,
  fileId: string,
  name: string,
): Promise<void> {
  const clean = PRODUCT_FILE_NAME_SCHEMA.parse(name);
  const product = await requireFileProduct(context, productId);
  const { file } = await filesWith(context, product.id, fileId);
  file.name = clean;
  await context.em.flush();
}

/** Moves a product's file to `index` in its order, clamped to the ends (the non-drag alternative of the list). */
export async function moveProductFile(
  context: TenantContext,
  productId: string,
  fileId: string,
  index: number,
): Promise<void> {
  const target = z.number().int().parse(index);
  const product = await requireFileProduct(context, productId);
  const { files, file } = await filesWith(context, product.id, fileId);
  const rest = files.filter((item) => item !== file);
  const at = Math.min(Math.max(target, 0), rest.length);
  [...rest.slice(0, at), file, ...rest.slice(at)].forEach((item, position) => {
    item.position = position;
  });
  await context.em.flush();
}

/**
 * Removes a file from the product; it is discarded when no other product uses it. An active product keeps at least
 * one file (`not-ready`).
 */
export async function removeProductFile(
  context: TenantContext,
  events: EventBus,
  productId: string,
  fileId: string,
): Promise<void> {
  await lockFiles(context);
  const product = await requireFileProduct(context, productId);
  const files = await productFiles(context, [product.id]);
  const removed = isId(fileId) ? files.find((file) => file.fileId === fileId) : undefined;
  if (!removed) return;
  if (product.status === 'active' && files.length === 1) throw new ProductError('not-ready');
  const { em } = context;
  em.remove(removed);
  files
    .filter((file) => file !== removed)
    .forEach((file, position) => {
      file.position = position;
    });
  await em.flush();
  await releaseFiles(context, events, [fileId]);
}

/**
 * Discards the files no product uses any more, as a product's file or its cover (ADR 0035: duplicates share them).
 * Called under `lockFiles`, after the changes are flushed.
 */
export async function releaseFiles(
  context: TenantContext,
  events: EventBus,
  fileIds: readonly string[],
): Promise<void> {
  const { em } = context;
  for (const fileId of new Set(fileIds)) {
    const used =
      (await em.count(ProductFile, { fileId })) +
      (await em.count(Product, { coverFileId: fileId }));
    if (used > 0) continue;
    await discardFile(context, events, fileId).catch((error: unknown) => {
      // Already discarded or never there: nothing left to release.
      if (!(error instanceof FileError && error.code === 'not-found')) throw error;
    });
  }
}

/** Whether `item` may be in `bundle`: a course of the platform, or a product of it that is no bundle. */
async function validItem(
  context: TenantContext,
  { kind, refId }: { kind: 'course' | 'product'; refId: string },
): Promise<boolean> {
  if (kind === 'course') return (await getCourse(context, refId)) !== null;
  const product = await context.em.findOne(Product, { id: refId });
  return product !== null && product.kind !== 'bundle';
}

/**
 * Bundle changes and deletes of what bundles may hold run one after another until their transactions end (ADR 0035):
 * a bundle saved with an item being deleted then finds the item gone (`invalid-item`), and a delete finds the bundle
 * that took the item (`in-bundle`). The app takes it before deleting a course.
 */
export async function lockBundles({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-bundles:${tenantId}`,
  ]);
}

/** Replaces a bundle's items with 2–20 courses and products of the platform, in order (`invalid-item`). */
export async function setBundleItems(
  context: TenantContext,
  bundleId: string,
  input: BundleItemsInput,
): Promise<void> {
  const items = BUNDLE_ITEMS_SCHEMA.parse(input);
  await lockBundles(context);
  const bundle = await requireProduct(context, bundleId, { lock: true });
  if (bundle.kind !== 'bundle') throw new ProductError('wrong-kind');
  for (const item of items) {
    if (!(await validItem(context, item))) throw new ProductError('invalid-item');
  }
  const { em, tenantId } = context;
  // Removed first: an item kept in the new list would otherwise meet itself in the unique key.
  em.remove(await em.find(ProductBundleItem, { bundle: bundle.id }));
  await em.flush();
  items.forEach(({ kind, refId }, position) => {
    em.create(ProductBundleItem, { tenantId, bundle, kind, refId, position });
  });
  await em.flush();
}

/**
 * Sets what a product of meetings gives (`wrong-kind` for the others). Who already has the product keeps what they
 * were given. The caller makes sure that the platform has the type.
 */
export async function setProductMeetings(
  context: TenantContext,
  productId: string,
  input: ProductMeetings,
): Promise<void> {
  const { typeId, count } = PRODUCT_MEETINGS_SCHEMA.parse(input);
  const product = await requireProduct(context, productId, { lock: true });
  if (product.kind !== 'meetings') throw new ProductError('wrong-kind');
  product.meetingTypeId = typeId;
  product.meetingCount = count;
  await context.em.flush();
}

/** Whether a product gives meetings of this type, so the type cannot be deleted. */
export const sellsMeetingsOf = async ({ em }: TenantContext, typeId: string): Promise<boolean> =>
  isId(typeId) && (await em.count(Product, { meetingTypeId: typeId })) > 0;

/** The bundles that hold a course or a product (for access through a bundle, ADR 0032). */
export async function bundlesContaining(
  { em }: TenantContext,
  item: { kind: 'course' | 'product'; refId: string },
): Promise<string[]> {
  if (!isId(item.refId)) return [];
  const rows = await em.find(
    ProductBundleItem,
    { kind: item.kind, refId: item.refId },
    { fields: ['bundle'], orderBy: { bundle: 'asc' } },
  );
  return rows.map((row) => row.bundle.id);
}

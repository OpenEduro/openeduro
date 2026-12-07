'use server';

import { withTenant } from '@openeduro/db';
import {
  FileError,
  abortUpload,
  completeUpload,
  getFile,
  signUploadPart,
  startUpload,
  type UploadTarget,
} from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import {
  ProductError,
  addProductFile,
  getProduct,
  moveProductFile,
  removeProductFile,
  renameProductFile,
  type ProductDetail,
} from '@openeduro/products';
import { PRODUCT_FILES_MAX } from '@openeduro/products/rules';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../../lib/bus';
import { getOrm } from '../../../../../../lib/db';
import { getStorage, usage } from '../../../../../../lib/media';
import { managedPlatform } from '../../../../../../lib/platform';
import { productFileNotice, type ProductFileNotice } from '../../../../../../lib/product-forms';

// Server actions of a file product's "Pliki produktu" (PLAN 3, mockup ProductEditor, tab "Zawartość"). They check who
// asks and the shape of what the client sent, call the files and products modules in the tenant's transaction and
// answer in a form the editor can show. The browser sends the bytes itself, in parts, with signed requests
// (ADR 0025); the files module checks the type and size again.

export type ProductFileResult<T = null> =
  { ok: true; value: T } | { ok: false; notice: ProductFileNotice };

const ID = z.string().max(100);
const PICKED = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });
const PART = z.object({ partNumber: z.number().int(), size: z.number().int() });
const PARTS = z
  .array(z.object({ partNumber: z.number().int(), etag: z.string().max(200) }))
  .max(10_000);

const UNEXPECTED: ProductFileResult<never> = { ok: false, notice: 'unexpected' };

const ok = <T>(value: T): ProductFileResult<T> => ({ ok: true, value });

/**
 * Runs `work` for the platform's file product in one tenant transaction. A refusal of a module becomes its notice;
 * anything unexpected is logged by its kind only (CLAUDE.md invariant 11). With `refresh`, the editor shows the
 * change once the transaction committed. `work` answers a refusal it must commit (a refused upload, which the files
 * module deletes) instead of throwing it.
 */
async function inFileProduct<T>(
  productId: unknown,
  work: (context: TenantContext, product: ProductDetail) => Promise<ProductFileResult<T>>,
  { refresh }: { refresh: boolean },
): Promise<ProductFileResult<T>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(productId);
  if (!tenantId || !id.success) return UNEXPECTED;
  let result: ProductFileResult<T>;
  try {
    result = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const product = await getProduct(context, id.data);
      if (!product) throw new ProductError('not-found');
      if (product.kind !== 'file') throw new ProductError('wrong-kind');
      return work(context, product);
    });
  } catch (error) {
    const notice = productFileNotice(error);
    if (notice === 'unexpected') {
      console.error(
        'A product file action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, notice };
  }
  if (refresh) revalidatePath(`/admin/products/${id.data}`);
  return result;
}

/** A pending upload of a product's file: another file of the platform is not found here. */
async function requireProductUpload(context: TenantContext, fileId: unknown): Promise<string> {
  const id = ID.safeParse(fileId);
  const file = id.success ? await getFile(context, id.data) : null;
  if (!file || file.purpose !== 'product') throw new FileError('not-found');
  return file.id;
}

/** "Przeciągnij plik lub wybierz z dysku": the upload starts; the browser then asks for each part. */
export async function startProductFileAction(
  productId: unknown,
  picked: unknown,
): Promise<ProductFileResult<string>> {
  const input = PICKED.safeParse(picked);
  if (!input.success) return UNEXPECTED;
  return inFileProduct(
    productId,
    async (context, product) => {
      // Refused before the upload rather than after it.
      if (product.files.length >= PRODUCT_FILES_MAX) throw new ProductError('too-many-files');
      const plan = await startUpload(context, getStorage(), usage, {
        purpose: 'product',
        ...input.data,
      });
      return plan.method === 'multipart' ? ok(plan.fileId) : UNEXPECTED;
    },
    { refresh: false },
  );
}

/** Signs one part of the file, for its fixed size. */
export async function signProductFilePartAction(
  productId: unknown,
  fileId: unknown,
  part: unknown,
): Promise<ProductFileResult<UploadTarget>> {
  const input = PART.safeParse(part);
  if (!input.success) return UNEXPECTED;
  return inFileProduct(
    productId,
    async (context) =>
      ok(
        await signUploadPart(
          context,
          getStorage(),
          await requireProductUpload(context, fileId),
          input.data,
        ),
      ),
    { refresh: false },
  );
}

/** A transfer that failed or was cancelled: what storage received of it is deleted. */
export async function abortProductFileAction(
  productId: unknown,
  fileId: unknown,
): Promise<ProductFileResult> {
  return inFileProduct(
    productId,
    async (context) => {
      await abortUpload(context, getStorage(), await requireProductUpload(context, fileId));
      return ok(null);
    },
    { refresh: false },
  );
}

/** All parts arrived: once the files module joins and accepts them, the file is the product's last one. */
export async function completeProductFileAction(
  productId: unknown,
  fileId: unknown,
  parts: unknown,
): Promise<ProductFileResult> {
  const input = PARTS.safeParse(parts);
  if (!input.success) return UNEXPECTED;
  return inFileProduct(
    productId,
    async (context, product) => {
      const id = await requireProductUpload(context, fileId);
      const completed = await completeUpload(context, getStorage(), id, input.data);
      // The refused file is already deleted: answer, so that the transaction commits.
      if (!completed.ok) return { ok: false, notice: 'invalidFile' };
      await addProductFile(context, product.id, { fileId: id });
      return ok(null);
    },
    { refresh: true },
  );
}

/** "Zmień nazwę": the name the file is shown under. */
export async function renameProductFileAction(
  productId: unknown,
  fileId: unknown,
  name: unknown,
): Promise<ProductFileResult> {
  const id = ID.safeParse(fileId);
  const input = z.string().max(1000).safeParse(name);
  if (!id.success || !input.success) return UNEXPECTED;
  return inFileProduct(
    productId,
    async (context, product) => {
      await renameProductFile(context, product.id, id.data, input.data);
      return ok(null);
    },
    { refresh: true },
  );
}

/** ↑ and ↓ next to a file: it moves to `index` of the product's files. */
export async function moveProductFileAction(
  productId: unknown,
  fileId: unknown,
  index: unknown,
): Promise<ProductFileResult> {
  const id = ID.safeParse(fileId);
  const to = z.number().int().safeParse(index);
  if (!id.success || !to.success) return UNEXPECTED;
  return inFileProduct(
    productId,
    async (context, product) => {
      await moveProductFile(context, product.id, id.data, to.data);
      return ok(null);
    },
    { refresh: true },
  );
}

/** "Usuń" next to a file; an active product keeps its last one (`lastFile`). */
export async function removeProductFileAction(
  productId: unknown,
  fileId: unknown,
): Promise<ProductFileResult> {
  const id = ID.safeParse(fileId);
  if (!id.success) return UNEXPECTED;
  const events = await getBus();
  return inFileProduct(
    productId,
    async (context, product) => {
      await removeProductFile(context, events, product.id, id.data);
      return ok(null);
    },
    { refresh: true },
  );
}

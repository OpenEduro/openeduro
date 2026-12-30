'use server';

import { setCourseCover } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { setCataloguePhoto } from '@openeduro/organization';
import {
  abortUpload,
  completeUpload,
  getFile,
  startUpload,
  type UploadTarget,
} from '@openeduro/files';
import { secretBoxFromEnv, type TenantContext } from '@openeduro/platform';
import { setProductCover } from '@openeduro/products';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../lib/bus';
import { coverTicket, coverUpload } from '../../../lib/cover-ticket';
import { getOrm } from '../../../lib/db';
import { getStorage, usage } from '../../../lib/media';
import { mediaNotice, type MediaResult } from '../../../lib/media-forms';
import { managedPlatform } from '../../../lib/platform';

// The cover of a product or course (ADR 0035): an image of the files module (purpose `image`, public under `/media`,
// ADR 0027) uploaded from the editor and set on the item; the old cover goes once nothing else uses it. The photo of
// the catalogue's header (ADR 0041) is uploaded the same way, from the brand settings.

const UNEXPECTED: MediaResult<never> = { ok: false, notice: 'unexpected' };
const PICKED = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });
const ITEM = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['course', 'product']), id: z.uuid() }),
  z.object({ kind: z.literal('catalogue') }),
]);

async function inCovers<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<MediaResult<T>>,
): Promise<MediaResult<T>> {
  try {
    const result = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    if (result.ok) {
      revalidatePath('/admin/products', 'layout');
      revalidatePath('/admin/courses', 'layout');
      revalidatePath('/admin/settings/brand');
    }
    return result;
  } catch (error) {
    const notice = mediaNotice(error);
    if (notice === 'unexpected') {
      console.error('A cover action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

async function setCover(
  context: TenantContext,
  item: z.infer<typeof ITEM>,
  fileId: string | null,
): Promise<void> {
  const events = await getBus();
  if (item.kind === 'catalogue') await setCataloguePhoto(context, events, fileId);
  else if (item.kind === 'product') await setProductCover(context, events, item.id, fileId);
  else await setCourseCover(context, events, item.id, fileId);
}

/**
 * "Wybierz okładkę": the signed request the browser sends the image with. Its `fileId` is a ticket (`coverTicket`):
 * only it completes or aborts this upload.
 */
export async function startCoverAction(
  picked: unknown,
): Promise<MediaResult<{ fileId: string; target: UploadTarget }>> {
  const tenantId = await managedPlatform();
  const input = PICKED.safeParse(picked);
  if (!tenantId || !input.success) return UNEXPECTED;
  return inCovers(tenantId, async (context) => {
    const plan = await startUpload(context, getStorage(), usage, {
      purpose: 'image',
      ...input.data,
    });
    if (plan.method !== 'single') return UNEXPECTED;
    const ticket = coverTicket(secretBoxFromEnv(), tenantId, plan.fileId);
    return { ok: true, value: { fileId: ticket, target: plan.target } };
  });
}

/** The image arrived: once the files module accepts it, it becomes the item's cover. */
export async function completeCoverAction(
  item: unknown,
  ticket: unknown,
): Promise<MediaResult<{ fileId: string }>> {
  const tenantId = await managedPlatform();
  const ref = ITEM.safeParse(item);
  const fileId = tenantId ? coverUpload(secretBoxFromEnv(), tenantId, ticket) : null;
  if (!tenantId || !ref.success || !fileId) return UNEXPECTED;
  // One transaction: an image that cannot become the cover (the item is gone) is not left ready and unowned.
  return inCovers(tenantId, async (context) => {
    // Only an image's upload is completed here, never another file of the platform.
    if ((await getFile(context, fileId))?.purpose !== 'image') return UNEXPECTED;
    const result = await completeUpload(context, getStorage(), fileId);
    if (!result.ok) return { ok: false, notice: 'invalidFile' };
    await setCover(context, ref.data, fileId);
    return { ok: true, value: { fileId } };
  });
}

/** A cancelled or failed transfer: storage keeps nothing of it. */
export async function abortCoverAction(ticket: unknown): Promise<MediaResult> {
  const tenantId = await managedPlatform();
  // Only a cover's own upload: never another pending file of the platform (a lesson file, a page image).
  const fileId = tenantId ? coverUpload(secretBoxFromEnv(), tenantId, ticket) : null;
  if (!tenantId || !fileId) return UNEXPECTED;
  return inCovers(tenantId, async (context) => {
    if ((await getFile(context, fileId))?.purpose !== 'image') return UNEXPECTED;
    await abortUpload(context, getStorage(), fileId);
    return { ok: true, value: null };
  });
}

/** "Usuń okładkę": the item shows its kind's icon again. */
export async function removeCoverAction(item: unknown): Promise<MediaResult> {
  const tenantId = await managedPlatform();
  const ref = ITEM.safeParse(item);
  if (!tenantId || !ref.success) return UNEXPECTED;
  return inCovers(tenantId, async (context) => {
    await setCover(context, ref.data, null);
    return { ok: true, value: null };
  });
}

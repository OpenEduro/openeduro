'use server';

import { createPlatformPage, updatePlatformPage } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import {
  abortUpload,
  completeUpload,
  getFile,
  startUpload,
  type UploadTarget,
} from '@openeduro/files';
import {
  PageError,
  attachPageImage,
  deletePage,
  getPage,
  listPageVersions,
  publishPage,
  restorePageVersion,
  savePageDraft,
  unpublishPage,
} from '@openeduro/pages';
import { PAGE_PATH_INPUT_MAX_LENGTH } from '@openeduro/pages/rules';
import type { TenantContext } from '@openeduro/platform';
import type { OfferView } from '@openeduro/theme-sdk/builder/offer';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import { getStorage, usage } from '../../../../../lib/media';
import { mediaNotice, type MediaResult } from '../../../../../lib/media-forms';
import {
  newPageErrors,
  newPagePayload,
  pageFailure,
  pageSettingsErrors,
  pageSettingsPayload,
  type PageFailure,
  type PageFieldErrors,
} from '../../../../../lib/page-forms';
import { itemView } from '../../../../../lib/page-offers';
import { managedPlatform, platformProfile } from '../../../../../lib/platform';

// Server actions of the page screens (PLAN 4, mockups PagesList and Builder): they check who asks and the shape of
// what the client sent, call the pages module in the tenant's transaction and answer in a form the screens can show.
// No business rules live here.

export type PageActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: PageFailure };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const ID = z.string();
const REVISION = z.number().int().nonnegative();
// Longer text is never a valid name or address: refused before any rule reads it.
const NAME = z.string().max(500);
const PATH = z.string().max(PAGE_PATH_INPUT_MAX_LENGTH);
/** A course or product, `course:<id>`; empty for none. */
const ITEM = z.string().max(60);
const SETTINGS_INPUT = z.object({ name: NAME, path: PATH, item: ITEM });
const NEW_PAGE_INPUT = SETTINGS_INPUT.extend({ template: z.string().max(20) });
const PICKED = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });

const UNEXPECTED: PageActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

function refused(fields: PageFieldErrors): PageActionResult<never> | null {
  return Object.keys(fields).length > 0 ? { ok: false, failure: { kind: 'fields', fields } } : null;
}

/** The pages that list pages: the list itself and the panel search. */
function revalidatePages(): void {
  revalidatePath('/admin/pages');
  revalidatePath('/admin/search');
}

/**
 * Runs `work` for the platform in one tenant transaction. A refusal of the module becomes its view; anything
 * unexpected is logged by its kind only (CLAUDE.md invariant 11).
 */
async function inPages<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<T>,
  { refresh = true }: { refresh?: boolean } = {},
): Promise<PageActionResult<T>> {
  try {
    const value = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    if (refresh) revalidatePages();
    return { ok: true, value };
  } catch (error) {
    const failure = pageFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('A pages action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

/** "Utwórz stronę" (mockup PagesList): answers with the new page's id; its text is in the platform's language. */
export async function createPageAction(values: unknown): Promise<PageActionResult<string>> {
  const tenantId = await managedPlatform();
  const input = NEW_PAGE_INPUT.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const invalid = refused(newPageErrors(input.data));
  if (invalid) return invalid;
  const language = (await platformProfile(tenantId)).locale ?? 'pl';
  return inPages(tenantId, (context) =>
    createPlatformPage(context, usage, newPagePayload(input.data, language)),
  );
}

/** "Ustawienia" of a page in the list: its name, its address and what it sells. */
export async function savePageSettingsAction(
  pageId: unknown,
  values: unknown,
): Promise<PageActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  const input = SETTINGS_INPUT.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const invalid = refused(pageSettingsErrors(input.data));
  if (invalid) return invalid;
  return inPages(tenantId, async (context) => {
    await updatePlatformPage(context, id.data, pageSettingsPayload(input.data));
    return null;
  });
}

/** "Usuń stronę", after its confirmation. */
export async function deletePageAction(pageId: unknown): Promise<PageActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  if (!tenantId || !id.success) return UNEXPECTED;
  const events = await getBus();
  return inPages(tenantId, async (context) => {
    await deletePage(context, events, id.data);
    return null;
  });
}

/** The builder's autosave: the draft with the revision the editor has. Nothing else is refreshed. */
export async function savePageDraftAction(
  pageId: unknown,
  revision: unknown,
  document: unknown,
): Promise<PageActionResult<{ revision: number; savedAt: string }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  const loaded = REVISION.safeParse(revision);
  if (!tenantId || !id.success || !loaded.success) return UNEXPECTED;
  return inPages(
    tenantId,
    async (context) => {
      const saved = await savePageDraft(context, id.data, { revision: loaded.data, document });
      return { revision: saved.revision, savedAt: saved.savedAt.toISOString() };
    },
    { refresh: false },
  );
}

/**
 * The draft and its revision as the server has them: the builder asks after a save whose answer was lost, to tell
 * whether that save arrived.
 */
export async function pageDraftAction(
  pageId: unknown,
): Promise<PageActionResult<{ revision: number; draft: unknown }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inPages(
    tenantId,
    async (context) => {
      const page = await getPage(context, id.data);
      if (!page) throw new PageError('not-found');
      return { revision: page.revision, draft: page.draft };
    },
    { refresh: false },
  );
}

/** A course or product an offer in the builder was set to, as the page shows it now (ADR 0043). */
export async function offerViewAction(item: unknown): Promise<PageActionResult<OfferView | null>> {
  const tenantId = await managedPlatform();
  const name = ITEM.safeParse(item);
  if (!tenantId || !name.success) return UNEXPECTED;
  const language = (await platformProfile(tenantId)).locale ?? 'pl';
  return inPages(tenantId, (context) => itemView(context, name.data, { language, preview: true }), {
    refresh: false,
  });
}

/** "Opublikuj" and "Wycofaj publikację" in the builder. */
export async function setPagePublishedAction(
  pageId: unknown,
  published: unknown,
): Promise<PageActionResult<{ publishedAt: string | null; revision: number | null }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  const publish = z.boolean().safeParse(published);
  if (!tenantId || !id.success || !publish.success) return UNEXPECTED;
  return inPages(tenantId, async (context) => {
    if (!publish.data) {
      await unpublishPage(context, id.data);
      return { publishedAt: null, revision: null };
    }
    const { publishedAt, revision } = await publishPage(context, id.data);
    return { publishedAt: publishedAt.toISOString(), revision };
  });
}

/** "Historia wersji": the published versions, newest first. */
export async function pageVersionsAction(
  pageId: unknown,
): Promise<PageActionResult<{ id: string; number: number; publishedAt: string; live: boolean }[]>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inPages(
    tenantId,
    async (context) =>
      (await listPageVersions(context, id.data)).map((version) => ({
        ...version,
        publishedAt: version.publishedAt.toISOString(),
      })),
    { refresh: false },
  );
}

/** "Przywróć" a version into the draft; the editor reloads the page afterwards. */
export async function restorePageVersionAction(
  pageId: unknown,
  versionId: unknown,
  revision: unknown,
): Promise<PageActionResult<{ revision: number; savedAt: string }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  const version = ID.safeParse(versionId);
  const loaded = REVISION.safeParse(revision);
  if (!tenantId || !id.success || !version.success || !loaded.success) return UNEXPECTED;
  return inPages(tenantId, async (context) => {
    const saved = await restorePageVersion(context, id.data, version.data, loaded.data);
    return { revision: saved.revision, savedAt: saved.savedAt.toISOString() };
  });
}

// ---- Images ----------------------------------------------------------------------------------------------------

const MEDIA_UNEXPECTED: MediaResult<never> = { ok: false, notice: 'unexpected' };

async function inImages<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<MediaResult<T>>,
): Promise<MediaResult<T>> {
  try {
    return await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const notice = mediaNotice(error);
    if (notice === 'unexpected') {
      console.error('A page image action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

/** "Wybierz obraz" in an image's field: the signed request the browser sends the image with. */
export async function startPageImageAction(
  picked: unknown,
): Promise<MediaResult<{ fileId: string; target: UploadTarget }>> {
  const tenantId = await managedPlatform();
  const input = PICKED.safeParse(picked);
  if (!tenantId || !input.success) return MEDIA_UNEXPECTED;
  return inImages(tenantId, async (context) => {
    const plan = await startUpload(context, getStorage(), usage, {
      purpose: 'image',
      ...input.data,
    });
    if (plan.method !== 'single') return MEDIA_UNEXPECTED;
    return { ok: true, value: { fileId: plan.fileId, target: plan.target } };
  });
}

/** The image arrived: once the files module accepts it, it becomes one of the page's images, with its size. */
export async function completePageImageAction(
  pageId: unknown,
  fileId: unknown,
): Promise<MediaResult<{ fileId: string; width: number; height: number }>> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(pageId);
  const file = ID.safeParse(fileId);
  if (!tenantId || !id.success || !file.success) return MEDIA_UNEXPECTED;
  // One transaction: an image that cannot become the page's (the page is gone) is not left ready and unowned.
  return inImages(tenantId, async (context) => {
    // Only an image's upload is completed here, never another file of the platform.
    if ((await getFile(context, file.data))?.purpose !== 'image') return MEDIA_UNEXPECTED;
    const result = await completeUpload(context, getStorage(), file.data);
    // The refused file is already deleted: answer, so that the transaction commits.
    if (!result.ok) return { ok: false, notice: 'invalidFile' };
    return { ok: true, value: await attachPageImage(context, id.data, file.data) };
  });
}

/** A cancelled or failed transfer: storage keeps nothing of it. */
export async function abortPageImageAction(fileId: unknown): Promise<MediaResult> {
  const tenantId = await managedPlatform();
  const file = ID.safeParse(fileId);
  if (!tenantId || !file.success) return MEDIA_UNEXPECTED;
  return inImages(tenantId, async (context) => {
    await abortUpload(context, getStorage(), file.data);
    return { ok: true, value: null };
  });
}

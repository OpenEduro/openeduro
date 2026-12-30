import { randomUUID } from 'node:crypto';
import { LockMode, UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import { FileError, discardFile, readyImages } from '@openeduro/files';
import {
  documentImages,
  withImageSizes,
  type PageDocument,
} from '@openeduro/page-document/document';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import type {
  EventBus,
  SearchHit,
  SearchOptions,
  TenantContext,
  UsageGate,
} from '@openeduro/platform';
import { validatePageDocument } from '@openeduro/theme-sdk/installed';
import { z } from 'zod';
import { Page, PageImage, PageVersion } from './entity';
import { PageError, assertId } from './errors';
import {
  PAGE_VERSIONS_KEPT,
  normalizePagePath,
  pagePathProblem,
  searchKey,
  type PageItem,
  type PageStatus,
} from './rules';
import {
  NEW_PAGE_SCHEMA,
  PAGE_SETTINGS_SCHEMA,
  SAVE_DRAFT_SCHEMA,
  type NewPageInput,
  type PageSettingsInput,
  type SaveDraftInput,
} from './schemas';
import { templateDocument } from './templates';

type PageRow = InferEntity<typeof Page>;

export interface PageSummary {
  id: string;
  name: string;
  path: string;
  status: PageStatus;
  publishedAt: Date | null;
  draftSavedAt: Date;
  /** The course or product the page sells (ADR 0043). */
  item: PageItem | null;
}

export interface PageDetail extends PageSummary {
  /** The draft's save count; the editor sends it back, so a stale save is refused. */
  revision: number;
  draft: PageDocument;
  published: { versionId: string; publishedAt: Date } | null;
}

export interface PageVersionSummary {
  id: string;
  number: number;
  publishedAt: Date;
  /** The version visitors see now. */
  live: boolean;
}

/** What a visitor gets: the published version with its compiled stylesheet. */
export interface PublishedPage {
  id: string;
  versionId: string;
  name: string;
  path: string;
  /** The course or product the page sells (ADR 0043). */
  item: PageItem | null;
  document: PageDocument;
  css: string;
  publishedAt: Date;
}

/** Most pages on one page of the list. */
export const LIST_PAGE_SIZE_MAX = 100;

const LIST_SCHEMA = z.object({
  query: z.string().optional(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(LIST_PAGE_SIZE_MAX),
});

function statusOf(page: PageRow): PageStatus {
  if (!page.publishedVersionId) return 'draft';
  return page.revision > (page.publishedRevision ?? 0) ? 'changed' : 'published';
}

const itemOf = (page: PageRow): PageItem | null =>
  page.itemKind && page.itemId ? { kind: page.itemKind, id: page.itemId } : null;

function summaryOf(page: PageRow): PageSummary {
  return {
    id: page.id,
    name: page.name,
    path: page.path,
    status: statusOf(page),
    publishedAt: page.publishedAt ?? null,
    draftSavedAt: page.draftSavedAt,
    item: itemOf(page),
  };
}

/** A NUL cannot be in a name, and PostgreSQL refuses it in a text parameter: such a query matches nothing. */
const matchesNothing = (query: string) => query.includes('\u0000');

/** `query` as plain text for ILIKE: `%`, `_` and `\` lose their meaning. */
const containsPattern = (query: string) => `%${searchKey(query).replace(/[\\%_]/g, '\\$&')}%`;

/** The page, locked for this transaction when it is about to change; `not-found` for any other id. */
async function requirePage(
  { em }: TenantContext,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<PageRow> {
  assertId(id);
  const page = await em.findOne(Page, { id }, lock ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {});
  if (!page) throw new PageError('not-found');
  return page;
}

async function assertPathFree({ em }: TenantContext, path: string, exceptId?: string) {
  const taken = await em.count(Page, { path, ...(exceptId ? { id: { $ne: exceptId } } : {}) });
  if (taken > 0) throw new PageError('path-taken');
}

async function assertItemFree({ em }: TenantContext, item: PageItem | null, exceptId?: string) {
  if (!item) return;
  const taken = await em.count(Page, {
    itemId: item.id,
    ...(exceptId ? { id: { $ne: exceptId } } : {}),
  });
  if (taken > 0) throw new PageError('item-taken');
}

/** Flushes, turning a lost race for the same address or item into its refusal. */
async function flushPage({ em }: TenantContext): Promise<void> {
  try {
    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) {
      throw new PageError(error.message.includes('item_id') ? 'item-taken' : 'path-taken');
    }
    throw error;
  }
}

/** Page images are released by one transaction at a time, so none is discarded while another page takes it. */
async function lockImages({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `pages-images:${tenantId}`,
  ]);
}

/**
 * Creates a draft page from a template, in the platform's language. The usage gate is asked first, in the same
 * transaction (ADR 0018).
 */
export async function createPage(
  context: TenantContext,
  usage: UsageGate,
  input: NewPageInput,
): Promise<string> {
  const data = NEW_PAGE_SCHEMA.parse(input);
  await usage.assertCanCreate(context, 'page');
  await assertPathFree(context, data.path);
  await assertItemFree(context, data.item);
  const page = context.em.create(Page, {
    tenantId: context.tenantId,
    name: data.name,
    searchKey: searchKey(data.name),
    path: data.path,
    itemKind: data.item?.kind ?? null,
    itemId: data.item?.id ?? null,
    draft: templateDocument(
      data.template,
      data.language,
      data.name,
      data.item ? data.itemTitle : undefined,
    ),
    revision: 0,
    draftSavedAt: new Date(),
    publishedVersionId: null,
    publishedAt: null,
    publishedRevision: null,
  });
  await flushPage(context);
  return page.id;
}

/** The page with its draft, or null when the platform has no such page. */
export async function getPage(context: TenantContext, id: string): Promise<PageDetail | null> {
  const page = await requirePage(context, id).catch((error: unknown) => {
    if (error instanceof PageError) return null;
    throw error;
  });
  if (!page) return null;
  return {
    ...summaryOf(page),
    revision: page.revision,
    draft: page.draft,
    published:
      page.publishedVersionId && page.publishedAt
        ? { versionId: page.publishedVersionId, publishedAt: page.publishedAt }
        : null,
  };
}

/** The platform's pages by name or address (compared without case or diacritics), a page at a time. */
export async function listPages(
  context: TenantContext,
  options: { query?: string; page: number; pageSize: number },
): Promise<{ pages: PageSummary[]; total: number }> {
  const { query, page, pageSize } = LIST_SCHEMA.parse(options);
  if (query && matchesNothing(query)) return { pages: [], total: 0 };
  const trimmed = query?.trim();
  const where = trimmed
    ? {
        $or: [
          { searchKey: { $ilike: containsPattern(trimmed) } },
          { path: { $ilike: containsPattern(trimmed) } },
        ],
      }
    : {};
  const [rows, total] = await context.em.findAndCount(Page, where, {
    orderBy: { searchKey: 'asc', id: 'asc' },
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return { pages: rows.map(summaryOf), total };
}

/** The panel search (`/admin/search`): pages by name or address. */
export async function searchPages(
  context: TenantContext,
  query: string,
  { limit }: SearchOptions,
): Promise<SearchHit[]> {
  const { pages } = await listPages(context, { query, page: 1, pageSize: limit });
  return pages.map((page) => ({ kind: 'page', id: page.id, title: page.name }));
}

/**
 * Renames the page, moves it to another free address or changes what it sells; a published page changes with it.
 */
export async function updatePageSettings(
  context: TenantContext,
  id: string,
  input: PageSettingsInput,
): Promise<void> {
  const data = PAGE_SETTINGS_SCHEMA.parse(input);
  const page = await requirePage(context, id, { lock: true });
  await assertPathFree(context, data.path, page.id);
  page.name = data.name;
  page.searchKey = searchKey(data.name);
  page.path = data.path;
  if (data.item !== undefined) {
    await assertItemFree(context, data.item, page.id);
    page.itemKind = data.item?.kind ?? null;
    page.itemId = data.item?.id ?? null;
  }
  await flushPage(context);
}

/** The document with its images at their files' sizes; `invalid-image` for an image not uploaded for this page. */
async function withCheckedImages(
  context: TenantContext,
  pageId: string,
  document: PageDocument,
): Promise<PageDocument> {
  const ids = documentImages(document);
  if (ids.length === 0) return document;
  const own = await context.em.count(PageImage, { page: pageId, fileId: { $in: ids } });
  const files = await readyImages(context, ids);
  if (own !== ids.length || files.length !== ids.length) throw new PageError('invalid-image');
  return withImageSizes(
    document,
    new Map(files.map(({ id, width, height }) => [id, { width: width ?? 1, height: height ?? 1 }])),
  );
}

/**
 * Saves the draft from the editor (autosave). It is refused when it was loaded before the latest save (`conflict`,
 * e.g. another tab), when the document fails the check (`invalid-document`), or for an image that is not one of the
 * page's (`invalid-image`).
 */
export async function savePageDraft(
  context: TenantContext,
  id: string,
  input: SaveDraftInput,
): Promise<{ revision: number; savedAt: Date }> {
  const data = SAVE_DRAFT_SCHEMA.parse(input);
  const page = await requirePage(context, id, { lock: true });
  if (page.revision !== data.revision) throw new PageError('conflict');
  const check = validatePageDocument(data.document);
  if (!check.ok) throw new PageError('invalid-document', check.problems);
  page.draft = await withCheckedImages(context, page.id, check.document);
  page.revision += 1;
  page.draftSavedAt = new Date();
  await context.em.flush();
  return { revision: page.revision, savedAt: page.draftSavedAt };
}

/**
 * Makes an uploaded image one of the page's: only such images may be shown on it. Its size, as the files module
 * measured it, is returned for the editor.
 */
export async function attachPageImage(
  context: TenantContext,
  id: string,
  fileId: string,
): Promise<{ fileId: string; width: number; height: number }> {
  const page = await requirePage(context, id);
  const [file] = await readyImages(context, [fileId]);
  if (!file?.width || !file.height) throw new PageError('invalid-image');
  await lockImages(context);
  const { em, tenantId } = context;
  if ((await em.count(PageImage, { page: page.id, fileId })) === 0) {
    em.create(PageImage, { tenantId, page, fileId });
    await em.flush();
  }
  return { fileId, width: file.width, height: file.height };
}

/**
 * Publishes the draft as a new version, its stylesheet compiled once (ADR 0026, 0027), and keeps the newest 20
 * versions. A draft already published as it is gets no new version. Answers with the draft's revision it published,
 * so the editor knows whether a later save is still to publish.
 */
export async function publishPage(
  context: TenantContext,
  id: string,
): Promise<{ number: number; publishedAt: Date; revision: number }> {
  const page = await requirePage(context, id, { lock: true });
  const { em, tenantId } = context;
  // The same draft again (a second tab, a repeated request): its version is already live.
  if (page.publishedVersionId && page.publishedRevision === page.revision) {
    const live = await em.findOne(PageVersion, { id: page.publishedVersionId });
    if (live) {
      return {
        number: live.number,
        publishedAt: page.publishedAt ?? live.createdAt,
        revision: page.revision,
      };
    }
  }
  const check = validatePageDocument(page.draft);
  if (!check.ok) throw new PageError('invalid-document', check.problems);
  const last = await em.findOne(PageVersion, { page: page.id }, { orderBy: { number: 'desc' } });
  const number = (last?.number ?? 0) + 1;
  const versionId = randomUUID();
  const publishedAt = new Date();
  em.create(PageVersion, {
    id: versionId,
    tenantId,
    page,
    number,
    document: check.document,
    css: compilePageCss(check.document),
    createdAt: publishedAt,
  });
  page.publishedVersionId = versionId;
  page.publishedAt = publishedAt;
  page.publishedRevision = page.revision;
  await em.flush();
  const old = await em.find(
    PageVersion,
    { page: page.id },
    { orderBy: { number: 'desc' }, offset: PAGE_VERSIONS_KEPT },
  );
  if (old.length > 0) {
    em.remove(old);
    await em.flush();
  }
  return { number, publishedAt, revision: page.revision };
}

/** Takes the page off its address; its versions stay, to publish again. */
export async function unpublishPage(context: TenantContext, id: string): Promise<void> {
  const page = await requirePage(context, id, { lock: true });
  page.publishedVersionId = null;
  page.publishedAt = null;
  page.publishedRevision = null;
  await context.em.flush();
}

/** The page's published versions, newest first. */
export async function listPageVersions(
  context: TenantContext,
  id: string,
): Promise<PageVersionSummary[]> {
  const page = await requirePage(context, id);
  const versions = await context.em.find(
    PageVersion,
    { page: page.id },
    { orderBy: { number: 'desc' }, fields: ['id', 'number', 'createdAt'] },
  );
  return versions.map((version) => ({
    id: version.id,
    number: version.number,
    publishedAt: version.createdAt,
    live: version.id === page.publishedVersionId,
  }));
}

/** Copies a published version into the draft (a new save, refused from a stale editor like any other). */
export async function restorePageVersion(
  context: TenantContext,
  id: string,
  versionId: string,
  revision: number,
): Promise<{ revision: number; savedAt: Date }> {
  const page = await requirePage(context, id, { lock: true });
  if (page.revision !== revision) throw new PageError('conflict');
  assertId(versionId);
  const version = await context.em.findOne(PageVersion, { id: versionId, page: page.id });
  if (!version) throw new PageError('not-found');
  page.draft = version.document;
  page.revision += 1;
  page.draftSavedAt = new Date();
  await context.em.flush();
  return { revision: page.revision, savedAt: page.draftSavedAt };
}

/**
 * Deletes the page with its versions; its images that no other page has are discarded (the files module deletes them
 * from storage in the background).
 */
export async function deletePage(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  const page = await requirePage(context, id, { lock: true });
  await lockImages(context);
  const { em } = context;
  const images = await em.find(PageImage, { page: page.id });
  em.remove(page);
  await em.flush();
  for (const fileId of new Set(images.map((image) => image.fileId))) {
    if ((await em.count(PageImage, { fileId })) > 0) continue;
    await discardFile(context, events, fileId).catch((error: unknown) => {
      // Already discarded or never there: nothing left to release.
      if (!(error instanceof FileError && error.code === 'not-found')) throw error;
    });
  }
}

/** The page published at `path` (as a visitor typed it), or null. */
export async function getPublishedPage(
  context: TenantContext,
  path: string,
): Promise<PublishedPage | null> {
  const normalized = normalizePagePath(path.slice(0, 1000));
  if (pagePathProblem(normalized) !== null) return null;
  const { em } = context;
  const page = await em.findOne(Page, { path: normalized, publishedVersionId: { $ne: null } });
  if (!page?.publishedVersionId || !page.publishedAt) return null;
  const version = await em.findOne(PageVersion, { id: page.publishedVersionId });
  if (!version) return null;
  return {
    id: page.id,
    versionId: version.id,
    name: page.name,
    path: page.path,
    item: itemOf(page),
    document: version.document,
    css: version.css,
    publishedAt: page.publishedAt,
  };
}

/** The platform's published pages for its sitemap, by address; `noindex` pages are marked, not left out. */
export async function listPublishedPages(
  context: TenantContext,
): Promise<{ path: string; publishedAt: Date; noindex: boolean }[]> {
  const { em } = context;
  const pages = await em.find(
    Page,
    { publishedVersionId: { $ne: null } },
    { orderBy: { path: 'asc' } },
  );
  const versions = await em.find(PageVersion, {
    id: {
      $in: pages.flatMap((page) => (page.publishedVersionId ? [page.publishedVersionId] : [])),
    },
  });
  const noindex = new Map(
    versions.map((version) => [version.id, version.document.root.props.noindex === true]),
  );
  return pages.flatMap((page) =>
    page.publishedVersionId && page.publishedAt
      ? [
          {
            path: page.path,
            publishedAt: page.publishedAt,
            noindex: noindex.get(page.publishedVersionId) ?? false,
          },
        ]
      : [],
  );
}

/** The published page of each course and product that has one (ADR 0043). */
export async function listItemPages({
  em,
}: TenantContext): Promise<(PageItem & { path: string })[]> {
  const pages = await em.find(
    Page,
    { publishedVersionId: { $ne: null }, itemId: { $ne: null } },
    { orderBy: { path: 'asc' }, fields: ['itemKind', 'itemId', 'path'] },
  );
  return pages.flatMap(({ itemKind, itemId, path }) =>
    itemKind && itemId ? [{ kind: itemKind, id: itemId, path }] : [],
  );
}

export interface ExportedPage extends PageSummary {
  draft: PageDocument;
  versions: { number: number; publishedAt: Date; document: PageDocument }[];
}

/** Every page with its draft and published versions, for the platform's data export (ADR 0015). */
export async function exportPages(context: TenantContext): Promise<ExportedPage[]> {
  const { em } = context;
  const pages = await em.find(Page, {}, { orderBy: { searchKey: 'asc', id: 'asc' } });
  const versions = await em.find(
    PageVersion,
    { page: { $in: pages.map((page) => page.id) } },
    { orderBy: { number: 'desc' } },
  );
  const byPage = Map.groupBy(versions, (version) => version.page.id);
  return pages.map((page) => ({
    ...summaryOf(page),
    draft: page.draft,
    versions: (byPage.get(page.id) ?? []).map((version) => ({
      number: version.number,
      publishedAt: version.createdAt,
      document: version.document,
    })),
  }));
}

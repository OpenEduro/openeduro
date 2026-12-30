import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { PageDocument } from '@openeduro/page-document/document';
import { PAGE_NAME_MAX_LENGTH, PAGE_PATH_MAX_LENGTH, type PageItem } from './rules';

/**
 * A page (ADR 0027): its name and address, its draft as the editor saved it, and which version is published. The
 * address is unique on the platform. `revision` counts the draft's saves, so a save from a stale editor is refused.
 */
export const Page = defineEntity({
  name: 'Page',
  tableName: 'page',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'path'] }, { properties: ['tenantId', 'itemId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    name: p.string().length(PAGE_NAME_MAX_LENGTH),
    /** The name as search compares it (`searchKey`), kept in step with the name. */
    searchKey: p.string().length(PAGE_NAME_MAX_LENGTH),
    path: p.string().length(PAGE_PATH_MAX_LENGTH),
    /** The course or product the page sells (ADR 0043), one page each; both null for any other page. */
    itemKind: p.string().$type<PageItem['kind']>().length(10).nullable(),
    itemId: p.uuid().nullable(),
    /** Checked with `validateDocument` whenever it is saved. */
    draft: p.json<PageDocument>(),
    revision: p.integer(),
    draftSavedAt: p.datetime(),
    /** The version visitors see; null when the page is not published. */
    publishedVersionId: p.uuid().nullable(),
    publishedAt: p.datetime().nullable(),
    /** The draft's revision that was published: a later one means changes not published yet. */
    publishedRevision: p.integer().nullable(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * A published version: the draft as it was published, with its stylesheet compiled once (ADR 0026), so a visit
 * never parses the page's CSS. The newest 20 are kept.
 */
export const PageVersion = defineEntity({
  name: 'PageVersion',
  tableName: 'page_version',
  ...tenantScoped,
  uniques: [{ properties: ['page', 'number'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    page: () => p.manyToOne(Page).deleteRule('cascade').index(),
    number: p.integer(),
    document: p.json<PageDocument>(),
    css: p.text(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});

/**
 * An image uploaded for a page (files module, by id). It stays while the page exists, whether its draft or a version
 * still shows it or not, so undo and restoring a version always find it; deleting the page releases it.
 */
export const PageImage = defineEntity({
  name: 'PageImage',
  tableName: 'page_image',
  ...tenantScoped,
  uniques: [{ properties: ['page', 'fileId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    page: () => p.manyToOne(Page).deleteRule('cascade').index(),
    fileId: p.uuid().index(),
  },
});

/**
 * The theme of a platform's pages (Theme SDK, ADR 0040), one row per tenant once the creator chose one. Kept apart from
 * the pages: it is no part of a published version, so changing it changes published pages at once.
 */
export const PageTheme = defineEntity({
  name: 'PageTheme',
  tableName: 'page_theme',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    theme: p.string().length(40),
  },
});

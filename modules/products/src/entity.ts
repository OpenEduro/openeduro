import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import {
  CATALOG_VIEW_NAME_MAX_LENGTH,
  CATALOG_VIEW_QUERY_MAX_LENGTH,
  CLAIM_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_FILE_NAME_MAX_LENGTH,
  PRODUCT_SLUG_MAX_LENGTH,
  PRODUCT_TITLE_MAX_LENGTH,
} from './rules';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/**
 * A product (PLAN 3): downloadable files, a bundle or 1:1 meetings, sold at a price in minor units with its currency (invariant 8),
 * 0 being free. Its address is unique among the platform's products.
 */
export const Product = defineEntity({
  name: 'Product',
  tableName: 'product',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'slug'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    kind: p.string().length(16),
    title: p.string().length(PRODUCT_TITLE_MAX_LENGTH),
    slug: p.string().length(PRODUCT_SLUG_MAX_LENGTH),
    /** The title as search compares it (`searchKey` of courses), kept in step with the title. */
    searchKey: p.string().length(PRODUCT_TITLE_MAX_LENGTH),
    description: p.string().length(PRODUCT_DESCRIPTION_MAX_LENGTH).nullable(),
    status: p.string().length(16),
    /** Null while the product has no price. */
    priceAmount: p.integer().nullable(),
    priceCurrency: p.string().length(3).nullable(),
    compareAtAmount: p.integer().nullable(),
    installments: p.integer().nullable(),
    leadMagnet: p.boolean().default(false),
    requireConfirmation: p.boolean().default(true),
    saleStartsAt: p.datetime().nullable(),
    saleEndsAt: p.datetime().nullable(),
    /** The cover: an image of the files module, by id (ADR 0035). Shared by duplicates, so discarded only unused. */
    coverFileId: p.uuid().nullable().index(),
    /** Rich text HTML, kept only after the allowlist (ADR 0022, 0035). */
    longDescription: p.text().nullable(),
    /** Archived: sells no more and leaves the list's default view; access stays (ADR 0035). */
    archivedAt: p.datetime().nullable(),
    /** A lower price for a time, in the price's currency (ADR 0035); all three set or none. */
    promoAmount: p.integer().nullable(),
    promoStartsAt: p.datetime().nullable(),
    promoEndsAt: p.datetime().nullable(),
    /** How many meetings of which type (booking module, by id) a product of meetings gives (ADR 0058). */
    meetingCount: p.integer().nullable(),
    meetingTypeId: p.uuid().nullable(),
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

/** A file of a file product (files module, by id), in the product's order, shown under its own name. */
export const ProductFile = defineEntity({
  name: 'ProductFile',
  tableName: 'product_file',
  ...tenantScoped,
  uniques: [{ properties: ['product', 'fileId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    product: () => p.manyToOne(Product).deleteRule('cascade'),
    fileId: p.uuid().index(),
    name: p.string().length(PRODUCT_FILE_NAME_MAX_LENGTH),
    position: p.integer(),
  },
});

/** A course (courses module, by id) or a file product of a bundle, in the bundle's order. */
export const ProductBundleItem = defineEntity({
  name: 'ProductBundleItem',
  tableName: 'product_bundle_item',
  ...tenantScoped,
  uniques: [{ properties: ['bundle', 'kind', 'refId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    bundle: () => p.manyToOne(Product).deleteRule('cascade'),
    kind: p.string().length(16),
    refId: p.uuid(),
    position: p.integer(),
  },
});

/**
 * A user's access to a product: bought, given by the creator or claimed for free. The user (a Better Auth user) is
 * referenced by id only. A purchase nothing pays for any more ends it (`accessUntil`).
 */
export const ProductAccess = defineEntity({
  name: 'ProductAccess',
  tableName: 'product_access',
  ...tenantScoped,
  uniques: [{ properties: ['product', 'userId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    product: () => p.manyToOne(Product).deleteRule('cascade'),
    userId: p.uuid().index(),
    source: p.string().length(16),
    grantedAt: p.datetime(),
    /** The end of access; null is access without an end. */
    accessUntil: p.datetime().nullable(),
  },
});

/**
 * A claim of a free product by email. With double opt-in it waits for its link: only the link token's SHA-256 is
 * kept, valid until `expiresAt`, used once (`confirmedAt`). Claims also count towards the hourly limit per email.
 */
export const ProductFreeClaim = defineEntity({
  name: 'ProductFreeClaim',
  tableName: 'product_free_claim',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'tokenHash'] }],
  indexes: [{ properties: ['product', 'email', 'createdAt'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    product: () => p.manyToOne(Product).deleteRule('cascade'),
    email: p.string().length(EMAIL_MAX_LENGTH),
    name: p.string().length(CLAIM_NAME_MAX_LENGTH),
    tokenHash: p.string().length(64).nullable(),
    expiresAt: p.datetime().nullable(),
    confirmedAt: p.datetime().nullable(),
    createdAt: p.datetime(),
  },
});

/**
 * A person's saved view of the products list (ADR 0035): a name and the list's query string, never row data. The
 * person (a Better Auth user) is referenced by id only; views are their own, not the team's.
 */
export const CatalogView = defineEntity({
  name: 'CatalogView',
  tableName: 'catalog_view',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'userId', 'name'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    userId: p.uuid().index(),
    name: p.string().length(CATALOG_VIEW_NAME_MAX_LENGTH),
    query: p.string().length(CATALOG_VIEW_QUERY_MAX_LENGTH),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});

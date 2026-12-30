import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/**
 * A platform's settings from onboarding, one row per tenant (ADR 0014). The organization itself (name, address)
 * lives in Better Auth's `auth` schema; this module never reads it.
 */
export const OrganizationProfile = defineEntity({
  name: 'OrganizationProfile',
  tableName: 'organization_profile',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    role: p.string().length(16).nullable(),
    roleOther: p.string().length(60).nullable(),
    offers: p.json<string[]>().nullable(),
    origin: p.string().length(16).nullable(),
    locale: p.string().length(16).nullable(),
    currency: p.string().length(3).nullable(),
    timeZone: p.string().length(64).nullable(),
    brandColor: p.string().length(7).nullable(),
    /** The logo in the files module (ADR 0025). */
    logoFileId: p.uuid().nullable(),
    /** The catalogue's header (mockup Storefront, ADR 0041): a public image of the files module and two texts. */
    cataloguePhotoFileId: p.uuid().nullable(),
    catalogueHeadline: p.string().length(100).nullable(),
    catalogueTagline: p.string().length(160).nullable(),
    setupListHiddenAt: p.datetime().nullable(),
    /** When the scheduled deletion of the platform runs (ADR 0015); null when none is scheduled. */
    deletionDueAt: p.datetime().nullable(),
  },
});

/** Who sells on the platform, for invoices and receipts (step "Dane do faktur", ADR 0014). One row per tenant. */
export const OrganizationSeller = defineEntity({
  name: 'OrganizationSeller',
  tableName: 'organization_seller',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    kind: p.string().length(16),
    name: p.string().length(200),
    taxId: p.string().length(10).nullable(),
    vatStatus: p.string().length(16),
    street: p.string().length(120),
    postalCode: p.string().length(16),
    city: p.string().length(80),
  },
});

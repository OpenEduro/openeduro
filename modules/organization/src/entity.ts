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
  },
});

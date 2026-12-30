import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import { CONSENT_TEXT_MAX, LEGAL_ADDRESS_MAX, type LegalLink } from './rules';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/** The creator's terms and privacy policy (ADR 0042): `https://…` or the path of a published page. One row per tenant. */
export const LegalLinks = defineEntity({
  name: 'LegalLinks',
  tableName: 'legal_links',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    terms: p.string().length(LEGAL_ADDRESS_MAX).nullable(),
    privacy: p.string().length(LEGAL_ADDRESS_MAX).nullable(),
  },
});

/**
 * One consent as it was given (ADR 0042). The person is referenced by id only (Better Auth); the text is what they saw,
 * so it proves the consent after the app's texts change.
 */
export const Consent = defineEntity({
  name: 'Consent',
  tableName: 'consent',
  ...tenantScoped,
  indexes: [
    { properties: ['tenantId', 'userId'] },
    { properties: ['tenantId', 'orderId'] },
    { properties: ['tenantId', 'heldFor'] },
  ],
  properties: {
    id: id(),
    ...tenantProperties,
    /** Null while the emailed link is not confirmed (`heldFor`). */
    userId: p.uuid().nullable(),
    /** `terms`, `withdrawal` or `marketing`. */
    kind: p.string().length(16),
    text: p.string().length(CONSENT_TEXT_MAX),
    links: p.json<LegalLink[]>(),
    locale: p.string().length(16),
    /** `checkout`, `free-claim` or `account`. */
    source: p.string().length(16),
    /** The payments module's order it was given for. */
    orderId: p.uuid().nullable(),
    /** The hash of the emailed link's token that confirms it. */
    heldFor: p.string().length(64).nullable(),
    givenAt: p.datetime(),
    /** When the emailed link confirmed it; null when it needed none. */
    confirmedAt: p.datetime().nullable(),
    withdrawnAt: p.datetime().nullable(),
  },
});

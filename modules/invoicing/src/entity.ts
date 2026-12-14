import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());
const createdAt = () =>
  p
    .datetime()
    .defaultRaw('current_timestamp')
    .onCreate(() => new Date());
const updatedAt = () =>
  p
    .datetime()
    .defaultRaw('current_timestamp')
    .onCreate(() => new Date())
    .onUpdate(() => new Date());

/**
 * The platform's invoicing service (ADR 0033), one at a time. Its keys are sealed with ENCRYPTION_KEY, bound to the
 * platform and the service; the account (Fakturownia's prefix, wFirma's company id) and inFakt's sandbox are not
 * secret and are shown in the settings.
 */
export const InvoicingConnection = defineEntity({
  name: 'InvoicingConnection',
  tableName: 'invoicing_connection',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    provider: p.string().length(16),
    account: p.string().length(63).nullable(),
    sandbox: p.boolean().default(false),
    credentials: p.text(),
    verifiedAt: p.datetime(),
    updatedAt: updatedAt(),
  },
});

/** The platform's VAT settings: the default rate of its sales and a VAT-exempt seller's exemption basis. */
export const InvoicingSettings = defineEntity({
  name: 'InvoicingSettings',
  tableName: 'invoicing_settings',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    defaultRate: p.string().length(8),
    exemptionBasis: p.string().length(8).nullable(),
    updatedAt: updatedAt(),
  },
});

/** A custom VAT rate of the platform (the built-in ones are not stored); its percent in basis points (8.5% = 850). */
export const InvoicingVatRate = defineEntity({
  name: 'InvoicingVatRate',
  tableName: 'invoicing_vat_rate',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'code'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    code: p.string().length(8),
    percentBasisPoints: p.integer(),
    createdAt: createdAt(),
  },
});

/**
 * The buyer's billing data the checkout sent for an order (one per order): a company, or a person, who gets an
 * invoice only when asking for one. The order lives in the payments module, referenced by id only.
 */
export const InvoicingBuyer = defineEntity({
  name: 'InvoicingBuyer',
  tableName: 'invoicing_buyer',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'orderId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    orderId: p.uuid(),
    kind: p.string().length(16),
    wantsInvoice: p.boolean(),
    name: p.string().length(200).nullable(),
    taxId: p.string().length(10).nullable(),
    street: p.string().length(120).nullable(),
    postalCode: p.string().length(6).nullable(),
    city: p.string().length(80).nullable(),
    country: p.string().length(2).nullable(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
});

/**
 * A document for an order at the invoicing service (ADR 0033): the invoice or bill (sequence 0), then its corrections
 * (1, 2…). Its `content` keeps what it states (buyer, lines, dates), so a retry sends the same document. Its id is
 * the service's idempotency key: Fakturownia's `oid`, wFirma's `id_external`; inFakt's task reference is kept before
 * it is polled. `errorCode` is one of DOCUMENT_ERRORS, never the service's own text.
 */
export const InvoicingDocument = defineEntity({
  name: 'InvoicingDocument',
  tableName: 'invoicing_document',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'orderId', 'sequence'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    orderId: p.uuid().index(),
    sequence: p.smallint(),
    kind: p.string().length(16),
    provider: p.string().length(16),
    /**
     * The service account it was sent to (`accountOf`, e.g. `fakturownia:<prefix>`), kept from its first try: its
     * tries, polls, e-mails and corrections go to that account only. A correction keeps its invoice's.
     */
    providerAccount: p.string().length(80).nullable(),
    status: p.string().length(16),
    providerDocumentId: p.string().length(64).nullable(),
    /** inFakt's task reference, kept before polling so a retry polls instead of creating again. */
    providerTask: p.string().length(64).nullable(),
    number: p.string().length(64).nullable(),
    /** The service's public page of the document, built from its answer (Fakturownia). */
    link: p.string().length(300).nullable(),
    errorCode: p.string().length(32).nullable(),
    /**
     * When the step now at the service (creating, polling or e-mailing the document) was claimed, in a transaction
     * committed before the service is called; cleared when its answer is recorded. A claim older than the longest a
     * step takes was cut off (ADR 0033).
     */
    inFlightAt: p.datetime().nullable(),
    /** Tries to create the document at the service, and polls of its task. */
    attempts: p.smallint().default(0),
    polls: p.smallint().default(0),
    emailStatus: p.string().length(16).nullable(),
    emailAttempts: p.smallint().default(0),
    /** The gross amount it covers, in minor units: the order's total, or what a correction refunds. */
    amount: p.integer(),
    currency: p.string().length(3),
    /** The VAT rate it was issued with, which its corrections keep. */
    vatRate: p.string().length(8).nullable(),
    vatPercentBasisPoints: p.integer().nullable(),
    content: p.json<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    issuedAt: p.datetime().nullable(),
  },
});

/**
 * Invoicing rules shared by the module and the screens (PLAN 3 invoicing, ADR 0033). Browser-safe: the settings and
 * the checkout validate with them too.
 *
 * Invoices are issued by an external invoicing service the creator connects (ADR 0033): it numbers the documents,
 * renders the PDF, e-mails the buyer and handles KSeF from its own account settings. OpenEduro never sends anything to
 * KSeF and never sets KSeF flags.
 */
import type { SellerKind, VatStatus } from '@openeduro/organization/rules';

/** The invoicing services a platform can connect, one at a time. */
export const INVOICING_PROVIDERS = ['fakturownia', 'infakt', 'wfirma'] as const;
export type InvoicingProvider = (typeof INVOICING_PROVIDERS)[number];

/** Each service's own name, as buyers know it (brand names: never translated). */
export const INVOICING_PROVIDER_NAMES: Record<InvoicingProvider, string> = {
  fakturownia: 'Fakturownia',
  infakt: 'inFakt',
  wfirma: 'wFirma',
};

/**
 * - `invoice`: a VAT invoice (a VAT-exempt seller's carries `zw` and the exemption basis);
 * - `bill`: a bill (rachunek) of a seller outside VAT registration (unregistered activity);
 * - `correction`: a correction of an invoice by what was refunded.
 */
export const DOCUMENT_KINDS = ['invoice', 'bill', 'correction'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** `pending` until the service issued it (or a job is still waiting for its answer), `failed` after the last try. */
export const DOCUMENT_STATUSES = ['pending', 'issued', 'failed'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Whether the service e-mailed an issued document to the buyer; `sending` while it is being asked to. */
export const EMAIL_STATUSES = ['pending', 'sending', 'sent', 'failed'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

/**
 * Why a document could not be issued (stored with it; never the service's own text, which can quote personal data):
 * - `no-connection`: the platform has no invoicing service connected any more;
 * - `invalid-credentials`: the service refused the saved keys;
 * - `rejected`: the service refused the document (e.g. its own validation, an account setting it needs);
 * - `unreachable`: the service did not answer, after every try;
 * - `bill-not-supported`: the service issues no bills (inFakt) for a seller outside VAT registration;
 * - `timeout`: the service never finished the document it accepted;
 * - `previous-not-issued`: a correction whose invoice (or earlier correction) was not issued;
 * - `rate-missing`: the platform's default VAT rate does not exist (an invoice is never issued as `zw` instead);
 * - `exemption-basis-missing`: a `zw` invoice (a VAT-exempt seller's) without the exemption basis in the settings;
 * - `unconfirmed`: the service may have created the document, but its answer never came (inFakt, which cannot be asked
 *   by our key): the creator checks in the service before retrying, so it is never created twice;
 * - `account-changed`: the platform is now connected to another account of the service than the document was sent
 *   to (or its invoice was issued at): it goes on only once that account is connected again.
 */
export const DOCUMENT_ERRORS = [
  'no-connection',
  'invalid-credentials',
  'rejected',
  'unreachable',
  'bill-not-supported',
  'timeout',
  'previous-not-issued',
  'rate-missing',
  'exemption-basis-missing',
  'unconfirmed',
  'account-changed',
] as const;
export type DocumentError = (typeof DOCUMENT_ERRORS)[number];

/**
 * The legal basis of a VAT-exempt seller's `zw`: the turnover limit (art. 113 ust. 1 i 9 ustawy o VAT) or the kind of
 * activity (art. 43 ust. 1 ustawy o VAT, e.g. education).
 */
export const EXEMPTION_BASES = ['art113', 'art43'] as const;
export type ExemptionBasis = (typeof EXEMPTION_BASES)[number];

/** A VAT rate: its code is what the invoicing service receives (`23`, `zw`…); `zw` has no percent. */
export interface VatRate {
  code: string;
  percent: number | null;
  builtIn: boolean;
}

/** The Polish rates every platform has (ADR 0033); the owner or an admin may add custom ones. */
export const BUILT_IN_VAT_RATES: readonly VatRate[] = [
  { code: '23', percent: 23, builtIn: true },
  { code: '8', percent: 8, builtIn: true },
  { code: '5', percent: 5, builtIn: true },
  { code: '0', percent: 0, builtIn: true },
  { code: 'zw', percent: null, builtIn: true },
];
export const EXEMPT_RATE = 'zw';
export const DEFAULT_VAT_RATE = '23';

/** A rate's code: letters and digits with an optional decimal part, e.g. `7`, `8.5`, `np`; at most 8 characters. */
export const VAT_RATE_CODE = /^[a-z0-9]+(?:\.[a-z0-9]+)?$/;
export const VAT_RATE_CODE_MAX_LENGTH = 8;
export const VAT_PERCENT_MAX = 100;
/** Percents are kept in basis points (8.5% = 850): two decimals at most. */
export const VAT_PERCENT_SCALE = 100;
/** At most this many custom rates per platform. */
export const CUSTOM_VAT_RATES_MAX = 20;

/**
 * Fakturownia's account prefix (`<prefix>.fakturownia.pl`): one DNS label of lower-case letters, digits and inner
 * hyphens, so a request can never be sent to another host.
 */
export const FAKTUROWNIA_PREFIX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** wFirma's company id (`company_id`). */
export const WFIRMA_COMPANY_ID = /^\d{1,12}$/;
/** An API key or token: printable ASCII without spaces (it goes into a header). */
export const PROVIDER_KEY = /^[\x21-\x7e]{8,200}$/;

/** The secret fields of each service's connection; the screen never shows them, empty keeps the saved ones. */
export const PROVIDER_SECRETS = {
  fakturownia: ['apiToken'],
  infakt: ['apiKey'],
  wfirma: ['accessKey', 'secretKey', 'appKey'],
} as const satisfies Record<InvoicingProvider, readonly string[]>;
export type ProviderSecret = (typeof PROVIDER_SECRETS)[InvoicingProvider][number];

/** inFakt issues no bill (rachunek): a seller outside VAT registration cannot use it (ADR 0033). */
const ISSUES_BILLS: Readonly<Record<InvoicingProvider, boolean>> = {
  fakturownia: true,
  infakt: false,
  wfirma: true,
};
export function providerIssuesBills(provider: InvoicingProvider): boolean {
  return ISSUES_BILLS[provider];
}

/**
 * Whether the service finds a document by our key (Fakturownia's `oid` with `oid_unique`, wFirma's `id_external`), so
 * one whose creation may have reached it is sent again safely. inFakt has no such key: a creation in doubt is never
 * sent again on its own (`unconfirmed`).
 */
const FINDS_BY_KEY: Readonly<Record<InvoicingProvider, boolean>> = {
  fakturownia: true,
  infakt: false,
  wfirma: true,
};
export function providerFindsByKey(provider: InvoicingProvider): boolean {
  return FINDS_BY_KEY[provider];
}

/** The seller, as the organization module's `getSeller` gives it; null until its step is saved. */
export interface InvoicingSeller {
  kind: SellerKind;
  vatStatus: VatStatus;
}

/**
 * What the checkout offers the platform's buyers (ADR 0033): `invoice` (to a company, or a person who asks), `bill`
 * (an unregistered seller's, to a person only), or null when nothing would be issued (no invoicing service connected,
 * or no seller data), and then it asks for no billing data at all. `vatPercent` is the VAT the prices include, when
 * the seller charges VAT at a rate with a percent. `saveOrderBilling` keeps to it.
 */
export interface BillingOffer {
  documents: 'invoice' | 'bill' | null;
  vatPercent: number | null;
}

export function billingOfferOf(
  seller: InvoicingSeller | null,
  settings: { connected: boolean; defaultRatePercent: number | null },
): BillingOffer {
  if (!seller) return { documents: null, vatPercent: null };
  const vatPercent =
    seller.kind !== 'private' && seller.vatStatus === 'active' ? settings.defaultRatePercent : null;
  if (!settings.connected) return { documents: null, vatPercent };
  return { documents: seller.kind === 'private' ? 'bill' : 'invoice', vatPercent };
}

/** Buyers at checkout: a company (with its NIP) or a person, who may ask for an invoice. */
export const BUYER_KINDS = ['company', 'person'] as const;
export type BuyerKind = (typeof BUYER_KINDS)[number];
/** Buyers' addresses are Polish for now. */
export const BUYER_COUNTRIES = ['PL'] as const;

/** The columns of the CSV of paid orders, in order; their headers are the `invoicing` messages `csv.<column>`. */
export const PAID_ORDERS_CSV_COLUMNS = [
  'orderNumber',
  'paidDate',
  'buyerName',
  'buyerEmail',
  'buyerKind',
  'companyName',
  'taxId',
  'address',
  'items',
  'total',
  'refunded',
  'currency',
  'documentNumber',
  'documentStatus',
] as const;
export type PaidOrdersCsvColumn = (typeof PAID_ORDERS_CSV_COLUMNS)[number];

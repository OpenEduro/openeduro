// Browser-safe: the checkout form imports this file, so it takes nothing from the invoicing module's entry point
// (which loads the database layer) except types. The server checks the data again with BILLING_SCHEMA.
import type { BillingInput } from '@openeduro/invoicing';
import {
  CITY_MAX_LENGTH,
  CITY_MIN_LENGTH,
  POSTAL_CODE,
  SELLER_NAME_MAX_LENGTH,
  SELLER_NAME_MIN_LENGTH,
  STREET_MAX_LENGTH,
  STREET_MIN_LENGTH,
  isNip,
  normalizeNip,
  type SellerKind,
  type VatStatus,
} from '@openeduro/organization/rules';

// The checkout's "Kupuję jako" (PLAN 3 invoicing, ADR 0033; mockup Checkout): a company with its NIP and address, or a
// person, who gets an invoice (a bill from an unregistered seller) only when asking for one. Messages live under
// `web.checkout.billing`.

/**
 * What the checkout offers: `invoice` (company or person), `bill` (an unregistered seller: a person only), or null when
 * nothing would be issued (no invoicing service connected, or no seller data), and then no fieldset at all. `vatPercent`
 * is the VAT the prices include, when the seller charges VAT at a rate with a percent.
 */
export interface BillingOffer {
  documents: 'invoice' | 'bill' | null;
  vatPercent: number | null;
}

export function billingOfferOf(
  seller: { kind: SellerKind; vatStatus: VatStatus } | null,
  settings: { connected: boolean; defaultRatePercent: number | null },
): BillingOffer {
  if (!seller) return { documents: null, vatPercent: null };
  const vatPercent =
    seller.kind !== 'private' && seller.vatStatus === 'active' ? settings.defaultRatePercent : null;
  if (!settings.connected) return { documents: null, vatPercent };
  return { documents: seller.kind === 'private' ? 'bill' : 'invoice', vatPercent };
}

export interface BillingValues {
  kind: 'person' | 'company';
  /** A person's "Chcę fakturę" ("Chcę rachunek" from an unregistered seller). */
  wantsInvoice: boolean;
  name: string;
  taxId: string;
  street: string;
  postalCode: string;
  city: string;
}
export type BillingField = keyof Omit<BillingValues, 'wantsInvoice'>;
export type BillingErrorKey =
  'required' | 'minLength' | 'maxLength' | 'nip' | 'nipFormat' | 'postalCode';
export type BillingErrors = Partial<
  Record<BillingField, { key: BillingErrorKey; values?: Record<string, number> }>
>;

export const EMPTY_BILLING: BillingValues = {
  kind: 'person',
  wantsInvoice: false,
  name: '',
  taxId: '',
  street: '',
  postalCode: '',
  city: '',
};

/** The buyer gets a document: a company always, a person who asked for one. */
export const wantsDocument = (values: BillingValues) =>
  values.kind === 'company' || values.wantsInvoice;

type FieldError = NonNullable<BillingErrors[BillingField]>;

function lengthError(value: string, min: number, max: number): FieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < min) return { key: 'minLength', values: { min } };
  if (text.length > max) return { key: 'maxLength', values: { max } };
  return undefined;
}

function taxIdError(taxId: string): FieldError | undefined {
  const digits = normalizeNip(taxId.trim());
  if (digits === '') return { key: 'required' };
  if (!/^\d{10}$/.test(digits)) return { key: 'nipFormat' };
  return isNip(digits) ? undefined : { key: 'nip' };
}

function postalCodeError(postalCode: string): FieldError | undefined {
  const text = postalCode.trim();
  if (text === '') return { key: 'required' };
  return POSTAL_CODE.test(text) ? undefined : { key: 'postalCode' };
}

/** The rules of BILLING_SCHEMA, field by field, as the form shows them. */
export function billingErrors(values: BillingValues, documents: 'invoice' | 'bill'): BillingErrors {
  // An unregistered seller issues bills to people only: the form has no "Firma" then.
  if (values.kind === 'company' && documents === 'bill') return { kind: { key: 'required' } };
  if (!wantsDocument(values)) return {};
  const errors: BillingErrors = {
    name: lengthError(values.name, SELLER_NAME_MIN_LENGTH, SELLER_NAME_MAX_LENGTH),
    taxId: values.kind === 'company' ? taxIdError(values.taxId) : undefined,
    street: lengthError(values.street, STREET_MIN_LENGTH, STREET_MAX_LENGTH),
    postalCode: postalCodeError(values.postalCode),
    city: lengthError(values.city, CITY_MIN_LENGTH, CITY_MAX_LENGTH),
  };
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as BillingErrors;
}

/** What `saveOrderBilling` gets: only the fields of the buyer's choice. Addresses are Polish for now. */
export function billingPayload(values: BillingValues): BillingInput {
  const address = {
    name: values.name.trim(),
    street: values.street.trim(),
    postalCode: values.postalCode.trim(),
    city: values.city.trim(),
    country: 'PL' as const,
  };
  if (values.kind === 'company') {
    return { kind: 'company', taxId: normalizeNip(values.taxId.trim()), ...address };
  }
  return values.wantsInvoice
    ? { kind: 'person', wantsInvoice: true, ...address }
    : { kind: 'person', wantsInvoice: false };
}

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
} from '@openeduro/organization/rules';
import { errorNamed } from './course-forms';

// The checkout's "Kupuję jako" (PLAN 3 invoicing, ADR 0033; mockup Checkout): a company with its NIP and address, or a
// person, who gets an invoice (a bill from an unregistered seller) only when asking for one. Messages live under
// `web.checkout.billing`.

/** What the checkout offers: decided by the invoicing module (its browser-safe rules), which keeps to it on save. */
export { billingOfferOf, type BillingOffer } from '@openeduro/invoicing/rules';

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
/** `personOnly`: a company where the seller issues bills to persons only (the module's `person-only`). */
export type BillingErrorKey =
  'required' | 'minLength' | 'maxLength' | 'nip' | 'nipFormat' | 'postalCode' | 'personOnly';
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
  if (values.kind === 'company' && documents === 'bill') return { kind: { key: 'personOnly' } };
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

/** The module's refusal of the billing data, under "Kupuję jako"; null for anything else. */
export function billingFailure(error: unknown): BillingErrors | null {
  return errorNamed(error, 'InvoicingError')?.code === 'person-only'
    ? { kind: { key: 'personOnly' } }
    : null;
}

/**
 * The billing data after the buyer changed some of it. A person who asks for a document starts from the buyer's name;
 * switching between a company and a person never keeps the one's name for the other.
 */
export function changedBilling(
  current: BillingValues,
  next: Partial<BillingValues>,
  buyerName: string,
): BillingValues {
  const values = { ...current, ...next };
  const ownName = values.kind === 'person' && values.wantsInvoice ? buyerName.trim() : '';
  if (next.kind !== undefined && next.kind !== current.kind) return { ...values, name: ownName };
  return next.wantsInvoice && !current.wantsInvoice && !values.name.trim()
    ? { ...values, name: ownName }
    : values;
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

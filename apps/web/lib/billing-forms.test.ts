import { BILLING_SCHEMA } from '@openeduro/invoicing';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_BILLING,
  billingErrors,
  billingFailure,
  billingOfferOf,
  billingPayload,
  changedBilling,
  wantsDocument,
  type BillingValues,
} from './billing-forms';

// The checkout's "Kupuję jako" (PLAN 3 invoicing, ADR 0033): what the buyer fills in for an invoice or a bill, checked
// before the order starts; the server checks it again with BILLING_SCHEMA.

const COMPANY: BillingValues = {
  ...EMPTY_BILLING,
  kind: 'company',
  name: 'Firma Szkoleniowa Sp. z o.o.',
  taxId: '526-000-12-46',
  street: 'Prosta 1',
  postalCode: '00-001',
  city: 'Warszawa',
};

describe('billingOfferOf: what the checkout offers', () => {
  const seller = {
    kind: 'company' as const,
    vatStatus: 'active' as const,
  };
  const settings = { connected: true, defaultRatePercent: 23 };

  it('offers invoices with the price’s VAT when a service is connected', () => {
    expect(billingOfferOf(seller, settings)).toEqual({ documents: 'invoice', vatPercent: 23 });
  });

  it('offers bills, without VAT, to buyers of an unregistered seller', () => {
    expect(billingOfferOf({ kind: 'private', vatStatus: 'exempt' }, settings)).toEqual({
      documents: 'bill',
      vatPercent: null,
    });
  });

  it('names no VAT for an exempt seller or a rate without a percent', () => {
    expect(billingOfferOf({ ...seller, vatStatus: 'exempt' }, settings).vatPercent).toBeNull();
    expect(billingOfferOf(seller, { ...settings, defaultRatePercent: null }).vatPercent).toBeNull();
  });

  it('offers no document without a service or without the seller’s data', () => {
    expect(billingOfferOf(seller, { ...settings, connected: false })).toEqual({
      documents: null,
      vatPercent: 23,
    });
    expect(billingOfferOf(null, settings)).toEqual({ documents: null, vatPercent: null });
  });
});

describe('billingErrors', () => {
  it('asks a company for its name, a NIP with a valid checksum and its address', () => {
    expect(billingErrors(COMPANY, 'invoice')).toEqual({});
    expect(billingErrors({ ...EMPTY_BILLING, kind: 'company' }, 'invoice')).toEqual({
      name: { key: 'required' },
      taxId: { key: 'required' },
      street: { key: 'required' },
      postalCode: { key: 'required' },
      city: { key: 'required' },
    });
    expect(billingErrors({ ...COMPANY, taxId: '5260001247' }, 'invoice')).toEqual({
      taxId: { key: 'nip' },
    });
    expect(billingErrors({ ...COMPANY, taxId: '52600012' }, 'invoice')).toEqual({
      taxId: { key: 'nipFormat' },
    });
    expect(billingErrors({ ...COMPANY, name: 'F', postalCode: '00001' }, 'invoice')).toEqual({
      name: { key: 'minLength', values: { min: 2 } },
      postalCode: { key: 'postalCode' },
    });
  });

  it('asks a person for a name and an address only when they want the document', () => {
    expect(billingErrors(EMPTY_BILLING, 'invoice')).toEqual({});
    expect(billingErrors({ ...EMPTY_BILLING, wantsInvoice: true }, 'bill')).toEqual({
      name: { key: 'required' },
      street: { key: 'required' },
      postalCode: { key: 'required' },
      city: { key: 'required' },
    });
  });

  it('refuses a company where the seller issues bills', () => {
    expect(billingErrors(COMPANY, 'bill')).toEqual({ kind: { key: 'personOnly' } });
  });

  it('shows the module’s person-only refusal under "Kupuję jako"', () => {
    const refusal = (code: string) =>
      Object.assign(new Error(code), { name: 'InvoicingError', code });
    expect(billingFailure(refusal('person-only'))).toEqual({ kind: { key: 'personOnly' } });
    expect(billingFailure(refusal('already-invoiced'))).toBeNull();
    expect(billingFailure(new Error('database down'))).toBeNull();
  });
});

describe('changedBilling', () => {
  it('starts a person’s document from the buyer’s name', () => {
    expect(changedBilling(EMPTY_BILLING, { wantsInvoice: true }, ' Marta Nowak ')).toEqual({
      ...EMPTY_BILLING,
      wantsInvoice: true,
      name: 'Marta Nowak',
    });
    const typed = { ...EMPTY_BILLING, wantsInvoice: true, name: 'Marta N.' };
    expect(changedBilling(typed, { wantsInvoice: true }, 'Marta Nowak').name).toBe('Marta N.');
  });

  it('never keeps a person’s name as the company’s, or the company’s as the person’s', () => {
    const person = changedBilling(EMPTY_BILLING, { wantsInvoice: true }, 'Marta Nowak');
    expect(changedBilling(person, { kind: 'company' }, 'Marta Nowak')).toEqual({
      ...person,
      kind: 'company',
      name: '',
    });
    expect(changedBilling(COMPANY, { kind: 'person' }, 'Marta Nowak')).toEqual({
      ...COMPANY,
      kind: 'person',
      name: '',
    });
    // A person who asks for the document goes back to their own name.
    expect(
      changedBilling({ ...COMPANY, wantsInvoice: true }, { kind: 'person' }, 'Marta Nowak').name,
    ).toBe('Marta Nowak');
  });

  it('keeps everything else as it was', () => {
    expect(changedBilling(COMPANY, { city: 'Kraków' }, 'Marta Nowak')).toEqual({
      ...COMPANY,
      city: 'Kraków',
    });
  });
});

describe('billingPayload', () => {
  it('sends what BILLING_SCHEMA takes, without the fields the buyer left behind', () => {
    expect(BILLING_SCHEMA.parse(billingPayload(COMPANY))).toEqual({
      kind: 'company',
      name: 'Firma Szkoleniowa Sp. z o.o.',
      taxId: '5260001246',
      street: 'Prosta 1',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
    });
    const person = {
      ...COMPANY,
      kind: 'person' as const,
      wantsInvoice: true,
      name: 'Marta Nowak',
    };
    expect(BILLING_SCHEMA.parse(billingPayload(person))).toEqual({
      kind: 'person',
      wantsInvoice: true,
      name: 'Marta Nowak',
      street: 'Prosta 1',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
    });
    expect(billingPayload({ ...person, wantsInvoice: false })).toEqual({
      kind: 'person',
      wantsInvoice: false,
    });
  });

  it('tells when the buyer gets a document', () => {
    expect(wantsDocument(COMPANY)).toBe(true);
    expect(wantsDocument(EMPTY_BILLING)).toBe(false);
    expect(wantsDocument({ ...EMPTY_BILLING, wantsInvoice: true })).toBe(true);
  });
});

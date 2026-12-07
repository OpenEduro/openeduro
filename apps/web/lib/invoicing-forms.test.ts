import { PAID_ORDERS_CSV_MAX_DAYS, PAID_ORDERS_RANGE_SCHEMA } from '@openeduro/app';
import { CONNECTION_SCHEMA, VAT_RATE_SCHEMA } from '@openeduro/invoicing';
import { BUILT_IN_VAT_RATES } from '@openeduro/invoicing/rules';
import { describe, expect, it } from 'vitest';
import {
  PAID_ORDERS_MAX_DAYS,
  connectionErrors,
  connectionFailure,
  connectionPayload,
  csvDownloadName,
  csvFailure,
  csvFilename,
  documentLink,
  documentRetry,
  documentsView,
  emptyConnection,
  fakturowniaPrefix,
  invoiceDataErrors,
  invoicingSettingsPayload,
  monthToDate,
  paidOrdersHref,
  parsePercent,
  parseQuarter,
  quarterOf,
  quarterParam,
  rangeErrors,
  rateFailure,
  recentQuarters,
  retryFailure,
  salesRecordHref,
  vatRateErrors,
  vatRatePayload,
  withParams,
  withProvider,
  type InvoiceDataValues,
} from './invoicing-forms';

// PLAN 3 invoicing (ADR 0033): what the settings "Płatności i faktury" check before they send anything, and how they
// show the invoicing module's refusals. The module validates everything again.

/** A refusal of the invoicing module, as an action catches it. */
const refusal = (code: string, fields: string[] = []) =>
  Object.assign(new Error(code), { name: 'InvoicingError', code, fields });

describe('connection form ("Program do faktur")', () => {
  it('takes the Fakturownia account from its address, however it is pasted', () => {
    expect(fakturowniaPrefix('akademia-anny')).toBe('akademia-anny');
    expect(fakturowniaPrefix(' Akademia-Anny.fakturownia.pl ')).toBe('akademia-anny');
    expect(fakturowniaPrefix('https://akademia-anny.fakturownia.pl/invoices')).toBe(
      'akademia-anny',
    );
    expect(fakturowniaPrefix('')).toBe('');
  });

  it('asks for a service, then for its own fields', () => {
    expect(connectionErrors(emptyConnection(), null)).toEqual({
      provider: { key: 'chooseProvider' },
    });
    const fakturownia = { ...emptyConnection(), provider: 'fakturownia' as const };
    expect(connectionErrors(fakturownia, null)).toEqual({
      prefix: { key: 'required' },
      apiToken: { key: 'required' },
    });
    expect(
      connectionErrors({ ...fakturownia, prefix: 'anna_kowalska', apiToken: 'short' }, null),
    ).toEqual({ prefix: { key: 'prefix' }, apiToken: { key: 'key' } });
    const wfirma = { ...emptyConnection(), provider: 'wfirma' as const, companyId: 'abc' };
    expect(connectionErrors(wfirma, null)).toEqual({
      companyId: { key: 'companyId' },
      accessKey: { key: 'required' },
      secretKey: { key: 'required' },
      appKey: { key: 'required' },
    });
    expect(
      connectionErrors(
        { ...emptyConnection(), provider: 'infakt', apiKey: 'klucz z spacją' },
        null,
      ),
    ).toEqual({ apiKey: { key: 'key' } });
  });

  it('keeps the saved keys of the same service when their fields stay empty', () => {
    const values = { ...emptyConnection(), provider: 'fakturownia' as const, prefix: 'anna' };
    expect(connectionErrors(values, { provider: 'fakturownia' })).toEqual({});
    // Another service's keys are not this one's.
    expect(connectionErrors(values, { provider: 'infakt' })).toEqual({
      apiToken: { key: 'required' },
    });
  });

  it('forgets the keys typed for another service when the service changes', () => {
    const typed = {
      ...emptyConnection(),
      provider: 'wfirma' as const,
      companyId: '4711',
      accessKey: 'access-key-1',
      secretKey: 'secret-key-1',
      appKey: 'app-key-123',
      prefix: 'akademia-anny',
    };
    expect(withProvider(typed, 'fakturownia')).toEqual({
      ...typed,
      provider: 'fakturownia',
      accessKey: '',
      secretKey: '',
      appKey: '',
    });
    // The same service again keeps what was typed.
    expect(withProvider(typed, 'wfirma')).toEqual(typed);
  });

  it('sends only the chosen service’s fields, in the module’s shape', () => {
    const values = {
      ...emptyConnection(),
      provider: 'fakturownia' as const,
      prefix: 'https://Anna.fakturownia.pl',
      apiToken: ' token-12345 ',
      apiKey: 'left-from-infakt',
    };
    expect(connectionPayload(values)).toEqual({
      provider: 'fakturownia',
      prefix: 'anna',
      apiToken: 'token-12345',
    });
    const infakt = { ...emptyConnection(), provider: 'infakt' as const, sandbox: true };
    expect(connectionPayload(infakt)).toEqual({ provider: 'infakt', apiKey: '', sandbox: true });
    const wfirma = {
      ...emptyConnection(),
      provider: 'wfirma' as const,
      companyId: ' 4711 ',
      accessKey: 'access-123',
      secretKey: 'secret-123',
      appKey: 'app-key-123',
    };
    expect(CONNECTION_SCHEMA.parse(connectionPayload(wfirma))).toEqual({
      provider: 'wfirma',
      companyId: '4711',
      accessKey: 'access-123',
      secretKey: 'secret-123',
      appKey: 'app-key-123',
    });
  });

  it('shows the service’s refusal in the form, and missing keys under their fields', () => {
    expect(connectionFailure(refusal('invalid-credentials'))).toEqual({
      kind: 'notice',
      notice: 'invalid-credentials',
    });
    expect(connectionFailure(refusal('unreachable'))).toEqual({
      kind: 'notice',
      notice: 'unreachable',
    });
    expect(connectionFailure(refusal('credentials-required', ['accessKey', 'appKey']))).toEqual({
      kind: 'fields',
      fields: { accessKey: { key: 'required' }, appKey: { key: 'required' } },
    });
    expect(connectionFailure(new Error('database down'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
  });
});

describe('VAT rates ("Stawki VAT")', () => {
  it('reads a percent written the Polish or the English way', () => {
    expect(parsePercent('8,5')).toBe(8.5);
    expect(parsePercent(' 7 ')).toBe(7);
    expect(parsePercent('12.25')).toBe(12.25);
    expect(parsePercent('')).toBeNull();
    expect(parsePercent('osiem')).toBeNull();
    expect(parsePercent('1e2')).toBeNull();
  });

  it('checks the code and the percent before the dialog sends them', () => {
    expect(vatRateErrors({ code: '', percent: '' }, BUILT_IN_VAT_RATES)).toEqual({
      code: { key: 'required' },
      percent: { key: 'required' },
    });
    expect(vatRateErrors({ code: '8,5 %', percent: '101' }, BUILT_IN_VAT_RATES)).toEqual({
      code: { key: 'code' },
      percent: { key: 'percentRange', values: { max: 100 } },
    });
    expect(vatRateErrors({ code: 'abcdefghi', percent: '8,555' }, BUILT_IN_VAT_RATES)).toEqual({
      code: { key: 'codeLength', values: { max: 8 } },
      percent: { key: 'percentPrecision' },
    });
    // Codes are compared as the module keeps them: trimmed, in lower case.
    expect(vatRateErrors({ code: ' ZW ', percent: '0' }, BUILT_IN_VAT_RATES)).toEqual({
      code: { key: 'rateExists' },
    });
    expect(vatRateErrors({ code: '8.5', percent: '8,5' }, BUILT_IN_VAT_RATES)).toEqual({});
  });

  it('sends what VAT_RATE_SCHEMA takes', () => {
    expect(VAT_RATE_SCHEMA.parse(vatRatePayload({ code: ' NP ', percent: '0' }))).toEqual({
      code: 'np',
      percent: 0,
    });
    expect(vatRatePayload({ code: '8.5', percent: '8,5' })).toEqual({ code: '8.5', percent: 8.5 });
  });

  it('shows a taken code under its field and the other refusals above the list', () => {
    expect(rateFailure(refusal('rate-exists'))).toEqual({
      kind: 'fields',
      fields: { code: { key: 'rateExists' } },
    });
    for (const code of ['too-many-rates', 'rate-in-use', 'unknown-rate']) {
      expect(rateFailure(refusal(code))).toEqual({ kind: 'notice', notice: code });
    }
    expect(rateFailure(new TypeError('x'))).toEqual({ kind: 'notice', notice: 'unexpected' });
  });
});

describe('invoice data ("Dane do faktur")', () => {
  const company: InvoiceDataValues = {
    seller: {
      kind: 'company',
      name: 'Akademia Anny Sp. z o.o.',
      taxId: '5213017228',
      vatStatus: 'active',
      street: 'Długa 1',
      postalCode: '00-950',
      city: 'Warszawa',
    },
    exemptionBasis: '',
    defaultRate: '23',
  };
  const codes = ['23', '8', 'zw', '8.5'];

  it('checks the seller like onboarding, the default rate of a VAT payer and the basis of an exempt one', () => {
    expect(invoiceDataErrors(company, codes)).toEqual({ seller: {}, settings: {} });
    expect(invoiceDataErrors({ ...company, defaultRate: '7' }, codes).settings).toEqual({
      defaultRate: { key: 'chooseRate' },
    });
    const exempt = { ...company, seller: { ...company.seller, vatStatus: 'exempt' } };
    expect(invoiceDataErrors(exempt, codes).settings).toEqual({
      exemptionBasis: { key: 'chooseExemption' },
    });
    expect(invoiceDataErrors({ ...exempt, exemptionBasis: 'art43' }, codes).settings).toEqual({});
    // A private seller issues bills: neither a rate nor a basis.
    const unregistered = {
      ...company,
      seller: { ...company.seller, kind: 'private', taxId: '', vatStatus: '' },
      defaultRate: '',
    };
    expect(invoiceDataErrors(unregistered, codes)).toEqual({ seller: {}, settings: {} });
    expect(
      invoiceDataErrors({ ...company, seller: { ...company.seller, taxId: '5213017229' } }, codes)
        .seller,
    ).toEqual({ taxId: { key: 'nip' } });
  });

  it('keeps the saved default rate when the seller charges no VAT', () => {
    expect(invoicingSettingsPayload(company, { defaultRate: '8' })).toEqual({
      defaultRate: '23',
      exemptionBasis: null,
    });
    const exempt = {
      ...company,
      seller: { ...company.seller, vatStatus: 'exempt' },
      exemptionBasis: 'art113',
      defaultRate: '5',
    };
    expect(invoicingSettingsPayload(exempt, { defaultRate: '8' })).toEqual({
      defaultRate: '8',
      exemptionBasis: 'art113',
    });
    const unregistered = { ...exempt, seller: { ...exempt.seller, kind: 'private' } };
    expect(invoicingSettingsPayload(unregistered, { defaultRate: '8' })).toEqual({
      defaultRate: '8',
      exemptionBasis: null,
    });
  });
});

describe('documents list ("Dokumenty")', () => {
  it('reads the status filter and the page from the address', () => {
    expect(documentsView({})).toEqual({ status: null, page: 1 });
    expect(documentsView({ documents: 'failed', documentsPage: '3' })).toEqual({
      status: 'failed',
      page: 3,
    });
    expect(documentsView({ documents: 'deleted', documentsPage: '-1' })).toEqual({
      status: null,
      page: 1,
    });
    expect(documentsView({ documents: ['pending', 'issued'], documentsPage: '2.5' })).toEqual({
      status: 'pending',
      page: 1,
    });
  });

  it('changes some of the address’s parameters and keeps the others', () => {
    const current = new URLSearchParams('quarter=2026-4&documents=failed&documentsPage=2');
    expect(withParams(current, { documentsPage: null })).toBe('?quarter=2026-4&documents=failed');
    expect(withParams(current, { documents: 'issued', documentsPage: null })).toBe(
      '?quarter=2026-4&documents=issued',
    );
    expect(withParams(new URLSearchParams(), { documents: null })).toBe('');
  });

  it('offers "Ponów" for a failed document, or for an issued one the service did not e-mail', () => {
    expect(documentRetry({ status: 'failed', emailStatus: null, errorCode: 'rejected' })).toBe(
      'document',
    );
    expect(documentRetry({ status: 'issued', emailStatus: 'failed', errorCode: null })).toBe(
      'email',
    );
    expect(documentRetry({ status: 'issued', emailStatus: 'sent', errorCode: null })).toBeNull();
    expect(documentRetry({ status: 'pending', emailStatus: null, errorCode: null })).toBeNull();
  });

  it('asks the creator to check in the service first when it may have created the document', () => {
    expect(documentRetry({ status: 'failed', emailStatus: null, errorCode: 'unconfirmed' })).toBe(
      'confirm',
    );
  });

  it('shows the module’s refusal of "Ponów", the confirmation it asks for included', () => {
    expect(retryFailure(refusal('not-found'))).toBe('not-found');
    expect(retryFailure(refusal('not-retryable'))).toBe('not-retryable');
    expect(retryFailure(refusal('confirmation-required'))).toBe('confirmation-required');
    expect(retryFailure(refusal('rate-in-use'))).toBe('unexpected');
    expect(retryFailure(new Error('database down'))).toBe('unexpected');
  });

  it('links only to web pages of the service', () => {
    expect(documentLink('https://anna.fakturownia.pl/invoice/tok1abc')).toBe(
      'https://anna.fakturownia.pl/invoice/tok1abc',
    );
    // The e2e stub runs on this machine.
    expect(documentLink('http://localhost:3104/invoice/tok1abc')).toBe(
      'http://localhost:3104/invoice/tok1abc',
    );
    expect(documentLink('http://anna.fakturownia.pl/invoice/x')).toBeNull();
    expect(documentLink('javascript:alert(1)')).toBeNull();
    expect(documentLink(null)).toBeNull();
  });
});

describe('CSV of paid orders ("Eksport CSV")', () => {
  it('allows the period the CSV composition allows', () => {
    expect(PAID_ORDERS_MAX_DAYS).toBe(PAID_ORDERS_CSV_MAX_DAYS);
  });

  it('checks the dates like PAID_ORDERS_RANGE_SCHEMA', () => {
    const cases = [
      { from: '2026-01-01', to: '2026-12-31' },
      { from: '2024-01-01', to: '2024-12-31' },
      { from: '2026-01-01', to: '2027-01-01' },
      { from: '2026-01-01', to: '2027-01-02' },
      { from: '2026-12-01', to: '2026-11-30' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '', to: '2026-03-01' },
    ];
    for (const range of cases) {
      expect(Object.keys(rangeErrors(range)).length === 0, JSON.stringify(range)).toBe(
        PAID_ORDERS_RANGE_SCHEMA.safeParse(range).success,
      );
    }
    expect(rangeErrors({ from: '', to: 'jutro' })).toEqual({
      from: { key: 'required' },
      to: { key: 'date' },
    });
    expect(rangeErrors({ from: '2026-12-01', to: '2026-11-30' })).toEqual({
      to: { key: 'beforeFrom' },
    });
    expect(rangeErrors({ from: '2026-01-01', to: '2027-01-02' })).toEqual({
      to: { key: 'tooLong', values: { max: 366 } },
    });
  });

  it('starts with this month in the platform’s time zone', () => {
    // 1 December, 00:30 in Warsaw, still 30 November in UTC.
    expect(monthToDate(new Date('2026-11-30T23:30:00Z'), 'Europe/Warsaw')).toEqual({
      from: '2026-12-01',
      to: '2026-12-01',
    });
    expect(monthToDate(new Date('2026-12-07T12:00:00Z'), 'Europe/Warsaw')).toEqual({
      from: '2026-12-01',
      to: '2026-12-07',
    });
  });

  it('downloads from the settings’ route with a safe file name', () => {
    expect(paidOrdersHref({ from: '2026-11-01', to: '2026-11-30' })).toBe(
      '/admin/settings/payments/paid-orders?from=2026-11-01&to=2026-11-30',
    );
    expect(csvFilename('paid-orders', '2026-11-01', '2026-11-30')).toBe(
      'paid-orders-2026-11-01-2026-11-30.csv',
    );
    expect(csvFilename('sales-record', '2026"; x=1', '../q4')).toBe('sales-record-2026x1-q4.csv');
  });
});

describe('CSV downloads', () => {
  it('names the file as the route does', () => {
    expect(
      csvDownloadName('attachment; filename="paid-orders-2026-12-01-2026-12-07.csv"', 'x.csv'),
    ).toBe('paid-orders-2026-12-01-2026-12-07.csv');
    expect(csvDownloadName(null, 'sales-record.csv')).toBe('sales-record.csv');
    expect(csvDownloadName('attachment; filename="../evil.csv"', 'x.csv')).toBe('x.csv');
  });

  it('shows a period with too many paid orders under its end date, with the most the file takes', () => {
    expect(csvFailure(422, { error: 'too-many-orders', max: 10_000 })).toEqual({
      kind: 'field',
      field: 'to',
      error: { key: 'tooManyOrders', values: { max: 10_000 } },
    });
  });

  it('shows the route’s other refusals above the form', () => {
    expect(csvFailure(400, null)).toEqual({ kind: 'notice', notice: 'invalid' });
    expect(csvFailure(403, null)).toEqual({ kind: 'notice', notice: 'forbidden' });
    expect(csvFailure(404, null)).toEqual({ kind: 'notice', notice: 'notAvailable' });
    expect(csvFailure(422, { error: 'other' })).toEqual({ kind: 'notice', notice: 'unexpected' });
    expect(csvFailure(500, null)).toEqual({ kind: 'notice', notice: 'unexpected' });
  });
});

describe('sales record ("Ewidencja sprzedaży")', () => {
  it('finds the quarter of a day in the platform’s time zone', () => {
    expect(quarterOf(new Date('2026-12-31T23:30:00Z'), 'Europe/Warsaw')).toEqual({
      year: 2027,
      quarter: 1,
    });
    expect(quarterOf(new Date('2026-07-01T12:00:00Z'), 'UTC')).toEqual({ year: 2026, quarter: 3 });
  });

  it('reads the picked quarter from the address', () => {
    expect(parseQuarter('2026-4')).toEqual({ year: 2026, quarter: 4 });
    expect(parseQuarter(['2025-1'])).toEqual({ year: 2025, quarter: 1 });
    for (const wrong of ['2026-5', '2026-0', '1999-1', '2026', 'q4', undefined]) {
      expect(parseQuarter(wrong)).toBeNull();
    }
    expect(quarterParam({ year: 2026, quarter: 4 })).toBe('2026-4');
    expect(salesRecordHref({ year: 2026, quarter: 4 })).toBe(
      '/admin/settings/payments/sales-record?quarter=2026-4',
    );
  });

  it('offers this quarter and the ones before it', () => {
    expect(recentQuarters({ year: 2027, quarter: 2 }, 4)).toEqual([
      { year: 2027, quarter: 2 },
      { year: 2027, quarter: 1 },
      { year: 2026, quarter: 4 },
      { year: 2026, quarter: 3 },
    ]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  BILLING_SCHEMA,
  BUILT_IN_VAT_RATES,
  CONNECTION_SCHEMA,
  INVOICING_SETTINGS_SCHEMA,
  VAT_RATE_SCHEMA,
  allocate,
  billingOfferOf,
  formatAmount,
  localDate,
  netFromGross,
  providerIssuesBills,
} from '../src/index';

// ADR 0033: what the invoicing settings, the checkout and the documents accept.

describe('VAT rates', () => {
  it('has the Polish rates built in: 23, 8, 5, 0 and zw (exempt, without a percent)', () => {
    expect(BUILT_IN_VAT_RATES).toEqual([
      { code: '23', percent: 23, builtIn: true },
      { code: '8', percent: 8, builtIn: true },
      { code: '5', percent: 5, builtIn: true },
      { code: '0', percent: 0, builtIn: true },
      { code: 'zw', percent: null, builtIn: true },
    ]);
  });

  it('takes a custom rate with a short code and a percent from 0 to 100 to two decimals', () => {
    expect(VAT_RATE_SCHEMA.parse({ code: ' 8.5 ', percent: 8.5 })).toEqual({
      code: '8.5',
      percent: 8.5,
    });
    expect(VAT_RATE_SCHEMA.parse({ code: 'NP', percent: 0 })).toEqual({ code: 'np', percent: 0 });
    for (const rate of [
      { code: '', percent: 1 },
      { code: '123456789', percent: 1 },
      { code: '7 %', percent: 7 },
      { code: '.7', percent: 7 },
      { code: '7', percent: -1 },
      { code: '7', percent: 100.01 },
      { code: '7', percent: 7.125 },
      { code: '7', percent: Number.NaN },
    ]) {
      expect(VAT_RATE_SCHEMA.safeParse(rate).success, JSON.stringify(rate)).toBe(false);
    }
  });

  it('takes the default rate by its code and the exemption basis of a VAT-exempt seller', () => {
    expect(
      INVOICING_SETTINGS_SCHEMA.parse({ defaultRate: 'ZW', exemptionBasis: 'art113' }),
    ).toEqual({ defaultRate: 'zw', exemptionBasis: 'art113' });
    expect(INVOICING_SETTINGS_SCHEMA.parse({ defaultRate: '23', exemptionBasis: null })).toEqual({
      defaultRate: '23',
      exemptionBasis: null,
    });
    expect(
      INVOICING_SETTINGS_SCHEMA.safeParse({ defaultRate: '23', exemptionBasis: 'art13' }).success,
    ).toBe(false);
  });
});

describe('connections to an invoicing service', () => {
  it('takes Fakturownia’s account prefix only as a plain subdomain, so requests cannot go elsewhere', () => {
    const token = 'a'.repeat(20);
    expect(
      CONNECTION_SCHEMA.parse({
        provider: 'fakturownia',
        prefix: ' Anna-Szkoli ',
        apiToken: token,
      }),
    ).toEqual({ provider: 'fakturownia', prefix: 'anna-szkoli', apiToken: token });
    for (const prefix of [
      'evil.com/',
      'anna.fakturownia.pl',
      'evil.com#',
      'anna@evil',
      '-anna',
      'anna-',
      '',
      'a'.repeat(64),
      'ąna',
    ]) {
      expect(
        CONNECTION_SCHEMA.safeParse({ provider: 'fakturownia', prefix, apiToken: token }).success,
        prefix,
      ).toBe(false);
    }
  });

  it('takes keys of printable characters only, or empty to keep the saved ones', () => {
    const wfirma = {
      provider: 'wfirma',
      companyId: '12345',
      accessKey: 'k'.repeat(32),
      secretKey: '',
      appKey: 'p'.repeat(32),
    };
    expect(CONNECTION_SCHEMA.parse(wfirma)).toEqual(wfirma);
    expect(CONNECTION_SCHEMA.parse({ provider: 'infakt', apiKey: 'x'.repeat(40) })).toEqual({
      provider: 'infakt',
      apiKey: 'x'.repeat(40),
      sandbox: false,
    });
    for (const bad of [
      { provider: 'infakt', apiKey: 'short' },
      { provider: 'infakt', apiKey: `${'x'.repeat(20)}\r\nX-Evil: 1` },
      { provider: 'infakt', apiKey: 'x'.repeat(201) },
      { ...wfirma, companyId: '12a' },
      { provider: 'ksef', apiKey: 'x'.repeat(40) },
    ]) {
      expect(CONNECTION_SCHEMA.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('knows which services issue a bill (rachunek) for a seller outside VAT registration', () => {
    expect(providerIssuesBills('fakturownia')).toBe(true);
    expect(providerIssuesBills('wfirma')).toBe(true);
    expect(providerIssuesBills('infakt')).toBe(false);
  });
});

describe('the buyer’s billing data at checkout', () => {
  const company = {
    kind: 'company',
    name: 'Firma Szkoleniowa Sp. z o.o.',
    taxId: '526-000-12-46',
    street: 'Prosta 1',
    postalCode: '00-001',
    city: 'Warszawa',
  };

  it('takes a company with a valid NIP (checksum) and a Polish address', () => {
    expect(BILLING_SCHEMA.parse(company)).toEqual({
      ...company,
      taxId: '5260001246',
      country: 'PL',
    });
    expect(BILLING_SCHEMA.safeParse({ ...company, taxId: '5260001245' }).success).toBe(false);
    expect(BILLING_SCHEMA.safeParse({ ...company, postalCode: '00001' }).success).toBe(false);
    expect(BILLING_SCHEMA.safeParse({ ...company, country: 'DE' }).success).toBe(false);
    expect(BILLING_SCHEMA.safeParse({ ...company, name: '' }).success).toBe(false);
  });

  it('takes a person who wants no invoice with nothing more, and one who does with a name and an address', () => {
    expect(BILLING_SCHEMA.parse({ kind: 'person', wantsInvoice: false })).toEqual({
      kind: 'person',
      wantsInvoice: false,
    });
    const person = {
      kind: 'person',
      wantsInvoice: true,
      name: 'Marta Nowak',
      street: 'Długa 5/2',
      postalCode: '30-001',
      city: 'Kraków',
    };
    expect(BILLING_SCHEMA.parse(person)).toEqual({ ...person, country: 'PL' });
    const missing = BILLING_SCHEMA.safeParse({ kind: 'person', wantsInvoice: true });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((issue) => issue.path.join('.')).sort()).toEqual([
      'city',
      'name',
      'postalCode',
      'street',
    ]);
  });
});

describe('amounts and dates on documents', () => {
  it('splits an amount over weights by the largest remainder, summing exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1000, [49_700, 0, 30_000])).toEqual([624, 0, 376]);
    expect(allocate(1, [1, 2])).toEqual([0, 1]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    expect(allocate(79_700, [49_700, 30_000])).toEqual([49_700, 30_000]);
    const split = allocate(9_999, [3_333, 3_333, 3_334]);
    expect(split.reduce((sum, part) => sum + part, 0)).toBe(9_999);
    expect(() => allocate(1, [0, 0])).toThrow();
    expect(() => allocate(-1, [1])).toThrow();
  });

  it('never gives a part more than its weight when the amount is at most the weights’ sum', () => {
    for (let amount = 0; amount <= 7; amount += 1) {
      const parts = allocate(amount, [1, 3, 3]);
      parts.forEach((part, index) => expect(part).toBeLessThanOrEqual([1, 3, 3][index] ?? 0));
    }
  });

  it('splits exactly however large the amounts, where floating point would misorder the remainders', () => {
    // amount × weight is beyond 2^53 here: the exact largest remainders give the second part 1 less.
    const weights = [427_001_566, 427_001_568, 427_001_566, 427_001_566, 427_001_566];
    expect(allocate(2_135_007_800, weights)).toEqual([
      427_001_560, 427_001_561, 427_001_560, 427_001_560, 427_001_559,
    ]);
  });

  it('works out the net from a gross amount at a rate in basis points, rounded half up', () => {
    expect(netFromGross(12_300, 2_300)).toBe(10_000);
    expect(netFromGross(49_700, 2_300)).toBe(40_407);
    expect(netFromGross(1, 2_300)).toBe(1);
    expect(netFromGross(10_800, 800)).toBe(10_000);
    expect(netFromGross(9_999, 0)).toBe(9_999);
    expect(netFromGross(9_999, null)).toBe(9_999);
    expect(netFromGross(12_345, 850)).toBe(11_378);
  });

  it('writes minor units as a decimal amount and a time as the platform’s calendar day', () => {
    expect(formatAmount(49_700)).toBe('497.00');
    expect(formatAmount(5)).toBe('0.05');
    expect(formatAmount(-1_050)).toBe('-10.50');
    expect(formatAmount(0)).toBe('0.00');
    // 23:30 UTC on 31 December is already New Year's Day in Warsaw.
    expect(localDate(new Date('2026-12-31T23:30:00Z'), 'Europe/Warsaw')).toBe('2027-01-01');
    expect(localDate(new Date('2026-12-31T23:30:00Z'), 'UTC')).toBe('2026-12-31');
  });

  it('never writes a broken date when the calendar gives no day', () => {
    const parts = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
      .mockReturnValue([{ type: 'year', value: '2026' }]);
    try {
      expect(() => localDate(new Date('2026-12-07T10:00:00Z'), 'Europe/Warsaw')).toThrow();
    } finally {
      parts.mockRestore();
    }
  });
});

describe('billingOfferOf: what the checkout offers', () => {
  const seller = { kind: 'company' as const, vatStatus: 'active' as const };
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

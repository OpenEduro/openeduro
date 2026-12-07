import { describe, expect, it } from 'vitest';
import {
  ProviderError,
  createFakturowniaClient,
  createInfaktClient,
  createWfirmaClient,
  invoicingClientsFromEnv,
  type CorrectionRequest,
  type IssueRequest,
} from '../src/index';
import { createFakeFakturownia, createFakeInfakt, createFakeWfirma } from '../src/testing';

// ADR 0033: one adapter per invoicing service, plain fetch, answers checked, never a duplicate document.

const company = {
  kind: 'company' as const,
  name: 'Firma Szkoleniowa Sp. z o.o.',
  taxId: '5260001246',
  street: 'Prosta 1',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL' as const,
  email: 'biuro@firma.example',
};
const person = {
  kind: 'person' as const,
  name: 'Marta Anna Nowak',
  taxId: null,
  street: 'Długa 5/2',
  postalCode: '30-001',
  city: 'Kraków',
  country: 'PL' as const,
  email: 'marta@example.com',
};
const VAT_23 = { code: '23', percentBasisPoints: 2_300, exemption: null };

const invoiceOf = (fields: Partial<IssueRequest> = {}): IssueRequest => ({
  key: '7d1f6c55-1111-4a8b-9c1d-000000000001',
  kind: 'invoice',
  currency: 'PLN',
  sellDate: '2026-12-07',
  buyer: company,
  // Free items never reach the services: the queue leaves them out.
  lines: [{ title: 'Pewność siebie', gross: 49_700 }],
  vat: VAT_23,
  ...fields,
});

const correctionOf = (invoice: { id: string; number: string }): CorrectionRequest => ({
  key: '7d1f6c55-1111-4a8b-9c1d-000000000002',
  currency: 'PLN',
  date: '2026-12-09',
  buyer: company,
  vat: VAT_23,
  invoice,
  previous: { id: invoice.id },
  lines: [{ title: 'Pewność siebie', before: 49_700, after: 39_700 }],
});

const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) =>
      error instanceof ProviderError ? { code: error.code, retryable: error.retryable } : error,
  );

/** A refusal with whether the service may have handled the request all the same. */
const doubt = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) =>
      error instanceof ProviderError
        ? { code: error.code, retryable: error.retryable, ambiguous: error.ambiguous }
        : error,
  );

describe('an answer that never came', () => {
  const credentials = { provider: 'infakt' as const, apiKey: 'infakt-key-123', sandbox: false };

  it('tells a request that never left from one the service may have handled', async () => {
    const fake = createFakeInfakt({ apiKey: 'infakt-key-123' });
    const client = createInfaktClient({ fetch: fake.fetch });
    const issue = () => doubt(client.issue(credentials, invoiceOf()));

    // The connection was refused, or the service said it is busy: nothing was created.
    fake.failNext('refused');
    expect(await issue()).toEqual({ code: 'unreachable', retryable: true, ambiguous: false });
    for (const status of [503, 429, 408]) {
      fake.failNext({ status });
      expect(await issue()).toEqual({ code: 'unreachable', retryable: true, ambiguous: false });
    }
    // The request may have reached the service: no answer in time, a reset, an unknown network failure, an error
    // after it was handled.
    for (const failure of ['lost', 'timeout', 'network'] as const) {
      fake.failNext(failure);
      expect(await issue()).toEqual({ code: 'unreachable', retryable: true, ambiguous: true });
    }
    for (const status of [500, 502, 504]) {
      fake.failNext({ status });
      expect(await issue()).toEqual({ code: 'unreachable', retryable: true, ambiguous: true });
    }
    // A read creates nothing: it is never in doubt.
    fake.failNext('timeout');
    expect(await doubt(client.poll(credentials, 'task-1', 'invoice'))).toEqual({
      code: 'unreachable',
      retryable: true,
      ambiguous: false,
    });
  });
});

describe('Fakturownia', () => {
  const credentials = {
    provider: 'fakturownia' as const,
    prefix: 'anna',
    apiToken: 'token-anna-123',
  };
  const setup = () => {
    const fake = createFakeFakturownia({ prefix: 'anna', apiToken: 'token-anna-123' });
    return { fake, client: createFakturowniaClient({ fetch: fake.fetch }) };
  };

  it('checks the token on the account’s own subdomain, with a Bearer header', async () => {
    const { fake, client } = setup();
    expect(await client.verify(credentials)).toBe('ok');
    expect(await client.verify({ ...credentials, apiToken: 'wrong-token-1' })).toBe(
      'invalid-credentials',
    );
    fake.failNext('network');
    expect(await client.verify(credentials)).toBe('unreachable');
    fake.failNext({ status: 503 });
    expect(await client.verify(credentials)).toBe('unreachable');
    expect(fake.requests[0]).toMatchObject({
      method: 'GET',
      path: '/departments.json',
      headers: { authorization: 'Bearer token-anna-123' },
    });
  });

  it('issues a paid VAT invoice in gross amounts, with our key as its unique oid', async () => {
    const { fake, client } = setup();
    const result = await client.issue(credentials, invoiceOf());

    expect(result).toEqual({
      status: 'issued',
      id: '1',
      number: '1/12/2026',
      link: 'https://anna.fakturownia.pl/invoice/tok1abc',
    });
    expect(fake.requests.at(-1)?.body).toEqual({
      invoice: {
        kind: 'vat',
        sell_date: '2026-12-07',
        paid_date: '2026-12-07',
        payment_to: '2026-12-07',
        status: 'paid',
        payment_type: 'card',
        currency: 'PLN',
        oid: '7d1f6c55-1111-4a8b-9c1d-000000000001',
        oid_unique: 'yes',
        buyer_company: true,
        buyer_name: 'Firma Szkoleniowa Sp. z o.o.',
        buyer_tax_no: '5260001246',
        buyer_street: 'Prosta 1',
        buyer_post_code: '00-001',
        buyer_city: 'Warszawa',
        buyer_country: 'PL',
        buyer_email: 'biuro@firma.example',
        calculating_strategy: {
          position: 'keep_gross',
          sum: 'keep_gross',
          invoice_form_price_kind: 'gross',
        },
        positions: [
          { name: 'Pewność siebie', quantity: 1, total_price_gross: '497.00', tax: '23' },
        ],
      },
    });
  });

  it('issues a person’s invoice, a VAT-exempt seller’s zw with its basis, and a bill', async () => {
    const { fake, client } = setup();
    await client.issue(
      credentials,
      invoiceOf({
        buyer: person,
        vat: { code: 'zw', percentBasisPoints: null, exemption: 'art113' },
      }),
    );
    const exempt = (fake.requests.at(-1)?.body as { invoice: Record<string, unknown> }).invoice;
    expect(exempt).toMatchObject({
      buyer_company: false,
      buyer_name: 'Marta Anna Nowak',
      buyer_first_name: 'Marta Anna',
      buyer_last_name: 'Nowak',
      exempt_tax_kind:
        'Zwolnienie ze względu na nieprzekroczenie limitu obrotu (art. 113 ust 1 i 9 ustawy o VAT)',
      positions: [{ name: 'Pewność siebie', quantity: 1, total_price_gross: '497.00', tax: 'zw' }],
    });
    expect(exempt).not.toHaveProperty('buyer_tax_no');

    await client.issue(
      credentials,
      invoiceOf({
        key: 'bill-key-1',
        kind: 'bill',
        vat: { code: 'zw', percentBasisPoints: null, exemption: null },
      }),
    );
    const bill = (fake.requests.at(-1)?.body as { invoice: Record<string, unknown> }).invoice;
    expect(bill).toMatchObject({
      kind: 'bill',
      positions: [{ name: 'Pewność siebie', quantity: 1, total_price_gross: '497.00' }],
    });
    expect(bill).not.toHaveProperty('exempt_tax_kind');
    expect((bill.positions as Record<string, unknown>[])[0]).not.toHaveProperty('tax');
  });

  it('finds the invoice it already issued when asked again with the same key, instead of a duplicate', async () => {
    const { fake, client } = setup();
    const first = await client.issue(credentials, invoiceOf());
    const again = await client.issue(credentials, invoiceOf());

    expect(again).toEqual(first);
    expect(fake.invoices.size).toBe(1);
  });

  it('tries again later when the key is taken but its document is not found yet', async () => {
    const { fake, client } = setup();
    fake.failNext(
      { status: 422, body: { code: 'error', message: { oid: ['- jest już zajęte'] } } },
      { status: 200, body: [] },
    );
    expect(await rejection(client.issue(credentials, invoiceOf()))).toEqual({
      code: 'unreachable',
      retryable: true,
    });
  });

  it('corrects an invoice line by line: gross before, after and the difference', async () => {
    const { fake, client } = setup();
    const invoice = await client.issue(credentials, invoiceOf());
    if (invoice.status !== 'issued') throw new Error('not issued');
    const correction = await client.correct(credentials, correctionOf(invoice));

    expect(correction).toMatchObject({ status: 'issued', id: '2', number: '2/12/2026' });
    expect(fake.requests.at(-1)?.body).toMatchObject({
      invoice: {
        kind: 'correction',
        from_invoice_id: '1',
        invoice_id: '1',
        correction_reason: 'Zwrot',
        oid: '7d1f6c55-1111-4a8b-9c1d-000000000002',
        oid_unique: 'yes',
        currency: 'PLN',
        buyer_tax_no: '5260001246',
        positions: [
          {
            name: 'Pewność siebie',
            quantity: 1,
            total_price_gross: '-100.00',
            tax: '23',
            kind: 'correction',
            correction_before_attributes: {
              name: 'Pewność siebie',
              quantity: 1,
              total_price_gross: '497.00',
              tax: '23',
              kind: 'correction_before',
            },
            correction_after_attributes: {
              name: 'Pewność siebie',
              quantity: 1,
              total_price_gross: '397.00',
              tax: '23',
              kind: 'correction_after',
            },
          },
        ],
      },
    });
  });

  it('e-mails an issued document; an answer of 200 with "status":"error" is not done yet', async () => {
    const { fake, client } = setup();
    const invoice = await client.issue(credentials, invoiceOf());
    if (invoice.status !== 'issued') throw new Error('not issued');
    fake.emailNotReady(1);

    expect(
      await rejection(
        client.email(credentials, { id: invoice.id, kind: 'invoice' }, company.email),
      ),
    ).toEqual({ code: 'not-ready', retryable: true });
    await client.email(credentials, { id: invoice.id, kind: 'invoice' }, company.email);
    expect(fake.emailed).toEqual([1]);
    // The address is the invoice's buyer_email: never in the URL.
    expect(fake.requests.at(-1)?.query).toEqual({});
  });

  it('tells refusals from silences: retried only when the service did not answer', async () => {
    const { fake, client } = setup();
    fake.failNext({ status: 422, body: { code: 'error', message: { buyer_tax_no: ['zły'] } } });
    expect(await rejection(client.issue(credentials, invoiceOf()))).toEqual({
      code: 'rejected',
      retryable: false,
    });
    fake.failNext({ status: 200, body: { code: 'error', message: 'coś poszło nie tak' } });
    expect(await rejection(client.issue(credentials, invoiceOf()))).toEqual({
      code: 'rejected',
      retryable: false,
    });
    fake.failNext({ status: 500 });
    expect(await rejection(client.issue(credentials, invoiceOf()))).toEqual({
      code: 'unreachable',
      retryable: true,
    });
    fake.failNext('network');
    expect(await rejection(client.issue(credentials, invoiceOf()))).toEqual({
      code: 'unreachable',
      retryable: true,
    });
    expect(
      await rejection(client.issue({ ...credentials, apiToken: 'wrong-token-1' }, invoiceOf())),
    ).toEqual({ code: 'invalid-credentials', retryable: false });
    // A redirect is never followed: it would carry the token elsewhere.
    fake.failNext({ status: 302 });
    expect(await rejection(client.issue(credentials, invoiceOf()))).toMatchObject({
      retryable: false,
    });
  });
});

describe('inFakt', () => {
  const credentials = { provider: 'infakt' as const, apiKey: 'infakt-key-123', sandbox: false };
  const setup = () => {
    const fake = createFakeInfakt({ apiKey: 'infakt-key-123' });
    return { fake, client: createInfaktClient({ fetch: fake.fetch }) };
  };

  it('checks the key on the account’s details, in production or in the sandbox', async () => {
    const { fake, client } = setup();
    expect(await client.verify(credentials)).toBe('ok');
    expect(await client.verify({ ...credentials, sandbox: true })).toBe('ok');
    expect(await client.verify({ ...credentials, apiKey: 'wrong-key-123' })).toBe(
      'invalid-credentials',
    );
    expect(fake.requests.map((request) => request.host)).toEqual([
      'api.infakt.pl',
      'api.sandbox-infakt.pl',
      'api.infakt.pl',
    ]);
    expect(fake.requests[0]).toMatchObject({
      path: '/api/v3/account/details.json',
      headers: { 'x-infakt-apikey': 'infakt-key-123' },
    });
  });

  it('accepts an invoice as a task in grosze, then the poll finds the issued invoice', async () => {
    const { fake, client } = setup();
    fake.processingPolls(1);
    const accepted = await client.issue(credentials, invoiceOf());
    if (accepted.status !== 'processing') throw new Error('not accepted');

    expect(fake.requests.at(-1)).toMatchObject({
      method: 'POST',
      path: '/api/v3/async/invoices.json',
      body: {
        invoice: {
          kind: 'vat',
          currency: 'PLN',
          sale_date: '2026-12-07',
          paid_date: '2026-12-07',
          status: 'paid',
          payment_method: 'card',
          client_business_activity_kind: 'other_business',
          client_company_name: 'Firma Szkoleniowa Sp. z o.o.',
          client_tax_code: '5260001246',
          client_street: 'Prosta 1',
          client_post_code: '00-001',
          client_city: 'Warszawa',
          client_country: 'PL',
          services: [
            { name: 'Pewność siebie', quantity: 1, gross_price: 49_700, tax_symbol: '23' },
          ],
        },
      },
    });
    expect(await client.poll(credentials, accepted.task, 'invoice')).toEqual({
      status: 'processing',
      task: accepted.task,
    });
    const issued = await client.poll(credentials, accepted.task, 'invoice');
    expect(issued).toMatchObject({ status: 'issued', number: '1/12/2026', link: null });
  });

  it('names a person by first and last name; zw by art. 113 takes inFakt’s exemption id 1', async () => {
    const { fake, client } = setup();
    await client.issue(
      credentials,
      invoiceOf({
        buyer: person,
        vat: { code: 'zw', percentBasisPoints: null, exemption: 'art113' },
      }),
    );
    const body = (fake.requests.at(-1)?.body as { invoice: Record<string, unknown> }).invoice;
    expect(body).toMatchObject({
      client_business_activity_kind: 'private_person',
      client_first_name: 'Marta Anna',
      client_last_name: 'Nowak',
      vat_exemption_reason: 1,
      services: [{ name: 'Pewność siebie', quantity: 1, gross_price: 49_700, tax_symbol: 'zw' }],
    });
    expect(body).not.toHaveProperty('client_tax_code');

    // art. 43 has many points: inFakt takes the basis chosen in the account's settings.
    await client.issue(
      credentials,
      invoiceOf({ vat: { code: 'zw', percentBasisPoints: null, exemption: 'art43' } }),
    );
    expect(
      (fake.requests.at(-1)?.body as { invoice: Record<string, unknown> }).invoice,
    ).not.toHaveProperty('vat_exemption_reason');
  });

  it('refuses a bill without asking inFakt, which issues none', async () => {
    const { fake, client } = setup();
    expect(await rejection(client.issue(credentials, invoiceOf({ kind: 'bill' })))).toEqual({
      code: 'not-supported',
      retryable: false,
    });
    expect(fake.requests).toEqual([]);
  });

  it('reports a task inFakt could not process as rejected', async () => {
    const { fake, client } = setup();
    fake.failNextTask();
    const accepted = await client.issue(credentials, invoiceOf());
    if (accepted.status !== 'processing') throw new Error('not accepted');
    expect(await rejection(client.poll(credentials, accepted.task, 'invoice'))).toEqual({
      code: 'rejected',
      retryable: false,
    });
  });

  it('takes the first correction’s net before from the invoice at 8% and 5%, and a later one’s from gross', async () => {
    const { fake, client } = setup();
    const issued = async (gross: number, vat: typeof VAT_23) => {
      const accepted = await client.issue(
        credentials,
        invoiceOf({ key: `key-${gross}`, vat, lines: [{ title: 'Kurs', gross }] }),
      );
      if (accepted.status !== 'processing') throw new Error('not accepted');
      const invoice = await client.poll(credentials, accepted.task, 'invoice');
      if (invoice.status !== 'issued') throw new Error('not issued');
      return invoice;
    };
    const lastServices = () =>
      (fake.requests.at(-1)?.body as { corrective_invoice: { services: unknown[] } })
        .corrective_invoice.services;
    const nets = (services: unknown[]) =>
      services.map((service) => (service as { unit_net_price: number }).unit_net_price);

    // 100.07 gross at 8%: the invoice states 92.65 net (worked out again it would be 92.66); 50.01 is 46.31 net.
    const VAT_8 = { code: '8', percentBasisPoints: 800, exemption: null };
    const at8 = await issued(10_007, VAT_8);
    const correction8 = {
      ...correctionOf(at8),
      vat: VAT_8,
      lines: [{ title: 'Kurs', before: 10_007, after: 5_001 }],
    };
    await client.correct(credentials, correction8);
    expect(nets(lastServices())).toEqual([9_265, 4_631]);

    // 99.99 gross at 5%: 95.22 net on the invoice (95.23 worked out again); 33.33 is 31.74 net.
    const VAT_5 = { code: '5', percentBasisPoints: 500, exemption: null };
    const at5 = await issued(9_999, VAT_5);
    await client.correct(credentials, {
      ...correctionOf(at5),
      vat: VAT_5,
      lines: [{ title: 'Kurs', before: 9_999, after: 3_333 }],
    });
    expect(nets(lastServices())).toEqual([9_522, 3_174]);

    // A later correction starts from the previous one's after, worked out from gross the same way as then.
    await client.correct(credentials, {
      ...correction8,
      previous: { id: 'an-earlier-correction' },
      lines: [{ title: 'Kurs', before: 5_001, after: 0 }],
    });
    expect(nets(lastServices())).toEqual([4_631, 0]);

    // Lines that do not match the invoice's are refused, never guessed.
    expect(
      await rejection(
        client.correct(credentials, {
          ...correction8,
          lines: [
            { title: 'Kurs', before: 5_000, after: 0 },
            { title: 'Inny', before: 5_007, after: 0 },
          ],
        }),
      ),
    ).toEqual({ code: 'rejected', retryable: false });
  });

  it('corrects in net amounts only: before as the invoice states it, after worked out from gross', async () => {
    const { fake, client } = setup();
    const accepted = await client.issue(credentials, invoiceOf());
    if (accepted.status !== 'processing') throw new Error('not accepted');
    const invoice = await client.poll(credentials, accepted.task, 'invoice');
    if (invoice.status !== 'issued') throw new Error('not issued');

    const task = await client.correct(credentials, correctionOf(invoice));
    expect(task).toMatchObject({ status: 'processing' });
    expect(fake.requests.at(-1)).toMatchObject({
      path: '/api/v3/async/corrective_invoices.json',
      body: {
        corrective_invoice: {
          corrected_invoice_number: '1/12/2026',
          corrected_invoice_date: new Date().toISOString().slice(0, 10),
          correction_reason: 'other',
          currency: 'PLN',
          invoice_date: '2026-12-09',
          payment_method: 'card',
          client_company_name: 'Firma Szkoleniowa Sp. z o.o.',
          client_tax_code: '5260001246',
          services: [
            // The invoice states 404.06 net for 497.00 gross (inFakt's own rounding); 397.00 at 23% is 322.76.
            {
              group: '1',
              name: 'Pewność siebie',
              quantity: 1,
              unit_net_price: 40_406,
              tax_symbol: '23',
              correction: false,
            },
            {
              group: '1',
              name: 'Pewność siebie',
              quantity: 1,
              unit_net_price: 32_276,
              tax_symbol: '23',
              correction: true,
            },
          ],
        },
      },
    });
    if (task.status !== 'processing') throw new Error('not accepted');
    expect(await client.poll(credentials, task.task, 'correction')).toMatchObject({
      status: 'issued',
      number: '2/12/2026',
    });
  });

  it('e-mails invoices and corrections to the buyer’s address', async () => {
    const { fake, client } = setup();
    const accepted = await client.issue(credentials, invoiceOf());
    if (accepted.status !== 'processing') throw new Error('not accepted');
    const invoice = await client.poll(credentials, accepted.task, 'invoice');
    if (invoice.status !== 'issued') throw new Error('not issued');

    await client.email(credentials, { id: invoice.id, kind: 'invoice' }, company.email);
    expect(fake.requests.at(-1)).toMatchObject({
      path: `/api/v3/invoices/${invoice.id}/deliver_via_email.json`,
      body: { print_type: 'original', recipient: company.email, locale: 'pl', send_copy: false },
    });
    expect(fake.emailed).toEqual([{ uuid: invoice.id, recipient: company.email }]);
  });
});

describe('wFirma', () => {
  const keys = {
    companyId: '4711',
    accessKey: 'access-key-1',
    secretKey: 'secret-key-1',
    appKey: 'app-key-0001',
  };
  const credentials = { provider: 'wfirma' as const, ...keys };
  const setup = () => {
    const fake = createFakeWfirma(keys);
    return { fake, client: createWfirmaClient({ fetch: fake.fetch }) };
  };
  type Sent = { invoices: Record<string, { invoice: Record<string, unknown> }> };
  const sentInvoice = (body: unknown) => (body as Sent).invoices['0']?.invoice;

  it('checks the three keys and the company, reading the result from status.code', async () => {
    const { fake, client } = setup();
    expect(await client.verify(credentials)).toBe('ok');
    expect(await client.verify({ ...credentials, appKey: 'wrong-app-key' })).toBe(
      'invalid-credentials',
    );
    expect(await client.verify({ ...credentials, companyId: '1' })).toBe('invalid-credentials');
    fake.failNext({ status: 200, body: { status: { code: 'OUT OF SERVICE' } } });
    expect(await client.verify(credentials)).toBe('unreachable');
    expect(fake.requests[0]).toMatchObject({
      path: '/companies/get/4711',
      query: { inputFormat: 'json', outputFormat: 'json', company_id: '4711' },
      headers: { accesskey: 'access-key-1', secretkey: 'secret-key-1', appkey: 'app-key-0001' },
    });
  });

  it('looks for its key first, then adds a paid invoice in gross amounts with numbered branches', async () => {
    const { fake, client } = setup();
    const result = await client.issue(credentials, invoiceOf());

    expect(result).toEqual({ status: 'issued', id: '1', number: 'FV 1/2026', link: null });
    expect(fake.requests.map((request) => request.path)).toEqual([
      '/invoices/find',
      '/invoices/add',
    ]);
    expect(sentInvoice(fake.requests[1]?.body)).toEqual({
      contractor: {
        name: 'Firma Szkoleniowa Sp. z o.o.',
        street: 'Prosta 1',
        zip: '00-001',
        city: 'Warszawa',
        country: 'PL',
        tax_id_type: 'nip',
        nip: '5260001246',
        email: 'biuro@firma.example',
      },
      type: 'normal',
      price_type: 'brutto',
      paymentmethod: 'payment_card',
      disposaldate: '2026-12-07',
      paymentdate: '2026-12-07',
      alreadypaid_initial: '497.00',
      currency: 'PLN',
      id_external: '7d1f6c55-1111-4a8b-9c1d-000000000001',
      invoicecontents: {
        0: {
          invoicecontent: {
            name: 'Pewność siebie',
            count: 1,
            unit: 'szt.',
            price: '497.00',
            vat: '23',
          },
        },
      },
    });
  });

  it('issues a person’s zw invoice and a bill without VAT', async () => {
    const { fake, client } = setup();
    await client.issue(
      credentials,
      invoiceOf({
        buyer: person,
        vat: { code: 'zw', percentBasisPoints: null, exemption: 'art43' },
      }),
    );
    const exempt = sentInvoice(fake.requests.at(-1)?.body);
    expect(exempt?.contractor).toMatchObject({ name: 'Marta Anna Nowak', tax_id_type: 'none' });
    expect(exempt?.contractor).not.toHaveProperty('nip');
    expect(exempt?.invoicecontents).toMatchObject({ 0: { invoicecontent: { vat: 'ZW' } } });

    await client.issue(credentials, invoiceOf({ key: 'bill-key-2', kind: 'bill' }));
    const bill = sentInvoice(fake.requests.at(-1)?.body);
    expect(bill?.type).toBe('bill');
    expect(
      (bill?.invoicecontents as Record<string, { invoicecontent: Record<string, unknown> }>)['0']
        ?.invoicecontent,
    ).not.toHaveProperty('vat');
  });

  it('finds the invoice with its key instead of adding a duplicate', async () => {
    const { fake, client } = setup();
    const first = await client.issue(credentials, invoiceOf());
    expect(await client.issue(credentials, invoiceOf())).toEqual(first);
    expect(fake.invoices.size).toBe(1);
  });

  it('corrects the lines of the latest document of the invoice, by their ids', async () => {
    const { fake, client } = setup();
    const invoice = await client.issue(credentials, invoiceOf());
    if (invoice.status !== 'issued') throw new Error('not issued');
    const correction = await client.correct(credentials, correctionOf(invoice));

    expect(correction).toEqual({ status: 'issued', id: '2', number: 'KOR 2/2026', link: null });
    const sent = sentInvoice(fake.requests.at(-1)?.body);
    expect(sent).toMatchObject({
      type: 'correction',
      parent_id: '1',
      id_external: '7d1f6c55-1111-4a8b-9c1d-000000000002',
      price_type: 'brutto',
      invoicecontents: {
        0: {
          invoicecontent: { parent_id: '101', name: 'Pewność siebie', count: 1, price: '397.00' },
        },
      },
    });
  });

  it('sends a document to the buyer’s address, and maps wFirma’s status codes', async () => {
    const { fake, client } = setup();
    const invoice = await client.issue(credentials, invoiceOf());
    if (invoice.status !== 'issued') throw new Error('not issued');
    await client.email(credentials, { id: invoice.id, kind: 'invoice' }, company.email);
    expect(fake.emailed).toEqual([{ id: '1', email: company.email }]);

    fake.failNext({ status: 200, body: { status: { code: 'ERROR' } } });
    expect(await rejection(client.issue(credentials, invoiceOf({ key: 'k-3' })))).toEqual({
      code: 'rejected',
      retryable: false,
    });
    fake.failNext({ status: 200, body: { status: { code: 'TOTAL REQUESTS LIMIT EXCEEDED' } } });
    expect(await rejection(client.issue(credentials, invoiceOf({ key: 'k-3' })))).toEqual({
      code: 'unreachable',
      retryable: true,
    });
    fake.failNext('network');
    expect(await rejection(client.issue(credentials, invoiceOf({ key: 'k-3' })))).toEqual({
      code: 'unreachable',
      retryable: true,
    });
  });
});

describe('the services’ addresses', () => {
  it('may be replaced for a local e2e stub only, never another host', () => {
    expect(() =>
      invoicingClientsFromEnv({ FAKTUROWNIA_API_URL: 'http://localhost:4010' }),
    ).not.toThrow();
    for (const name of ['FAKTUROWNIA_API_URL', 'INFAKT_API_URL', 'WFIRMA_API_URL']) {
      expect(() => invoicingClientsFromEnv({ [name]: 'https://evil.example' })).toThrow(name);
      expect(() => invoicingClientsFromEnv({ [name]: 'http://10.0.0.1:80' })).toThrow(name);
    }
  });

  it('sends Fakturownia’s requests to the stub when replaced', async () => {
    const fake = createFakeFakturownia({ prefix: 'anna', apiToken: 'token-anna-123' });
    const client = createFakturowniaClient({ fetch: fake.fetch, baseUrl: 'http://localhost:4010' });
    expect(
      await client.verify({ provider: 'fakturownia', prefix: 'anna', apiToken: 'token-anna-123' }),
    ).toBe('ok');
    expect(fake.requests[0]?.host).toBe('localhost:4010');
  });
});

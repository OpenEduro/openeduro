import { randomBytes, randomUUID } from 'node:crypto';
import { LockMode, type InferEntity } from '@mikro-orm/core';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  InvoicingBuyer,
  InvoicingConnection,
  InvoicingDocument,
  InvoicingSettings,
  InvoicingVatRate,
  addVatRate,
  connectInvoicing,
  createFakturowniaClient,
  disconnectInvoicing,
  documentQueued,
  exportInvoicing,
  listDocuments,
  orderDocuments,
  processDocument,
  queueOrderCorrection,
  orderDocumentPlan,
  queueOrderInvoice,
  retryDocument,
  saveInvoicingSettings,
  saveOrderBilling,
  type InvoicedOrder,
  type InvoicingDeps,
  type TenantTransactions,
  type InvoicingSeller,
} from '../src/index';
import {
  FAKE_CONNECTIONS,
  createFakeFakturownia,
  createFakeInvoicing,
  type FakeInvoicing,
} from '../src/testing';

// ADR 0033: documents for paid orders at the connected service, their corrections, retries and e-mails.

let db: TestDatabase;
let services: FakeInvoicing;
let deps: InvoicingDeps;
let queue: { documentId: string; startAfter: Date | undefined }[];
let bus: EventBus;
const box = createSecretBox(randomBytes(32));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      InvoicingConnection,
      InvoicingSettings,
      InvoicingVatRate,
      InvoicingBuyer,
      InvoicingDocument,
    ],
  });
});

beforeEach(() => {
  services = createFakeInvoicing();
  deps = { box, clients: services.clients };
  queue = [];
  bus = {
    emit: (_context, event, payload, options) => {
      expect(event).toBe(documentQueued);
      queue.push({ ...(payload as { documentId: string }), startAfter: options?.startAfter });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
/** The platform's transactions, as the web opens them: a new one each time. */
const transactions =
  (tenantId: string): TenantTransactions =>
  (work) =>
    inTenant(tenantId, work);

/** Runs the queued document jobs one by one, as the worker would (each in its own transaction). */
async function runJobs(tenant: string, limit = 60): Promise<number> {
  let ran = 0;
  while (queue.length > 0 && ran < limit) {
    const job = queue.shift();
    if (!job) break;
    await inTenant(tenant, (ctx) => processDocument(ctx, deps, bus, job.documentId));
    ran += 1;
  }
  return ran;
}

const documentsOf = (tenant: string) =>
  inTenant(tenant, ({ em }) =>
    em.find(InvoicingDocument, {}, { orderBy: { sequence: 'asc' }, refresh: true }),
  );

const COMPANY = {
  kind: 'company' as const,
  name: 'Firma Szkoleniowa Sp. z o.o.',
  taxId: '5260001246',
  street: 'Prosta 1',
  postalCode: '00-001',
  city: 'Warszawa',
};
const VAT_ACTIVE: InvoicingSeller = { kind: 'company', vatStatus: 'active' };
const TIME_ZONE = 'Europe/Warsaw';

const orderOf = (fields: Partial<InvoicedOrder> = {}): InvoicedOrder => ({
  id: randomUUID(),
  currency: 'PLN',
  total: 79_700,
  refunded: 0,
  paidAt: new Date('2026-12-07T10:00:00Z'),
  buyer: { email: 'marta@example.com', name: 'Marta Nowak' },
  items: [
    { title: 'Pewność siebie', amount: 49_700 },
    { title: 'Pakiet ćwiczeń', amount: 30_000 },
  ],
  ...fields,
});

/** A platform connected to a service, and a paid order whose buyer asked for an invoice. */
async function platformWith(
  connection: keyof typeof FAKE_CONNECTIONS = 'fakturownia',
  order: InvoicedOrder = orderOf(),
) {
  const tenant = randomUUID();
  await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS[connection]);
  await inTenant(tenant, (ctx) => saveOrderBilling(ctx, order.id, COMPANY, VAT_ACTIVE));
  return { tenant, order };
}

const invoice = (
  tenant: string,
  order: InvoicedOrder,
  seller: InvoicingSeller | null = VAT_ACTIVE,
) => inTenant(tenant, (ctx) => queueOrderInvoice(ctx, bus, { order, seller, timeZone: TIME_ZONE }));
const correct = (tenant: string, order: InvoicedOrder) =>
  inTenant(tenant, (ctx) => queueOrderCorrection(ctx, bus, { order, timeZone: TIME_ZONE }));

type Sent = { invoice: Record<string, unknown> };
/** The last document sent to Fakturownia (later requests may be its e-mail). */
const lastFakturownia = () =>
  (
    services.fakturownia.requests.findLast(
      (request) => request.method === 'POST' && request.path === '/invoices.json',
    )?.body as Sent
  ).invoice;

describe('issuing a paid order’s document', () => {
  it('issues a company’s invoice at the service, then has the service e-mail it', async () => {
    const { tenant, order } = await platformWith();
    expect(await invoice(tenant, order)).toEqual({
      status: 'queued',
      documentId: expect.any(String),
    });
    const [pending] = await documentsOf(tenant);
    expect(pending).toMatchObject({
      orderId: order.id,
      sequence: 0,
      kind: 'invoice',
      provider: 'fakturownia',
      status: 'pending',
      amount: 79_700,
      currency: 'PLN',
    });
    expect(queue).toEqual([{ documentId: pending?.id, startAfter: undefined }]);

    await runJobs(tenant, 1);
    expect(lastFakturownia()).toMatchObject({
      kind: 'vat',
      oid: pending?.id,
      sell_date: '2026-12-07',
      currency: 'PLN',
      buyer_name: COMPANY.name,
      buyer_tax_no: COMPANY.taxId,
      buyer_email: 'marta@example.com',
      positions: [
        { name: 'Pewność siebie', total_price_gross: '497.00', tax: '23' },
        { name: 'Pakiet ćwiczeń', total_price_gross: '300.00', tax: '23' },
      ],
    });
    const [issued] = await documentsOf(tenant);
    expect(issued).toMatchObject({
      status: 'issued',
      providerDocumentId: '1',
      number: '1/12/2026',
      link: 'https://akademia-anny.fakturownia.pl/invoice/tok1abc',
      attempts: 1,
      vatRate: '23',
      vatPercentBasisPoints: 2_300,
      emailStatus: 'pending',
      errorCode: null,
      issuedAt: expect.any(Date),
    });

    await runJobs(tenant);
    expect(services.fakturownia.emailed).toEqual([1]);
    expect((await documentsOf(tenant))[0]?.emailStatus).toBe('sent');
  });

  it('dates the sale by the platform’s time zone', async () => {
    const { tenant, order } = await platformWith(
      'fakturownia',
      orderOf({ paidAt: new Date('2026-12-31T23:30:00Z') }),
    );
    await invoice(tenant, order);
    await runJobs(tenant, 1);
    expect(lastFakturownia()).toMatchObject({ sell_date: '2027-01-01', paid_date: '2027-01-01' });
  });

  it('issues nothing without a service, for a free order, or for a buyer who wants no invoice', async () => {
    const tenant = randomUUID();
    const noService = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, noService.id, COMPANY, VAT_ACTIVE));
    expect(await invoice(tenant, noService)).toEqual({
      status: 'skipped',
      reason: 'no-connection',
    });

    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    const free = orderOf({ total: 0, items: [{ title: 'Lead magnet', amount: 0 }] });
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, free.id, COMPANY, VAT_ACTIVE));
    expect(await invoice(tenant, free)).toEqual({ status: 'skipped', reason: 'free' });

    const noBilling = orderOf();
    expect(await invoice(tenant, noBilling)).toEqual({
      status: 'skipped',
      reason: 'no-invoice-wanted',
    });
    const person = orderOf();
    await inTenant(tenant, (ctx) =>
      saveOrderBilling(ctx, person.id, { kind: 'person', wantsInvoice: false }, VAT_ACTIVE),
    );
    expect(await invoice(tenant, person)).toEqual({
      status: 'skipped',
      reason: 'no-invoice-wanted',
    });

    const noSeller = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, noSeller.id, COMPANY, VAT_ACTIVE));
    expect(await invoice(tenant, noSeller, null)).toEqual({
      status: 'skipped',
      reason: 'no-seller',
    });
    const unpaid = orderOf({ paidAt: null });
    expect(await invoice(tenant, unpaid)).toEqual({ status: 'skipped', reason: 'not-paid' });

    expect(await documentsOf(tenant)).toEqual([]);
    expect(queue).toEqual([]);
  });

  it('queues one document per order, however often the paid order’s job runs', async () => {
    const { tenant, order } = await platformWith();
    const first = await invoice(tenant, order);
    expect(await invoice(tenant, order)).toEqual({ status: 'skipped', reason: 'exists' });
    expect(await documentsOf(tenant)).toHaveLength(1);
    expect(queue).toHaveLength(1);
    expect(first).toMatchObject({ status: 'queued' });
  });

  it('issues a bill for a seller outside VAT registration and zw with its basis for a VAT-exempt one', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order, { kind: 'private', vatStatus: 'exempt' });
    await runJobs(tenant, 1);
    expect(lastFakturownia()).toMatchObject({ kind: 'bill' });
    expect((await documentsOf(tenant))[0]).toMatchObject({ kind: 'bill', vatRate: null });

    const exempt = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, exempt.id, COMPANY, VAT_ACTIVE));
    await inTenant(tenant, (ctx) =>
      saveInvoicingSettings(ctx, { defaultRate: '23', exemptionBasis: 'art43' }),
    );
    queue = [];
    await invoice(tenant, exempt, { kind: 'sole_trader', vatStatus: 'exempt' });
    await runJobs(tenant, 1);
    expect(lastFakturownia()).toMatchObject({
      kind: 'vat',
      exempt_tax_kind:
        'Zwolnienie ze względu na rodzaj prowadzonej działalności (art. 43 ust 1 ustawy o VAT)',
      positions: [{ tax: 'zw' }, { tax: 'zw' }],
    });
  });

  it('uses the platform’s default rate, a custom one too', async () => {
    const { tenant, order } = await platformWith();
    await inTenant(tenant, (ctx) => addVatRate(ctx, { code: '8.5', percent: 8.5 }));
    await inTenant(tenant, (ctx) =>
      saveInvoicingSettings(ctx, { defaultRate: '8.5', exemptionBasis: null }),
    );
    await invoice(tenant, order);
    await runJobs(tenant, 1);
    expect(lastFakturownia()).toMatchObject({ positions: [{ tax: '8.5' }, { tax: '8.5' }] });
    expect((await documentsOf(tenant))[0]).toMatchObject({
      vatRate: '8.5',
      vatPercentBasisPoints: 850,
    });
  });

  it('never issues zw by default: a missing default rate or exemption basis fails the document', async () => {
    const { tenant, order } = await platformWith();
    // The default rate no longer exists (e.g. a custom rate removed behind the settings' back).
    await inTenant(tenant, async ({ em }) => {
      em.create(InvoicingSettings, { tenantId: tenant, defaultRate: '9.9', exemptionBasis: null });
      await em.flush();
    });
    await invoice(tenant, order);
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'rate-missing',
      vatRate: null,
    });

    // A VAT-exempt seller who saved no exemption basis.
    const exempt = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, exempt.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, exempt, { kind: 'sole_trader', vatStatus: 'exempt' });
    await runJobs(tenant);
    expect((await documentsOf(tenant)).find((doc) => doc.orderId === exempt.id)).toMatchObject({
      status: 'failed',
      errorCode: 'exemption-basis-missing',
    });
    expect(services.fakturownia.requests.filter((request) => request.method === 'POST')).toEqual(
      [],
    );
  });

  it('goes to the service connected when it is sent, if the platform switched meanwhile', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.wfirma);
    await runJobs(tenant, 1);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      provider: 'wfirma',
      status: 'issued',
      number: 'FV 1/2026',
    });
    expect(services.fakturownia.invoices.size).toBe(0);
  });
});

describe('the document an order gets, named in its confirmation (ADR 0036)', () => {
  it('names the document and the service when one will be issued, and nothing when none will', async () => {
    const { tenant, order } = await platformWith('infakt');
    const plan = (o: InvoicedOrder, seller: InvoicingSeller | null = VAT_ACTIVE) =>
      inTenant(tenant, (ctx) => orderDocumentPlan(ctx, { order: o, seller }));

    expect(await plan(order)).toEqual({ kind: 'invoice', provider: 'infakt', service: 'inFakt' });
    expect(await plan(order, { kind: 'private', vatStatus: 'exempt' })).toEqual({
      kind: 'bill',
      provider: 'infakt',
      service: 'inFakt',
    });
    expect(await plan(orderOf())).toBeNull();
    expect(await plan(order, null)).toBeNull();
    expect(await plan({ ...order, total: 0 })).toBeNull();

    const unconnected = randomUUID();
    const other = orderOf();
    await inTenant(unconnected, (ctx) => saveOrderBilling(ctx, other.id, COMPANY, VAT_ACTIVE));
    expect(
      await inTenant(unconnected, (ctx) =>
        orderDocumentPlan(ctx, { order: other, seller: VAT_ACTIVE }),
      ),
    ).toBeNull();
    // Only a question: nothing is queued.
    expect(await documentsOf(tenant)).toEqual([]);

    // A connection to a service the app does not know promises nothing rather than a guess.
    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(InvoicingConnection, {}, { provider: 'unknown' }),
    );
    expect(await plan(order)).toBeNull();
  });
});

describe('when the service refuses or does not answer', () => {
  it('tries again later, counting the tries, and fails after the last one', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    services.fakturownia.failNext(
      { status: 503 },
      'network',
      { status: 500 },
      { status: 502 },
      { status: 504 },
    );

    const before = Date.now();
    await runJobs(tenant, 1);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    expect(queue).toHaveLength(1);
    expect(queue[0]?.startAfter?.getTime()).toBeGreaterThan(before);

    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'failed',
      attempts: 5,
      errorCode: 'unreachable',
    });
    expect(queue).toEqual([]);
  });

  it('fails at once when the service refuses the document or the keys', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    services.fakturownia.failNext({
      status: 422,
      body: { code: 'error', message: { buyer_tax_no: ['Marta Nowak: zły NIP'] } },
    });
    await runJobs(tenant);
    const [failed] = await documentsOf(tenant);
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, errorCode: 'rejected' });
    // The service's text can quote the buyer: it is never kept.
    expect(JSON.stringify(failed)).not.toContain('zły NIP');

    const second = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, second.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, second);
    services.fakturownia.failNext({ status: 401 });
    await runJobs(tenant);
    expect((await documentsOf(tenant)).find((doc) => doc.orderId === second.id)).toMatchObject({
      status: 'failed',
      errorCode: 'invalid-credentials',
    });
  });

  it('retries a failed document on request, without a duplicate at the service', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    const [pending] = await documentsOf(tenant);
    // The service created it, but its answer was lost (e.g. the job's transaction rolled back).
    await services.clients.fakturownia.issue(FAKE_CONNECTIONS.fakturownia, {
      key: pending?.id ?? '',
      kind: 'invoice',
      currency: 'PLN',
      sellDate: '2026-12-07',
      buyer: { ...COMPANY, country: 'PL', email: 'marta@example.com' },
      lines: [{ title: 'Pewność siebie', gross: 79_700 }],
      vat: { code: '23', percentBasisPoints: 2_300, exemption: null },
    });
    services.fakturownia.failNext({ status: 400 });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]?.status).toBe('failed');

    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, pending?.id ?? ''));
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'pending',
      attempts: 0,
      errorCode: null,
    });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'issued', number: '1/12/2026' });
    expect(services.fakturownia.invoices.size).toBe(1);

    await expect(
      inTenant(tenant, (ctx) => retryDocument(ctx, bus, pending?.id ?? '')),
    ).rejects.toMatchObject({ code: 'not-retryable' });
    await expect(
      inTenant(tenant, (ctx) => retryDocument(ctx, bus, randomUUID())),
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(
      inTenant(randomUUID(), (ctx) => retryDocument(ctx, bus, pending?.id ?? '')),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('fails a document whose platform disconnected the service', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await inTenant(tenant, (ctx) => disconnectInvoicing(ctx));
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'no-connection',
    });
  });

  it('e-mails again later while the service cannot yet (e.g. no KSeF number), then gives up', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    services.fakturownia.emailNotReady(2);
    await runJobs(tenant);
    expect(services.fakturownia.emailed).toEqual([1]);
    expect((await documentsOf(tenant))[0]).toMatchObject({ emailStatus: 'sent', emailAttempts: 3 });

    const second = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, second.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, second);
    services.fakturownia.emailNotReady(100);
    await runJobs(tenant);
    const failed = (await documentsOf(tenant)).find((doc) => doc.orderId === second.id);
    expect(failed).toMatchObject({ status: 'issued', emailStatus: 'failed', emailAttempts: 6 });

    services.fakturownia.emailNotReady(0);
    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, failed?.id ?? ''));
    await runJobs(tenant);
    expect((await documentsOf(tenant)).find((doc) => doc.orderId === second.id)).toMatchObject({
      emailStatus: 'sent',
    });
  });
});

describe('inFakt’s asynchronous documents', () => {
  it('keeps the task before polling it, polls until the invoice exists, then e-mails it', async () => {
    const { tenant, order } = await platformWith('infakt');
    services.infakt.processingPolls(2);
    await invoice(tenant, order);

    await runJobs(tenant, 1);
    const [accepted] = await documentsOf(tenant);
    expect(accepted).toMatchObject({
      status: 'pending',
      providerTask: expect.any(String),
      attempts: 1,
      polls: 0,
    });
    expect(queue[0]?.startAfter).toBeInstanceOf(Date);

    await runJobs(tenant, 2);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'pending', polls: 2 });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'issued',
      number: '1/12/2026',
      providerDocumentId: expect.any(String),
      emailStatus: 'sent',
    });
    expect(services.infakt.emailed).toEqual([
      { uuid: (await documentsOf(tenant))[0]?.providerDocumentId, recipient: 'marta@example.com' },
    ]);
    const creates = services.infakt.requests.filter(
      (request) => request.path === '/api/v3/async/invoices.json',
    );
    expect(creates).toHaveLength(1);
  });

  it('stops polling after a bounded number of polls; a retry polls the same task again', async () => {
    const { tenant, order } = await platformWith('infakt');
    services.infakt.processingPolls(1_000);
    await invoice(tenant, order);
    await runJobs(tenant, 100);
    const [timedOut] = await documentsOf(tenant);
    expect(timedOut).toMatchObject({ status: 'failed', errorCode: 'timeout', polls: 20 });
    expect(queue).toEqual([]);

    const task = services.infakt.tasks.get(timedOut?.providerTask ?? '');
    if (task) task.pending = 0;
    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, timedOut?.id ?? ''));
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'issued' });
    expect(
      services.infakt.requests.filter((request) => request.path === '/api/v3/async/invoices.json'),
    ).toHaveLength(1);
  });

  it('fails a task inFakt could not process, and a retry creates the document anew', async () => {
    const { tenant, order } = await platformWith('infakt');
    services.infakt.failNextTask();
    await invoice(tenant, order);
    await runJobs(tenant);
    const [failed] = await documentsOf(tenant);
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'rejected', providerTask: null });

    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, failed?.id ?? ''));
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'issued' });
  });

  it('refuses a bill at inFakt with its own reason', async () => {
    const { tenant, order } = await platformWith('infakt');
    await invoice(tenant, order, { kind: 'private', vatStatus: 'exempt' });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      kind: 'bill',
      status: 'failed',
      errorCode: 'bill-not-supported',
    });
  });
});

describe('corrections of refunded orders', () => {
  it('corrects the invoice by each new refund, split over the lines so it sums exactly', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await runJobs(tenant);

    const partly = { ...order, refunded: 10_000 };
    expect(await correct(tenant, partly)).toMatchObject({ status: 'queued' });
    expect(await correct(tenant, partly)).toEqual({
      status: 'skipped',
      reason: 'nothing-refunded',
    });
    await runJobs(tenant);
    const [, first] = await documentsOf(tenant);
    expect(first).toMatchObject({
      sequence: 1,
      kind: 'correction',
      provider: 'fakturownia',
      status: 'issued',
      amount: 10_000,
      number: '2/12/2026',
      vatRate: '23',
    });
    // 100.00 over 497.00 and 300.00: 62.36 and 37.64.
    expect(lastFakturownia()).toMatchObject({
      kind: 'correction',
      from_invoice_id: '1',
      positions: [
        {
          name: 'Pewność siebie',
          total_price_gross: '-62.36',
          tax: '23',
          correction_before_attributes: { total_price_gross: '497.00' },
          correction_after_attributes: { total_price_gross: '434.64' },
        },
        {
          name: 'Pakiet ćwiczeń',
          total_price_gross: '-37.64',
          correction_before_attributes: { total_price_gross: '300.00' },
          correction_after_attributes: { total_price_gross: '262.36' },
        },
      ],
    });

    await correct(tenant, { ...order, refunded: 79_700 });
    await runJobs(tenant);
    const [, , second] = await documentsOf(tenant);
    expect(second).toMatchObject({ sequence: 2, status: 'issued', amount: 69_700 });
    expect(lastFakturownia()).toMatchObject({
      positions: [
        {
          correction_before_attributes: { total_price_gross: '434.64' },
          correction_after_attributes: { total_price_gross: '0.00' },
        },
        {
          correction_before_attributes: { total_price_gross: '262.36' },
          correction_after_attributes: { total_price_gross: '0.00' },
        },
      ],
    });
    expect(services.fakturownia.emailed).toEqual([1, 2, 3]);
  });

  it('leaves free items out of every service’s invoice and correction alike', async () => {
    const withFree = orderOf({
      items: [
        { title: 'Pewność siebie', amount: 79_700 },
        { title: 'Bonus', amount: 0 },
      ],
    });
    for (const service of ['fakturownia', 'infakt', 'wfirma'] as const) {
      const order = { ...withFree, id: randomUUID() };
      const { tenant } = await platformWith(service, order);
      await invoice(tenant, order);
      await runJobs(tenant);
      await correct(tenant, { ...order, refunded: 10_000 });
      await runJobs(tenant);
      const [issued, correction] = await documentsOf(tenant);
      expect(issued?.content).toMatchObject({
        lines: [{ title: 'Pewność siebie', gross: 79_700 }],
      });
      expect(correction?.content).toMatchObject({
        lines: [{ title: 'Pewność siebie', before: 79_700, after: 69_700 }],
      });
      expect([issued?.status, correction?.status]).toEqual(['issued', 'issued']);
    }
    const sent = [...services.fakturownia.invoices.values()];
    expect(sent.map((document) => (document.positions as unknown[]).length)).toEqual([1, 1]);
  });

  it('corrects nothing without an invoice, for a bill, or when nothing more was refunded', async () => {
    const { tenant, order } = await platformWith();
    expect(await correct(tenant, { ...order, refunded: 100 })).toEqual({
      status: 'skipped',
      reason: 'no-invoice',
    });
    await invoice(tenant, order, { kind: 'private', vatStatus: 'exempt' });
    expect(await correct(tenant, { ...order, refunded: 100 })).toEqual({
      status: 'skipped',
      reason: 'bill',
    });

    const other = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, other.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, other);
    expect(await correct(tenant, other)).toEqual({ status: 'skipped', reason: 'nothing-refunded' });
  });

  it('waits for the invoice before its correction, and fails it when the invoice failed', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await correct(tenant, { ...order, refunded: 5_000 });
    // The correction's job runs first: it waits for the invoice.
    const [invoiceJob, correctionJob] = queue;
    queue = [correctionJob, invoiceJob].flatMap((job) => (job ? [job] : []));
    await runJobs(tenant);
    expect((await documentsOf(tenant)).map((doc) => doc.status)).toEqual(['issued', 'issued']);

    const failing = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, failing.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, failing);
    services.fakturownia.failNext({ status: 422, body: { code: 'error', message: {} } });
    await runJobs(tenant);
    await correct(tenant, { ...failing, refunded: 5_000 });
    await runJobs(tenant);
    const [, correction] = (await documentsOf(tenant)).filter((doc) => doc.orderId === failing.id);
    expect(correction).toMatchObject({ status: 'failed', errorCode: 'previous-not-issued' });
  });

  it('lets a correction wait as long as its invoice is in progress, however long inFakt takes', async () => {
    const { tenant, order } = await platformWith('infakt');
    services.infakt.processingPolls(15);
    await invoice(tenant, { ...order, refunded: 10_000 });
    await runJobs(tenant, 200);
    expect((await documentsOf(tenant)).map((doc) => [doc.kind, doc.status, doc.errorCode])).toEqual(
      [
        ['invoice', 'issued', null],
        ['correction', 'issued', null],
      ],
    );
  });

  it('fails a waiting correction with its invoice, and issues it once the invoice is retried and issued', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await correct(tenant, { ...order, refunded: 5_000 });
    // The correction's job runs first and waits; then the service refuses the invoice.
    const [invoiceJob, correctionJob] = queue;
    queue = [correctionJob, invoiceJob].flatMap((job) => (job ? [job] : []));
    services.fakturownia.failNext({ status: 422, body: { code: 'error', message: {} } });
    await runJobs(tenant);
    expect((await documentsOf(tenant)).map((doc) => [doc.status, doc.errorCode])).toEqual([
      ['failed', 'rejected'],
      ['failed', 'previous-not-issued'],
    ]);

    const [failed] = await documentsOf(tenant);
    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, failed?.id ?? ''));
    await runJobs(tenant);
    expect((await documentsOf(tenant)).map((doc) => doc.status)).toEqual(['issued', 'issued']);
  });

  it('queues the correction with the invoice when the order was refunded before it was invoiced', async () => {
    const { tenant, order } = await platformWith('wfirma');
    await invoice(tenant, { ...order, refunded: 30_000 });
    expect((await documentsOf(tenant)).map((doc) => [doc.kind, doc.amount])).toEqual([
      ['invoice', 79_700],
      ['correction', 30_000],
    ]);
    await runJobs(tenant);
    expect((await documentsOf(tenant)).map((doc) => doc.status)).toEqual(['issued', 'issued']);
    // wFirma corrects the invoice's lines by their ids.
    const [, correction] = [...services.wfirma.invoices.values()];
    expect(correction).toMatchObject({ type: 'correction', parent_id: '1' });
  });

  it('corrects at inFakt in net amounts, through its task', async () => {
    const { tenant, order } = await platformWith('infakt');
    await invoice(tenant, order);
    await runJobs(tenant);
    await correct(tenant, { ...order, refunded: 10_000 });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[1]).toMatchObject({ status: 'issued', emailStatus: 'sent' });
    expect(services.infakt.corrections.size).toBe(1);
  });
});

describe('documents for the panel and the data export', () => {
  it('lists the platform’s documents, newest first, and those of given orders', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await runJobs(tenant);
    await correct(tenant, { ...order, refunded: 1_000 });
    const second = orderOf();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, second.id, COMPANY, VAT_ACTIVE));
    await invoice(tenant, second);

    const page = await inTenant(tenant, (ctx) => listDocuments(ctx, { pageSize: 2 }));
    expect(page.total).toBe(3);
    expect(page.documents).toHaveLength(2);
    const all = await inTenant(tenant, (ctx) => listDocuments(ctx, {}));
    const times = all.documents.map((doc) => doc.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(all.documents.find((doc) => doc.orderId === second.id)).toEqual({
      id: expect.any(String),
      orderId: second.id,
      sequence: 0,
      kind: 'invoice',
      provider: 'fakturownia',
      providerAccount: null,
      status: 'pending',
      number: null,
      link: null,
      errorCode: null,
      attempts: 0,
      emailStatus: null,
      amount: 79_700,
      currency: 'PLN',
      createdAt: expect.any(Date),
      issuedAt: null,
    });
    const failed = await inTenant(tenant, (ctx) => listDocuments(ctx, { status: 'issued' }));
    expect(failed.documents.map((doc) => doc.number)).toEqual(['1/12/2026']);

    const byOrder = await inTenant(tenant, (ctx) => orderDocuments(ctx, [order.id, randomUUID()]));
    expect(byOrder.get(order.id)?.map((doc) => doc.kind)).toEqual(['invoice', 'correction']);
    expect(await inTenant(randomUUID(), (ctx) => listDocuments(ctx, {}))).toEqual({
      documents: [],
      total: 0,
    });
  });

  it('names the service account each document was sent to, as the settings name it', async () => {
    const accountOfList = async (connection: keyof typeof FAKE_CONNECTIONS) => {
      const { tenant, order } = await platformWith(connection);
      await invoice(tenant, order);
      await runJobs(tenant);
      const { documents } = await inTenant(tenant, (ctx) => listDocuments(ctx, {}));
      return documents[0]?.providerAccount;
    };
    expect(await accountOfList('fakturownia')).toBe(FAKE_CONNECTIONS.fakturownia.prefix);
    expect(await accountOfList('wfirma')).toBe(FAKE_CONNECTIONS.wfirma.companyId);
    // inFakt's key names no account (the settings show none either).
    expect(await accountOfList('infakt')).toBeNull();
  });

  it('exports the platform’s invoicing data, never the service’s keys', async () => {
    const { tenant, order } = await platformWith();
    await inTenant(tenant, (ctx) => addVatRate(ctx, { code: '7', percent: 7 }));
    await invoice(tenant, order);
    await runJobs(tenant);

    const exported = await inTenant(tenant, (ctx) => exportInvoicing(ctx));
    expect(exported).toMatchObject({
      connection: { provider: 'fakturownia', account: 'akademia-anny' },
      settings: { defaultRate: '23', exemptionBasis: null },
      rates: [{ code: '7', percent: 7, builtIn: false }],
      buyers: [{ orderId: order.id, kind: 'company', taxId: '5260001246' }],
      documents: [
        {
          orderId: order.id,
          kind: 'invoice',
          number: '1/12/2026',
          content: expect.objectContaining({ buyer: expect.any(Object) }),
        },
      ],
    });
    expect(JSON.stringify(exported)).not.toContain(FAKE_CONNECTIONS.fakturownia.apiToken);
  });
});

describe('each step at the service, outside any transaction', () => {
  const MINUTE = 60_000;

  /** Reads a document in a transaction of its own, which fails at once if another transaction holds its row. */
  const unlocked = (tenant: string, id: string) =>
    inTenant(tenant, ({ em }) =>
      em.findOneOrFail(
        InvoicingDocument,
        { id },
        { lockMode: LockMode.PESSIMISTIC_WRITE_OR_FAIL, refresh: true },
      ),
    );

  /** Fakturownia, looking at the document whenever one of its requests matches. */
  function watchFakturownia(tenant: string, id: string, matches: (path: string) => boolean) {
    const seen: unknown[] = [];
    deps = {
      box,
      clients: {
        ...services.clients,
        fakturownia: createFakturowniaClient({
          fetch: async (input, init) => {
            if (matches(new URL(input).pathname)) seen.push(await unlocked(tenant, id));
            return services.fakturownia.fetch(input, init);
          },
        }),
      },
    };
    return seen;
  }

  /** Changes a document as a cut-off or a parallel job would have left it. */
  const leave = (
    tenant: string,
    id: string,
    fields: Partial<InferEntity<typeof InvoicingDocument>>,
  ) =>
    inTenant(tenant, async ({ em }) => {
      Object.assign(await em.findOneOrFail(InvoicingDocument, { id }), fields);
      await em.flush();
    });

  const posts = (requests: { method: string; path: string }[], path: string) =>
    requests.filter((request) => request.method === 'POST' && request.path === path).length;

  it('claims the step before calling the service, and keeps the answer whatever the job’s own transaction does', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    const id = (await documentsOf(tenant))[0]?.id ?? '';
    const seen = watchFakturownia(tenant, id, (path) => path === '/invoices.json');
    queue = [];

    // The worker's own transaction of the job rolls back after the step (e.g. the worker is cut off).
    await expect(
      inTenant(tenant, async (ctx) => {
        await processDocument(ctx, deps, bus, id);
        throw new Error('the worker was cut off');
      }),
    ).rejects.toThrow('cut off');

    // The claim was committed before the request, and no transaction held the row meanwhile.
    expect(seen).toEqual([
      expect.objectContaining({ status: 'pending', attempts: 1, inFlightAt: expect.any(Date) }),
    ]);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'issued',
      number: '1/12/2026',
      inFlightAt: null,
    });
  });

  it('keeps the step’s own transactions to the job’s platform: another platform’s document is never reached', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    const id = (await documentsOf(tenant))[0]?.id ?? '';
    queue = [];
    await inTenant(randomUUID(), (ctx) => processDocument(ctx, deps, bus, id));
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'pending',
      attempts: 0,
      inFlightAt: null,
    });
    expect(queue).toEqual([]);
  });

  it('never creates an inFakt document twice: an answer in doubt asks the creator to check first', async () => {
    const { tenant, order } = await platformWith('infakt');
    await invoice(tenant, order);
    services.infakt.failNext('lost');
    await runJobs(tenant);
    const [doubtful] = await documentsOf(tenant);
    expect(doubtful).toMatchObject({
      status: 'failed',
      errorCode: 'unconfirmed',
      attempts: 1,
      inFlightAt: null,
      providerTask: null,
    });
    // inFakt did get it, but its answer was lost: it is not sent again on its own.
    expect(services.infakt.tasks.size).toBe(1);
    expect(posts(services.infakt.requests, '/api/v3/async/invoices.json')).toBe(1);

    const id = doubtful?.id ?? '';
    await expect(inTenant(tenant, (ctx) => retryDocument(ctx, bus, id))).rejects.toMatchObject({
      code: 'confirmation-required',
    });
    expect(queue).toEqual([]);
    // The creator checked inFakt and confirms: it is created again.
    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, id, { confirmed: true }));
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'issued', errorCode: null });
    expect(posts(services.infakt.requests, '/api/v3/async/invoices.json')).toBe(2);
  });

  it('tries inFakt again on its own when the request never left', async () => {
    const { tenant, order } = await platformWith('infakt');
    await invoice(tenant, order);
    services.infakt.failNext('refused');
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'issued', attempts: 2 });
    expect(services.infakt.tasks.size).toBe(1);
  });

  it('fails an inFakt document whose earlier try was cut off at the service, instead of creating it again', async () => {
    const { tenant, order } = await platformWith('infakt');
    await invoice(tenant, order);
    const id = (await documentsOf(tenant))[0]?.id ?? '';
    await leave(tenant, id, { attempts: 1, inFlightAt: new Date(Date.now() - 10 * MINUTE) });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'unconfirmed',
      inFlightAt: null,
    });
    expect(services.infakt.requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('sends a Fakturownia or wFirma document again after an answer in doubt, finding the one created', async () => {
    const fakturownia = await platformWith('fakturownia');
    await invoice(fakturownia.tenant, fakturownia.order);
    services.fakturownia.failNext('lost');
    await runJobs(fakturownia.tenant);
    expect((await documentsOf(fakturownia.tenant))[0]).toMatchObject({
      status: 'issued',
      attempts: 2,
    });
    expect(services.fakturownia.invoices.size).toBe(1);

    // A wFirma try cut off after the service created the document: the next job finds it by its key.
    const wfirma = await platformWith('wfirma');
    await invoice(wfirma.tenant, wfirma.order);
    const [pending] = await documentsOf(wfirma.tenant);
    await services.clients.wfirma.issue(FAKE_CONNECTIONS.wfirma, {
      key: pending?.id ?? '',
      kind: 'invoice',
      currency: 'PLN',
      sellDate: '2026-12-07',
      buyer: { ...COMPANY, country: 'PL', email: 'marta@example.com' },
      lines: [{ title: 'Pewność siebie', gross: 79_700 }],
      vat: { code: '23', percentBasisPoints: 2_300, exemption: null },
    });
    await leave(wfirma.tenant, pending?.id ?? '', {
      attempts: 1,
      inFlightAt: new Date(Date.now() - 10 * MINUTE),
    });
    await runJobs(wfirma.tenant);
    expect((await documentsOf(wfirma.tenant))[0]).toMatchObject({
      status: 'issued',
      number: 'FV 1/2026',
    });
    expect(services.wfirma.invoices.size).toBe(1);
  });

  it('leaves a step another job is doing at the service alone, and looks again later', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    const id = (await documentsOf(tenant))[0]?.id ?? '';
    await leave(tenant, id, { attempts: 1, inFlightAt: new Date() });
    const before = Date.now();
    await runJobs(tenant, 1);
    expect(posts(services.fakturownia.requests, '/invoices.json')).toBe(0);
    expect((await documentsOf(tenant))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    expect(queue).toEqual([{ documentId: id, startAfter: expect.any(Date) }]);
    expect(queue[0]?.startAfter?.getTime()).toBeGreaterThan(before + MINUTE);
  });

  it('marks the e-mail as sending before asking the service, so a parallel job never e-mails it twice', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    await runJobs(tenant, 1);
    const id = (await documentsOf(tenant))[0]?.id ?? '';
    const seen = watchFakturownia(tenant, id, (path) => path.endsWith('/send_by_email.json'));
    await runJobs(tenant);
    expect(seen).toEqual([
      expect.objectContaining({
        emailStatus: 'sending',
        emailAttempts: 1,
        inFlightAt: expect.any(Date),
      }),
    ]);
    expect((await documentsOf(tenant))[0]).toMatchObject({ emailStatus: 'sent', inFlightAt: null });

    // Another job is sending it right now: nothing more is sent.
    await leave(tenant, id, { emailStatus: 'sending', inFlightAt: new Date() });
    queue = [{ documentId: id, startAfter: undefined }];
    await runJobs(tenant, 1);
    expect(services.fakturownia.emailed).toEqual([1]);
    // A send cut off long ago is sent again.
    await leave(tenant, id, { inFlightAt: new Date(Date.now() - 10 * MINUTE) });
    queue = [{ documentId: id, startAfter: undefined }];
    await runJobs(tenant);
    expect(services.fakturownia.emailed).toEqual([1, 1]);
    expect((await documentsOf(tenant))[0]).toMatchObject({ emailStatus: 'sent', inFlightAt: null });
  });

  it('queues a failed document once however often “Ponów” is clicked at the same time', async () => {
    const { tenant, order } = await platformWith();
    await invoice(tenant, order);
    services.fakturownia.failNext({ status: 400 });
    await runJobs(tenant);
    const id = (await documentsOf(tenant))[0]?.id ?? '';

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = inTenant(tenant, async (ctx) => {
      await retryDocument(ctx, bus, id);
      await held;
    });
    while (queue.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    const second = inTenant(tenant, (ctx) => retryDocument(ctx, bus, id));
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    const [one, other] = await Promise.allSettled([first, second]);
    expect(one.status).toBe('fulfilled');
    expect(other).toMatchObject({ status: 'rejected', reason: { code: 'not-retryable' } });
    expect(queue).toHaveLength(1);
  });
});

describe('the service account each document belongs to', () => {
  const OTHER = {
    provider: 'fakturownia',
    prefix: 'inna-firma',
    apiToken: 'inna-firma-token-1',
  } as const;

  /** Fakturownia with a second account, `inna-firma`, beside the platform's `akademia-anny`. */
  function withOtherAccount() {
    const other = createFakeFakturownia({ prefix: OTHER.prefix, apiToken: OTHER.apiToken });
    deps = {
      box,
      clients: {
        ...services.clients,
        fakturownia: createFakturowniaClient({
          fetch: (input, init) =>
            new URL(input).hostname.startsWith(`${OTHER.prefix}.`)
              ? other.fetch(input, init)
              : services.fakturownia.fetch(input, init),
        }),
      },
    };
    return other;
  }

  const posts = (requests: { method: string }[]) =>
    requests.filter((request) => request.method === 'POST');

  it('keeps a document with the account it was sent to, and refuses its correction at another one', async () => {
    const { tenant, order } = await platformWith();
    const other = withOtherAccount();
    await invoice(tenant, order);
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'issued',
      providerAccount: 'fakturownia:akademia-anny',
    });

    await connectInvoicing(transactions(tenant), deps, OTHER);
    await correct(tenant, { ...order, refunded: 10_000 });
    await runJobs(tenant);
    const [, refused] = await documentsOf(tenant);
    expect(refused).toMatchObject({
      kind: 'correction',
      status: 'failed',
      errorCode: 'account-changed',
    });
    expect(posts(other.requests)).toEqual([]);

    // Connected to the invoice's account again, the correction goes through there.
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    await inTenant(tenant, (ctx) => retryDocument(ctx, bus, refused?.id ?? ''));
    await runJobs(tenant);
    expect((await documentsOf(tenant))[1]).toMatchObject({
      status: 'issued',
      providerAccount: 'fakturownia:akademia-anny',
    });
  });

  it('sends a document never sent to the account connected now', async () => {
    const { tenant, order } = await platformWith();
    const other = withOtherAccount();
    await invoice(tenant, order);
    await connectInvoicing(transactions(tenant), deps, OTHER);
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'issued',
      providerAccount: 'fakturownia:inna-firma',
    });
    expect([other.invoices.size, services.fakturownia.invoices.size]).toEqual([1, 0]);
  });

  it('never e-mails a document through another account', async () => {
    const { tenant, order } = await platformWith();
    const other = withOtherAccount();
    await invoice(tenant, order);
    await runJobs(tenant, 1);
    await connectInvoicing(transactions(tenant), deps, OTHER);
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'issued',
      emailStatus: 'failed',
    });
    expect(posts(other.requests)).toEqual([]);
  });

  it('stops polling an inFakt task once the connection moved from production to the sandbox', async () => {
    const { tenant, order } = await platformWith('infakt');
    services.infakt.processingPolls(2);
    await invoice(tenant, order);
    await runJobs(tenant, 1);
    await connectInvoicing(transactions(tenant), deps, {
      ...FAKE_CONNECTIONS.infakt,
      sandbox: true,
    });
    await runJobs(tenant);
    expect((await documentsOf(tenant))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'account-changed',
      providerAccount: 'infakt:production',
    });
    expect(
      services.infakt.requests.filter(
        (request) => request.host === 'api.sandbox-infakt.pl' && request.path.includes('/async/'),
      ),
    ).toEqual([]);
  });
});

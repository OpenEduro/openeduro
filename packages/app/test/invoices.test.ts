import { consentsModule, recordConsents } from '@openeduro/consents';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import {
  InvoicingDocument,
  connectInvoicing,
  documentQueued,
  invoicingModule,
  type BillingInput,
  type InvoicingDeps,
} from '@openeduro/invoicing';
import {
  FAKE_CONNECTIONS,
  createFakeInvoicing,
  type FakeInvoicing,
} from '@openeduro/invoicing/testing';
import { organizationModule, saveLocaleSettings, saveSeller } from '@openeduro/organization';
import {
  PaymentOrder,
  cancelPlan,
  connectStripe,
  handleStripeEvent,
  installmentOverdue,
  orderCanceled,
  orderPaid,
  orderRefunded,
  paymentsModule,
  receiveStripeEvent,
  refreshPaymentAccount,
  refundOrder,
  startCheckout,
  type PaymentDeps,
} from '@openeduro/payments';
import { fakeStripe, type FakeStripe } from '@openeduro/payments/testing';
import type { EmailMessage } from '@openeduro/email';
import { productsModule } from '@openeduro/products';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saleItems } from '../src/catalog';
import { checkoutBillingOffer, saveCheckoutBilling } from '../src/checkout-billing';
import { invoiceDocuments } from '../src/invoice-documents';
import { invoiceIssuingModule } from '../src/invoices';
import { installmentNoticeModule } from '../src/installment-notice';
import { orderConfirmationModule, type ConfirmationAuth } from '../src/order-confirmation';
import { orderView } from '../src/order-view';
import { purchaseAccessModule } from '../src/purchases';
import { refundNoticeModule } from '../src/refund-notice';
import {
  PAID_ORDERS_CSV_MAX_ROWS,
  paidOrdersCsv,
  salesRecord,
  salesRecordCsv,
  sellerSalesRecord,
  startOfLocalDay,
  type PaidOrdersCsv,
} from '../src/sales-records';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 3 invoicing (ADR 0033): a paid order's invoice and a refund's correction, composed from payments, the
// organization's seller and invoicing, none of which reads another's tables.

let db: PlatformTestDatabase;
let stripe: FakeStripe;
let payments: PaymentDeps;
let services: FakeInvoicing;
let invoicing: InvoicingDeps;
let emitted: { name: string; payload: Record<string, string> }[];
const bus: EventBus = {
  emit: (_context, event, payload) => {
    emitted.push({ name: event.name, payload: payload as Record<string, string> });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
/** Stands in for auth: builds each email for the buyer as auth would and keeps it (ADR 0036). */
const confirmations: EmailMessage[] = [];
const confirmationAuth: ConfirmationAuth = {
  sendToStudent: ({ build, brand }) => {
    confirmations.push(
      build({
        locale: 'pl',
        to: BUYER.email,
        name: BUYER.name,
        origin: 'https://anna.test',
        brand: {
          platform: 'Akademia Anny',
          color: brand?.color ?? '#000000',
          seller: brand?.seller ?? null,
        },
      }),
    );
    return Promise.resolve(true);
  },
};
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
const RETURN = 'https://anna.test/checkout/done';
const BUYER = { email: 'marta@example.com', name: 'Marta Nowak' };
const COMPANY: BillingInput = {
  kind: 'company',
  name: 'Firma Szkoleniowa Sp. z o.o.',
  taxId: '5260001246',
  street: 'Prosta 1',
  postalCode: '00-001',
  city: 'Warszawa',
};

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    paymentsModule({ deps: () => payments, events: () => Promise.resolve(bus) }),
    productsModule,
    consentsModule,
    invoicingModule({ deps: () => invoicing, events: () => Promise.resolve(bus) }),
    invoiceIssuingModule({ events: () => Promise.resolve(bus) }),
    orderConfirmationModule({ auth: () => confirmationAuth }),
    refundNoticeModule({ auth: () => confirmationAuth }),
    installmentNoticeModule({ auth: () => confirmationAuth, payments: () => payments }),
    purchaseAccessModule({
      events: () => Promise.resolve(bus),
      auth: () => ({
        memberRole: () => Promise.resolve('student'),
        nameNewStudent: () => Promise.resolve(),
      }),
    }),
  ]);
});

beforeEach(() => {
  stripe = fakeStripe();
  payments = { gateway: stripe, box, connect: true };
  services = createFakeInvoicing();
  invoicing = { box, clients: services.clients };
  emitted = [];
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** A platform that sells a course, with its seller and time zone saved and Fakturownia connected. */
async function invoicingPlatform({ connect = true }: { connect?: boolean } = {}): Promise<{
  tenantId: string;
  courseId: string;
}> {
  const tenantId = randomUUID();
  const courseId = await inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: 'pewnosc',
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    await publishCourse(ctx, id);
    await setCoursePrice(ctx, id, { sale: 'on', amount: 49_700, currency: 'PLN' });
    await connectStripe(ctx, payments, { email: null, returnUrl: RETURN, refreshUrl: RETURN });
    await saveSeller(ctx, {
      kind: 'company',
      name: 'Akademia Anny Sp. z o.o.',
      taxId: '5213017228',
      vatStatus: 'active',
      street: 'Długa 1',
      postalCode: '00-950',
      city: 'Warszawa',
    });
    await saveLocaleSettings(ctx, { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' });
    return id;
  });
  if (connect) {
    await connectInvoicing(
      (work) => inTenant(tenantId, work),
      invoicing,
      FAKE_CONNECTIONS.fakturownia,
    );
  }
  // The account this platform just created (a test may have several platforms).
  stripe.setAccount([...stripe.accounts.keys()].at(-1) ?? '');
  await inTenant(tenantId, (ctx) => refreshPaymentAccount(ctx, payments));
  return { tenantId, courseId };
}

/** Stripe delivers an event; the payments job handles it. */
async function deliver(tenantId: string, type: string, objectId: string): Promise<void> {
  const event = stripe.event(type, objectId);
  const received = await inTenant(tenantId, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
  );
  if (received) {
    await inTenant(tenantId, (ctx) => handleStripeEvent(ctx, payments, bus, received));
  }
}

/** Buys the course with this billing data at checkout and pays; the paid order's id and payment. */
async function buy(
  tenantId: string,
  courseId: string,
  billing: BillingInput | null = COMPANY,
  buyer = BUYER,
) {
  const started = await inTenant(tenantId, async (ctx) => {
    const checkout = await startCheckout(ctx, payments, {
      items: (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items,
      buyer: { userId: randomUUID(), ...buyer },
      installments: 1,
      returnUrl: RETURN,
    });
    if (billing) await saveCheckoutBilling(ctx, checkout.orderId, billing);
    return checkout;
  });
  const paid = stripe.pay(started.checkoutSessionId);
  await deliver(tenantId, 'checkout.session.completed', started.checkoutSessionId);
  return { orderId: started.orderId, paymentIntentId: paid.paymentIntentId ?? '' };
}

/** Runs the job of a module listening to an event, as the worker does. */
async function runJob(tenantId: string, moduleId: string, eventName: string, payload: unknown) {
  const job = db.registry.listenersOf(eventName).find((entry) => entry.moduleId === moduleId);
  if (!job) throw new Error(`No ${moduleId} job for ${eventName}`);
  expect(job.listener.delivery).toBe('job');
  await inTenant(tenantId, (ctx) => job.listener.handle(payload as never, ctx));
}

/** Runs every job emitted so far for these events, oldest first, until none is left. */
async function runEmitted(tenantId: string): Promise<void> {
  for (let guard = 0; guard < 50; guard += 1) {
    const next = emitted.shift();
    if (!next) return;
    if (next.name === orderPaid.name || next.name === orderRefunded.name) {
      await runJob(tenantId, 'invoice-issuing', next.name, next.payload);
    } else if (next.name === documentQueued.name) {
      await runJob(tenantId, 'invoicing', next.name, next.payload);
    }
  }
}

const documentsOf = (tenantId: string) =>
  inTenant(tenantId, ({ em }) =>
    em.find(InvoicingDocument, {}, { orderBy: { createdAt: 'asc', sequence: 'asc' } }),
  );

describe('invoices from orders (PLAN 3 invoicing, ADR 0033)', () => {
  it('issues the invoice of a paid order and corrects it by a part refunded in Stripe’s dashboard', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const { orderId, paymentIntentId } = await buy(tenantId, courseId);
    expect(emitted).toContainEqual({ name: orderPaid.name, payload: { orderId } });

    await runEmitted(tenantId);
    const [invoice] = [...services.fakturownia.invoices.values()];
    expect(invoice).toMatchObject({
      kind: 'vat',
      buyer_name: 'Firma Szkoleniowa Sp. z o.o.',
      buyer_tax_no: '5260001246',
      buyer_email: BUYER.email,
      currency: 'PLN',
      positions: [{ name: 'Pewność siebie', total_price_gross: '497.00', tax: '23' }],
    });
    expect(await documentsOf(tenantId)).toMatchObject([
      { orderId, kind: 'invoice', status: 'issued', emailStatus: 'sent', number: '1/12/2026' },
    ]);

    // The paid order's job again (pg-boss delivers at least once): no second invoice.
    await runJob(tenantId, 'invoice-issuing', orderPaid.name, { orderId });
    expect(emitted).toEqual([]);

    const charge = stripe.refundCharge(paymentIntentId, 10_000);
    await deliver(tenantId, 'charge.refunded', charge.id);
    expect(emitted).toContainEqual({ name: orderRefunded.name, payload: { orderId } });
    await runEmitted(tenantId);
    expect(await documentsOf(tenantId)).toMatchObject([
      { kind: 'invoice', status: 'issued' },
      { kind: 'correction', status: 'issued', amount: 10_000, number: '2/12/2026' },
    ]);
    const correction = [...services.fakturownia.invoices.values()][1];
    expect(correction).toMatchObject({
      kind: 'correction',
      from_invoice_id: '1',
      positions: [{ total_price_gross: '-100.00' }],
    });
  });

  it('issues nothing without a service, or for a buyer who wants no invoice', async () => {
    const unconnected = await invoicingPlatform({ connect: false });
    await buy(unconnected.tenantId, unconnected.courseId);
    await runEmitted(unconnected.tenantId);
    expect(await documentsOf(unconnected.tenantId)).toEqual([]);

    const { tenantId, courseId } = await invoicingPlatform();
    await buy(tenantId, courseId, { kind: 'person', wantsInvoice: false });
    await buy(tenantId, courseId, null);
    await runEmitted(tenantId);
    expect(await documentsOf(tenantId)).toEqual([]);
    expect(services.fakturownia.requests.filter((request) => request.method === 'POST')).toEqual(
      [],
    );
  });

  it('dates the invoice by the platform’s time zone, and skips an order the platform no longer has', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const { orderId } = await buy(tenantId, courseId);
    await inTenant(tenantId, async ({ em }) => {
      const order = await em.findOneOrFail(PaymentOrder, { id: orderId });
      order.paidAt = new Date('2026-12-31T23:30:00Z');
      await em.flush();
    });
    await runEmitted(tenantId);
    expect([...services.fakturownia.invoices.values()][0]).toMatchObject({
      sell_date: '2027-01-01',
    });

    for (const event of [orderPaid, orderRefunded]) {
      await runJob(tenantId, 'invoice-issuing', event.name, { orderId: randomUUID() });
    }
    expect(emitted).toEqual([]);
  });
});

describe('the checkout’s billing data (PLAN 3 invoicing, ADR 0033)', () => {
  it('invoices what a coupon left of each item, and nothing for an order discounted to nothing (ADR 0034)', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const discounted = async (discount: number) =>
      inTenant(tenantId, async (ctx) => {
        const [item] = (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items;
        if (!item) throw new Error('The course is not for sale');
        const checkout = await startCheckout(
          ctx,
          payments,
          {
            items: [{ ...item, discount }],
            buyer: { userId: randomUUID(), ...BUYER },
            installments: 1,
            returnUrl: RETURN,
            couponCode: 'WIOSNA20',
          },
          bus,
        );
        await saveCheckoutBilling(ctx, checkout.orderId, COMPANY);
        return checkout;
      });
    const started = await discounted(9_940);
    stripe.pay(started.checkoutSessionId);
    await deliver(tenantId, 'checkout.session.completed', started.checkoutSessionId);
    await runEmitted(tenantId);
    expect([...services.fakturownia.invoices.values()]).toMatchObject([
      { positions: [{ name: 'Pewność siebie', total_price_gross: '397.60' }] },
    ]);

    const free = await discounted(49_700);
    expect(free.paid).toBe(true);
    await runEmitted(tenantId);
    expect(services.fakturownia.invoices.size).toBe(1);
    expect((await documentsOf(tenantId)).map(({ orderId }) => orderId)).toEqual([started.orderId]);
  });

  it('offers and keeps billing data as invoicing decides for the platform’s seller', async () => {
    const { tenantId } = await invoicingPlatform();
    const offer = (tenant: string) => inTenant(tenant, (ctx) => checkoutBillingOffer(ctx));
    const save = (tenant: string, billing: BillingInput) =>
      inTenant(tenant, (ctx) => saveCheckoutBilling(ctx, randomUUID(), billing));
    expect(await offer(tenantId)).toEqual({ documents: 'invoice', vatPercent: 23 });
    expect(await save(tenantId, COMPANY)).toEqual({ status: 'saved' });

    // An unregistered seller issues bills, to persons only.
    await inTenant(tenantId, (ctx) =>
      saveSeller(ctx, {
        kind: 'private',
        name: 'Anna Nowak',
        street: 'Długa 1',
        postalCode: '00-950',
        city: 'Warszawa',
      }),
    );
    expect(await offer(tenantId)).toEqual({ documents: 'bill', vatPercent: null });
    await expect(save(tenantId, COMPANY)).rejects.toMatchObject({ code: 'person-only' });

    // No service connected: nothing is offered, nothing kept.
    const unconnected = await invoicingPlatform({ connect: false });
    expect(await offer(unconnected.tenantId)).toEqual({ documents: null, vatPercent: 23 });
    expect(await save(unconnected.tenantId, COMPANY)).toEqual({
      status: 'skipped',
      reason: 'no-connection',
    });
  });
});

describe('the documents list (PLAN 3 invoicing, ADR 0033)', () => {
  it('names each document’s order by its number and buyer, newest first, a page at a time', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const first = await buy(tenantId, courseId);
    await runEmitted(tenantId);
    const second = await buy(tenantId, courseId, COMPANY, {
      email: 'ola@example.com',
      name: 'Ola',
    });
    await runEmitted(tenantId);

    const page = await inTenant(tenantId, (ctx) =>
      invoiceDocuments(ctx, { page: 1, pageSize: 10 }),
    );
    expect(page.total).toBe(2);
    expect(page.documents).toMatchObject([
      {
        orderId: second.orderId,
        kind: 'invoice',
        status: 'issued',
        order: { number: 2, buyerName: 'Ola', buyerEmail: 'ola@example.com' },
      },
      {
        orderId: first.orderId,
        status: 'issued',
        order: { number: 1, buyerName: BUYER.name, buyerEmail: BUYER.email },
      },
    ]);
    expect(
      await inTenant(tenantId, (ctx) => invoiceDocuments(ctx, { page: 2, pageSize: 1 })),
    ).toMatchObject({ total: 2, documents: [{ orderId: first.orderId }] });
    expect(await inTenant(tenantId, (ctx) => invoiceDocuments(ctx, { status: 'failed' }))).toEqual({
      documents: [],
      total: 0,
    });
  });
});

/** Sets when an order was paid (the tests' clock). */
const paidAt = (tenantId: string, orderId: string, at: string) =>
  inTenant(tenantId, async ({ em }) => {
    const order = await em.findOneOrFail(PaymentOrder, { id: orderId });
    order.paidAt = new Date(at);
    await em.flush();
  });

describe('the sales record and the CSV of paid orders (PLAN 3 invoicing, ADR 0033)', () => {
  it('caps the CSV of paid orders at a number of rows a spreadsheet opens', () => {
    expect(PAID_ORDERS_CSV_MAX_ROWS).toBe(10_000);
  });

  it('finds midnight of a day in the platform’s time zone, summer and winter', () => {
    expect(startOfLocalDay('2027-01-01', 'Europe/Warsaw').toISOString()).toBe(
      '2026-12-31T23:00:00.000Z',
    );
    expect(startOfLocalDay('2026-07-01', 'Europe/Warsaw').toISOString()).toBe(
      '2026-06-30T22:00:00.000Z',
    );
    expect(startOfLocalDay('2026-03-29', 'Europe/Warsaw').toISOString()).toBe(
      '2026-03-28T23:00:00.000Z',
    );
    expect(startOfLocalDay('2026-10-25', 'Europe/Warsaw').toISOString()).toBe(
      '2026-10-24T22:00:00.000Z',
    );
    expect(startOfLocalDay('2026-10-01', 'UTC').toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });

  it('records each day’s sales of a quarter, less their refunds, with the running total', async () => {
    const { tenantId, courseId } = await invoicingPlatform({ connect: false });
    const euroCourse = await inTenant(tenantId, async (ctx) => {
      const id = await createCourse(ctx, usage, {
        title: 'Confidence',
        slug: 'confidence',
        language: 'en',
        start: 'empty',
      });
      const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
      await addLesson(ctx, moduleId, { title: 'Welcome', kind: 'video' });
      await publishCourse(ctx, id);
      await setCoursePrice(ctx, id, { sale: 'on', amount: 20_000, currency: 'EUR' });
      return id;
    });
    // Just after midnight on 1 October in Warsaw: the quarter's first day.
    const first = await buy(tenantId, courseId);
    await paidAt(tenantId, first.orderId, '2026-09-30T22:30:00Z');
    const refunded = await buy(tenantId, courseId);
    await paidAt(tenantId, refunded.orderId, '2026-11-15T10:00:00Z');
    const charge = stripe.refundCharge(refunded.paymentIntentId, 7_000);
    await deliver(tenantId, 'charge.refunded', charge.id);
    const sameDay = await buy(tenantId, courseId);
    await paidAt(tenantId, sameDay.orderId, '2026-11-15T20:00:00Z');
    // New Year's Day in Warsaw: the next quarter.
    const nextQuarter = await buy(tenantId, courseId);
    await paidAt(tenantId, nextQuarter.orderId, '2026-12-31T23:30:00Z');
    const euro = await buy(tenantId, euroCourse);
    await paidAt(tenantId, euro.orderId, '2026-12-01T10:00:00Z');
    // The quarter before.
    const earlier = await buy(tenantId, courseId);
    await paidAt(tenantId, earlier.orderId, '2026-09-15T10:00:00Z');

    expect(await inTenant(tenantId, (ctx) => salesRecord(ctx, { year: 2026, quarter: 4 }))).toEqual(
      {
        year: 2026,
        quarter: 4,
        timeZone: 'Europe/Warsaw',
        currencies: [
          {
            currency: 'EUR',
            days: [{ date: '2026-12-01', amount: 20_000, total: 20_000 }],
            total: 20_000,
          },
          {
            currency: 'PLN',
            days: [
              { date: '2026-10-01', amount: 49_700, total: 49_700 },
              { date: '2026-11-15', amount: 92_400, total: 142_100 },
            ],
            total: 142_100,
          },
        ],
      },
    );
    expect(
      (await inTenant(tenantId, (ctx) => salesRecord(ctx, { year: 2027, quarter: 1 }))).currencies,
    ).toEqual([
      {
        currency: 'PLN',
        days: [{ date: '2027-01-01', amount: 49_700, total: 49_700 }],
        total: 49_700,
      },
    ]);
    await expect(
      inTenant(tenantId, (ctx) => salesRecord(ctx, { year: 2026, quarter: 5 })),
    ).rejects.toThrow();
  });

  it('reads and writes the sales record as CSV for a seller outside VAT registration only, safe for spreadsheets', async () => {
    const { tenantId, courseId } = await invoicingPlatform({ connect: false });
    const headers = {
      currency: 'Waluta',
      date: 'Dzień',
      amount: 'Sprzedaż dnia',
      total: '=Narastająco',
    };
    const quarter = { year: 2026, quarter: 4 };
    const csvOf = () => inTenant(tenantId, (ctx) => salesRecordCsv(ctx, quarter, { headers }));
    const recordOf = () => inTenant(tenantId, (ctx) => sellerSalesRecord(ctx, quarter));
    // A company does its books in its invoicing service: it keeps no sales record.
    expect(await csvOf()).toEqual({ status: 'not-available' });
    expect(await recordOf()).toBeNull();

    await inTenant(tenantId, (ctx) =>
      saveSeller(ctx, {
        kind: 'private',
        name: 'Anna Nowak',
        street: 'Długa 1',
        postalCode: '00-950',
        city: 'Warszawa',
      }),
    );
    const first = await buy(tenantId, courseId, null);
    await paidAt(tenantId, first.orderId, '2026-10-01T10:00:00Z');
    const second = await buy(tenantId, courseId, null);
    await paidAt(tenantId, second.orderId, '2026-11-15T10:00:00Z');
    expect(await csvOf()).toEqual({
      status: 'ready',
      csv: `\uFEFF${[
        '"Waluta","Dzień","Sprzedaż dnia","\'=Narastająco"',
        '"PLN","2026-10-01","497.00","497.00"',
        '"PLN","2026-11-15","497.00","994.00"',
        '',
      ].join('\r\n')}`,
    });
    // The settings show the same record, read for this seller only.
    expect((await recordOf())?.currencies).toEqual([
      {
        currency: 'PLN',
        days: [
          { date: '2026-10-01', amount: 49_700, total: 49_700 },
          { date: '2026-11-15', amount: 49_700, total: 99_400 },
        ],
        total: 99_400,
      },
    ]);
  });

  it('exports the paid orders of a period as CSV, with billing data and documents, safe for spreadsheets', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const company = await buy(tenantId, courseId);
    await paidAt(tenantId, company.orderId, '2026-11-15T10:00:00Z');
    await runEmitted(tenantId);
    const person = await buy(
      tenantId,
      courseId,
      { kind: 'person', wantsInvoice: false },
      { email: 'ola@example.com', name: '=HYPERLINK("http://x");"=1\n=2' },
    );
    await paidAt(tenantId, person.orderId, '2026-11-16T10:00:00Z');
    await runEmitted(tenantId);
    const outside = await buy(tenantId, courseId, null);
    await paidAt(tenantId, outside.orderId, '2026-12-01T10:00:00Z');

    const headers = {
      orderNumber: 'Nr',
      paidDate: 'Data',
      buyerName: 'Kupujący',
      buyerEmail: 'E-mail',
      buyerKind: 'Rodzaj',
      companyName: 'Firma',
      taxId: 'NIP',
      address: 'Adres',
      items: 'Pozycje',
      total: 'Kwota',
      refunded: 'Zwrot',
      currency: 'Waluta',
      documentNumber: 'Dokument',
      documentStatus: 'Status',
    };
    const csvOf = async (result: Promise<PaidOrdersCsv>) => {
      const ready = await result;
      if (ready.status !== 'ready') throw new Error(`no CSV: ${ready.status}`);
      return ready.csv;
    };
    const csv = await csvOf(
      inTenant(tenantId, (ctx) =>
        paidOrdersCsv(ctx, { from: '2026-11-01', to: '2026-11-30' }, { headers }),
      ),
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      '"Nr","Data","Kupujący","E-mail","Rodzaj","Firma","NIP","Adres","Pozycje","Kwota","Zwrot","Waluta","Dokument","Status"',
      '"1","2026-11-15","Marta Nowak","marta@example.com","company","Firma Szkoleniowa Sp. z o.o.","5260001246","Prosta 1, 00-001 Warszawa","Pewność siebie","497.00","0.00","PLN","1/12/2026","issued"',
      '"2","2026-11-16","\'=HYPERLINK(""http://x"");""\'=1\n\'=2","ola@example.com","person","","","","Pewność siebie","497.00","0.00","PLN","",""',
      '',
    ]);
    const semicolons = await csvOf(
      inTenant(tenantId, (ctx) =>
        paidOrdersCsv(ctx, { from: '2026-11-15', to: '2026-11-15' }, { headers, delimiter: ';' }),
      ),
    );
    expect(semicolons.split('\r\n')[1]?.startsWith('"1";"2026-11-15";')).toBe(true);
    // A period with more paid orders than one file takes is refused with its own code, never cut short.
    expect(
      await inTenant(tenantId, (ctx) =>
        paidOrdersCsv(ctx, { from: '2026-11-01', to: '2026-11-30' }, { headers, maxRows: 1 }),
      ),
    ).toEqual({ status: 'too-many-orders', max: 1 });
    await expect(
      inTenant(tenantId, (ctx) =>
        paidOrdersCsv(ctx, { from: '2026-11-30', to: '2026-11-01' }, { headers }),
      ),
    ).rejects.toThrow();
  });
});

describe('the order confirmation (PLAN 3 transactional emails, ADR 0036)', () => {
  beforeEach(() => {
    confirmations.length = 0;
  });

  it("emails the buyer the order, the seller and that the invoice comes from the platform's service", async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const { orderId } = await buy(tenantId, courseId);
    const number = await inTenant(
      tenantId,
      async ({ em }) => (await em.findOneOrFail(PaymentOrder, orderId)).number,
    );

    await inTenant(tenantId, (ctx) =>
      recordConsents(ctx, bus, {
        userId: randomUUID(),
        orderId,
        locale: 'pl',
        source: 'checkout',
        consents: [
          {
            kind: 'terms',
            text: 'Akceptuję regulamin.',
            links: [{ document: 'terms', url: 'https://anna.test/regulamin' }],
          },
          { kind: 'withdrawal', text: 'Chcę dostępu od razu.' },
        ],
      }),
    );

    await runJob(tenantId, 'order-confirmation', orderPaid.name, { orderId });

    expect(confirmations).toHaveLength(1);
    const [email] = confirmations;
    const pln = (minor: number) =>
      new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' }).format(minor / 100);
    expect(email?.subject).toBe(`Zamówienie #${number} — potwierdzenie`);
    expect(email?.text).toContain(`Kurs: Pewność siebie — ${pln(49_700)}`);
    expect(email?.text).toContain(`Razem (w tym VAT) — ${pln(49_700)}`);
    expect(email?.text).toContain('Faktura przyjdzie osobnym e-mailem od Fakturownia.');
    expect(email?.text).toContain('Sprzedawca: Akademia Anny Sp. z o.o., NIP 5213017228.');
    expect(email?.text).toContain('Przejdź do swoich kursów: https://anna.test/learn');
    expect(email?.text).toContain('Twoja zgoda przy zamówieniu: „Chcę dostępu od razu.”.');
    expect(email?.text).toContain('Regulamin: https://anna.test/regulamin');
    // The platform's brand as the job reads it: no colour saved, so the default accent; the seller in the footer.
    expect(email?.html).toContain('background:#C2410C;color:#FFFFFF');
    expect(email?.html).toContain(
      'Akademia Anny Sp. z o.o. · Akademia Anny · Długa 1, 00-950 Warszawa',
    );
  });

  it('says nothing about invoices when none will be issued, and sends nothing for an order the platform lacks', async () => {
    const { tenantId, courseId } = await invoicingPlatform({ connect: false });
    const { orderId } = await buy(tenantId, courseId, null);

    await runJob(tenantId, 'order-confirmation', orderPaid.name, { orderId });
    await runJob(tenantId, 'order-confirmation', orderPaid.name, { orderId: randomUUID() });

    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]?.text).not.toMatch(/Faktura|Rachunek/);
  });
});

describe('the refund email (ADR 0037)', () => {
  beforeEach(() => {
    confirmations.length = 0;
  });

  it('emails each refund once, from the panel or Stripe’s dashboard, with the correction’s service', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const { orderId, paymentIntentId } = await buy(tenantId, courseId);
    await runEmitted(tenantId);
    const number = await inTenant(
      tenantId,
      async ({ em }) => (await em.findOneOrFail(PaymentOrder, orderId)).number,
    );
    const pln = (minor: number) =>
      new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' }).format(minor / 100);

    await inTenant(tenantId, (ctx) =>
      refundOrder(ctx, payments, orderId, { amount: 10_000, closeAccess: true }),
    );
    // Not confirmed by Stripe yet: nothing to tell.
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    expect(confirmations).toEqual([]);

    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === paymentIntentId,
    );
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    // The job again: nothing new.
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]?.subject).toBe(`Zwrot do zamówienia #${number}`);
    expect(confirmations[0]?.text).toContain(
      `zleciliśmy zwrot ${pln(10_000)} za zamówienie #${number}.`,
    );
    expect(confirmations[0]?.text).toContain('Dostęp do materiałów z zamówienia został zamknięty.');
    expect(confirmations[0]?.text).toContain('Korektę faktury wyśle Fakturownia osobnym e-mailem.');

    // 5000 more in Stripe's dashboard: told too.
    stripe.refundCharge(paymentIntentId, 15_000);
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    expect(confirmations).toHaveLength(2);
    expect(confirmations[1]?.text).toContain(`zleciliśmy zwrot ${pln(5_000)}`);
  });

  it('tells one refund a job, so a failed send never sends an earlier refund again', async () => {
    const { tenantId, courseId } = await invoicingPlatform({ connect: false });
    const { orderId, paymentIntentId } = await buy(tenantId, courseId, null);
    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === paymentIntentId,
    );
    // Two refunds in Stripe's dashboard, both confirmed before the first job runs.
    stripe.refundCharge(paymentIntentId, 1_000);
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    stripe.refundCharge(paymentIntentId, 3_000);
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');

    const send = confirmationAuth.sendToStudent;
    let calls = 0;
    confirmationAuth.sendToStudent = (input) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('smtp down')) : send(input);
    };
    const job = () => runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    try {
      await job();
      await expect(job()).rejects.toThrow('smtp down');
      await job();
      await job();
    } finally {
      confirmationAuth.sendToStudent = send;
    }
    const amounts = confirmations.map((email) =>
      /zwrot (\S+\s?zł)/.exec(email.text)?.[1]?.replace(/\s/u, ' '),
    );
    expect(amounts).toEqual(['10,00 zł', '20,00 zł']);
  });

  it('leaves access open on a partial refund unless asked, and names no correction without a document', async () => {
    const { tenantId, courseId } = await invoicingPlatform({ connect: false });
    const { orderId, paymentIntentId } = await buy(tenantId, courseId, null);
    stripe.refundCharge(paymentIntentId, 1_000);
    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === paymentIntentId,
    );
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId });
    await runJob(tenantId, 'refund-notice', orderRefunded.name, { orderId: randomUUID() });
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]?.text).toContain(
      'Dostęp do materiałów z zamówienia zostaje bez zmian.',
    );
    expect(confirmations[0]?.text).not.toContain('Korekt');
  });
});

describe('the order detail (ADR 0037)', () => {
  it('composes the history from payments, invoicing and access, the earliest first', async () => {
    const { tenantId, courseId } = await invoicingPlatform();
    const { orderId, paymentIntentId } = await buy(tenantId, courseId);
    await runEmitted(tenantId);
    await runJob(tenantId, 'purchase-access', orderPaid.name, { orderId });

    await inTenant(tenantId, (ctx) =>
      refundOrder(ctx, payments, orderId, { requestedBy: 'user-anna', reason: 'duplicate' }),
    );
    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === paymentIntentId,
    );
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    await runJob(tenantId, 'purchase-access', orderRefunded.name, { orderId });
    await runEmitted(tenantId);

    const view = await inTenant(tenantId, (ctx) => orderView(ctx, orderId));
    expect(view?.order).toMatchObject({ status: 'refunded', method: 'card' });
    expect(view?.payments).toMatchObject({ refundable: 0, refunds: [{ amount: 49_700 }] });
    expect(view?.documents.map((document) => document.kind)).toEqual(['invoice', 'correction']);
    expect(view?.history.map((entry) => entry.kind)).toEqual([
      'placed',
      'paid',
      'access-opened',
      'document',
      'refund',
      'access-closed',
      'document',
    ]);
    expect(view?.history).toContainEqual(
      expect.objectContaining({ kind: 'access-opened', title: 'Pewność siebie' }),
    );
    expect(view?.history).toContainEqual(
      expect.objectContaining({
        kind: 'refund',
        refund: expect.objectContaining({ reason: 'duplicate', requestedBy: 'user-anna' }),
      }),
    );
    expect(await inTenant(randomUUID(), (ctx) => orderView(ctx, orderId))).toBeNull();
  });
});

describe('the emails about installments (ADR 0039)', () => {
  async function plan() {
    const { tenantId } = await invoicingPlatform({ connect: false });
    const { orderId, checkoutSessionId } = await inTenant(tenantId, (ctx) =>
      startCheckout(ctx, payments, {
        items: [
          {
            kind: 'course',
            refId: randomUUID(),
            title: 'Pewność siebie',
            amount: 30_000,
            currency: 'PLN',
            installments: 3,
          },
        ],
        buyer: { userId: randomUUID(), ...BUYER },
        installments: 3,
        returnUrl: RETURN,
      }),
    );
    const subscriptionId = stripe.pay(checkoutSessionId).subscriptionId ?? '';
    await deliver(tenantId, 'checkout.session.completed', checkoutSessionId);
    const invoice = stripe.failInvoice(subscriptionId, 10_000);
    await deliver(tenantId, 'invoice.payment_failed', invoice.id);
    confirmations.length = 0;
    return { tenantId, orderId, invoice };
  }

  it('tells the student of an unpaid installment once, with the link to pay it', async () => {
    const { tenantId, orderId, invoice } = await plan();
    const job = () => runJob(tenantId, 'installment-notice', installmentOverdue.name, { orderId });
    await job();
    await job();
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]?.subject).toMatch(/^Nie udało się pobrać raty/);
    expect(confirmations[0]?.text).toContain(invoice.hostedUrl ?? 'no link');
  });

  it('tells the student that the creator cancelled the plan, and nothing when Stripe did', async () => {
    const { tenantId, orderId } = await plan();
    const job = (id = orderId) =>
      runJob(tenantId, 'installment-notice', orderCanceled.name, { orderId: id });
    await job();
    await job(randomUUID());
    expect(confirmations).toEqual([]);
    await inTenant(tenantId, (ctx) =>
      cancelPlan(ctx, payments, bus, orderId, { closeAccess: false, canceledBy: 'user-anna' }),
    );
    await job();
    expect(confirmations[0]?.subject).toMatch(/anulowane$/);
    expect(confirmations[0]?.text).toContain('zostaje bez zmian');
  });
});

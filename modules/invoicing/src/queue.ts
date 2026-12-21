import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { allocate, localDate } from './amounts';
import { getOrderBilling, type BuyerBilling } from './billing';
import {
  CORRECTION_CONTENT,
  INVOICE_CONTENT,
  type CorrectionContent,
  type InvoiceContent,
} from './content';
import { InvoicingConnection, InvoicingDocument } from './entity';
import { documentQueued } from './events';
import { lockOrder } from './locks';
import type { DocumentBuyer } from './provider';
import {
  INVOICING_PROVIDER_NAMES,
  INVOICING_PROVIDERS,
  type InvoicingProvider,
  type InvoicingSeller,
} from './rules';
import { oneOf } from './values';

type DocumentRow = InferEntity<typeof InvoicingDocument>;

/**
 * A paid order, as payments' `getOrder` gives it (its fields this module reads). Passed in by `@openeduro/app`: the
 * invoicing module never reads payments' tables (ADR 0033).
 */
export interface InvoicedOrder {
  id: string;
  currency: string;
  /** Gross, in minor units; the items' amounts add up to it. */
  total: number;
  /** What was refunded so far, in minor units. */
  refunded: number;
  paidAt: Date | null;
  buyer: { email: string; name: string };
  items: readonly { title: string; amount: number }[];
}

/**
 * Why no document was queued:
 * - `not-paid`: the order is not paid;
 * - `no-connection`: the platform has no invoicing service (the web shows a setup task and the CSV instead);
 * - `free`: the order's total is 0;
 * - `no-invoice-wanted`: a person who asked for no invoice, or an order without billing data;
 * - `no-seller`: the platform's seller ("Dane do faktur") is not saved;
 * - `exists`: the order has its document already;
 * - `no-invoice`: a refund of an order without an invoice;
 * - `bill`: a refund of an order with a bill, which is not corrected;
 * - `nothing-refunded`: no refund beyond what corrections already cover.
 */
export type SkipReason =
  | 'not-paid'
  | 'no-connection'
  | 'free'
  | 'no-invoice-wanted'
  | 'no-seller'
  | 'exists'
  | 'no-invoice'
  | 'bill'
  | 'nothing-refunded';

export type QueueResult =
  { status: 'queued'; documentId: string } | { status: 'skipped'; reason: SkipReason };

const skipped = (reason: SkipReason): QueueResult => ({ status: 'skipped', reason });

function buyerOf(billing: BuyerBilling, email: string): DocumentBuyer | null {
  if (billing.kind === 'person' && !billing.wantsInvoice) return null;
  return {
    kind: billing.kind,
    name: billing.name,
    taxId: billing.kind === 'company' ? billing.taxId : null,
    street: billing.street,
    postalCode: billing.postalCode,
    city: billing.city,
    country: billing.country,
    email,
  };
}

async function create(
  context: TenantContext,
  events: EventBus,
  fields: Pick<
    DocumentRow,
    'orderId' | 'sequence' | 'kind' | 'provider' | 'amount' | 'currency' | 'content'
  > &
    Partial<Pick<DocumentRow, 'providerAccount'>>,
): Promise<QueueResult> {
  const document = context.em.create(InvoicingDocument, {
    tenantId: context.tenantId,
    status: 'pending',
    ...fields,
  });
  await context.em.flush();
  await events.emit(context, documentQueued, { documentId: document.id });
  return { status: 'queued', documentId: document.id };
}

const documentsOf = ({ em }: TenantContext, orderId: string) =>
  em.find(InvoicingDocument, { orderId }, { orderBy: { sequence: 'asc' } });

/** The lines of an invoice as they stand after its corrections: what the next correction starts from. */
function currentLines(documents: DocumentRow[]): { title: string; amount: number }[] {
  const [invoice, ...corrections] = documents;
  const last = corrections.at(-1);
  if (last) {
    return CORRECTION_CONTENT.parse(last.content).lines.map(({ title, after }) => ({
      title,
      amount: after,
    }));
  }
  if (!invoice) return [];
  return INVOICE_CONTENT.parse(invoice.content).lines.map(({ title, gross }) => ({
    title,
    amount: gross,
  }));
}

async function queueCorrection(
  context: TenantContext,
  events: EventBus,
  order: InvoicedOrder,
  timeZone: string,
): Promise<QueueResult> {
  const documents = await documentsOf(context, order.id);
  const [invoice] = documents;
  if (!invoice) return skipped('no-invoice');
  if (invoice.kind === 'bill') return skipped('bill');
  const covered = documents.slice(1).reduce((sum, document) => sum + document.amount, 0);
  const lines = currentLines(documents);
  const left = lines.reduce((sum, line) => sum + line.amount, 0);
  const refund = Math.min(order.refunded - covered, left);
  if (refund <= 0) return skipped('nothing-refunded');
  // In proportion to what each line still states: no line goes below 0, and the parts sum to the refund exactly.
  const parts = allocate(
    refund,
    lines.map((line) => line.amount),
  );
  const content: CorrectionContent = {
    buyer: INVOICE_CONTENT.parse(invoice.content).buyer,
    date: localDate(new Date(), timeZone),
    lines: lines.map((line, index) => ({
      title: line.title,
      before: line.amount,
      after: line.amount - (parts[index] ?? 0),
    })),
  };
  return create(context, events, {
    orderId: order.id,
    sequence: (documents.at(-1)?.sequence ?? 0) + 1,
    kind: 'correction',
    // A correction goes where its invoice is (its account too, once the invoice was sent).
    provider: invoice.provider,
    providerAccount: invoice.providerAccount ?? null,
    amount: refund,
    currency: invoice.currency,
    content,
  });
}

/**
 * Whether a paid order gets a document, and which (ADR 0033): only with a connected service, for an order above 0,
 * whose buyer asked for one, from a seller with data. Shared by the queue and the order confirmation, so the email
 * never promises a document that is not issued.
 */
async function decideDocument(
  context: TenantContext,
  order: Pick<InvoicedOrder, 'id' | 'total' | 'buyer'>,
  seller: InvoicingSeller | null,
): Promise<
  | { skip: 'no-connection' | 'free' | 'no-invoice-wanted' | 'no-seller' }
  | {
      kind: 'invoice' | 'bill';
      buyer: DocumentBuyer;
      seller: InvoicingSeller;
      connection: InferEntity<typeof InvoicingConnection>;
    }
> {
  const connection = await context.em.findOne(InvoicingConnection, {});
  if (!connection) return { skip: 'no-connection' };
  if (order.total <= 0) return { skip: 'free' };
  const billing = await getOrderBilling(context, order.id);
  const buyer = billing ? buyerOf(billing, order.buyer.email) : null;
  if (!buyer) return { skip: 'no-invoice-wanted' };
  if (!seller) return { skip: 'no-seller' };
  return { kind: seller.kind === 'private' ? 'bill' : 'invoice', buyer, seller, connection };
}

/** The document a paid order gets and the service that issues and emails it, or null (ADR 0036 confirmation). */
export async function orderDocumentPlan(
  context: TenantContext,
  {
    order,
    seller,
  }: { order: Pick<InvoicedOrder, 'id' | 'total' | 'buyer'>; seller: InvoicingSeller | null },
): Promise<{ kind: 'invoice' | 'bill'; provider: InvoicingProvider; service: string } | null> {
  const decided = await decideDocument(context, order, seller);
  if ('skip' in decided) return null;
  // A service the app does not know is not named: the email promises nothing rather than a guess.
  const provider = oneOf(INVOICING_PROVIDERS, decided.connection.provider);
  if (!provider) return null;
  return { kind: decided.kind, provider, service: INVOICING_PROVIDER_NAMES[provider] };
}

/**
 * Queues the document of a paid order (the job of `payments.order-paid`, composed in `@openeduro/app`): an invoice, or
 * a bill for a seller outside VAT registration, issued by the platform's service in the background. Skips orders that
 * need none (see SkipReason) and orders that have one; an order refunded meanwhile gets its correction queued too.
 */
export async function queueOrderInvoice(
  context: TenantContext,
  events: EventBus,
  {
    order,
    seller,
    timeZone,
  }: { order: InvoicedOrder; seller: InvoicingSeller | null; timeZone: string },
): Promise<QueueResult> {
  if (!order.paidAt) return skipped('not-paid');
  await lockOrder(context, order.id);
  if ((await context.em.count(InvoicingDocument, { orderId: order.id, sequence: 0 })) > 0) {
    return skipped('exists');
  }
  const decided = await decideDocument(context, order, seller);
  if ('skip' in decided) return skipped(decided.skip);
  const { buyer, connection } = decided;

  const content: InvoiceContent = {
    buyer,
    sellDate: localDate(order.paidAt, timeZone),
    // Free items are left out here, for every service and so for their corrections too: not every service takes a
    // line at 0 (inFakt, wFirma), and the documents of one order look the same wherever they are issued.
    lines: order.items
      .filter((item) => item.amount > 0)
      .map((item) => ({ title: item.title, gross: item.amount })),
    vatExempt: decided.seller.vatStatus === 'exempt',
    vat: null,
  };
  const queued = await create(context, events, {
    orderId: order.id,
    sequence: 0,
    kind: decided.kind,
    provider: connection.provider,
    amount: order.total,
    currency: order.currency,
    content,
  });
  // Refunded before it was invoiced: its correction is queued now too, behind the invoice. What it says is left out on
  // purpose: the order's result is its invoice, and a refund that needs no correction (e.g. already covered) skips.
  if (order.refunded > 0) await queueCorrection(context, events, order, timeZone);
  return queued;
}

/**
 * Queues a correction of a refunded order's invoice (the job of `payments.order-refunded`, composed in
 * `@openeduro/app`) by what was refunded beyond the corrections it has: wholly or in part, as often as it is
 * refunded. A bill is not corrected.
 */
export async function queueOrderCorrection(
  context: TenantContext,
  events: EventBus,
  { order, timeZone }: { order: InvoicedOrder; timeZone: string },
): Promise<QueueResult> {
  await lockOrder(context, order.id);
  return queueCorrection(context, events, order, timeZone);
}

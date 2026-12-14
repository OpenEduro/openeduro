import type { InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { orderBillings, type BuyerBilling } from './billing';
import { InvoicingBuyer, InvoicingDocument } from './entity';
import {
  DOCUMENT_ERRORS,
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  EMAIL_STATUSES,
  INVOICING_PROVIDERS,
  type DocumentError,
  type DocumentKind,
  type DocumentStatus,
  type EmailStatus,
  type InvoicingProvider,
  type VatRate,
} from './rules';
import { getInvoicingSettings, type InvoicingSettingsView } from './settings';
import { oneOf } from './values';

type DocumentRow = InferEntity<typeof InvoicingDocument>;

/** A document for the panel's lists (mockup Invoices, an order's detail). */
export interface DocumentSummary {
  id: string;
  orderId: string;
  /** 0 for the invoice or bill, then 1, 2… for its corrections. */
  sequence: number;
  kind: DocumentKind;
  provider: InvoicingProvider;
  /**
   * The service account it was sent to, as the settings name an account (`connection.account`): Fakturownia's prefix
   * or wFirma's company id; null for inFakt, whose key names no account, and before it was first sent. The documents
   * list names it when the platform is connected to another account now (`account-changed`).
   */
  providerAccount: string | null;
  status: DocumentStatus;
  /** The service's number, once issued. */
  number: string | null;
  /** The service's public page of the document, when it has one (Fakturownia). */
  link: string | null;
  /** Why it failed; the `invoicing` messages `documentErrors.<code>`. */
  errorCode: DocumentError | null;
  attempts: number;
  emailStatus: EmailStatus | null;
  /** The gross amount it covers: the order's total, or what a correction refunds. */
  amount: number;
  currency: string;
  createdAt: Date;
  issuedAt: Date | null;
}

/** The account part of a stored `accountOf` (`<service>:<account>`); inFakt's (`production`, `sandbox`) names none. */
function accountName(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const separator = stored.indexOf(':');
  const service = stored.slice(0, separator);
  const account = stored.slice(separator + 1);
  return separator > 0 && service !== 'infakt' && account ? account : null;
}

function summary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    orderId: row.orderId,
    sequence: row.sequence,
    kind: oneOf(DOCUMENT_KINDS, row.kind) ?? 'invoice',
    provider: oneOf(INVOICING_PROVIDERS, row.provider) ?? 'fakturownia',
    providerAccount: accountName(row.providerAccount),
    status: oneOf(DOCUMENT_STATUSES, row.status) ?? 'pending',
    number: row.number ?? null,
    link: row.link ?? null,
    errorCode: oneOf(DOCUMENT_ERRORS, row.errorCode),
    attempts: row.attempts,
    emailStatus: oneOf(EMAIL_STATUSES, row.emailStatus),
    amount: row.amount,
    currency: row.currency,
    createdAt: row.createdAt,
    issuedAt: row.issuedAt ?? null,
  };
}

export const DOCUMENTS_PAGE_SIZE_MAX = 100;

const LIST_SCHEMA = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(DOCUMENTS_PAGE_SIZE_MAX).default(25),
  status: z.enum(DOCUMENT_STATUSES).optional(),
});
export type DocumentListOptions = z.input<typeof LIST_SCHEMA>;

/** The platform's documents, newest first, a page at a time; optionally of one status (e.g. the failed ones). */
export async function listDocuments(
  { em }: TenantContext,
  options: DocumentListOptions,
): Promise<{ documents: DocumentSummary[]; total: number }> {
  const { page, pageSize, status } = LIST_SCHEMA.parse(options);
  const [rows, total] = await em.findAndCount(InvoicingDocument, status ? { status } : {}, {
    orderBy: { createdAt: 'desc', sequence: 'desc' },
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return { documents: rows.map(summary), total };
}

const UUID = z.uuid();

/** The documents of these orders (an order's detail, the CSV of paid orders), by order id, invoice first. */
export async function orderDocuments(
  { em }: TenantContext,
  orderIds: readonly string[],
): Promise<Map<string, DocumentSummary[]>> {
  const ids = orderIds.filter((id) => UUID.safeParse(id).success);
  const byOrder = new Map<string, DocumentSummary[]>();
  if (ids.length === 0) return byOrder;
  const rows = await em.find(
    InvoicingDocument,
    { orderId: { $in: ids } },
    { orderBy: { orderId: 'asc', sequence: 'asc' } },
  );
  for (const row of rows) {
    byOrder.set(row.orderId, [...(byOrder.get(row.orderId) ?? []), summary(row)]);
  }
  return byOrder;
}

/** The platform's invoicing data for its data export (ADR 0015): never the service's keys. */
export interface InvoicingExport {
  connection: InvoicingSettingsView['connection'];
  settings: Pick<InvoicingSettingsView, 'defaultRate' | 'exemptionBasis'>;
  /** The platform's own VAT rates. */
  rates: VatRate[];
  buyers: (BuyerBilling & { orderId: string })[];
  documents: (DocumentSummary & { content: Record<string, unknown> })[];
}

export async function exportInvoicing(context: TenantContext): Promise<InvoicingExport> {
  const { connection, defaultRate, exemptionBasis, rates } = await getInvoicingSettings(context);
  const { em } = context;
  const buyerRows = await em.find(InvoicingBuyer, {}, { orderBy: { createdAt: 'asc', id: 'asc' } });
  const billings = await orderBillings(
    context,
    buyerRows.map((row) => row.orderId),
  );
  const documents = await em.find(
    InvoicingDocument,
    {},
    { orderBy: { createdAt: 'asc', sequence: 'asc' } },
  );
  return {
    connection,
    settings: { defaultRate, exemptionBasis },
    rates: rates.filter((rate) => !rate.builtIn),
    buyers: buyerRows.flatMap((row) => {
      const billing = billings.get(row.orderId);
      return billing ? [{ orderId: row.orderId, ...billing }] : [];
    }),
    documents: documents.map((row) => ({ ...summary(row), content: row.content })),
  };
}

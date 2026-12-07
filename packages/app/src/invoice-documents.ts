import {
  listDocuments,
  type DocumentListOptions,
  type DocumentSummary,
} from '@openeduro/invoicing';
import { getOrder } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';

/** A document with the order it was issued for, as the documents list names it. */
export interface InvoiceDocumentRow extends DocumentSummary {
  /** Null when the platform no longer has the order. */
  order: { number: number; buyerName: string; buyerEmail: string } | null;
}

/**
 * The documents list of the settings "Płatności i faktury" (PLAN 3 invoicing, ADR 0033): invoicing's documents, newest
 * first, a page at a time, each with its order's number and buyer from payments' `getOrder`, so neither module reads
 * the other's tables. The list moves to the Orders screens later.
 */
export async function invoiceDocuments(
  context: TenantContext,
  options: DocumentListOptions,
): Promise<{ documents: InvoiceDocumentRow[]; total: number }> {
  const { documents, total } = await listDocuments(context, options);
  const orders = new Map<string, InvoiceDocumentRow['order']>();
  // One read after another: they share the transaction's connection. A page holds at most DOCUMENTS_PAGE_SIZE_MAX.
  for (const orderId of new Set(documents.map((document) => document.orderId))) {
    const order = await getOrder(context, orderId);
    orders.set(
      orderId,
      order
        ? { number: order.number, buyerName: order.buyer.name, buyerEmail: order.buyer.email }
        : null,
    );
  }
  return {
    documents: documents.map((document) => ({
      ...document,
      order: orders.get(document.orderId) ?? null,
    })),
    total,
  };
}

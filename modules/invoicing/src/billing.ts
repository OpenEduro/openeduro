import type { InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { InvoicingBuyer, InvoicingDocument } from './entity';
import { InvoicingError } from './errors';
import { billingOfferOf, type BillingOffer, type InvoicingSeller } from './rules';
import { BILLING_SCHEMA, type BillingInput } from './schemas';
import { getInvoicingSettings } from './settings';

/** The buyer's billing data of an order, as the checkout sent it. */
export type BuyerBilling =
  | {
      kind: 'company';
      name: string;
      taxId: string;
      street: string;
      postalCode: string;
      city: string;
      country: 'PL';
    }
  | {
      kind: 'person';
      wantsInvoice: true;
      name: string;
      street: string;
      postalCode: string;
      city: string;
      country: 'PL';
    }
  | { kind: 'person'; wantsInvoice: false };

type BuyerRow = InferEntity<typeof InvoicingBuyer>;

const UUID = z.uuid();

function billingOf(row: BuyerRow): BuyerBilling {
  const address = {
    name: row.name ?? '',
    street: row.street ?? '',
    postalCode: row.postalCode ?? '',
    city: row.city ?? '',
    country: 'PL' as const,
  };
  if (row.kind === 'company') return { kind: 'company', taxId: row.taxId ?? '', ...address };
  return row.wantsInvoice
    ? { kind: 'person', wantsInvoice: true, ...address }
    : { kind: 'person', wantsInvoice: false };
}

/** What the checkout offers this seller's buyers on this platform: from its invoicing service and VAT settings. */
export async function billingOffer(
  context: TenantContext,
  seller: InvoicingSeller | null,
): Promise<BillingOffer> {
  const { connection, defaultRate, rates } = await getInvoicingSettings(context);
  return billingOfferOf(seller, {
    connected: connection !== null,
    defaultRatePercent: rates.find((rate) => rate.code === defaultRate)?.percent ?? null,
  });
}

/** The billing data was kept, or nothing was kept: the checkout offers no document (see BillingOffer). */
export type BillingSaveResult =
  { status: 'saved' } | { status: 'skipped'; reason: 'no-connection' | 'no-seller' };

/**
 * Keeps the buyer's billing data for an order (the checkout's "Dane do faktury", ADR 0033), validated with
 * BILLING_SCHEMA, as the checkout offers it to this seller's buyers (`billingOffer`): nothing without an invoicing
 * service or the seller's data, and a person only for an unregistered seller's bills (`person-only`). The checkout
 * calls it with the order it just started (the seller from `@openeduro/app`); it may be sent again until the order
 * has a document.
 */
export async function saveOrderBilling(
  context: TenantContext,
  orderId: string,
  input: BillingInput,
  seller: InvoicingSeller | null,
): Promise<BillingSaveResult> {
  if (!UUID.safeParse(orderId).success) throw new InvoicingError('not-found');
  const data = BILLING_SCHEMA.parse(input);
  const offer = await billingOffer(context, seller);
  if (!offer.documents)
    return { status: 'skipped', reason: seller ? 'no-connection' : 'no-seller' };
  if (offer.documents === 'bill' && data.kind === 'company')
    throw new InvoicingError('person-only');
  const { em, tenantId } = context;
  if ((await em.count(InvoicingDocument, { orderId })) > 0) {
    throw new InvoicingError('already-invoiced');
  }
  const empty = {
    name: null,
    taxId: null,
    street: null,
    postalCode: null,
    city: null,
    country: null,
  };
  const fields =
    data.kind === 'company'
      ? { ...empty, ...data, wantsInvoice: true }
      : data.wantsInvoice
        ? {
            ...empty,
            kind: data.kind,
            wantsInvoice: true,
            name: data.name ?? null,
            street: data.street ?? null,
            postalCode: data.postalCode ?? null,
            city: data.city ?? null,
            country: data.country,
          }
        : { ...empty, kind: data.kind, wantsInvoice: false };
  const row = await em.findOne(InvoicingBuyer, { orderId });
  if (row) Object.assign(row, fields);
  else em.create(InvoicingBuyer, { tenantId, orderId, ...fields });
  await em.flush();
  return { status: 'saved' };
}

/** The billing data of an order, or null when the checkout sent none (e.g. an order from before invoicing). */
export async function getOrderBilling(
  { em }: TenantContext,
  orderId: string,
): Promise<BuyerBilling | null> {
  if (!UUID.safeParse(orderId).success) return null;
  const row = await em.findOne(InvoicingBuyer, { orderId });
  return row ? billingOf(row) : null;
}

/** The billing data of many orders at once (the CSV of paid orders), by order id. */
export async function orderBillings(
  { em }: TenantContext,
  orderIds: readonly string[],
): Promise<Map<string, BuyerBilling>> {
  const ids = orderIds.filter((id) => UUID.safeParse(id).success);
  if (ids.length === 0) return new Map();
  const rows = await em.find(InvoicingBuyer, { orderId: { $in: ids } });
  return new Map(rows.map((row) => [row.orderId, billingOf(row)]));
}

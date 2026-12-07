'use server';

import { withTenant } from '@openeduro/db';
import {
  CONNECTION_SCHEMA,
  INVOICING_SETTINGS_SCHEMA,
  VAT_RATE_SCHEMA,
  addVatRate,
  connectInvoicing,
  deleteVatRate,
  disconnectInvoicing,
  getInvoicingSettings,
  retryDocument,
  saveInvoicingSettings,
  type TenantTransactions,
} from '@openeduro/invoicing';
import { SELLER_SCHEMA, saveSeller } from '@openeduro/organization';
import type { TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../../lib/bus';
import { getOrm } from '../../../../../../lib/db';
import { getInvoicingDeps } from '../../../../../../lib/invoicing';
import {
  connectionErrors,
  connectionFailure,
  connectionPayload,
  invoiceDataErrors,
  invoicingSettingsPayload,
  rateFailure,
  retryFailure,
  vatRateErrors,
  vatRatePayload,
  type ConnectionFailure,
  type InvoiceDataErrors,
  type RateFailure,
  type RetryNotice,
} from '../../../../../../lib/invoicing-forms';
import { sellerPayload } from '../../../../../../lib/onboarding-forms';
import { PAYMENT_SETTINGS_PATH } from '../../../../../../lib/payment-forms';
import { managedPlatform } from '../../../../../../lib/platform';

// Server actions of the invoicing sections of "Płatności i faktury" (PLAN 3 invoicing, ADR 0033), for owners and
// admins: they check the input with the forms' helpers and the module's schemas, call the invoicing and organization
// modules inside the platform's transaction, and answer in a form the screens can show. No business rules live here.

/** Server actions are public endpoints: text fields are text, anything else counts as empty. */
const TEXT = z.string().max(400).catch('');

/** Logs what failed, never the input: it holds keys and personal data (invariant 11). */
function logFailure(what: string, error: unknown): void {
  console.error(`${what} failed:`, error instanceof Error ? error.name : 'unknown');
}

/** Runs in the platform's transaction for its owners and admins; null for anyone else. */
async function inPlatform<T>(work: (context: TenantContext) => Promise<T>): Promise<T | null> {
  const transactions = await platformTransactions();
  return transactions ? transactions(work) : null;
}

/** The platform's transactions for its owners and admins, a new one each call; null for anyone else. */
async function platformTransactions(): Promise<TenantTransactions | null> {
  const tenantId = await managedPlatform();
  if (!tenantId) return null;
  const orm = await getOrm();
  return (work) => withTenant(orm, tenantId, (em) => work({ em, tenantId }));
}

/* ------------------------------------------------------------------------------------- invoice data */

const INVOICE_DATA = z.object({
  seller: z.object({
    kind: TEXT,
    name: TEXT,
    taxId: TEXT,
    vatStatus: TEXT,
    street: TEXT,
    postalCode: TEXT,
    city: TEXT,
  }),
  exemptionBasis: TEXT,
  defaultRate: TEXT,
});

export type InvoiceDataResult =
  { ok: true } | { ok: false; fields: InvoiceDataErrors } | { ok: false; failure: 'unexpected' };
const DATA_UNEXPECTED: InvoiceDataResult = { ok: false, failure: 'unexpected' };

/**
 * "Dane do faktur" (mockup SettingsPayments): the seller, as in the onboarding step, with the exemption basis of an
 * exempt business and the default VAT rate of a VAT payer, saved together in one transaction.
 */
export async function saveInvoiceDataAction(values: unknown): Promise<InvoiceDataResult> {
  const input = INVOICE_DATA.safeParse(values);
  if (!input.success) return DATA_UNEXPECTED;
  try {
    const result = await inPlatform(async (context): Promise<InvoiceDataResult> => {
      const saved = await getInvoicingSettings(context);
      const fields = invoiceDataErrors(
        input.data,
        saved.rates.map((rate) => rate.code),
      );
      if (Object.keys(fields.seller).length + Object.keys(fields.settings).length > 0) {
        return { ok: false, fields };
      }
      const seller = SELLER_SCHEMA.safeParse(sellerPayload(input.data.seller));
      const settings = INVOICING_SETTINGS_SCHEMA.safeParse(
        invoicingSettingsPayload(input.data, saved),
      );
      if (!seller.success || !settings.success) return DATA_UNEXPECTED;
      await saveSeller(context, seller.data);
      await saveInvoicingSettings(context, settings.data);
      return { ok: true };
    });
    if (!result) return DATA_UNEXPECTED;
    if (result.ok) revalidatePath(PAYMENT_SETTINGS_PATH);
    return result;
  } catch (error) {
    logFailure('Saving the invoice data', error);
    return DATA_UNEXPECTED;
  }
}

/* ---------------------------------------------------------------------------------------- VAT rates */

export type RateResult = { ok: true } | { ok: false; failure: RateFailure };
const RATE_UNEXPECTED: RateResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

function rateRefusal(what: string, error: unknown): RateResult {
  const failure = rateFailure(error);
  if (failure.kind === 'notice' && failure.notice === 'unexpected') logFailure(what, error);
  return { ok: false, failure };
}

/** "Dodaj stawkę": a custom VAT rate, its code unique among the platform's rates. */
export async function addVatRateAction(values: unknown): Promise<RateResult> {
  const input = z.object({ code: TEXT, percent: TEXT }).safeParse(values);
  if (!input.success) return RATE_UNEXPECTED;
  try {
    const result = await inPlatform(async (context): Promise<RateResult> => {
      const { rates } = await getInvoicingSettings(context);
      const fields = vatRateErrors(input.data, rates);
      if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
      const rate = VAT_RATE_SCHEMA.safeParse(vatRatePayload(input.data));
      if (!rate.success) return RATE_UNEXPECTED;
      await addVatRate(context, rate.data);
      return { ok: true };
    });
    if (!result) return RATE_UNEXPECTED;
    if (result.ok) revalidatePath(PAYMENT_SETTINGS_PATH);
    return result;
  } catch (error) {
    return rateRefusal('Adding a VAT rate', error);
  }
}

/** "Usuń" of a custom rate; the module refuses the default one and the built-in ones. */
export async function deleteVatRateAction(code: unknown): Promise<RateResult> {
  const input = TEXT.safeParse(code);
  if (!input.success || input.data === '') return RATE_UNEXPECTED;
  try {
    const done = await inPlatform((context) => deleteVatRate(context, input.data));
    if (done === null) return RATE_UNEXPECTED;
    revalidatePath(PAYMENT_SETTINGS_PATH);
    return { ok: true };
  } catch (error) {
    return rateRefusal('Deleting a VAT rate', error);
  }
}

/* ---------------------------------------------------------------------------------- the service */

const CONNECTION_VALUES = z.object({
  provider: z.enum(['fakturownia', 'infakt', 'wfirma']).or(z.literal('')).catch(''),
  prefix: TEXT,
  apiToken: TEXT,
  apiKey: TEXT,
  sandbox: z.boolean().catch(false),
  companyId: TEXT,
  accessKey: TEXT,
  secretKey: TEXT,
  appKey: TEXT,
});

export type ConnectionResult = { ok: true } | { ok: false; failure: ConnectionFailure };
const CONNECTION_UNEXPECTED: ConnectionResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * "Połącz" of "Program do faktur": the keys are checked with the service, then sealed by the invoicing module. Empty
 * key fields keep the saved keys of the same service; the screen never shows them.
 */
export async function connectInvoicingAction(values: unknown): Promise<ConnectionResult> {
  const input = CONNECTION_VALUES.safeParse(values);
  if (!input.success) return CONNECTION_UNEXPECTED;
  try {
    const transactions = await platformTransactions();
    if (!transactions) return CONNECTION_UNEXPECTED;
    const { connection } = await transactions(getInvoicingSettings);
    const fields = connectionErrors(input.data, connection);
    if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
    const payload = CONNECTION_SCHEMA.safeParse(connectionPayload(input.data));
    if (!payload.success) return CONNECTION_UNEXPECTED;
    // The module opens its own short transactions: none is open while the service checks the keys.
    await connectInvoicing(transactions, getInvoicingDeps(), payload.data);
    revalidatePath(PAYMENT_SETTINGS_PATH);
    return { ok: true };
  } catch (error) {
    const failure = connectionFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      logFailure('Connecting the invoicing service', error);
    }
    return { ok: false, failure };
  }
}

/** "Odłącz": the keys are deleted; documents issued so far stay at the service. */
export async function disconnectInvoicingAction(): Promise<{ ok: boolean }> {
  try {
    const done = await inPlatform((context) => disconnectInvoicing(context));
    if (done === null) return { ok: false };
    revalidatePath(PAYMENT_SETTINGS_PATH);
    return { ok: true };
  } catch (error) {
    logFailure('Disconnecting the invoicing service', error);
    return { ok: false };
  }
}

/* ------------------------------------------------------------------------------------ documents */

export type RetryResult = { ok: true } | { ok: false; notice: RetryNotice };

const RETRY_OPTIONS = z.object({ confirmed: z.boolean().catch(false) }).catch({ confirmed: false });

/**
 * "Ponów" of a failed document (or of its e-mail): its job runs again in the worker. A document the service may have
 * created (`unconfirmed`) goes again only `confirmed`, once the creator checked in the service that it was not
 * (`confirmation-required` otherwise).
 */
export async function retryDocumentAction(
  documentId: unknown,
  options?: unknown,
): Promise<RetryResult> {
  const id = z.uuid().safeParse(documentId);
  if (!id.success) return { ok: false, notice: 'not-found' };
  const { confirmed } = RETRY_OPTIONS.parse(options);
  try {
    const bus = await getBus();
    const done = await inPlatform((context) => retryDocument(context, bus, id.data, { confirmed }));
    if (done === null) return { ok: false, notice: 'unexpected' };
    revalidatePath(PAYMENT_SETTINGS_PATH);
    return { ok: true };
  } catch (error) {
    const notice = retryFailure(error);
    if (notice === 'unexpected') logFailure('Retrying a document', error);
    return { ok: false, notice };
  }
}

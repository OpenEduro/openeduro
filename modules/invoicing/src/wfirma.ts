import { z } from 'zod';
import { formatAmount } from './amounts';
import { bodyOf, parsed, send, statusError, type Fetch } from './http';
import {
  ProviderError,
  type CorrectionRequest,
  type CredentialsOf,
  type DocumentBuyer,
  type IssueRequest,
  type ProviderClient,
  type ProviderResult,
} from './provider';
import { EXEMPT_RATE } from './rules';

/**
 * wFirma (doc.wfirma.pl, its Postman collection read 2026-12-07; ADR 0033) in JSON mode: every answer is HTTP 200 with
 * the result in `status.code`, and record branches are numbered (`{"0": {"invoice": …}}`). `id_external` holds our key:
 * it is looked up before a document is added. The exemption basis of `zw` and KSeF follow the account's settings.
 *
 * Not verified against a live account (test cases 3 invoicing): the API-key headers `accessKey`, `secretKey` and
 * `appKey` (the downloaded documentation describes OAuth only), `find` by POST with a JSON condition on `id_external`,
 * the JSON form of `send`'s parameters, and that a correction's lines carry the values after it.
 */
type WfirmaCredentials = CredentialsOf<'wfirma'>;

export const WFIRMA_API_URL = 'https://api2.wfirma.pl';

/** `status.code` values: keys refused; the service busy or down (retried); anything else is a refusal. */
const KEYS_REFUSED = new Set([
  'AUTH',
  'ACCESS DENIED',
  'COMPANY ID REQUIRED',
  'DENIED SCOPE REQUESTED',
]);
const BUSY = new Set([
  'OUT OF SERVICE',
  'FATAL',
  'SNAPSHOT LOCK',
  'TOTAL REQUESTS LIMIT EXCEEDED',
  'TOTAL EXECUTION TIME LIMIT EXCEEDED',
  'AUTH FAILED LIMIT WAIT 5 MINUTES',
]);

const ANSWER = z.object({ status: z.object({ code: z.string() }) });
const INVOICE = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  fullnumber: z.string().min(1).max(64),
  invoicecontents: z.unknown().optional(),
});
const LINE = z.object({ id: z.union([z.string(), z.number()]).transform(String) });

/** The records of a numbered branch, in order (`{"0": {"invoice": …}, "parameters": …}`). */
function numbered(branch: unknown, name: string): unknown[] {
  if (typeof branch !== 'object' || branch === null) return [];
  return Object.entries(branch)
    .filter(([key]) => /^\d+$/.test(key))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, value]) =>
      typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : null,
    );
}
const numberedOf = (records: unknown[], name: string) =>
  Object.fromEntries(records.map((record, index) => [index, { [name]: record }]));

function contractor(buyer: DocumentBuyer) {
  return {
    name: buyer.name,
    street: buyer.street,
    zip: buyer.postalCode,
    city: buyer.city,
    country: buyer.country,
    ...(buyer.kind === 'company' && buyer.taxId
      ? { tax_id_type: 'nip', nip: buyer.taxId }
      : { tax_id_type: 'none' }),
    email: buyer.email,
  };
}

/** wFirma's rate codes are upper case (`ZW`, `23`); a bill's lines have none. */
const vatOf = (code: string) => (code === EXEMPT_RATE ? 'ZW' : code.toUpperCase());

export function createWfirmaClient({
  fetch = globalThis.fetch,
  baseUrl = null,
}: {
  fetch?: Fetch;
  /** A local e2e stub (`WFIRMA_API_URL`). */
  baseUrl?: string | null;
} = {}): ProviderClient<WfirmaCredentials> {
  const base = baseUrl ?? WFIRMA_API_URL;

  async function call(
    credentials: WfirmaCredentials,
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const query = new URLSearchParams({
      inputFormat: 'json',
      outputFormat: 'json',
      company_id: credentials.companyId,
    });
    const method = body === undefined ? 'GET' : 'POST';
    const response = await send(fetch, `${base}${path}?${query}`, {
      method,
      headers: {
        accessKey: credentials.accessKey,
        secretKey: credentials.secretKey,
        appKey: credentials.appKey,
      },
      body,
    });
    if (response.status !== 200) throw statusError(response.status, method);
    const answer = (await bodyOf(response)) as Record<string, unknown> | null;
    const code = parsed(ANSWER, answer, 'a request').status.code;
    if (code === 'OK') return answer ?? {};
    if (KEYS_REFUSED.has(code)) throw new ProviderError('invalid-credentials', code);
    if (BUSY.has(code)) throw new ProviderError('unreachable', code);
    // ERROR (validation), NOT FOUND, INPUT ERROR…: the record's errors can quote the buyer, so only the code is kept.
    throw new ProviderError('rejected', code);
  }

  const invoicesOf = (answer: Record<string, unknown>) =>
    numbered(answer.invoices, 'invoice').map((invoice) => parsed(INVOICE, invoice, 'an invoice'));

  const issued = (invoice: z.output<typeof INVOICE>): ProviderResult => ({
    status: 'issued',
    id: invoice.id,
    number: invoice.fullnumber,
    link: null,
  });

  /** The document added earlier with this key, if any (a retry after an answer that was lost). */
  async function byKey(credentials: WfirmaCredentials, key: string) {
    const answer = await call(credentials, '/invoices/find', {
      invoices: {
        parameters: {
          conditions: { condition: { field: 'id_external', operator: 'eq', value: key } },
          limit: 1,
        },
      },
    });
    return invoicesOf(answer)[0] ?? null;
  }

  async function add(
    credentials: WfirmaCredentials,
    key: string,
    invoice: Record<string, unknown>,
  ): Promise<ProviderResult> {
    const existing = await byKey(credentials, key);
    if (existing) return issued(existing);
    const answer = await call(credentials, '/invoices/add', {
      invoices: numberedOf([{ ...invoice, id_external: key }], 'invoice'),
    });
    const [created] = invoicesOf(answer);
    if (!created) throw new ProviderError('rejected', 'no invoice in the answer');
    return issued(created);
  }

  /** The line ids of a document, in order: a correction names the lines it corrects by them. */
  async function lineIds(credentials: WfirmaCredentials, id: string): Promise<string[]> {
    const answer = await call(credentials, `/invoices/get/${encodeURIComponent(id)}`);
    const [invoice] = invoicesOf(answer);
    return numbered(invoice?.invoicecontents, 'invoicecontent').map(
      (line) => parsed(LINE, line, 'a line').id,
    );
  }

  return {
    async verify(credentials) {
      try {
        await call(credentials, `/companies/get/${encodeURIComponent(credentials.companyId)}`);
        return 'ok';
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return error.code === 'unreachable' ? 'unreachable' : 'invalid-credentials';
      }
    },

    issue(credentials, request: IssueRequest) {
      const bill = request.kind === 'bill';
      // Free items never get here (the queue leaves them out): wFirma is not known to take a line at 0.
      const { lines } = request;
      const total = lines.reduce((sum, line) => sum + line.gross, 0);
      return add(credentials, request.key, {
        contractor: contractor(request.buyer),
        type: bill ? 'bill' : 'normal',
        price_type: 'brutto',
        paymentmethod: 'payment_card',
        disposaldate: request.sellDate,
        paymentdate: request.sellDate,
        alreadypaid_initial: formatAmount(total),
        currency: request.currency,
        invoicecontents: numberedOf(
          lines.map((line) => ({
            name: line.title,
            count: 1,
            unit: 'szt.',
            price: formatAmount(line.gross),
            ...(bill ? {} : { vat: vatOf(request.vat.code) }),
          })),
          'invoicecontent',
        ),
      });
    },

    async correct(credentials, request: CorrectionRequest) {
      const existing = await byKey(credentials, request.key);
      if (existing) return issued(existing);
      // A further correction corrects the lines of the last one (wFirma's invoices_correction).
      const parents = await lineIds(credentials, request.previous.id);
      if (parents.length !== request.lines.length) {
        throw new ProviderError('rejected', 'the corrected lines do not match');
      }
      return add(credentials, request.key, {
        contractor: contractor(request.buyer),
        type: 'correction',
        parent_id: request.invoice.id,
        price_type: 'brutto',
        paymentmethod: 'payment_card',
        disposaldate: request.date,
        paymentdate: request.date,
        currency: request.currency,
        invoicecontents: numberedOf(
          request.lines.map((line, index) => ({
            parent_id: parents[index],
            name: line.title,
            count: 1,
            price: formatAmount(line.after),
          })),
          'invoicecontent',
        ),
      });
    },

    // wFirma creates documents at once: there is never a task to poll.
    poll() {
      return Promise.reject(new ProviderError('rejected', 'no tasks at wFirma'));
    },

    async email(credentials, { id }, to) {
      await call(credentials, `/invoices/send/${encodeURIComponent(id)}`, {
        invoices: {
          parameters: numberedOf(
            [
              { name: 'email', value: to },
              { name: 'page', value: 'invoice' },
            ],
            'parameter',
          ),
        },
      });
    },
  };
}

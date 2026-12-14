import { z } from 'zod';
import { netFromGross } from './amounts';
import { bodyOf, parsed, send, statusError, type Fetch } from './http';
import {
  ProviderError,
  splitName,
  type CorrectionRequest,
  type CredentialsOf,
  type DocumentBuyer,
  type IssueRequest,
  type ProviderClient,
  type ProviderResult,
} from './provider';
import { EXEMPT_RATE, type DocumentKind } from './rules';

/**
 * inFakt API v3 (its Postman collection, read 2026-12-07; ADR 0033), with the `X-inFakt-ApiKey` header. Documents are
 * created asynchronously: the answer is a task reference, polled until the document exists. inFakt has no external
 * id, so the task reference is stored before polling and a retry polls instead of creating again. inFakt issues no
 * bills (rachunki) and its corrections take net amounts only. `send_to_ksef` is never sent: KSeF follows the account's
 * own settings.
 *
 * Not verified against a live account (test cases 3 invoicing): `status: "paid"` with `paid_date` on a correction, the
 * sole trader as `other_business`, a person's correction named only by `client_company_name`, the exemption id 1
 * (art. 113, from the documentation's example list), and an invoice's `services[].net_price` in grosze, in the order
 * they were sent.
 */
type InfaktCredentials = CredentialsOf<'infakt'>;

export const INFAKT_API_URL = 'https://api.infakt.pl/api/v3';
export const INFAKT_SANDBOX_API_URL = 'https://api.sandbox-infakt.pl/api/v3';

/** inFakt's "Podstawy zwolnień z VAT": id 1 is art. 113 ust. 1 i 9. art. 43 has one id per point: the account's default. */
const ART_113_EXEMPTION_ID = 1;

const TASK = z.object({ invoice_task_reference_number: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) });
const STATUS = z.object({
  processing_code: z.number().int(),
  invoice_uuid: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,64}$/)
    .nullish(),
});
const DOCUMENT = z.object({
  number: z.string().min(1).max(64),
  invoice_date: z.string().nullish(),
});
/** An invoice with its lines' net amounts in grosze, as inFakt worked them out from the gross ones it was sent. */
const INVOICE_LINES = DOCUMENT.extend({
  services: z.array(z.object({ net_price: z.number().int() })),
});

/** Processing codes of a task: accepted, waiting, processing; then 201 created or 422 failed. */
const PROCESSING = new Set([100, 120, 140]);

const resource = (kind: DocumentKind) =>
  kind === 'correction' ? 'corrective_invoices' : 'invoices';

function clientFields(buyer: DocumentBuyer, { names }: { names: boolean }) {
  const address = {
    client_street: buyer.street,
    client_post_code: buyer.postalCode,
    client_city: buyer.city,
    client_country: buyer.country,
  };
  if (buyer.kind === 'company') {
    return {
      ...(names ? { client_business_activity_kind: 'other_business' } : {}),
      client_company_name: buyer.name,
      client_tax_code: buyer.taxId ?? '',
      ...address,
    };
  }
  if (!names) return { client_company_name: buyer.name, ...address };
  const { first, last } = splitName(buyer.name);
  return {
    client_business_activity_kind: 'private_person',
    client_first_name: first,
    client_last_name: last,
    ...address,
  };
}

export function createInfaktClient({
  fetch = globalThis.fetch,
  baseUrl = null,
}: {
  fetch?: Fetch;
  /** A local e2e stub (`INFAKT_API_URL`), for production and sandbox connections alike. */
  baseUrl?: string | null;
} = {}): ProviderClient<InfaktCredentials> {
  const base = ({ sandbox }: InfaktCredentials) =>
    baseUrl ? `${baseUrl}/api/v3` : sandbox ? INFAKT_SANDBOX_API_URL : INFAKT_API_URL;

  async function call(
    credentials: InfaktCredentials,
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<unknown> {
    const response = await send(fetch, `${base(credentials)}${path}`, {
      ...init,
      headers: { 'x-infakt-apikey': credentials.apiKey },
    });
    if (response.status < 200 || response.status >= 300) {
      throw statusError(response.status, init.method);
    }
    return bodyOf(response);
  }

  async function accept(
    credentials: InfaktCredentials,
    path: string,
    body: unknown,
  ): Promise<ProviderResult> {
    const task = parsed(TASK, await call(credentials, path, { method: 'POST', body }), 'a task');
    return { status: 'processing', task: task.invoice_task_reference_number };
  }

  const document = async <T extends z.ZodType>(
    credentials: InfaktCredentials,
    kind: DocumentKind,
    uuid: string,
    schema: T,
  ): Promise<z.output<T>> =>
    parsed(
      schema,
      await call(credentials, `/${resource(kind)}/${encodeURIComponent(uuid)}.json`),
      'a document',
    );

  return {
    async verify(credentials) {
      try {
        await call(credentials, '/account/details.json');
        return 'ok';
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return error.code === 'unreachable' ? 'unreachable' : 'invalid-credentials';
      }
    },

    issue(credentials, request: IssueRequest) {
      if (request.kind === 'bill') {
        return Promise.reject(new ProviderError('not-supported', 'inFakt issues no bills'));
      }
      const exempt = request.vat.code === EXEMPT_RATE;
      return accept(credentials, '/async/invoices.json', {
        invoice: {
          kind: 'vat',
          currency: request.currency,
          sale_date: request.sellDate,
          paid_date: request.sellDate,
          status: 'paid',
          payment_method: 'card',
          ...clientFields(request.buyer, { names: true }),
          ...(exempt && request.vat.exemption === 'art113'
            ? { vat_exemption_reason: ART_113_EXEMPTION_ID }
            : {}),
          // Free items never get here (the queue leaves them out): inFakt is not known to take a line at 0.
          services: request.lines.map((line) => ({
            name: line.title,
            quantity: 1,
            gross_price: line.gross,
            tax_symbol: request.vat.code,
          })),
        },
      });
    },

    async correct(credentials, request: CorrectionRequest) {
      const invoice = await document(credentials, 'invoice', request.invoice.id, INVOICE_LINES);
      const net = (gross: number) => netFromGross(gross, request.vat.percentBasisPoints);
      // What each line states before: the first correction starts from the invoice's own net amounts (inFakt worked
      // them out from gross with its rounding); a later one from the previous correction's after, which was worked
      // out from gross here the same way. The after amounts are worked out from gross, rounded half up: inFakt then
      // derives gross from that net, which may differ from the refunded gross by 1 grosz per line (accepted).
      const first = request.previous.id === request.invoice.id;
      if (first && invoice.services.length !== request.lines.length) {
        throw new ProviderError('rejected', 'the corrected lines do not match');
      }
      const before = (index: number, gross: number) =>
        first ? (invoice.services[index]?.net_price ?? net(gross)) : net(gross);
      return accept(credentials, '/async/corrective_invoices.json', {
        corrective_invoice: {
          corrected_invoice_number: invoice.number,
          corrected_invoice_date: invoice.invoice_date ?? request.date,
          correction_reason: 'other',
          currency: request.currency,
          invoice_date: request.date,
          payment_method: 'card',
          ...clientFields(request.buyer, { names: false }),
          // Net only: each line before (correction: false) and after (correction: true), grouped.
          services: request.lines.flatMap((line, index) =>
            [false, true].map((correction) => ({
              group: String(index + 1),
              name: line.title,
              quantity: 1,
              unit_net_price: correction ? net(line.after) : before(index, line.before),
              tax_symbol: request.vat.code,
              correction,
            })),
          ),
        },
      });
    },

    async poll(credentials, task, kind) {
      const status = parsed(
        STATUS,
        await call(credentials, `/async/${resource(kind)}/status/${encodeURIComponent(task)}.json`),
        'a task status',
      );
      if (PROCESSING.has(status.processing_code)) return { status: 'processing', task };
      if (status.processing_code !== 201 || !status.invoice_uuid) {
        // The task failed (422): its errors can quote the buyer, so only the code is kept.
        throw new ProviderError('rejected', `task ${status.processing_code}`);
      }
      const created = await document(credentials, kind, status.invoice_uuid, DOCUMENT);
      return { status: 'issued', id: status.invoice_uuid, number: created.number, link: null };
    },

    async email(credentials, { id, kind }, to) {
      await call(
        credentials,
        `/${resource(kind)}/${encodeURIComponent(id)}/deliver_via_email.json`,
        {
          method: 'POST',
          body: { print_type: 'original', recipient: to, locale: 'pl', send_copy: false },
        },
      );
    },
  };
}

import { z } from 'zod';
import { formatAmount } from './amounts';
import { bodyOf, parsed, send, statusError, type Fetch } from './http';
import pl from './messages/pl.json' with { type: 'json' };
import {
  ProviderError,
  splitName,
  type CorrectionRequest,
  type CredentialsOf,
  type DocumentBuyer,
  type DocumentVat,
  type IssueRequest,
  type ProviderClient,
  type ProviderResult,
} from './provider';
import { EXEMPT_RATE, type ExemptionBasis } from './rules';

/**
 * Fakturownia (github.com/fakturownia/API, read 2026-12-07; ADR 0033). Each account has its own subdomain and a Bearer
 * token. Documents are created at once; `oid` with `oid_unique` keeps one document per key. Fakturownia sends to KSeF
 * from its own account settings: no KSeF flag is ever sent from here.
 *
 * Not verified against a live account (test cases 3 invoicing): searching invoices by `oid` (`GET /invoices.json?oid=`),
 * the shape of a value correction (quantity 1, the gross difference) and leaving `tax` out of a bill's positions.
 */
type FakturowniaCredentials = CredentialsOf<'fakturownia'>;

/** Fakturownia's texts of the exemption bases (its KSeF.md, `exempt_tax_kind`). */
const EXEMPTION_TEXT: Readonly<Record<ExemptionBasis, string>> = {
  art113:
    'Zwolnienie ze względu na nieprzekroczenie limitu obrotu (art. 113 ust 1 i 9 ustawy o VAT)',
  art43: 'Zwolnienie ze względu na rodzaj prowadzonej działalności (art. 43 ust 1 ustawy o VAT)',
};

const INVOICE = z.object({
  id: z.number().int().positive(),
  number: z.string().min(1).max(64),
  oid: z.string().nullish(),
  token: z.string().nullish(),
});
/** An error in a successful answer: `{"code":"error"}` or `{"status":"error"}` (e.g. send_by_email before KSeF). */
const ERROR_BODY = z.union([
  z.object({ code: z.literal('error'), message: z.unknown().optional() }),
  z.object({ status: z.literal('error'), message: z.unknown().optional() }),
]);
const TOKEN = /^[A-Za-z0-9_-]{1,100}$/;

/** Gross amounts are kept as given: Fakturownia works out net and VAT from them. */
const GROSS_STRATEGY = {
  position: 'keep_gross',
  sum: 'keep_gross',
  invoice_form_price_kind: 'gross',
};

function buyerFields(buyer: DocumentBuyer) {
  const address = {
    buyer_street: buyer.street,
    buyer_post_code: buyer.postalCode,
    buyer_city: buyer.city,
    buyer_country: buyer.country,
    buyer_email: buyer.email,
  };
  if (buyer.kind === 'company') {
    return {
      buyer_company: true,
      buyer_name: buyer.name,
      buyer_tax_no: buyer.taxId ?? '',
      ...address,
    };
  }
  const { first, last } = splitName(buyer.name);
  return {
    buyer_company: false,
    buyer_name: buyer.name,
    buyer_first_name: first,
    buyer_last_name: last,
    ...address,
  };
}

/** `tax` and, for `zw`, the exemption basis; a bill has no VAT at all. */
function vatFields(
  vat: DocumentVat,
  bill: boolean,
): { line: Record<string, string>; invoice: Record<string, string> } {
  if (bill) return { line: {}, invoice: {} };
  const exemption =
    vat.code === EXEMPT_RATE && vat.exemption ? EXEMPTION_TEXT[vat.exemption] : null;
  return { line: { tax: vat.code }, invoice: exemption ? { exempt_tax_kind: exemption } : {} };
}

/** A correction's line: the gross difference, with the line before and after (Fakturownia's README, "Faktura korekta"). */
function correctionPosition(line: CorrectionRequest['lines'][number], tax: Record<string, string>) {
  const side = (gross: number, kind: string) => ({
    name: line.title,
    quantity: 1,
    total_price_gross: formatAmount(gross),
    ...tax,
    kind,
  });
  return {
    name: line.title,
    quantity: 1,
    total_price_gross: formatAmount(line.after - line.before),
    ...tax,
    kind: 'correction',
    correction_before_attributes: side(line.before, 'correction_before'),
    correction_after_attributes: side(line.after, 'correction_after'),
  };
}

export function createFakturowniaClient({
  fetch = globalThis.fetch,
  baseUrl = null,
}: {
  fetch?: Fetch;
  /** A local e2e stub instead of `https://<prefix>.fakturownia.pl` (`FAKTUROWNIA_API_URL`). */
  baseUrl?: string | null;
} = {}): ProviderClient<FakturowniaCredentials> {
  // The prefix was checked to be one DNS label (FAKTUROWNIA_PREFIX): the host stays Fakturownia's.
  const base = ({ prefix }: FakturowniaCredentials) =>
    baseUrl ?? `https://${prefix}.fakturownia.pl`;

  async function call(
    credentials: FakturowniaCredentials,
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: unknown }> {
    const response = await send(fetch, `${base(credentials)}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${credentials.apiToken}` },
    });
    return { status: response.status, body: await bodyOf(response) };
  }

  const issued = (credentials: FakturowniaCredentials, body: unknown): ProviderResult => {
    const invoice = parsed(INVOICE, body, 'an invoice');
    const token = invoice.token && TOKEN.test(invoice.token) ? invoice.token : null;
    return {
      status: 'issued',
      id: String(invoice.id),
      number: invoice.number,
      // Built here from the checked token, never taken as a link from the answer.
      link: token ? `${base(credentials)}/invoice/${token}` : null,
    };
  };

  /** The document already created with this `oid` (a retry after an answer that was lost). */
  async function byKey(credentials: FakturowniaCredentials, key: string): Promise<ProviderResult> {
    const { status, body } = await call(
      credentials,
      `/invoices.json?oid=${encodeURIComponent(key)}&period=all`,
    );
    if (status !== 200) throw statusError(status);
    const found = parsed(z.array(z.unknown()), body, 'a search').find(
      (item) => INVOICE.safeParse(item).data?.oid === key,
    );
    // The key is taken, yet no document has it (yet): tried again later, never created anew.
    if (!found) throw new ProviderError('unreachable', 'the key is taken by no document found yet');
    return issued(credentials, found);
  }

  async function create(
    credentials: FakturowniaCredentials,
    key: string,
    invoice: Record<string, unknown>,
  ): Promise<ProviderResult> {
    const { status, body } = await call(credentials, '/invoices.json', {
      method: 'POST',
      body: { invoice: { ...invoice, oid: key, oid_unique: 'yes' } },
    });
    const error = ERROR_BODY.safeParse(body);
    if (status === 422 && error.success) {
      const message = error.data.message;
      // `oid_unique` refused our key: the document exists from an earlier try.
      if (typeof message === 'object' && message !== null && 'oid' in message) {
        return byKey(credentials, key);
      }
    }
    if (status < 200 || status >= 300) throw statusError(status, 'POST');
    if (error.success) throw new ProviderError('rejected', 'error in a successful answer');
    return issued(credentials, body);
  }

  return {
    async verify(credentials) {
      try {
        const { status, body } = await call(credentials, '/departments.json');
        if (status === 200 && Array.isArray(body)) return 'ok';
        return statusError(status).code === 'unreachable' ? 'unreachable' : 'invalid-credentials';
      } catch (error) {
        if (error instanceof ProviderError && error.code === 'unreachable') return 'unreachable';
        throw error;
      }
    },

    issue(credentials, request: IssueRequest) {
      const bill = request.kind === 'bill';
      const vat = vatFields(request.vat, bill);
      return create(credentials, request.key, {
        kind: bill ? 'bill' : 'vat',
        sell_date: request.sellDate,
        paid_date: request.sellDate,
        payment_to: request.sellDate,
        status: 'paid',
        payment_type: 'card',
        currency: request.currency,
        ...buyerFields(request.buyer),
        ...vat.invoice,
        calculating_strategy: GROSS_STRATEGY,
        positions: request.lines.map((line) => ({
          name: line.title,
          quantity: 1,
          total_price_gross: formatAmount(line.gross),
          ...vat.line,
        })),
      });
    },

    correct(credentials, request: CorrectionRequest) {
      const vat = vatFields(request.vat, false);
      return create(credentials, request.key, {
        kind: 'correction',
        from_invoice_id: request.invoice.id,
        invoice_id: request.invoice.id,
        correction_reason: pl.documents.correctionReason,
        paid_date: request.date,
        status: 'paid',
        payment_type: 'card',
        currency: request.currency,
        ...buyerFields(request.buyer),
        ...vat.invoice,
        calculating_strategy: GROSS_STRATEGY,
        positions: request.lines.map((line) => correctionPosition(line, vat.line)),
      });
    },

    // Fakturownia creates documents at once: there is never a task to poll.
    poll() {
      return Promise.reject(new ProviderError('rejected', 'no tasks at Fakturownia'));
    },

    async email(credentials, document) {
      // To the invoice's buyer_email: the address stays out of the URL.
      const { status, body } = await call(
        credentials,
        `/invoices/${encodeURIComponent(document.id)}/send_by_email.json`,
        {
          method: 'POST',
        },
      );
      if (status < 200 || status >= 300) throw statusError(status, 'POST');
      // HTTP 200 with "status":"error": e.g. a company's invoice before KSeF numbered it (KSeF.md).
      if (ERROR_BODY.safeParse(body).success) throw new ProviderError('not-ready', 'e-mail');
    },
  };
}

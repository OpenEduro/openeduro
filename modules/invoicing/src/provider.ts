import type { DocumentKind, ExemptionBasis, InvoicingProvider } from './rules';

/** A connection's credentials, opened from their seal (ADR 0033). Never logged, never shown. */
export type Credentials =
  | { provider: 'fakturownia'; prefix: string; apiToken: string }
  | { provider: 'infakt'; apiKey: string; sandbox: boolean }
  | {
      provider: 'wfirma';
      companyId: string;
      accessKey: string;
      secretKey: string;
      appKey: string;
    };
export type CredentialsOf<P extends InvoicingProvider> = Extract<Credentials, { provider: P }>;

/**
 * The service account the credentials reach, as each document keeps it (ADR 0033): Fakturownia's prefix, wFirma's
 * company id, inFakt's production or sandbox (its key names no account the module could tell apart).
 */
export function accountOf(credentials: Credentials): string {
  switch (credentials.provider) {
    case 'fakturownia':
      return `fakturownia:${credentials.prefix}`;
    case 'infakt':
      return `infakt:${credentials.sandbox ? 'sandbox' : 'production'}`;
    case 'wfirma':
      return `wfirma:${credentials.companyId}`;
  }
}

export type ConnectionCheck = 'ok' | 'invalid-credentials' | 'unreachable';

/** The buyer as the document names them: from the checkout's billing data and the order's e-mail. */
export interface DocumentBuyer {
  kind: 'company' | 'person';
  name: string;
  /** The company's NIP (10 digits); null for a person. */
  taxId: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: 'PL';
  email: string;
}

/** The VAT of a document's lines: the rate's code (`23`, `zw`…), its percent in basis points, the exemption basis. */
export interface DocumentVat {
  code: string;
  percentBasisPoints: number | null;
  exemption: ExemptionBasis | null;
}

/** An invoice or a bill for an order: one line per paid item (free ones are left out), gross amounts in minor units, paid at once. */
export interface IssueRequest {
  /** Our idempotency key (the document's id): the service never creates the same document twice. */
  key: string;
  kind: 'invoice' | 'bill';
  currency: string;
  /** The sell and payment date in the platform's time zone, `YYYY-MM-DD`. */
  sellDate: string;
  buyer: DocumentBuyer;
  lines: { title: string; gross: number }[];
  vat: DocumentVat;
}

/** A correction of an issued invoice by what was refunded, line by line (gross before and after). */
export interface CorrectionRequest {
  key: string;
  currency: string;
  /** The day of the refund's correction in the platform's time zone, `YYYY-MM-DD`. */
  date: string;
  buyer: DocumentBuyer;
  vat: DocumentVat;
  /** The corrected invoice at the service. */
  invoice: { id: string; number: string | null };
  /** The latest document of the invoice's chain (the invoice, or its last correction): wFirma corrects its lines. */
  previous: { id: string };
  lines: { title: string; before: number; after: number }[];
}

/** What the service answered: the document is issued, or (inFakt) it accepted a task to poll. */
export type ProviderResult =
  | { status: 'issued'; id: string; number: string; link: string | null }
  | { status: 'processing'; task: string };

/**
 * A refusal or a silence of the service:
 * - `invalid-credentials`: it refused the keys (not retried);
 * - `rejected`: it refused the request or answered something unexpected (not retried);
 * - `unreachable`: no answer, a timeout or its own failure (retried);
 * - `not-supported`: the service has no such document (inFakt's bill; not retried);
 * - `not-ready`: it cannot e-mail the document yet, e.g. before KSeF numbered it (retried).
 * `ambiguous` says that a request which creates something may have been handled all the same: it reached the service
 * and no answer came back (a timeout, a reset connection, an error after it was handled). A request that never left
 * (a refused connection, an unknown host) or that the service turned away (busy, too many requests) is not.
 * Its message never quotes the service's answer, which can hold personal data.
 */
export type ProviderErrorCode =
  'invalid-credentials' | 'rejected' | 'unreachable' | 'not-supported' | 'not-ready';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly ambiguous: boolean;

  constructor(code: ProviderErrorCode, detail = '', { ambiguous = false } = {}) {
    super(`Invoicing service: ${code}${detail ? ` (${detail})` : ''}`);
    this.name = 'ProviderError';
    this.code = code;
    this.ambiguous = ambiguous;
  }

  get retryable(): boolean {
    return this.code === 'unreachable' || this.code === 'not-ready';
  }
}

/** One invoicing service behind one interface (ADR 0033): plain `fetch`, responses checked with zod, timeouts. */
export interface ProviderClient<C extends Credentials = Credentials> {
  /** Whether the service accepts the keys (on save). */
  verify(credentials: C): Promise<ConnectionCheck>;
  issue(credentials: C, request: IssueRequest): Promise<ProviderResult>;
  correct(credentials: C, request: CorrectionRequest): Promise<ProviderResult>;
  /** The state of a task the service accepted (inFakt's asynchronous documents). */
  poll(credentials: C, task: string, kind: DocumentKind): Promise<ProviderResult>;
  /** Asks the service to e-mail an issued document to the buyer. */
  email(credentials: C, document: { id: string; kind: DocumentKind }, to: string): Promise<void>;
}

export type ProviderClients = { [P in InvoicingProvider]: ProviderClient<CredentialsOf<P>> };

/** A client bound to one connection's credentials. */
export interface BoundClient {
  provider: InvoicingProvider;
  verify(): Promise<ConnectionCheck>;
  issue(request: IssueRequest): Promise<ProviderResult>;
  correct(request: CorrectionRequest): Promise<ProviderResult>;
  poll(task: string, kind: DocumentKind): Promise<ProviderResult>;
  email(document: { id: string; kind: DocumentKind }, to: string): Promise<void>;
}

function bindTo<C extends Credentials>(client: ProviderClient<C>, credentials: C): BoundClient {
  return {
    provider: credentials.provider,
    verify: () => client.verify(credentials),
    issue: (request) => client.issue(credentials, request),
    correct: (request) => client.correct(credentials, request),
    poll: (task, kind) => client.poll(credentials, task, kind),
    email: (document, to) => client.email(credentials, document, to),
  };
}

export function bindClient(clients: ProviderClients, credentials: Credentials): BoundClient {
  switch (credentials.provider) {
    case 'fakturownia':
      return bindTo(clients.fakturownia, credentials);
    case 'infakt':
      return bindTo(clients.infakt, credentials);
    case 'wfirma':
      return bindTo(clients.wfirma, credentials);
  }
}

/** Splits a person's name for services that want first and last names: the last word is the last name. */
export function splitName(name: string): { first: string; last: string } {
  const words = name.trim().split(/\s+/);
  const last = words.pop() ?? '';
  return { first: words.join(' ') || last, last };
}

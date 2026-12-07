import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { CORRECTION_CONTENT, INVOICE_CONTENT, VAT } from './content';
import { InvoicingDocument } from './entity';
import { InvoicingError } from './errors';
import { documentQueued } from './events';
import {
  ProviderError,
  bindClient,
  type BoundClient,
  type DocumentVat,
  type ProviderResult,
} from './provider';
import {
  DOCUMENT_KINDS,
  EXEMPT_RATE,
  VAT_PERCENT_SCALE,
  type DocumentError,
  type DocumentKind,
} from './rules';
import { openConnection, vatRate, vatSettings, type InvoicingDeps } from './settings';
import { oneOf } from './values';

type DocumentRow = InferEntity<typeof InvoicingDocument>;

/** Tries to create a document (or to wait for the invoice a correction corrects), then it fails. */
export const ISSUE_ATTEMPTS_MAX = 5;
/** Polls of an accepted task (inFakt), about an hour in all, then it fails with `timeout`. */
export const POLLS_MAX = 20;
/** Tries to have the document e-mailed (e.g. while KSeF has not numbered it yet). */
export const EMAIL_ATTEMPTS_MAX = 6;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** 30 s, 2 min, 8 min, 32 min. */
const issueDelay = (attempt: number) => 30 * SECOND * 4 ** (attempt - 1);
/** 5 s, 10 s, 20 s… up to 5 min. */
const pollDelay = (poll: number) => Math.min(5 * SECOND * 2 ** (poll - 1), 5 * MINUTE);
/** 1 min, 3 min, 9 min, 27 min, 81 min. */
const emailDelay = (attempt: number) => MINUTE * 3 ** (attempt - 1);

const UUID = z.uuid();

/** Queues the document's next step, after `delayMs` (in the same transaction: it exists only if this step commits). */
async function next(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  delayMs = 0,
): Promise<void> {
  await events.emit(
    context,
    documentQueued,
    { documentId: document.id },
    delayMs > 0 ? { startAfter: new Date(Date.now() + delayMs) } : {},
  );
}

/** The document's kind; a row of any other kind is broken data, never sent anywhere. */
function kindOf(document: DocumentRow): DocumentKind {
  const kind = oneOf(DOCUMENT_KINDS, document.kind);
  if (!kind) throw new Error('A document of an unknown kind');
  return kind;
}

function fail(document: DocumentRow, code: DocumentError): void {
  document.status = 'failed';
  document.errorCode = code;
}

const ERROR_OF: Readonly<Record<ProviderError['code'], DocumentError>> = {
  'invalid-credentials': 'invalid-credentials',
  rejected: 'rejected',
  unreachable: 'unreachable',
  'not-supported': 'bill-not-supported',
  'not-ready': 'unreachable',
};

/**
 * The VAT of an invoice when it is sent: the platform's default rate, or `zw` with its basis for an exempt seller. A
 * default rate that no longer exists, or `zw` without its basis, fails the document: it is never issued as `zw` instead.
 */
async function invoiceVat(
  context: TenantContext,
  exempt: boolean,
): Promise<DocumentVat | { error: DocumentError }> {
  const { defaultRate, exemptionBasis } = await vatSettings(context);
  const rate = exempt ? null : await vatRate(context, defaultRate);
  if (!exempt && !rate) return { error: 'rate-missing' };
  const code = rate?.code ?? EXEMPT_RATE;
  if (code === EXEMPT_RATE && !exemptionBasis) return { error: 'exemption-basis-missing' };
  const percent = rate?.percent ?? null;
  return {
    code,
    percentBasisPoints: percent === null ? null : Math.round(percent * VAT_PERCENT_SCALE),
    exemption: code === EXEMPT_RATE ? exemptionBasis : null,
  };
}

/** A bill has no VAT; the adapters leave it out. */
const BILL_VAT: DocumentVat = { code: EXEMPT_RATE, percentBasisPoints: null, exemption: null };

/** The documents a correction follows: its invoice and earlier corrections, all of which must be issued first. */
async function predecessors({ em }: TenantContext, document: DocumentRow): Promise<DocumentRow[]> {
  return em.find(
    InvoicingDocument,
    { orderId: document.orderId, sequence: { $lt: document.sequence } },
    { orderBy: { sequence: 'asc' } },
  );
}

/** A correction's invoice (or an earlier correction) is still being issued; or why the document cannot be sent. */
type Created = ProviderResult | 'waiting' | { error: DocumentError };

/** Creates the document at the service, or says why a correction cannot be created yet. */
async function create(
  context: TenantContext,
  client: BoundClient,
  document: DocumentRow,
): Promise<Created> {
  if (document.kind !== 'correction') {
    const content = INVOICE_CONTENT.parse(document.content);
    const bill = document.kind === 'bill';
    const vat = bill ? BILL_VAT : await invoiceVat(context, content.vatExempt);
    if ('error' in vat) return vat;
    document.content = { ...content, vat: bill ? null : vat };
    document.vatRate = bill ? null : vat.code;
    document.vatPercentBasisPoints = bill ? null : vat.percentBasisPoints;
    return client.issue({
      key: document.id,
      kind: bill ? 'bill' : 'invoice',
      currency: document.currency,
      sellDate: content.sellDate,
      buyer: content.buyer,
      lines: content.lines,
      vat,
    });
  }
  const earlier = await predecessors(context, document);
  const [invoice] = earlier;
  const last = earlier.at(-1);
  if (earlier.some((each) => each.status === 'failed')) return { error: 'previous-not-issued' };
  if (
    !invoice?.providerDocumentId ||
    !last?.providerDocumentId ||
    earlier.some((each) => each.status !== 'issued')
  ) {
    return 'waiting';
  }
  const content = CORRECTION_CONTENT.parse(document.content);
  const vat = VAT.parse(INVOICE_CONTENT.parse(invoice.content).vat);
  document.vatRate = vat.code;
  document.vatPercentBasisPoints = vat.percentBasisPoints;
  return client.correct({
    key: document.id,
    currency: document.currency,
    date: content.date,
    buyer: content.buyer,
    vat,
    invoice: { id: invoice.providerDocumentId, number: invoice.number ?? null },
    previous: { id: last.providerDocumentId },
    lines: content.lines,
  });
}

/** The client of the platform's service for this document, or null when it cannot be reached any more. */
async function clientFor(
  context: TenantContext,
  deps: InvoicingDeps,
  document: DocumentRow,
): Promise<BoundClient | null> {
  const credentials = await openConnection(context, deps);
  if (!credentials) return null;
  if (credentials.provider !== document.provider) {
    // A document never tried goes to the service connected now. One tried already may exist at its service (an
    // answer can be lost), and a correction belongs where its invoice is: they stay.
    const sent =
      document.attempts > 0 || Boolean(document.providerTask) || document.kind === 'correction';
    if (sent) return null;
    document.provider = credentials.provider;
  }
  return bindClient(deps.clients, credentials);
}

async function applyResult(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  result: ProviderResult,
): Promise<void> {
  if (result.status === 'processing') {
    document.providerTask = result.task;
    if (document.polls >= POLLS_MAX) {
      fail(document, 'timeout');
      return;
    }
    await next(context, events, document, pollDelay(document.polls + 1));
    return;
  }
  document.status = 'issued';
  document.providerDocumentId = result.id;
  document.number = result.number;
  document.link = result.link;
  document.errorCode = null;
  document.issuedAt = new Date();
  document.emailStatus = 'pending';
  await next(context, events, document);
}

/** Creates the document at the service, or polls its task, counting the tries. */
async function issueStep(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  document: DocumentRow,
): Promise<void> {
  const client = await clientFor(context, deps, document);
  if (!client) {
    fail(document, 'no-connection');
    return;
  }
  const polling = Boolean(document.providerTask);
  if (polling) document.polls += 1;
  else document.attempts += 1;
  try {
    const result = polling
      ? await client.poll(document.providerTask ?? '', kindOf(document))
      : await create(context, client, document);
    if (typeof result === 'object' && 'error' in result) {
      fail(document, result.error);
      return;
    }
    if (result === 'waiting') {
      if (document.attempts >= ISSUE_ATTEMPTS_MAX) fail(document, 'previous-not-issued');
      else await next(context, events, document, issueDelay(document.attempts));
      return;
    }
    await applyResult(context, events, document, result);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    // A task the service could not process created nothing: a retry creates the document anew.
    if (polling && error.code === 'rejected') document.providerTask = null;
    const exhausted = polling
      ? document.polls >= POLLS_MAX
      : document.attempts >= ISSUE_ATTEMPTS_MAX;
    if (!error.retryable || exhausted) {
      fail(document, ERROR_OF[error.code]);
      return;
    }
    await next(
      context,
      events,
      document,
      polling ? pollDelay(document.polls) : issueDelay(document.attempts),
    );
  }
}

/** Has the service e-mail an issued document to the buyer, trying again while it cannot yet. */
async function emailStep(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  document: DocumentRow,
): Promise<void> {
  const credentials = await openConnection(context, deps);
  if (!credentials || credentials.provider !== document.provider || !document.providerDocumentId) {
    document.emailStatus = 'failed';
    return;
  }
  const { buyer } =
    document.kind === 'correction'
      ? CORRECTION_CONTENT.parse(document.content)
      : INVOICE_CONTENT.parse(document.content);
  document.emailAttempts += 1;
  try {
    await bindClient(deps.clients, credentials).email(
      { id: document.providerDocumentId, kind: kindOf(document) },
      buyer.email,
    );
    document.emailStatus = 'sent';
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (!error.retryable || document.emailAttempts >= EMAIL_ATTEMPTS_MAX) {
      document.emailStatus = 'failed';
      return;
    }
    await next(context, events, document, emailDelay(document.emailAttempts));
  }
}

/**
 * The job of `invoicing.document-queued`: the document's next step at its service (ADR 0033). It creates the
 * document (or polls inFakt's task), then has it e-mailed. A refusal fails it at once with its code; a silence is
 * tried again later (`startAfter`) up to a bounded number of tries, each counted in this transaction. Nothing of the
 * service's answers is logged or kept beyond the document's number, id and link.
 */
export async function processDocument(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  documentId: string,
): Promise<void> {
  // Locked: a job delivered twice (pg-boss delivers at least once) waits, then finds the step done.
  const document = await context.em.findOne(
    InvoicingDocument,
    { id: documentId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (!document || document.status === 'failed') return;
  if (document.status === 'issued') {
    if (document.emailStatus === 'pending') await emailStep(context, deps, events, document);
  } else {
    await issueStep(context, deps, events, document);
  }
  await context.em.flush();
}

/**
 * Tries a failed document again (the documents list's "Ponów"): it goes back to pending and its job runs again; an
 * inFakt task it had is polled, never created again. An issued document that could not be e-mailed is e-mailed again.
 */
export async function retryDocument(
  context: TenantContext,
  events: EventBus,
  documentId: string,
): Promise<void> {
  if (!UUID.safeParse(documentId).success) throw new InvoicingError('not-found');
  const document = await context.em.findOne(InvoicingDocument, { id: documentId });
  if (!document) throw new InvoicingError('not-found');
  if (document.status === 'failed') {
    document.status = 'pending';
    document.errorCode = null;
    document.attempts = 0;
    document.polls = 0;
  } else if (document.status === 'issued' && document.emailStatus === 'failed') {
    document.emailStatus = 'pending';
    document.emailAttempts = 0;
  } else {
    throw new InvoicingError('not-retryable');
  }
  await context.em.flush();
  await next(context, events, document);
}

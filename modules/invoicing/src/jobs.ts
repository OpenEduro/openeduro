import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { CORRECTION_CONTENT, INVOICE_CONTENT, VAT } from './content';
import { InvoicingDocument } from './entity';
import { InvoicingError } from './errors';
import { documentQueued } from './events';
import { lockOrder } from './locks';
import {
  ProviderError,
  accountOf,
  bindClient,
  type BoundClient,
  type CorrectionRequest,
  type Credentials,
  type DocumentVat,
  type IssueRequest,
  type ProviderResult,
} from './provider';
import {
  DOCUMENT_KINDS,
  EXEMPT_RATE,
  INVOICING_PROVIDERS,
  VAT_PERCENT_SCALE,
  providerFindsByKey,
  type DocumentError,
  type DocumentKind,
} from './rules';
import { openConnection, vatRate, vatSettings, type InvoicingDeps } from './settings';
import { ownTransactions } from './transactions';
import { oneOf } from './values';

type DocumentRow = InferEntity<typeof InvoicingDocument>;

/** Tries to create a document, then it fails. A correction waiting for its invoice uses none. */
export const ISSUE_ATTEMPTS_MAX = 5;
/** Polls of an accepted task (inFakt), about an hour in all, then it fails with `timeout`. */
export const POLLS_MAX = 20;
/** Tries to have the document e-mailed (e.g. while KSeF has not numbered it yet). */
export const EMAIL_ATTEMPTS_MAX = 6;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/**
 * The longest a step at the service takes: its requests (at most three, each within HTTP's timeout) and the recording
 * of the answer. A step claimed longer ago whose answer was never recorded was cut off (e.g. the worker stopped).
 */
export const IN_FLIGHT_STALE_MS = 2 * MINUTE;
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

/** What a step asks of the service: decided, and claimed, in a short transaction before it is asked. */
type ServiceCall =
  | { step: 'issue'; request: IssueRequest }
  | { step: 'correct'; request: CorrectionRequest }
  | { step: 'poll'; task: string; kind: DocumentKind }
  | { step: 'email'; document: { id: string; kind: DocumentKind }; to: string };

/** A claimed step: when it was claimed (the document's `inFlightAt`), the client and the call. */
interface Claim {
  at: Date;
  client: BoundClient;
  call: ServiceCall;
}

/** The service's answer to a step (null for an e-mail), or its refusal. */
type Outcome = { ok: true; result: ProviderResult | null } | { ok: false; error: ProviderError };

/** A correction's invoice (or an earlier correction) is still being issued; or why the document cannot be sent. */
type Creation = ServiceCall | 'waiting' | { error: DocumentError };

/** The request that creates the document at the service, or why it cannot be made yet. */
async function creation(context: TenantContext, document: DocumentRow): Promise<Creation> {
  if (document.kind !== 'correction') {
    const content = INVOICE_CONTENT.parse(document.content);
    const bill = document.kind === 'bill';
    const vat = bill ? BILL_VAT : await invoiceVat(context, content.vatExempt);
    if ('error' in vat) return vat;
    document.content = { ...content, vat: bill ? null : vat };
    document.vatRate = bill ? null : vat.code;
    document.vatPercentBasisPoints = bill ? null : vat.percentBasisPoints;
    return {
      step: 'issue',
      request: {
        key: document.id,
        kind: bill ? 'bill' : 'invoice',
        currency: document.currency,
        sellDate: content.sellDate,
        buyer: content.buyer,
        lines: content.lines,
        vat,
      },
    };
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
  // A correction goes where its invoice was issued.
  document.provider = invoice.provider;
  document.providerAccount = invoice.providerAccount ?? null;
  document.vatRate = vat.code;
  document.vatPercentBasisPoints = vat.percentBasisPoints;
  return {
    step: 'correct',
    request: {
      key: document.id,
      currency: document.currency,
      date: content.date,
      buyer: content.buyer,
      vat,
      invoice: { id: invoice.providerDocumentId, number: invoice.number ?? null },
      previous: { id: last.providerDocumentId },
      lines: content.lines,
    },
  };
}

/** Whether the connection reaches the account the document was sent to (or, for a row from before, its service). */
function connectedTo(document: DocumentRow, credentials: Credentials): boolean {
  return document.providerAccount
    ? document.providerAccount === accountOf(credentials)
    : document.provider === credentials.provider;
}

/**
 * The client of the account a document's step goes to, or why there is none. A document never tried goes to the
 * account connected now and keeps it from then on; one tried already may exist at its account (an answer can be
 * lost), and a correction belongs where its invoice is: another account connected since is refused (ADR 0033).
 */
function clientFor(
  deps: InvoicingDeps,
  document: DocumentRow,
  credentials: Credentials,
): BoundClient | 'account-changed' {
  const neverSent =
    document.kind !== 'correction' &&
    !document.providerAccount &&
    document.attempts === 0 &&
    !document.providerTask;
  if (neverSent) {
    document.provider = credentials.provider;
    document.providerAccount = accountOf(credentials);
  } else if (!connectedTo(document, credentials)) {
    return 'account-changed';
  }
  return bindClient(deps.clients, credentials);
}

/** The document's row, locked with its order until the transaction ends, as committed by now. */
async function lockDocument(context: TenantContext, id: string): Promise<DocumentRow | null> {
  const found = await context.em.findOne(InvoicingDocument, { id });
  if (!found) return null;
  await lockOrder(context, found.orderId);
  return context.em.findOne(
    InvoicingDocument,
    { id },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
}

/** The documents after this one in its order: the corrections that follow it. */
const laterDocuments = ({ em }: TenantContext, document: DocumentRow) =>
  em.find(
    InvoicingDocument,
    { orderId: document.orderId, sequence: { $gt: document.sequence } },
    { orderBy: { sequence: 'asc' } },
  );

/**
 * What follows a document that was just issued or failed: once issued, the corrections after it are queued (those
 * that failed because it was not issued go back to pending); once failed, those waiting for it fail too
 * (`previous-not-issued`), to follow it again once it is retried and issued.
 */
async function settleLater(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  before: string,
): Promise<void> {
  if (document.status === before) return;
  const later = await laterDocuments(context, document);
  if (document.status === 'failed') {
    for (const each of later) if (each.status === 'pending') fail(each, 'previous-not-issued');
    return;
  }
  if (document.status !== 'issued') return;
  for (const each of later) {
    if (each.status === 'failed' && each.errorCode === 'previous-not-issued') {
      each.status = 'pending';
      each.errorCode = null;
      each.attempts = 0;
    }
    if (each.status === 'pending') await next(context, events, each);
  }
}

/** Creates the document at the service, or polls its task: claimed with its try counted. */
async function claimIssue(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  document: DocumentRow,
): Promise<Claim | null> {
  const credentials = await openConnection(context, deps);
  if (!credentials) {
    fail(document, 'no-connection');
    return null;
  }
  const at = new Date();
  const task = document.providerTask;
  const call: Creation = task
    ? { step: 'poll', task, kind: kindOf(document) }
    : await creation(context, document);
  if (typeof call === 'object' && 'error' in call) {
    fail(document, call.error);
    return null;
  }
  // A correction whose invoice is in progress waits, with no try counted and no job: the invoice's step that issues
  // or fails it queues or fails the correction (settleLater).
  if (call === 'waiting') return null;
  const client = clientFor(deps, document, credentials);
  if (client === 'account-changed') {
    fail(document, client);
    return null;
  }
  if (task) document.polls += 1;
  else document.attempts += 1;
  return { at, client, call };
}

/** Has the service e-mail an issued document to the buyer: claimed as `sending`, with its try counted. */
async function claimEmail(
  context: TenantContext,
  deps: InvoicingDeps,
  document: DocumentRow,
): Promise<Claim | null> {
  // `sending` without a claim was cut off: it is sent again (an e-mail twice is better than none).
  if (document.emailStatus !== 'pending' && document.emailStatus !== 'sending') return null;
  const credentials = await openConnection(context, deps);
  if (!credentials || !connectedTo(document, credentials) || !document.providerDocumentId) {
    document.emailStatus = 'failed';
    return null;
  }
  const { buyer } =
    document.kind === 'correction'
      ? CORRECTION_CONTENT.parse(document.content)
      : INVOICE_CONTENT.parse(document.content);
  document.emailAttempts += 1;
  document.emailStatus = 'sending';
  return {
    at: new Date(),
    client: bindClient(deps.clients, credentials),
    call: {
      step: 'email',
      document: { id: document.providerDocumentId, kind: kindOf(document) },
      to: buyer.email,
    },
  };
}

/** Whether a document's creation may have reached a service that cannot be asked by our key (inFakt). */
function creationInDoubt(document: DocumentRow): boolean {
  const provider = oneOf(INVOICING_PROVIDERS, document.provider);
  return (
    document.status === 'pending' &&
    !document.providerTask &&
    provider !== null &&
    !providerFindsByKey(provider)
  );
}

/**
 * The first transaction of a step: the document's row is locked, its state checked, its try counted and the step
 * marked in flight (`inFlightAt`), then committed before the service is called. Null when there is nothing to ask.
 */
async function claimStep(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  documentId: string,
): Promise<Claim | null> {
  const document = await lockDocument(context, documentId);
  if (!document) return null;
  const before = document.status;
  const claim = await claimOf(context, deps, events, document);
  await settleLater(context, events, document, before);
  return claim;
}

async function claimOf(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  document: DocumentRow,
): Promise<Claim | null> {
  if (document.status === 'failed') return null;
  if (document.inFlightAt) {
    const age = Date.now() - document.inFlightAt.getTime();
    if (age < IN_FLIGHT_STALE_MS) {
      // Another job is at the service with this step and records its answer: look again once it would be late.
      await next(context, events, document, IN_FLIGHT_STALE_MS - age);
      return null;
    }
    // Cut off before its answer was recorded: inFakt may have created the document, so it is not created again.
    document.inFlightAt = null;
    if (creationInDoubt(document)) {
      fail(document, 'unconfirmed');
      return null;
    }
  }
  const claim =
    document.status === 'issued'
      ? await claimEmail(context, deps, document)
      : await claimIssue(context, deps, events, document);
  if (claim) document.inFlightAt = claim.at;
  return claim;
}

/** Asks the service: no transaction is open meanwhile. */
async function ask({ client, call }: Claim): Promise<Outcome> {
  try {
    switch (call.step) {
      case 'issue':
        return { ok: true, result: await client.issue(call.request) };
      case 'correct':
        return { ok: true, result: await client.correct(call.request) };
      case 'poll':
        return { ok: true, result: await client.poll(call.task, call.kind) };
      case 'email':
        await client.email(call.document, call.to);
        return { ok: true, result: null };
    }
  } catch (error) {
    if (error instanceof ProviderError) return { ok: false, error };
    throw error;
  }
}

async function applyResult(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  result: ProviderResult,
): Promise<void> {
  document.errorCode = null;
  if (result.status === 'processing') {
    document.status = 'pending';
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
  document.issuedAt = new Date();
  document.emailStatus = 'pending';
  await next(context, events, document);
}

async function recordFailure(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  { client, call }: Claim,
  error: ProviderError,
): Promise<void> {
  if (call.step === 'email') {
    if (!error.retryable || document.emailAttempts >= EMAIL_ATTEMPTS_MAX) {
      document.emailStatus = 'failed';
      return;
    }
    document.emailStatus = 'pending';
    await next(context, events, document, emailDelay(document.emailAttempts));
    return;
  }
  const polling = call.step === 'poll';
  // A task the service could not process created nothing: a retry creates the document anew.
  if (polling && error.code === 'rejected') document.providerTask = null;
  // The creation may have reached a service that cannot be asked by our key: never sent again on its own.
  if (!polling && error.ambiguous && !providerFindsByKey(client.provider)) {
    fail(document, 'unconfirmed');
    return;
  }
  const exhausted = polling ? document.polls >= POLLS_MAX : document.attempts >= ISSUE_ATTEMPTS_MAX;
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

/**
 * The second transaction of a step: the service's answer is recorded and the next step queued. Only the job that
 * holds the claim records a refusal; a document the service created is recorded whoever asked, so it is never lost
 * (e.g. an inFakt task whose job was taken for cut off meanwhile).
 */
async function recordStep(
  context: TenantContext,
  events: EventBus,
  documentId: string,
  claim: Claim,
  outcome: Outcome,
): Promise<void> {
  const document = await lockDocument(context, documentId);
  if (!document) return;
  const before = document.status;
  await recordOutcome(context, events, document, claim, outcome);
  await settleLater(context, events, document, before);
}

async function recordOutcome(
  context: TenantContext,
  events: EventBus,
  document: DocumentRow,
  claim: Claim,
  outcome: Outcome,
): Promise<void> {
  const ours = document.inFlightAt?.getTime() === claim.at.getTime();
  if (ours) document.inFlightAt = null;
  if (claim.call.step === 'email') {
    if (!ours) return;
    if (outcome.ok) document.emailStatus = 'sent';
    else await recordFailure(context, events, document, claim, outcome.error);
    return;
  }
  if (outcome.ok && outcome.result) {
    const recordedAlready =
      document.status === 'issued' || (!ours && Boolean(document.providerTask));
    if (!recordedAlready) await applyResult(context, events, document, outcome.result);
    return;
  }
  if (ours && !outcome.ok) await recordFailure(context, events, document, claim, outcome.error);
}

/**
 * The job of `invoicing.document-queued`: the document's next step at its service (ADR 0033). It creates the
 * document (or polls inFakt's task), then has it e-mailed. Each step is claimed in a short transaction of its own
 * (`inFlightAt`, its try counted), the service is asked with no transaction open, and the answer is recorded in a
 * second one: whatever the job's own transaction does, nothing the service answered is lost, and a step cut off in
 * between is never created twice at inFakt (`unconfirmed`). A refusal fails the document at once with its code; a
 * silence is tried again later (`startAfter`) up to a bounded number of tries. Nothing of the service's answers is
 * logged or kept beyond the document's number, id and link.
 */
export async function processDocument(
  context: TenantContext,
  deps: InvoicingDeps,
  events: EventBus,
  documentId: string,
): Promise<void> {
  const transaction = ownTransactions(context);
  const claim = await transaction((own) => claimStep(own, deps, events, documentId));
  if (!claim) return;
  const outcome = await ask(claim);
  await transaction((own) => recordStep(own, events, documentId, claim, outcome));
}

/**
 * Tries a failed document again (the documents list's "Ponów"): it goes back to pending and its job runs again; an
 * inFakt task it had is polled, never created again. A document the service may have created (`unconfirmed`) is tried
 * again only `confirmed`, once the creator checked in the service that it was not. An issued document that could not
 * be e-mailed is e-mailed again. Its row is locked: clicks at the same time queue it once.
 */
export async function retryDocument(
  context: TenantContext,
  events: EventBus,
  documentId: string,
  { confirmed = false }: { confirmed?: boolean } = {},
): Promise<void> {
  if (!UUID.safeParse(documentId).success) throw new InvoicingError('not-found');
  const document = await lockDocument(context, documentId);
  if (!document) throw new InvoicingError('not-found');
  if (document.status === 'failed') {
    if (document.errorCode === 'unconfirmed' && !confirmed) {
      throw new InvoicingError('confirmation-required');
    }
    document.status = 'pending';
    document.errorCode = null;
    document.attempts = 0;
    document.polls = 0;
    document.inFlightAt = null;
  } else if (document.status === 'issued' && document.emailStatus === 'failed') {
    document.emailStatus = 'pending';
    document.emailAttempts = 0;
  } else {
    throw new InvoicingError('not-retryable');
  }
  await context.em.flush();
  await next(context, events, document);
}

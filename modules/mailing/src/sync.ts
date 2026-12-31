import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { openSecrets } from './connection';
import { MailingConnection, MailingContact } from './entity';
import { syncDue, tagsRead } from './events';
import {
  ProviderError,
  openApi,
  splitName,
  type Credentials,
  type MailingApi,
  type RemoteContact,
} from './provider';
import type { MailingDeps, MailingServices } from './services';
import { ownTransactions, type TenantTransactions } from './transactions';

// Sends people's changes to the mailing service (ADR 0049). One job at a time per platform, so the service's limit is
// kept; each person is read, sent with no transaction open, and recorded. Everything may be repeated without harm.

/**
 * What OpenEduro knows of the person at the service:
 * - `new`: not on the list, or never told about;
 * - `sending`: being put on the list; whether it worked is not known yet;
 * - `active`: on the list;
 * - `withdrawn`: taken off it, as they withdrew the consent here;
 * - `unsubscribed`: they unsubscribed there, and the consent here was withdrawn;
 * - `bounced`: their address does not take mail.
 */
type ContactState = 'new' | 'sending' | 'active' | 'withdrawn' | 'unsubscribed' | 'bounced';
type ContactRow = InferEntity<typeof MailingContact>;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** A job starts nobody new after this long, so other platforms get their turn. */
const ROUND_MS = 30 * SECOND;
/** Longer than a round and one person's requests: a job that stopped is taken over after this. */
const CLAIM_MS = 3 * MINUTE;
/** A job starts by the database's clock, and the worker's may be behind. */
const CLOCK_MARGIN_MS = 30 * SECOND;
const RETRY_MAX_MS = 6 * 60 * MINUTE;
/** The longest one person's trouble holds up the others. */
const PAUSE_MAX_MS = 5 * MINUTE;
/** 1 min, 2 min, 4 min… up to 6 h. */
const retryDelay = (attempts: number) =>
  Math.min(MINUTE * 2 ** Math.min(attempts, 20), RETRY_MAX_MS);

interface Work {
  contactId: string;
  revision: number;
  /** Their account was deleted and the service is to be told. */
  deleted: boolean;
  /** No student (any more), by a report that came late. */
  unknown: boolean;
  email: string | null;
  name: string;
  agreedAt: Date | null;
  remoteId: string | null;
  state: ContactState;
  lists: string[];
  tagsToAdd: string[];
  tagsToRemove: string[];
  fieldsToSet: ContactRow['fieldsToSet'];
  questions: ContactRow['questions'];
}
interface Settled {
  remoteId: string | null;
  state: ContactState;
  /** They unsubscribed at the service: the consent goes. */
  withdraw: boolean;
}

/** Takes the platform's turn; null when there is nothing to send, or another job is sending. */
async function claim(
  context: TenantContext,
  deps: MailingDeps,
  { events }: MailingServices,
  connectionId: string,
  now: Date,
): Promise<Credentials | null> {
  const { em } = context;
  const row = await em.findOne(
    MailingConnection,
    { id: connectionId },
    { lockMode: LockMode.PESSIMISTIC_WRITE },
  );
  if (!row || row.brokenAt || (row.claimedUntil && row.claimedUntil > now)) return null;
  if ((await em.count(MailingContact, { dueAt: { $lte: now } })) === 0) return null;
  const open = openSecrets(deps.box, row);
  if (!open) {
    row.brokenAt = now;
    await em.flush();
    return null;
  }
  row.claimedUntil = new Date(now.getTime() + CLAIM_MS);
  await em.flush();
  // Goes on if this job stops half-way; otherwise it finds nothing to do.
  await events.emit(
    context,
    syncDue,
    { connectionId },
    { startAfter: new Date(row.claimedUntil.getTime() + CLOCK_MARGIN_MS) },
  );
  return open.credentials;
}

async function nextWork(
  context: TenantContext,
  services: MailingServices,
  connectionId: string,
  now: Date,
): Promise<Work | null> {
  const { em } = context;
  if ((await em.count(MailingConnection, { id: connectionId })) === 0) return null;
  const row = await em.findOne(
    MailingContact,
    { dueAt: { $lte: now } },
    { orderBy: { dueAt: 'asc', id: 'asc' } },
  );
  if (!row) return null;
  const person = row.userId ? await services.person(context, row.userId) : null;
  return {
    contactId: row.id,
    revision: row.revision,
    deleted: !row.userId,
    unknown: Boolean(row.userId) && !person,
    email: person?.email ?? row.email ?? null,
    name: person?.name ?? '',
    agreedAt: person?.agreedAt ?? null,
    remoteId: row.remoteId ?? null,
    // Rows are only written by this module.
    state: row.state as ContactState,
    lists: row.lists,
    tagsToAdd: row.tagsToAdd,
    tagsToRemove: row.tagsToRemove,
    fieldsToSet: row.fieldsToSet,
    questions: row.questions,
  };
}

async function findRemote(api: MailingApi, { remoteId, email, lists }: Work) {
  const known = remoteId ? await api.find({ id: remoteId }, lists) : null;
  return known ?? (email ? api.find({ email }, lists) : null);
}

/** Whether a consent given at `agreedAt` came after the person unsubscribed at the service. */
function agreedSince(work: Work, agreedAt: Date, remote: RemoteContact): boolean {
  // Taken off by OpenEduro, or the consent was withdrawn when they unsubscribed: one that holds now is a new one.
  if (work.state === 'withdrawn' || work.state === 'unsubscribed') return true;
  if (work.state === 'active') return false;
  return remote.unsubscribedAt !== null && agreedAt > remote.unsubscribedAt;
}

/** Brings the person's subscription in line with their consent; `starting` is recorded before they are subscribed. */
async function settle(
  api: MailingApi,
  work: Work,
  starting: () => Promise<void>,
): Promise<Settled> {
  const { agreedAt, email, state, lists } = work;
  // Nothing was sent, or it was taken back already.
  if (!agreedAt && state !== 'active' && state !== 'sending') {
    return { remoteId: work.remoteId, state, withdraw: false };
  }
  const remote = await findRemote(api, work);
  const result = (next: ContactState, id = remote?.id ?? null, withdraw = false): Settled => ({
    remoteId: id,
    state: next,
    withdraw,
  });
  if (remote?.status === 'bounced') return result('bounced');
  const unsubscribed = remote?.status === 'unsubscribed';
  if (!agreedAt || !email) {
    if (!remote) return result('new');
    if (unsubscribed && lists.length < 2) return result('unsubscribed');
    await api.unsubscribe(remote.id, lists);
    return result('withdrawn');
  }
  if (remote?.status === 'active') return result('active');
  if (unsubscribed && !agreedSince(work, agreedAt, remote)) {
    // They left one of the lists they were put on: off the others too.
    if (lists.length > 1) await api.unsubscribe(remote.id, lists);
    return result('unsubscribed', remote.id, true);
  }
  await starting();
  const person = { email, ...splitName(work.name) };
  return result('active', await api.subscribe(person, { again: unsubscribed }));
}

/**
 * Fills in the person's fields, then changes their tags, as a tag may start a mailing that shows the fields; gives those
 * of the asked tags they have. A field the service refuses (e.g. an account may have no more of them) is not worth
 * their tags: it is only told as `refused`.
 */
async function tagPerson(
  api: MailingApi,
  work: Work,
  settled: Settled,
): Promise<{ has: string[]; refused: boolean }> {
  const { remoteId, state } = settled;
  let refused = false;
  if (!remoteId) return { has: [], refused };
  if (state === 'active') {
    for (const { name, value } of work.fieldsToSet) {
      try {
        await api.setField(remoteId, name, value);
      } catch (error) {
        if (!(error instanceof ProviderError && error.code === 'rejected')) throw error;
        refused = true;
      }
    }
    for (const tag of work.tagsToRemove) await api.removeTag(remoteId, tag);
    for (const tag of work.tagsToAdd) await api.addTag(remoteId, tag);
  }
  const asked = work.questions.filter(({ has }) => has === null).map(({ tag }) => tag);
  return { has: asked.length > 0 ? await api.tagsOf(remoteId, asked) : [], refused };
}

/** Records what `change` makes of the person's row, unless the connection or the row is gone. */
async function record(
  transactions: TenantTransactions,
  connectionId: string,
  work: Work,
  change: (row: ContactRow, context: TenantContext) => Promise<void> | void,
): Promise<void> {
  await transactions(async (context) => {
    const { em } = context;
    if ((await em.count(MailingConnection, { id: connectionId })) === 0) return;
    const row = await em.findOne(
      MailingContact,
      { id: work.contactId },
      { lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!row) return;
    await change(row, context);
    await em.flush();
  });
}

/** Fills in the answers to what was asked when `work` was read; a newer question stays open. */
function answer(row: ContactRow, work: Work, has: readonly string[]): boolean {
  const asked = new Set(
    work.questions.filter((each) => each.has === null).map(({ tag, askedAt }) => tag + askedAt),
  );
  let answered = false;
  row.questions = row.questions.map((question) => {
    if (question.has !== null || !asked.has(question.tag + question.askedAt)) return question;
    answered = true;
    return { ...question, has: has.includes(question.tag) };
  });
  return answered;
}

/** What was sent is done; a change made meanwhile leaves the person due. */
function close(row: ContactRow, work: Work): void {
  row.tagsToAdd = row.tagsToAdd.filter((tag) => !work.tagsToAdd.includes(tag));
  row.tagsToRemove = row.tagsToRemove.filter((tag) => !work.tagsToRemove.includes(tag));
  row.fieldsToSet = row.fieldsToSet.filter(
    ({ name, value }) =>
      !work.fieldsToSet.some((sent) => sent.name === name && sent.value === value),
  );
  row.attempts = 0;
  if (row.revision === work.revision) row.dueAt = null;
}

/** Records the subscription before anything else is asked, so what follows may fail without losing it. */
async function recordSettled(
  transactions: TenantTransactions,
  services: MailingServices,
  connectionId: string,
  work: Work,
  settled: Settled,
): Promise<void> {
  await record(transactions, connectionId, work, async (row, context) => {
    row.remoteId = settled.remoteId;
    row.state = settled.state;
    // Their account was deleted meanwhile: next, they are deleted at the service.
    if (!row.userId || !settled.withdraw) return;
    await context.em.flush();
    // One given while the service answered is a new one, and stays.
    const now = (await services.person(context, row.userId))?.agreedAt;
    if (now && now.getTime() === work.agreedAt?.getTime()) {
      await services.withdrawConsent(context, row.userId);
    }
  });
}

async function recordDone(
  transactions: TenantTransactions,
  { events }: MailingServices,
  connectionId: string,
  work: Work,
  { has, refused }: { has: readonly string[]; refused: boolean },
): Promise<void> {
  await record(transactions, connectionId, work, async (row, context) => {
    if (work.unknown && !row.remoteId) {
      context.em.remove(row);
      return;
    }
    row.refused = refused;
    if (!row.userId) return;
    close(row, work);
    const answered = answer(row, work, has);
    await context.em.flush();
    if (answered) await events.emit(context, tagsRead, { userId: row.userId });
  });
}

/** Sends one person's changes and records them, step by step. */
async function sendOne(
  api: MailingApi,
  transactions: TenantTransactions,
  services: MailingServices,
  connectionId: string,
  work: Work,
  listId: string | null,
): Promise<void> {
  if (work.deleted) {
    const id = work.remoteId ?? (await findRemote(api, work))?.id;
    if (id) await api.remove(id);
    await record(transactions, connectionId, work, (row, { em }) => void em.remove(row));
    return;
  }
  const starting = () =>
    record(transactions, connectionId, work, (row) => {
      row.state = 'sending' satisfies ContactState;
      if (listId && !row.lists.includes(listId)) row.lists = [...row.lists, listId];
    });
  const settled = await settle(api, work, starting);
  await recordSettled(transactions, services, connectionId, work, settled);
  const told = await tagPerson(api, work, settled);
  await recordDone(transactions, services, connectionId, work, told);
}

/** The service refused this person: they are left aside until their next change. */
async function recordRefusal(
  transactions: TenantTransactions,
  { events }: MailingServices,
  connectionId: string,
  work: Work,
): Promise<void> {
  await record(transactions, connectionId, work, async (row, context) => {
    // Deleted meanwhile: that is sent next.
    if (!row.userId) return;
    row.refused = true;
    close(row, work);
    const answered = answer(row, work, []);
    await context.em.flush();
    if (answered) await events.emit(context, tagsRead, { userId: row.userId });
  });
}

/** Ends the platform's turn and queues the next one when there is more. */
async function release(
  context: TenantContext,
  { events }: MailingServices,
  connectionId: string,
  {
    now,
    broken,
    startAt,
    retryAt,
  }: { now: Date; broken: boolean; startAt: Date | null; retryAt: Date | null },
): Promise<void> {
  const { em } = context;
  const row = await em.findOne(
    MailingConnection,
    { id: connectionId },
    { lockMode: LockMode.PESSIMISTIC_WRITE },
  );
  if (!row) return;
  // While the service asks to wait, the turn stays taken, so new changes do not ask it either.
  row.claimedUntil = startAt;
  if (broken) row.brokenAt = now;
  await em.flush();
  if (broken) return;
  if (startAt) {
    const times = new Set([startAt.getTime(), (retryAt ?? startAt).getTime()]);
    for (const time of times) {
      const startAfter = new Date(time + CLOCK_MARGIN_MS);
      await events.emit(context, syncDue, { connectionId }, { startAfter });
    }
  } else if ((await em.count(MailingContact, { dueAt: { $lte: now } })) > 0) {
    await events.emit(context, syncDue, { connectionId });
  }
}

/** The job of `syncDue`: sends the platform's changes for a while, then leaves the rest to the next job. */
export async function sendChanges(
  context: TenantContext,
  deps: MailingDeps,
  services: MailingServices,
  connectionId: string,
  clock: () => Date = () => new Date(),
): Promise<void> {
  const transactions = ownTransactions(context);
  const credentials = await transactions((own) =>
    claim(own, deps, services, connectionId, clock()),
  );
  if (!credentials) return;
  const api = openApi(deps.clients, credentials);
  const listId = credentials.provider === 'activecampaign' ? credentials.listId : null;
  const stopAt = Date.now() + ROUND_MS;
  let broken = false;
  /** When the service may be asked again, and when about the person it failed on. */
  let startAt: Date | null = null;
  let retryAt: Date | null = null;
  while (Date.now() < stopAt) {
    const work = await transactions((own) => nextWork(own, services, connectionId, clock()));
    if (!work) break;
    try {
      await sendOne(api, transactions, services, connectionId, work, listId);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      // A deletion is never given up.
      if (error.code === 'rejected' && !work.deleted) {
        await recordRefusal(transactions, services, connectionId, work);
        continue;
      }
      if (error.code === 'invalid-credentials') {
        broken = true;
        break;
      }
      const asked = error.retryAfterSeconds;
      await record(transactions, connectionId, work, (row) => {
        const delay = asked ? Math.min(asked * SECOND, RETRY_MAX_MS) : retryDelay(row.attempts);
        const from = clock().getTime();
        startAt = new Date(from + (asked ? delay : Math.min(delay, PAUSE_MAX_MS)));
        retryAt = new Date(from + delay);
        row.attempts += asked ? 0 : 1;
        row.dueAt = retryAt;
      });
      break;
    }
  }
  await transactions((own) =>
    release(own, services, connectionId, { now: clock(), broken, startAt, retryAt }),
  );
}

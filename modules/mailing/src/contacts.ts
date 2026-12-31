import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, SecretBox, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { openSecrets } from './connection';
import { MailingConnection, MailingContact, type FieldValue } from './entity';
import { syncDue } from './events';
import { accountKey } from './provider';
import { COUPON_FIELDS, FIELD_VALUE_MAX_LENGTH, TAG_SCHEMA } from './rules';
import type { MailingServices } from './services';
import { webhookContacts } from './webhook-body';

// What the platform tells the mailing (ADR 0049). Nothing here asks the service: people are marked as due in the
// caller's transaction, and `sendChanges` sends them later.

type ContactRow = InferEntity<typeof MailingContact>;

interface Connected {
  id: string;
  account: string;
}
async function connected({ em }: TenantContext): Promise<Connected | null> {
  const row = await em.findOne(MailingConnection, {});
  return (
    row && {
      id: row.id,
      account: accountKey({ provider: row.provider, account: row.account ?? null }),
    }
  );
}

const PEOPLE_AT_ONCE = 1_000;
/** Due since a while ago, so a worker whose clock is behind the database's finds them at once. */
const DUE_SECONDS_AGO = 300;

/** Marks people as due, those unknown so far too. */
async function markDue(
  { em, tenantId }: TenantContext,
  { account }: Connected,
  userIds: readonly string[],
): Promise<void> {
  // In one order, so two transactions never wait for each other.
  const ids = [...new Set(userIds)].sort();
  for (let from = 0; from < ids.length; from += PEOPLE_AT_ONCE) {
    await em.execute(
      `insert into mailing_contact
         (id, tenant_id, user_id, account, lists, state, due_at, revision, attempts, refused,
          tags_to_add, tags_to_remove, fields_to_set, questions)
       select gen_random_uuid(), ?, person::uuid, ?, '[]', 'new', now() - make_interval(secs => ?), 0, 0, false,
         '[]', '[]', '[]', '[]'
       from jsonb_array_elements_text(?::jsonb) as person
       on conflict (tenant_id, user_id) do update
       set due_at = excluded.due_at, revision = mailing_contact.revision + 1, attempts = 0, refused = false`,
      [tenantId, account, DUE_SECONDS_AGO, JSON.stringify(ids.slice(from, from + PEOPLE_AT_ONCE))],
    );
  }
}

/** The person's row, marked as due and locked. */
async function dueContact(
  context: TenantContext,
  connection: Connected,
  userId: string,
): Promise<ContactRow> {
  await markDue(context, connection, [z.uuid().parse(userId)]);
  return context.em.findOneOrFail(MailingContact, { userId }, { refresh: true });
}

/** The person's marketing consent may have changed; what holds is read when it is sent. */
export async function contactChanged(
  context: TenantContext,
  events: EventBus,
  userId: string,
): Promise<void> {
  const connection = await connected(context);
  if (!connection) return;
  await markDue(context, connection, [z.uuid().parse(userId)]);
  await events.emit(context, syncDue, { connectionId: connection.id });
}

/** The job of `mailingConnected`: queues everyone who agreed, and everyone the account was sent before. */
export async function queueEveryone(
  context: TenantContext,
  services: MailingServices,
  connectionId: string,
): Promise<void> {
  const connection = await connected(context);
  if (connection?.id !== connectionId) return;
  await markDue(context, connection, await services.agreedUserIds(context));
  await context.em.execute(
    `update mailing_contact set due_at = now() - make_interval(secs => ?), revision = revision + 1,
       attempts = 0, refused = false where due_at is null`,
    [DUE_SECONDS_AGO],
  );
  await services.events.emit(context, syncDue, { connectionId });
}

/** Queues a change of the person at the service; without a service there is nobody to tell. */
async function change(
  context: TenantContext,
  events: EventBus,
  userId: string,
  apply: (contact: ContactRow) => void,
): Promise<void> {
  const connection = await connected(context);
  if (!connection) return;
  apply(await dueContact(context, connection, userId));
  await context.em.flush();
  await events.emit(context, syncDue, { connectionId: connection.id });
}

/** `names` with `name` once, or without it. */
const having = (names: readonly string[], name: string) => [...new Set([...names, name])];
const without = (names: readonly string[], name: string) => names.filter((each) => each !== name);

/** Has the person tagged; they are not when they have no marketing consent by the time it is sent. */
export async function addTag(
  context: TenantContext,
  events: EventBus,
  { userId, tag }: { userId: string; tag: string },
): Promise<void> {
  const name = TAG_SCHEMA.parse(tag);
  await change(context, events, userId, (contact) => {
    contact.tagsToAdd = having(contact.tagsToAdd, name);
    contact.tagsToRemove = without(contact.tagsToRemove, name);
  });
}

/** Takes the tag off the person (ADR 0053), with their consent as `addTag`; nothing for one they do not have. */
export async function removeTag(
  context: TenantContext,
  events: EventBus,
  { userId, tag }: { userId: string; tag: string },
): Promise<void> {
  const name = TAG_SCHEMA.parse(tag);
  await change(context, events, userId, (contact) => {
    contact.tagsToAdd = without(contact.tagsToAdd, name);
    contact.tagsToRemove = having(contact.tagsToRemove, name);
  });
}

const FIELDS_SCHEMA = z.array(
  z.object({
    name: z.enum(Object.values(COUPON_FIELDS)),
    value: z.string().max(FIELD_VALUE_MAX_LENGTH),
  }),
);

/** Writes into the person's contact fields (ADR 0053), with their consent as `addTag`; before any tag is added. */
export async function setContactFields(
  context: TenantContext,
  events: EventBus,
  { userId, fields }: { userId: string; fields: readonly FieldValue[] },
): Promise<void> {
  const given = FIELDS_SCHEMA.parse(fields);
  const names = new Set(given.map(({ name }) => name));
  await change(context, events, userId, (contact) => {
    contact.fieldsToSet = [...contact.fieldsToSet.filter(({ name }) => !names.has(name)), ...given];
  });
}

/**
 * Whether the person has the tag at the service, as asked at `since` or later. Null until the service was asked:
 * `tagsRead` tells when to look again.
 */
export async function hasTag(
  context: TenantContext,
  events: EventBus,
  { userId, tag, since }: { userId: string; tag: string; since: Date },
): Promise<boolean | null> {
  const name = TAG_SCHEMA.parse(tag);
  const connection = await connected(context);
  if (!connection) return false;
  const { em } = context;
  const known = await em.findOne(
    MailingContact,
    { userId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const asked = known?.questions.find((question) => question.tag === name);
  if (asked && new Date(asked.askedAt) >= since) return asked.has;
  const contact = await dueContact(context, connection, userId);
  contact.questions = [
    ...contact.questions.filter((question) => question.tag !== name),
    { tag: name, askedAt: since.toISOString(), has: null },
  ];
  await em.flush();
  await events.emit(context, syncDue, { connectionId: connection.id });
  return null;
}

/** The person deleted their account: they are deleted at the service too. In the deletion's transaction. */
export async function deleteStudentMailing(
  context: TenantContext,
  events: EventBus,
  { userId, email }: { userId: string; email: string },
): Promise<void> {
  const { em } = context;
  const contact = await em.findOne(
    MailingContact,
    { userId: z.uuid().parse(userId) },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const connection = await connected(context);
  if (!contact) return;
  if (!connection && !contact.remoteId) {
    em.remove(contact);
    await em.flush();
    return;
  }
  contact.userId = null;
  // Their id may be on its way: an answer of the service that was not recorded yet.
  contact.email = contact.remoteId ? null : email;
  contact.tagsToAdd = [];
  contact.tagsToRemove = [];
  contact.fieldsToSet = [];
  contact.questions = [];
  contact.dueAt = new Date(Date.now() - DUE_SECONDS_AGO * 1_000);
  contact.revision += 1;
  contact.attempts = 0;
  await em.flush();
  // Without a service, it waits until the same account is connected again.
  if (connection) await events.emit(context, syncDue, { connectionId: connection.id });
}

/** For the copy of a student's data (ADR 0041); null when the mailing service was never told about them. */
export async function exportStudentMailing(
  { em }: TenantContext,
  userId: string,
): Promise<{ provider: string; state: string } | null> {
  const contact = await em.findOne(MailingContact, { userId: z.uuid().parse(userId) });
  if (!contact?.remoteId) return null;
  const [provider = ''] = contact.account.split(':');
  return { provider, state: contact.state };
}

/**
 * A call of the service's webhook. Its signature proves who sent it; the people it names are looked at again at the
 * service, whose word counts, not the call's.
 */
export async function handleMailingWebhook(
  context: TenantContext,
  { box }: { box: SecretBox },
  events: EventBus,
  body: string,
  headers: Headers,
): Promise<'received' | 'refused'> {
  const { em } = context;
  const row = await em.findOne(MailingConnection, {});
  const secret = row && openSecrets(box, row)?.webhookSecret;
  if (!secret) return 'refused';
  const provider = row.provider === 'activecampaign' ? 'activecampaign' : 'mailerlite';
  const ids = webhookContacts(provider, secret, body, headers);
  if (!ids) return 'refused';
  const contacts = await em.find(MailingContact, { remoteId: { $in: ids }, userId: { $ne: null } });
  if (contacts.length === 0) return 'received';
  await markDue(
    context,
    { id: row.id, account: accountKey({ provider, account: row.account ?? null }) },
    contacts.flatMap(({ userId }) => userId ?? []),
  );
  await events.emit(context, syncDue, { connectionId: row.id });
  return 'received';
}

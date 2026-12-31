import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { ContactFieldName } from './rules';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/** The platform's mailing service (ADR 0049), one per tenant. Replaced as a whole, so its id names one connection. */
export const MailingConnection = defineEntity({
  name: 'MailingConnection',
  tableName: 'mailing_connection',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    provider: p.string().length(32),
    /** ActiveCampaign's account; null for MailerLite, whose key names none. */
    account: p.string().length(63).nullable(),
    listId: p.string().length(64).nullable(),
    listName: p.string().length(255).nullable(),
    /** The API key and the webhook's secret, sealed together with ENCRYPTION_KEY. */
    credentials: p.text(),
    /** Null when the service did not take the webhook (e.g. an address it cannot reach). */
    webhookId: p.string().length(64).nullable(),
    verifiedAt: p.datetime(),
    /** The service refused the key since: nothing is sent until it is replaced. */
    brokenAt: p.datetime().nullable(),
    /** A job sends this platform's changes until then; one at a time keeps to the service's limit. */
    claimedUntil: p.datetime().nullable(),
  },
});

export interface TagQuestion {
  tag: string;
  /** ISO time. */
  askedAt: string;
  /** Null until the service was asked. */
  has: boolean | null;
}

/** A text for a contact field at the service. */
export interface FieldValue {
  name: ContactFieldName;
  value: string;
}

/** A person as the mailing service last knew them, and what it still has to be told (ADR 0049). */
export const MailingContact = defineEntity({
  name: 'MailingContact',
  tableName: 'mailing_contact',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'userId'] }],
  indexes: [{ properties: ['tenantId', 'dueAt'] }, { properties: ['tenantId', 'remoteId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    /** Null once the account was deleted: the person is then deleted at the service, and this row after. */
    userId: p.uuid().nullable(),
    /** Kept only for a deleted account whose id at the service is not known. */
    email: p.string().length(320).nullable(),
    remoteId: p.string().length(64).nullable(),
    /** The account at the service (`accountKey`): kept while disconnected, so a reconnection can catch up. */
    account: p.string().length(100),
    /** ActiveCampaign's lists OpenEduro put them on. */
    lists: p.json<string[]>(),
    /** See `ContactState`. */
    state: p.string().length(16),
    /** Since when there is something to do; null when there is nothing. */
    dueAt: p.datetime().nullable(),
    /** Grows with each change, so an answer to an older one leaves the row due. */
    revision: p.integer(),
    attempts: p.integer(),
    /** The service refused the last change. */
    refused: p.boolean(),
    tagsToAdd: p.json<string[]>(),
    tagsToRemove: p.json<string[]>(),
    fieldsToSet: p.json<FieldValue[]>(),
    questions: p.json<TagQuestion[]>(),
  },
});

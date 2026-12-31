import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, SecretBox, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { MailingConnection, MailingContact } from './entity';
import { MailingError } from './errors';
import { mailingConnected } from './events';
import { ProviderError, accountKey, openApi, type Credentials, type MailingApi } from './provider';
import {
  ACCOUNT_SCHEMA,
  API_KEY_MAX_LENGTH,
  MAILING_PROVIDERS,
  type MailingList,
  type MailingProvider,
} from './rules';
import type { MailingDeps } from './services';
import type { TenantTransactions } from './transactions';

type ConnectionRow = InferEntity<typeof MailingConnection>;

const KEY = z
  .string()
  .trim()
  .max(API_KEY_MAX_LENGTH)
  // It goes into a header.
  .regex(/^[\x21-\x7e]*$/);
const INPUT_SCHEMA = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('mailerlite'), apiKey: KEY }),
  z.object({
    provider: z.literal('activecampaign'),
    apiKey: KEY,
    account: ACCOUNT_SCHEMA,
    listId: z.string().max(64),
  }),
]);
/** An empty key keeps the saved one of the same account. */
export type MailingInput = z.input<typeof INPUT_SCHEMA>;

const SECRETS_SCHEMA = z.object({ apiKey: z.string(), webhookSecret: z.string().nullable() });

const sealContext = (tenantId: string, provider: string) =>
  `mailing-connection:${tenantId}:${provider}`;

export interface OpenConnection {
  credentials: Credentials;
  webhookSecret: string | null;
}

/** The connection's secrets, or null when they no longer open (e.g. ENCRYPTION_KEY changed): the key is needed again. */
export function openSecrets(box: SecretBox, row: ConnectionRow): OpenConnection | null {
  try {
    const { apiKey, webhookSecret } = SECRETS_SCHEMA.parse(
      JSON.parse(box.open(row.credentials, sealContext(row.tenantId, row.provider))),
    );
    const credentials: Credentials =
      row.provider === 'activecampaign'
        ? {
            provider: 'activecampaign',
            apiKey,
            account: row.account ?? '',
            listId: row.listId ?? '',
          }
        : { provider: 'mailerlite', apiKey };
    return { credentials, webhookSecret };
  } catch {
    return null;
  }
}

const accountOf = (credentials: Credentials) =>
  credentials.provider === 'activecampaign' ? credentials.account : null;

async function saved(transactions: TenantTransactions, { box }: MailingDeps) {
  return transactions(async ({ em }) => {
    const row = await em.findOne(MailingConnection, {});
    if (!row) return null;
    return { webhookId: row.webhookId ?? null, open: openSecrets(box, row) };
  });
}

/** The credentials to use: the given ones, with the saved key when none was given for the same account. */
async function credentialsFor(
  transactions: TenantTransactions,
  deps: MailingDeps,
  input: MailingInput,
): Promise<Credentials> {
  const given: Credentials = INPUT_SCHEMA.parse(input);
  if (given.apiKey) return given;
  const kept = (await saved(transactions, deps))?.open?.credentials;
  // Never sent to another account than it was given for.
  if (kept?.provider !== given.provider || accountOf(kept) !== accountOf(given)) {
    throw new MailingError('key-required');
  }
  return { ...given, apiKey: kept.apiKey };
}

async function checked(api: MailingApi): Promise<{ subscribers: number; lists: MailingList[] }> {
  try {
    return await api.check();
  } catch (error) {
    if (error instanceof ProviderError) throw new MailingError(error.code);
    throw error;
  }
}

/** "Testuj połączenie": asks the service with the key and saves nothing. */
export async function checkMailing(
  transactions: TenantTransactions,
  deps: MailingDeps,
  input: MailingInput,
): Promise<{ subscribers: number; lists: MailingList[] }> {
  return checked(openApi(deps.clients, await credentialsFor(transactions, deps, input)));
}

/** Takes the webhook back at the service; a service that no longer answers keeps a webhook nobody listens to. */
async function dropWebhook(
  deps: MailingDeps,
  connection: Awaited<ReturnType<typeof saved>>,
): Promise<void> {
  if (!connection?.open || !connection.webhookId) return;
  await openApi(deps.clients, connection.open.credentials)
    .deleteWebhook(connection.webhookId)
    .catch(ignoreProviderError);
}

function ignoreProviderError(error: unknown): null {
  if (error instanceof ProviderError) return null;
  throw error;
}

/**
 * Connects the platform's mailing service (ADR 0049): its key is checked, then sealed and saved, and everyone who
 * agreed is queued. The service is asked with no transaction open. Owners and admins only (the caller checks).
 */
export async function connectMailing(
  transactions: TenantTransactions,
  deps: MailingDeps,
  events: EventBus,
  { webhookUrl, ...input }: MailingInput & { webhookUrl: string },
): Promise<void> {
  const credentials = await credentialsFor(transactions, deps, input);
  const api = openApi(deps.clients, credentials);
  const { lists } = await checked(api);
  const list =
    credentials.provider === 'activecampaign'
      ? lists.find(({ id }) => id === credentials.listId)
      : null;
  if (list === undefined) throw new MailingError('list-required');
  // The old webhook goes first: a service may refuse two for the same address.
  await dropWebhook(deps, await saved(transactions, deps));
  // Without it (e.g. an address the service cannot reach) unsubscriptions are noticed with the person's next change.
  const webhook = await api.createWebhook(webhookUrl).catch(ignoreProviderError);

  await transactions(async (context) => {
    const { em, tenantId } = context;
    const { provider } = credentials;
    const account = accountOf(credentials);
    // What was known of the people holds for their account only.
    await em.nativeDelete(MailingContact, { account: { $ne: accountKey({ provider, account }) } });
    await em.nativeDelete(MailingConnection, {});
    em.clear();
    const row = em.create(MailingConnection, {
      tenantId,
      provider,
      account,
      listId: list?.id ?? null,
      listName: list?.name.slice(0, 255) ?? null,
      credentials: deps.box.seal(
        JSON.stringify({ apiKey: credentials.apiKey, webhookSecret: webhook?.secret ?? null }),
        sealContext(tenantId, provider),
      ),
      webhookId: webhook?.id ?? null,
      verifiedAt: new Date(),
      brokenAt: null,
      claimedUntil: null,
    });
    await em.flush();
    await events.emit(context, mailingConnected, { connectionId: row.id });
  });
}

/**
 * Disconnects the service: its key goes, the people stay there. Who was sent is kept, so that connecting the same
 * account again passes on the withdrawals and deletions made meanwhile.
 */
export async function disconnectMailing(
  transactions: TenantTransactions,
  deps: MailingDeps,
): Promise<void> {
  const before = await saved(transactions, deps);
  await transactions(async ({ em }) => {
    // An address is kept for a deletion that is about to be sent only.
    await em.nativeDelete(MailingContact, { userId: null, remoteId: null });
    await em.nativeDelete(MailingConnection, {});
  });
  await dropWebhook(deps, before);
}

export interface MailingSettings {
  connection: {
    provider: MailingProvider;
    account: string | null;
    list: MailingList | null;
    verifiedAt: Date;
    /** The service no longer takes the key. */
    broken: boolean;
    /** Whether the service tells OpenEduro who unsubscribed. */
    webhook: boolean;
  } | null;
  /** People on the service's list, with changes still to send, and refused by the service. */
  active: number;
  waiting: number;
  refused: number;
}

/** The settings screen's view: never the key. */
export async function getMailingSettings({ em }: TenantContext): Promise<MailingSettings> {
  const row = await em.findOne(MailingConnection, {});
  const provider = MAILING_PROVIDERS.find((each) => each === row?.provider);
  return {
    connection:
      row && provider
        ? {
            provider,
            account: row.account ?? null,
            list: row.listId ? { id: row.listId, name: row.listName ?? row.listId } : null,
            verifiedAt: row.verifiedAt,
            broken: Boolean(row.brokenAt),
            webhook: Boolean(row.webhookId),
          }
        : null,
    active: row ? await em.count(MailingContact, { state: 'active' }) : 0,
    waiting: row ? await em.count(MailingContact, { dueAt: { $ne: null } }) : 0,
    refused: row ? await em.count(MailingContact, { refused: true }) : 0,
  };
}

export const isMailingConnected = async ({ em }: TenantContext): Promise<boolean> =>
  (await em.count(MailingConnection, {})) > 0;

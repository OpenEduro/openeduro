import type { ContactFieldName, MailingList, MailingProvider } from './rules';

/** A connection's credentials, opened from their seal (ADR 0049). Never logged, never shown. */
export type Credentials =
  | { provider: 'mailerlite'; apiKey: string }
  | {
      provider: 'activecampaign';
      /** The account's name, the first part of its API address. */
      account: string;
      apiKey: string;
      /** The list people join; empty while the creator is still choosing it. */
      listId: string;
    };
export type CredentialsOf<P extends MailingProvider> = Extract<Credentials, { provider: P }>;

/**
 * - `invalid-credentials`: the service refused the key (not retried until it is replaced);
 * - `rejected`: it refused the request or answered something unexpected (not retried);
 * - `unreachable`: no answer, too many requests or its own failure (retried).
 * The message never quotes the service's answer, which can hold personal data.
 */
export type ProviderErrorCode = 'invalid-credentials' | 'rejected' | 'unreachable';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  /** How long the service asked to wait (too many requests); null when it did not. */
  readonly retryAfterSeconds: number | null;

  constructor(code: ProviderErrorCode, detail = '', retryAfterSeconds: number | null = null) {
    super(`Mailing service: ${code}${detail ? ` (${detail})` : ''}`);
    this.name = 'ProviderError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Who a person is to a mailing service (ADR 0049, D2); a personal coupon goes into `setField` (ADR 0053). */
export interface MailingPerson {
  email: string;
  firstName: string;
  lastName: string;
}

export interface RemoteContact {
  id: string;
  /** `none`: the service knows them, but they were never on the creator's list. */
  status: 'none' | 'active' | 'unsubscribed' | 'bounced';
  /** When they unsubscribed; null when the service does not tell. */
  unsubscribedAt: Date | null;
}

/** Names the account a person was sent to. MailerLite's key names none. */
export const accountKey = ({ provider, account }: { provider: string; account?: string | null }) =>
  account ? `${provider}:${account}` : provider;

/** One mailing service with one connection's credentials; every call may be repeated without harm. */
export interface MailingApi {
  provider: MailingProvider;
  /** Whether the key works: throws `ProviderError` when not. */
  check(): Promise<{ subscribers: number; lists: MailingList[] }>;
  /** `lists`: those the person was put on before, next to the connection's own list. */
  find(
    by: { id: string } | { email: string },
    lists?: readonly string[],
  ): Promise<RemoteContact | null>;
  /** Puts the person on the list and gives their id. `again`: they unsubscribed and have agreed since. */
  subscribe(person: MailingPerson, options: { again: boolean }): Promise<string>;
  unsubscribe(id: string, lists?: readonly string[]): Promise<void>;
  remove(id: string): Promise<void>;
  /** A tag at ActiveCampaign, a group at MailerLite; made when there is none of that name. */
  addTag(id: string, tag: string): Promise<void>;
  /** Nothing when the person has no such tag, or there is none. */
  removeTag(id: string, tag: string): Promise<void>;
  /** Writes a text into a contact field, made when there is none of that name. */
  setField(id: string, name: ContactFieldName, value: string): Promise<void>;
  /** Those of `tags` the person has. */
  tagsOf(id: string, tags: readonly string[]): Promise<string[]>;
  createWebhook(url: string): Promise<{ id: string; secret: string }>;
  deleteWebhook(id: string): Promise<void>;
}

export type MailingClients = {
  [P in MailingProvider]: (credentials: CredentialsOf<P>) => MailingApi;
};

export function openApi(clients: MailingClients, credentials: Credentials): MailingApi {
  return credentials.provider === 'mailerlite'
    ? clients.mailerlite(credentials)
    : clients.activecampaign(credentials);
}

/** The first word is the first name, the rest the last name. */
export function splitName(name: string): { firstName: string; lastName: string } {
  const [firstName = '', ...rest] = name.trim().split(/\s+/);
  return { firstName, lastName: rest.join(' ') };
}

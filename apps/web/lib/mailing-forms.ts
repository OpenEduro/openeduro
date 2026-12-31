// Browser-safe: the settings' form imports this file, so it takes only types from the mailing module's entry point.
import type { MailingInput } from '@openeduro/mailing';
import { ACCOUNT_SCHEMA, API_KEY_MAX_LENGTH, type MailingProvider } from '@openeduro/mailing/rules';

// "Mailing" on the settings screen "Integracje" (PLAN 4b, ADR 0049). Messages: `web.settings.integrations.mailing`.

export interface MailingValues {
  provider: MailingProvider | '';
  apiKey: string;
  account: string;
  listId: string;
}
export type MailingField = Exclude<keyof MailingValues, 'provider'>;
export type MailingFieldError =
  'keyRequired' | 'keyFormat' | 'keyRefused' | 'accountRequired' | 'accountFormat' | 'listRequired';
export type MailingErrors = Partial<Record<MailingField, MailingFieldError>>;
export type MailingNotice = 'unreachable' | 'rejected' | 'unexpected';
export type MailingFailure = { fields: MailingErrors } | { notice: MailingNotice };
/** The connected service, as far as the form needs it. */
export interface SavedMailing {
  provider: MailingProvider;
  account: string | null;
}

export const emptyMailing = (): MailingValues => ({
  provider: '',
  apiKey: '',
  account: '',
  listId: '',
});

function keyError(
  { provider, apiKey }: MailingValues,
  account: string | null,
  saved: SavedMailing | null,
): MailingFieldError | null {
  const key = apiKey.trim();
  if (!key) {
    return saved?.provider === provider && saved.account === account ? null : 'keyRequired';
  }
  return key.length > API_KEY_MAX_LENGTH || !/^[\x21-\x7e]+$/.test(key) ? 'keyFormat' : null;
}

/** What keeps the form from being sent; "Testuj połączenie" needs no list yet. */
export function mailingErrors(
  values: MailingValues,
  saved: SavedMailing | null,
  to: 'test' | 'connect' = 'connect',
): MailingErrors {
  if (!values.provider) return {};
  const errors: MailingErrors = {};
  let account: string | null = null;
  if (values.provider === 'activecampaign') {
    const parsed = ACCOUNT_SCHEMA.safeParse(values.account);
    if (parsed.success) account = parsed.data;
    else errors.account = values.account.trim() ? 'accountFormat' : 'accountRequired';
    if (to === 'connect' && !values.listId) errors.listId = 'listRequired';
  }
  // With no usable account, whether a saved key is meant cannot be told yet.
  const key = errors.account && !values.apiKey.trim() ? null : keyError(values, account, saved);
  if (key) errors.apiKey = key;
  return errors;
}

export function mailingPayload({
  provider,
  apiKey,
  account,
  listId,
}: MailingValues): MailingInput | null {
  if (!provider) return null;
  return provider === 'mailerlite' ? { provider, apiKey } : { provider, apiKey, account, listId };
}

/** How the form shows a refusal of the mailing module. */
export function mailingFailure(error: unknown): MailingFailure {
  const code: unknown = error instanceof Error && 'code' in error ? error.code : null;
  switch (code) {
    case 'invalid-credentials':
      return { fields: { apiKey: 'keyRefused' } };
    case 'key-required':
      return { fields: { apiKey: 'keyRequired' } };
    case 'list-required':
      return { fields: { listId: 'listRequired' } };
    case 'unreachable':
    case 'rejected':
      return { notice: code };
    default:
      return { notice: 'unexpected' };
  }
}

/** Where the mailing service tells who unsubscribed; registered there when it is connected. */
export function mailingWebhookUrl(appUrl: string, tenantId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/api/webhooks/mailing/${tenantId}`;
}

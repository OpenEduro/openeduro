/**
 * - `key-required`: no key was given and none is saved for this account;
 * - `list-required`: ActiveCampaign needs one of its lists;
 * - the rest as `ProviderErrorCode`.
 */
export type MailingErrorCode =
  'key-required' | 'list-required' | 'invalid-credentials' | 'rejected' | 'unreachable';

export class MailingError extends Error {
  readonly code: MailingErrorCode;

  constructor(code: MailingErrorCode) {
    super(`Mailing error: ${code}`);
    this.name = 'MailingError';
    this.code = code;
  }
}

import type { ProviderSecret } from './rules';

/**
 * Refusals of the invoicing module's functions; screens show the `invoicing` messages `errors.<code>`:
 * - `credentials-required`: the service needs these keys the first time (`fields`);
 * - `invalid-credentials`: the service refused the keys;
 * - `unreachable`: the service did not answer;
 * - `rate-exists`: a VAT rate with this code exists (built-in or custom);
 * - `rate-in-use`: the rate is the platform's default;
 * - `unknown-rate`: no such custom rate (built-in rates cannot be deleted);
 * - `too-many-rates`: the platform has the most custom rates it may;
 * - `not-found`: no such document on this platform;
 * - `not-retryable`: the document neither failed nor failed to be e-mailed;
 * - `confirmation-required`: the service may have created the document (`unconfirmed`): the creator confirms they
 *   checked in the service that it was not, then retries with `confirmed`;
 * - `already-invoiced`: the order's billing data cannot change once it has a document;
 * - `person-only`: an unregistered seller issues bills to persons only: no company's billing data.
 */
export type InvoicingErrorCode =
  | 'credentials-required'
  | 'invalid-credentials'
  | 'unreachable'
  | 'rate-exists'
  | 'rate-in-use'
  | 'unknown-rate'
  | 'too-many-rates'
  | 'not-found'
  | 'not-retryable'
  | 'confirmation-required'
  | 'already-invoiced'
  | 'person-only';

export class InvoicingError extends Error {
  readonly code: InvoicingErrorCode;
  readonly fields: readonly ProviderSecret[];

  constructor(code: InvoicingErrorCode, fields: readonly ProviderSecret[] = []) {
    super(`Invoicing error: ${code}`);
    this.name = 'InvoicingError';
    this.code = code;
    this.fields = fields;
  }
}

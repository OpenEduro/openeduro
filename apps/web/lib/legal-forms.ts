// Browser-safe: the checkout forms and the settings form import this file. Messages live under `web.legal` and
// `web.settings.legal`; the consents module checks everything again (ADR 0042).
import {
  LEGAL_ADDRESS_MAX,
  LEGAL_DOCUMENTS,
  legalAddressProblem,
  type LegalDocument,
  type LegalLink,
} from '@openeduro/consents/rules';

/** Which sentence the buyer accepts: it names only the documents the creator set. */
export function agreementOf(links: readonly LegalLink[]): 'both' | LegalDocument | null {
  const [first, second] = links;
  return second ? 'both' : (first?.document ?? null);
}

export type LegalValues = Record<LegalDocument, string>;
export type LegalErrorKey = 'tooLong' | 'address' | 'unpublished';
export type LegalErrors = Partial<
  Record<LegalDocument, { key: LegalErrorKey; values?: Record<string, number> }>
>;

export function legalErrors(values: LegalValues): LegalErrors {
  const errors: LegalErrors = {};
  for (const document of LEGAL_DOCUMENTS) {
    const problem = legalAddressProblem(values[document]);
    if (problem === 'tooLong')
      errors[document] = { key: problem, values: { max: LEGAL_ADDRESS_MAX } };
    else if (problem) errors[document] = { key: problem };
  }
  return errors;
}

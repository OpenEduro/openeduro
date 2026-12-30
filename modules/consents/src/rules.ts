// Browser-safe: the settings form and the checkout import this file.

export const LEGAL_DOCUMENTS = ['terms', 'privacy'] as const;
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

export const CONSENT_KINDS = ['terms', 'withdrawal', 'marketing'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
export const CONSENT_SOURCES = ['checkout', 'free-claim', 'account'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export const LEGAL_ADDRESS_MAX = 500;
export const CONSENT_TEXT_MAX = 1000;

/** The addresses the creator set: `https://…`, or the path of a page of the platform. */
export type LegalAddresses = Record<LegalDocument, string | null>;
export const NO_LEGAL_ADDRESSES: LegalAddresses = { terms: null, privacy: null };

/** A document with the full address it was shown with. */
export interface LegalLink {
  document: LegalDocument;
  url: string;
}

/** Whether the address is a page of the platform. `//host` and `/\host` lead elsewhere in a browser. */
export const isPagePath = (address: string): boolean => /^\/(?![/\\])[^\s?#\\]*$/.test(address);

/** Why the address cannot be used, or null. An empty one is no link and is fine. */
export function legalAddressProblem(raw: string): 'tooLong' | 'address' | null {
  const address = raw.trim();
  if (address === '') return null;
  if (address.length > LEGAL_ADDRESS_MAX) return 'tooLong';
  if (isPagePath(address)) return null;
  // `new URL` drops line breaks and tabs inside an address; what is stored must be what was checked.
  if (/\s/.test(address) || !URL.canParse(address)) return 'address';
  const url = new URL(address);
  return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.')
    ? null
    : 'address';
}

/** The set documents with full addresses, a page's on the platform's `origin`; terms first. */
export function legalLinksOn(origin: string, addresses: LegalAddresses): LegalLink[] {
  return LEGAL_DOCUMENTS.flatMap((document) => {
    const address = addresses[document];
    if (!address) return [];
    return [{ document, url: isPagePath(address) ? `${origin}${address}` : address }];
  });
}

/** Names the documents of a page shown to a buyer, to notice that they changed meanwhile. */
export const legalKey = (links: readonly LegalLink[]): string =>
  links.map(({ document, url }) => `${document} ${url}`).join('\n');

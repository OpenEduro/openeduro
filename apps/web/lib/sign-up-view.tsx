import type { PageOffer } from '@openeduro/app';
import { legalKey, type LegalDocument, type LegalLink } from '@openeduro/consents/rules';
import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import { NAME_MAX } from './checkout-forms';
import { agreementOf } from './legal-forms';

const MESSAGES = {
  pl: { freeClaim: pl.freeClaim, checkout: pl.checkout, legal: pl.legal },
  en: { freeClaim: en.freeClaim, checkout: en.checkout, legal: en.legal },
};

/** A product anyone may take now by leaving an email: free and available; a course is never one (ADR 0044, D1). */
export const isFreeProduct = (offer: PageOffer): boolean =>
  offer.kind !== 'course' && offer.price?.amount === 0;

/** The form of a page's free product (ADR 0044) in the page's language, with the creator's documents (ADR 0042). */
export function signUpView(
  offer: PageOffer,
  {
    language,
    platform,
    links,
  }: { language: 'pl' | 'en'; platform: string; links: readonly LegalLink[] },
): SignUpView {
  const translator = { locale: language, messages: MESSAGES[language] };
  const t = createTranslator({ ...translator, namespace: 'freeClaim' });
  const tCheckout = createTranslator({ ...translator, namespace: 'checkout' });
  const tLegal = createTranslator({ ...translator, namespace: 'legal' });
  const agreement = agreementOf(links);
  // In a new tab: the visitor keeps what they typed.
  const link = (document: LegalDocument) =>
    function DocumentLink(chunks: ReactNode) {
      return (
        <a
          key={document}
          href={links.find((each) => each.document === document)?.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {chunks}
          <span className="oe-visually-hidden"> {tLegal('newTab')}</span>
        </a>
      );
    };
  // The form puts the typed address in its place.
  const email = '{email}';
  return {
    closed: isFreeProduct(offer) ? null : t('closed'),
    agreement: agreement
      ? tLegal.rich(`agree.${agreement}`, { terms: link('terms'), privacy: link('privacy') })
      : null,
    marketing: tLegal('marketing', { platform }),
    legalKey: legalKey(links),
    texts: {
      title: t('title'),
      name: tCheckout('name'),
      email: tCheckout('email'),
      submit: t('submit'),
      errors: {
        required: tCheckout('errors.required'),
        email: tCheckout('errors.email'),
        maxLength: tCheckout('errors.maxLength', { max: NAME_MAX }),
        terms: tCheckout('errors.terms'),
      },
      notices: {
        tooMany: t('notices.tooMany'),
        changed: t('closed'),
        notForSale: t('closed'),
        legalChanged: t('notices.legalChanged'),
      },
      unexpected: t('notices.unexpected'),
      done: {
        confirm: { title: t('done.confirm.title'), text: t('done.confirm.text', { email }) },
        granted: { title: t('done.granted.title'), text: t('done.granted.text', { email }) },
      },
    },
  };
}

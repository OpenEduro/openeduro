import { consentsOf, type TickedTexts } from '@openeduro/app';
import { getLegalLinks, legalLinksOn, type LegalLink } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { createTranslator } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import { getAuth } from './auth';
import { getOrm } from './db';
import { agreementOf } from './legal-forms';
import type { StudentPlatform } from './student-platform';

/** The creator's terms and privacy policy with full addresses (ADR 0042); none for a closed platform. */
export const legalLinks = cache(
  async ({ platform, closed }: StudentPlatform): Promise<LegalLink[]> => {
    if (closed) return [];
    const addresses = await withTenant(await getOrm(), platform.id, (em) =>
      getLegalLinks({ em, tenantId: platform.id }),
    );
    return legalLinksOn(getAuth().studentAreaOrigin(platform), addresses);
  },
);

const MESSAGES = { pl: { legal: pl.legal }, en: { legal: en.legal } };

/** What `tickedTexts` needs of a translator. */
interface LegalTexts {
  agreement: (kind: NonNullable<ReturnType<typeof agreementOf>>) => string;
  marketing: (platform: string) => string;
}

const plain = (chunks: string) => chunks;

/**
 * The consents' texts exactly as they were shown: by the request's messages (with the platform's own translations), or
 * for the form of a built page by the shipped ones in the page's language (`sign-up-view.tsx`, ADR 0044).
 */
async function legalTexts(page?: 'pl' | 'en'): Promise<LegalTexts> {
  if (page) {
    const t = createTranslator({ locale: page, messages: MESSAGES[page], namespace: 'legal' });
    return {
      agreement: (kind) => t.markup(`agree.${kind}`, { terms: plain, privacy: plain }),
      marketing: (platform) => t('marketing', { platform }),
    };
  }
  const t = await getTranslations('web.legal');
  return {
    agreement: (kind) => t.markup(`agree.${kind}`, { terms: plain, privacy: plain }),
    marketing: (platform) => t('marketing', { platform }),
  };
}

/** The texts the person ticked, as the page showed them in their language: what is kept as the proof. */
export async function tickedTexts(
  ticked: { terms: boolean; waiver: boolean; marketing: boolean },
  links: readonly LegalLink[],
  platform: string,
  page?: 'pl' | 'en',
): Promise<TickedTexts> {
  const texts = await legalTexts(page);
  const tCheckout = await getTranslations('web.checkout');
  const agreement = agreementOf(links);
  return {
    terms: ticked.terms && agreement ? texts.agreement(agreement) : null,
    withdrawal: ticked.waiver ? tCheckout('waiver') : null,
    marketing: ticked.marketing ? texts.marketing(platform) : null,
  };
}

/** What the buyer of a meeting ticked: a service has its own words about the right to withdraw (ADR 0058). */
export async function bookingTexts(
  ticked: { terms: boolean; withdrawal: boolean; marketing: boolean },
  links: readonly LegalLink[],
  platform: string,
): Promise<TickedTexts> {
  const t = await getTranslations('web.booking.pay');
  return {
    ...(await tickedTexts({ ...ticked, waiver: false }, links, platform)),
    withdrawal: ticked.withdrawal ? t('withdrawal') : null,
  };
}

/** What a person ticked with a free product: no withdrawal waiver, as nothing is paid. */
export async function freeClaimConsents(
  ticked: { terms: boolean; marketing: boolean },
  links: readonly LegalLink[],
  platform: string,
  page?: 'pl' | 'en',
) {
  return consentsOf(await tickedTexts({ ...ticked, waiver: false }, links, platform, page), links);
}

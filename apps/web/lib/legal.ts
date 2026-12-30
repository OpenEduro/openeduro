import { consentsOf, type TickedTexts } from '@openeduro/app';
import { getLegalLinks, legalLinksOn, type LegalLink } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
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

/** The texts the person ticked, as the page showed them in their language: what is kept as the proof. */
export async function tickedTexts(
  ticked: { terms: boolean; waiver: boolean; marketing: boolean },
  links: readonly LegalLink[],
  platform: string,
): Promise<TickedTexts> {
  const t = await getTranslations('web.legal');
  const tCheckout = await getTranslations('web.checkout');
  const agreement = agreementOf(links);
  const plain = (chunks: string) => chunks;
  return {
    terms:
      ticked.terms && agreement
        ? t.markup(`agree.${agreement}`, { terms: plain, privacy: plain })
        : null,
    withdrawal: ticked.waiver ? tCheckout('waiver') : null,
    marketing: ticked.marketing ? t('marketing', { platform }) : null,
  };
}

/** What a person ticked with a free product: no withdrawal waiver, as nothing is paid. */
export async function freeClaimConsents(
  ticked: { terms: boolean; marketing: boolean },
  links: readonly LegalLink[],
  platform: string,
) {
  return consentsOf(await tickedTexts({ ...ticked, waiver: false }, links, platform), links);
}

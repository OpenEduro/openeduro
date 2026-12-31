import { saleItems, studentBrand, type CatalogRef } from '@openeduro/app';
import { holdConsents, legalKey, recordConsents } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { FALLBACK_BRAND_COLOR, freeClaimEmail } from '@openeduro/email';
import { ProductError, grantFreeProduct, requestFreeClaim } from '@openeduro/products';
import { getAuth } from './auth';
import { getBus } from './bus';
import { checkoutErrors, type CheckoutErrors, type CheckoutNotice } from './checkout-forms';
import { takeClaim } from './claim-limit';
import { getOrm } from './db';
import { freeClaimConsents, legalLinks } from './legal';
import { getMailer } from './mailer';
import type { StudentPlatform } from './student-platform';

export type FreeClaimResult =
  | { ok: true; status: 'confirm' | 'granted' }
  | { ok: false; fields: CheckoutErrors }
  | { ok: false; notice: CheckoutNotice | 'tooMany' };

export interface FreeClaimRequest {
  refs: readonly CatalogRef[];
  values: { email: string; name: string; terms: boolean; marketing: boolean; legalKey: string };
  /** The language of the form: the emails', and the one the kept consents were shown in. */
  locale: string;
  /** The client of the request, for the limits (`clientOf`). */
  client: string;
  /** The form is a page's of the builder, in the platform's language, not the visitor's (ADR 0044). */
  pageLanguage?: 'pl' | 'en';
}

/**
 * Free products for a person who leaves an email (D7, ADR 0032), from the cart or a page's form (ADR 0044): no payment.
 * A product asking for a confirmation (double opt-in, the default) is emailed as a link; the others open at once to the
 * person with this email (a new student account, or theirs), whose access email brings the sign-in link. The answer
 * never tells whether the email had an account. Limited per email (products module) and per client.
 */
export async function claimFree(
  area: StudentPlatform,
  { refs, values, locale, client, pageLanguage }: FreeClaimRequest,
): Promise<FreeClaimResult> {
  const documents = await legalLinks(area);
  if (values.legalKey !== legalKey(documents)) return { ok: false, notice: 'legalChanged' };
  const fields = checkoutErrors(
    { ...values, plan: 'once', waiver: true },
    { installments: null, legal: documents.length > 0 },
  );
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!takeClaim(client)) {
    return { ok: false, notice: 'tooMany' };
  }
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const email = values.email.trim().toLowerCase();
  const name = values.name.trim();
  try {
    const cart = await withTenant(orm, tenantId, (em) => saleItems({ em, tenantId }, refs));
    if (cart.unavailable.length > 0) return { ok: false, notice: 'changed' };
    if (
      cart.items.length === 0 ||
      cart.items.some((item) => item.kind !== 'product' || item.amount > 0)
    ) {
      return { ok: false, notice: 'notForSale' };
    }
    const auth = getAuth();
    const origin = auth.studentAreaOrigin(area.platform);
    const links: { title: string; url: string }[] = [];
    // Each product once, however often the cart names it.
    const items = cart.items.filter(
      (item, index) => cart.items.findIndex((other) => other.refId === item.refId) === index,
    );
    const given = {
      locale,
      source: 'free-claim' as const,
      consents: await freeClaimConsents(values, documents, area.platform.name, pageLanguage),
    };
    let recorded = false;
    for (const item of items) {
      const claim = await withTenant(orm, tenantId, async (em) => {
        const requested = await requestFreeClaim(
          { em, tenantId },
          { productId: item.refId, email, name, now: new Date() },
        );
        // Nobody proved this email is theirs yet: the consents count once the link is confirmed (ADR 0042, D7).
        if (requested.status === 'confirm') {
          await holdConsents({ em, tenantId }, { ...given, token: requested.token });
        }
        return requested;
      });
      if (claim.status === 'confirm') {
        links.push({
          title: item.title,
          url: `${origin}/checkout/confirm?token=${encodeURIComponent(claim.token)}`,
        });
        continue;
      }
      const { userId } = await auth.ensureStudent(tenantId, email);
      const bus = await getBus();
      await withTenant(orm, tenantId, async (em) => {
        await grantFreeProduct({ em, tenantId }, bus, { productId: item.refId, userId });
        // Once for the cart, however many products open at once.
        if (!recorded) await recordConsents({ em, tenantId }, bus, { ...given, userId });
      });
      recorded = true;
    }
    // One email for the whole cart, whatever it holds.
    if (links.length > 0) {
      // The claims exist already: a failed brand lookup sends the email with the default accent rather than failing.
      const brand = await withTenant(orm, tenantId, (em) => studentBrand({ em, tenantId })).catch(
        () => ({ color: FALLBACK_BRAND_COLOR, seller: null }),
      );
      await getMailer().send(
        freeClaimEmail({
          locale: locale === 'en' ? 'en' : 'pl',
          to: email,
          brand: { platform: area.platform.name, ...brand },
          name,
          items: links,
        }),
      );
    }
    return { ok: true, status: links.length > 0 ? 'confirm' : 'granted' };
  } catch (error) {
    if (error instanceof ProductError && error.code === 'too-many-claims') {
      return { ok: false, notice: 'tooMany' };
    }
    console.error('A free claim failed:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, notice: 'unexpected' };
  }
}

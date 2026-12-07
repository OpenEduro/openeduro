import { checkoutBillingOffer } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import type { BillingOffer } from '@openeduro/invoicing';
import { paymentSettings } from '@openeduro/payments';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../lib/db';
import { studentPlatform } from '../../../../lib/student-platform';
import { CartCheckout } from './cart';
import { CheckoutBillingOffer } from './checkout-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.checkout');
  return { title: t('cart.title') };
}

/**
 * What "Kupuję jako" offers on the platform (PLAN 3 invoicing, ADR 0033), decided by invoicing for the seller; null
 * when it cannot be read: the form then asks for no billing data and nothing is issued.
 */
async function billingOfferOf(tenantId: string): Promise<BillingOffer | null> {
  try {
    return await withTenant(await getOrm(), tenantId, (em) =>
      checkoutBillingOffer({ em, tenantId }),
    );
  } catch (error) {
    console.error(
      'Reading the billing offer failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

/**
 * Mockup Checkout as one cart for everything (PLAN 3, ADR 0032) on the platform's address: the buyer's details, then
 * Stripe's payment form for the whole cart. The billing data ("Kupuję jako") is invoicing's (ADR 0033); coupons,
 * offers in the cart and the creator's legal links come with their PLAN items.
 */
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const area = await studentPlatform();
  const tenantId = area.platform.id;
  const { state } = await withTenant(await getOrm(), tenantId, (em) =>
    paymentSettings({ em, tenantId }),
  );
  const billingOffer = await billingOfferOf(tenantId);
  const add = (await searchParams).add;
  const t = await getTranslations('web.checkout');
  return (
    <>
      <h1 className="text-2xl font-semibold">{t('heading')}</h1>
      <CheckoutBillingOffer billingOffer={billingOffer}>
        <CartCheckout
          add={(Array.isArray(add) ? add[0] : add) ?? null}
          ready={state === 'connected'}
          platformName={area.platform.name}
        />
      </CheckoutBillingOffer>
    </>
  );
}

import { withTenant } from '@openeduro/db';
import { paymentSettings } from '@openeduro/payments';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../lib/db';
import { studentPlatform } from '../../../../lib/student-platform';
import { CartCheckout } from './cart';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.checkout');
  return { title: t('cart.title') };
}

/**
 * Mockup Checkout as one cart for everything (PLAN 3, ADR 0032) on the platform's address: the buyer's details, then
 * Stripe's payment form for the whole cart. Coupons, offers in the cart, invoices and the creator's legal links come
 * with their PLAN items.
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
  const add = (await searchParams).add;
  const t = await getTranslations('web.checkout');
  return (
    <>
      <h1 className="text-2xl font-semibold">{t('heading')}</h1>
      <CartCheckout
        add={(Array.isArray(add) ? add[0] : add) ?? null}
        ready={state === 'connected'}
        platformName={area.platform.name}
      />
    </>
  );
}

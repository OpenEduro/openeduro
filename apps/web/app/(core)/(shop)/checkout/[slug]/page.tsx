import { coursePrice } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { paymentSettings } from '@openeduro/payments';
import { installmentAmounts } from '@openeduro/payments/rules';
import { Alert } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../lib/db';
import { courseBySlug } from '../../../../../lib/learning';
import { formatMoney } from '../../../../../lib/price-forms';
import { studentPlatform } from '../../../../../lib/student-platform';
import { CheckoutForm } from './checkout-form';

type Params = Promise<{ slug: string }>;

/**
 * The course the address sells: published, not private, with a price; null otherwise (the page is not found), and
 * whether the platform takes payments now.
 */
const loadSale = cache(async (slug: string) => {
  const area = await studentPlatform();
  if (area.closed) return null;
  const tenantId = area.platform.id;
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const course = await courseBySlug(context, slug);
    const sale = course ? await coursePrice(context, course.id) : null;
    if (!sale?.price || sale.status !== 'published' || sale.visibility === 'private') return null;
    const { state } = await paymentSettings(context);
    return {
      sale: { ...sale, price: sale.price },
      ready: state === 'connected',
      platformName: area.platform.name,
    };
  });
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await loadSale((await params).slug);
  const t = await getTranslations('web.checkout');
  return { title: found ? t('title', { course: found.sale.title }) : t('notFound') };
}

/**
 * Mockup Checkout (PLAN 3, ADR 0030) on the platform's address: the buyer's details, then Stripe's payment form
 * (card, wallets, BLIK and Przelewy24 as Stripe takes them for the account), with the order's summary. Coupons, offers
 * in the cart, invoices and the creator's legal links come with their PLAN items.
 */
export default async function CheckoutPage({ params }: { params: Params }) {
  const { slug } = await params;
  const found = await loadSale(slug);
  if (!found) notFound();
  const { sale, ready, platformName } = found;
  const t = await getTranslations('web.checkout');
  const locale = await getLocale();
  const money = (minor: number) => formatMoney(minor, sale.price.currency, locale);
  const { installments } = sale.price;
  const [first = 0, rest = 0] = installments
    ? installmentAmounts(sale.price.amount, installments)
    : [];
  return (
    <>
      <h1 className="text-2xl font-semibold">{t('heading')}</h1>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        {ready ? (
          <CheckoutForm
            slug={slug}
            installments={
              installments ? { count: installments, first: money(first), rest: money(rest) } : null
            }
            total={money(sale.price.amount)}
          />
        ) : (
          <Alert tone="info">{t('notReady')}</Alert>
        )}
        <section
          aria-labelledby="checkout-summary"
          // Below lg the summary comes first: what is bought and its price, before the form.
          className="order-first flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:order-none"
        >
          <h2 id="checkout-summary" className="text-lg font-semibold">
            {t('summary')}
          </h2>
          <div className="flex flex-col gap-1">
            <p className="font-medium">{sale.title}</p>
            <p className="text-sm text-text-secondary">
              {sale.accessDays === null
                ? t('accessLifetime')
                : t('accessDays', { days: sale.accessDays })}
            </p>
          </div>
          <dl className="flex flex-col gap-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between gap-4">
              <dt>{t('course')}</dt>
              <dd className="flex gap-2">
                {sale.price.compareAt ? (
                  <s className="text-text-secondary">
                    <span className="sr-only">{t('compareAt')} </span>
                    {money(sale.price.compareAt)}
                  </s>
                ) : null}
                {money(sale.price.amount)}
              </dd>
            </div>
            <div className="flex justify-between gap-4 text-base font-semibold">
              <dt>{t('total')}</dt>
              <dd>{money(sale.price.amount)}</dd>
            </div>
          </dl>
          {installments ? (
            <p className="text-sm text-text-secondary">
              {t('installmentsSummary', {
                count: installments,
                first: money(first),
                rest: money(rest),
              })}
            </p>
          ) : null}
          <p className="text-sm text-text-secondary">{t('seller', { platform: platformName })}</p>
        </section>
      </div>
    </>
  );
}

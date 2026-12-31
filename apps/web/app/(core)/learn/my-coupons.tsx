import { studentCoupons } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { Button, Link } from '@openeduro/ui';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { checkoutHref } from '../../../lib/cart';
import { discountLabel } from '../../../lib/coupon-forms';
import { getOrm } from '../../../lib/db';

/**
 * "Twoje kupony" on the student's home (ADR 0053): the codes given to them alone, with what each is for and until
 * when. "Użyj" opens the cart with the code, and with the item when the code is for one. Nothing shows without codes.
 */
export async function MyCoupons({
  tenantId,
  userId,
  timeZone,
}: {
  tenantId: string;
  userId: string;
  timeZone: string;
}) {
  const coupons = await withTenant(await getOrm(), tenantId, (em) =>
    studentCoupons({ em, tenantId }, userId),
  );
  if (coupons.length === 0) return null;
  const t = await getTranslations('web.learn.coupons');
  const format = await getFormatter();
  const locale = await getLocale();
  return (
    <section aria-labelledby="my-coupons" className="flex flex-col gap-4">
      <h2 id="my-coupons" className="text-lg font-medium">
        {t('title')}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {coupons.map((coupon) => {
          const [item, ...others] = coupon.items;
          return (
            <li
              key={coupon.code}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-medium text-pretty">
                  {t('discount', {
                    discount: discountLabel(coupon, locale),
                    scope:
                      coupon.appliesTo === 'items'
                        ? format.list(coupon.items.map(({ title }) => title))
                        : t(`appliesTo.${coupon.appliesTo}`),
                  })}
                </h3>
                <p className="font-mono">{coupon.code}</p>
                {coupon.endsAt ? (
                  <p className="text-sm text-text-secondary">
                    {t('until', {
                      date: format.dateTime(coupon.endsAt, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone,
                      }),
                    })}
                  </p>
                ) : null}
              </div>
              <Button asChild>
                <Link
                  href={checkoutHref({
                    coupon: coupon.code,
                    ...(item && others.length === 0 ? { add: item } : {}),
                  })}
                  aria-label={t('useCode', { code: coupon.code })}
                >
                  {t('use')}
                </Link>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

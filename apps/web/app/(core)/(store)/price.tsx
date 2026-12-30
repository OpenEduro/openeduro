import type { StorefrontPrice } from '@openeduro/app';
import { cn } from '@openeduro/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../../../lib/price-forms';

/** What the item costs now, with the price before a reduction; "free" for 0. */
export async function Price({ price, large = false }: { price: StorefrontPrice; large?: boolean }) {
  const t = await getTranslations('web.store');
  const locale = await getLocale();
  return (
    <p className={cn('flex flex-wrap items-baseline gap-x-2 tabular-nums', large && 'text-2xl')}>
      <strong className="font-semibold">
        {price.amount === 0 ? t('free') : formatMoney(price.amount, price.currency, locale)}
      </strong>
      {price.compareAt !== null && price.compareAt > price.amount ? (
        <span className="text-sm text-text-secondary">
          <span className="sr-only">{t('compareAt')} </span>
          <s>{formatMoney(price.compareAt, price.currency, locale)}</s>
        </span>
      ) : null}
    </p>
  );
}

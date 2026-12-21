'use client';

import { Badge } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { formatMoney } from '../../../../../../lib/price-forms';
import type { PriceSummary } from '../../../../../../lib/product-forms';

/** "Tak zobaczy to kupujący" (ADR 0035): the price now, struck-through price, discount and installment. */
export function PricePreview({
  summary,
  currency,
}: {
  summary: PriceSummary | null;
  currency: string;
}) {
  const t = useTranslations('web.products.editor.preview');
  const locale = useLocale();
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const titleId = useId();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="flex flex-col gap-1 rounded-lg border border-border bg-background p-3"
      aria-live="polite"
    >
      <span id={titleId} className="text-xs font-medium text-text-secondary">
        {t('title')}
      </span>
      {summary === null ? (
        <span className="text-sm text-text-secondary">{t('none')}</span>
      ) : (
        <>
          <span className="flex flex-wrap items-baseline gap-2">
            <strong className="text-xl tabular-nums">
              {summary.amount === 0 ? t('free') : money(summary.amount)}
            </strong>
            {summary.compareAt !== null ? (
              <>
                <s className="text-sm text-text-secondary tabular-nums">
                  <span className="sr-only">{t('was')} </span>
                  {money(summary.compareAt)}
                </s>
                <Badge variant="success">−{summary.discountPercent}%</Badge>
              </>
            ) : null}
            {summary.promo ? <Badge variant="info">{t('promo')}</Badge> : null}
          </span>
          {summary.installment ? (
            <span className="text-sm text-text-secondary tabular-nums">
              {t('installments', {
                count: summary.installment.count,
                amount: money(summary.installment.amount),
              })}
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}

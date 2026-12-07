'use client';

import type { VatRate } from '@openeduro/invoicing/rules';
import { useTranslations } from 'next-intl';

/** How a VAT rate reads in the settings (PLAN 3 invoicing, ADR 0033): `23%`, `zw (zwolnione z VAT)`, `8,5% · kod 8.5`. */
export function useRateLabel(): (rate: VatRate) => string {
  const t = useTranslations('web.settings.invoicing.rates');
  return (rate) => {
    if (rate.percent === null) return t('exempt');
    return rate.builtIn
      ? t('percent', { percent: rate.percent })
      : t('custom', { percent: rate.percent, code: rate.code });
  };
}

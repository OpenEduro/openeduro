'use client';

import { Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { payInstallmentAction } from './actions';

/** Opens Stripe's page to pay the overdue installment, with any card. */
export function PayInstallmentButton({ orderId, number }: { orderId: string; number: number }) {
  const t = useTranslations('web.learn.purchases');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<'paid' | 'unexpected'>();

  async function pay() {
    if (pending) return;
    setPending(true);
    setFailure(undefined);
    const answer = await payInstallmentAction(orderId).catch(
      () => ({ failure: 'unexpected' }) as const,
    );
    if ('url' in answer) {
      window.location.assign(answer.url);
      return;
    }
    setPending(false);
    setFailure(answer.failure);
  }

  return (
    <>
      <Button
        onClick={pay}
        aria-disabled={pending || undefined}
        aria-label={t('payFor', { number })}
      >
        {t('pay')}
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {failure ? t(`payFailure.${failure}`) : null}
      </p>
    </>
  );
}

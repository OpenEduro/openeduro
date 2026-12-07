'use client';

import { Button, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { confirmFreeClaimAction } from '../actions';

/** "Potwierdź": the claim opens only on this press, never on the link alone (mail scanners open links). */
export function ConfirmClaim({ token }: { token: string }) {
  const t = useTranslations('web.freeClaim.confirm');
  const [state, setState] = useState<'idle' | 'pending' | 'granted' | 'invalid'>('idle');
  // One confirmation at a time: a second press would find the claim used and say so.
  const sent = useRef(false);

  async function confirm() {
    if (sent.current) return;
    sent.current = true;
    setState('pending');
    setState(await confirmFreeClaimAction(token).catch(() => 'invalid' as const));
  }

  return (
    <section
      aria-labelledby="confirm-claim-title"
      className="mx-auto flex w-full max-w-150 flex-col gap-4 rounded-xl border border-border bg-surface p-6 sm:p-8"
    >
      <h1 id="confirm-claim-title" className="text-2xl font-semibold">
        {state === 'granted' ? t('granted') : t('title')}
      </h1>
      <p role="status">
        {state === 'granted' ? t('grantedText') : state === 'invalid' ? t('invalid') : t('text')}
      </p>
      {state === 'granted' ? (
        <Button asChild className="self-start">
          <Link href="/learn">{t('toProducts')}</Link>
        </Button>
      ) : state !== 'invalid' ? (
        <Button
          className="self-start"
          onClick={() => void confirm()}
          aria-disabled={state === 'pending' || undefined}
        >
          {t('button')}
        </Button>
      ) : null}
    </section>
  );
}

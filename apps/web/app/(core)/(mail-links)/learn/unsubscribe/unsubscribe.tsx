'use client';

import { Alert, Button, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { unsubscribeAction } from './actions';

type State = 'working' | Awaited<ReturnType<typeof unsubscribeAction>>;

/** Takes the person off as the page opens, and says how that went. */
export function Unsubscribe({ noticeId }: { noticeId: string }) {
  const t = useTranslations('web.learn.unsubscribe');
  const [state, setState] = useState<State>('working');
  const started = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  function retry() {
    // The button that had the focus goes away while it works.
    heading.current?.focus();
    setState('working');
    unsubscribeAction(noticeId).then(setState, () => setState('failed'));
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    unsubscribeAction(noticeId).then(setState, () => setState('failed'));
  }, [noticeId]);

  return (
    <div className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold">
        {t('title')}
      </h1>
      <div role="status" className="flex flex-col gap-2">
        {state === 'working' ? <p>{t('working')}</p> : null}
        {state === 'done' ? (
          <>
            <p className="font-medium">{t('done')}</p>
            <p className="text-text-secondary">{t('doneHint')}</p>
          </>
        ) : null}
        {state === 'bad-link' ? <p>{t('badLink')}</p> : null}
      </div>
      {state === 'failed' ? (
        <>
          <Alert tone="error">{t('failed')}</Alert>
          <Button className="self-start" onClick={retry}>
            {t('retry')}
          </Button>
        </>
      ) : null}
      {state === 'done' || state === 'bad-link' ? (
        <Link href="/learn/account" className="self-start underline underline-offset-2">
          {t('account')}
        </Link>
      ) : null}
    </div>
  );
}

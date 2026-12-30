'use client';

import type { AccountDeletionRefusal } from '@openeduro/app';
import { Alert, Button, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { deleteAccountAction } from '../actions';

export function ConfirmDeletion({
  token,
  email,
  platform,
}: {
  token: string;
  email: string;
  platform: string;
}) {
  const t = useTranslations('web.learn.settings.delete');
  const [pending, setPending] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [failure, setFailure] = useState<AccountDeletionRefusal | 'unexpected'>();
  const heading = useRef<HTMLHeadingElement>(null);

  // The button that had the focus is gone.
  useEffect(() => {
    if (deleted) heading.current?.focus();
  }, [deleted]);

  async function remove() {
    if (pending) return;
    setPending(true);
    setFailure(undefined);
    const answer = await deleteAccountAction(token).catch(
      () => ({ ok: false, failure: 'unexpected' }) as const,
    );
    setPending(false);
    if (answer.ok) setDeleted(true);
    else setFailure(answer.failure);
  }

  return (
    <div className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t(deleted ? 'deleted' : 'confirmTitle')}
      </h1>
      {deleted ? (
        <p className="text-text-secondary">{t('deletedDescription', { platform })}</p>
      ) : (
        <>
          <p className="text-text-secondary">{t('confirmDescription', { email, platform })}</p>
          <p className="text-text-secondary">{t('warning')}</p>
          {failure ? <Alert tone="error">{t(`failures.${failure}`)}</Alert> : null}
          <div className="flex flex-wrap gap-3">
            <Button variant="destructive" onClick={remove} aria-disabled={pending || undefined}>
              {t('confirm')}
            </Button>
            <Button asChild variant="outline">
              <Link href="/learn/account">{t('keep')}</Link>
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

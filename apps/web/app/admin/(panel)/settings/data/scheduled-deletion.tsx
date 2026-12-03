'use client';

import { Alert, Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { cancelPlatformDeletion } from './actions';

/** The notice of a scheduled deletion, with "Anuluj usunięcie" for the owner (ADR 0015). */
export function ScheduledDeletion({ dueAt, canCancel }: { dueAt: string; canCancel: boolean }) {
  const t = useTranslations('web.privacy');
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  async function cancel() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailed(false);
    const result = await cancelPlatformDeletion().catch(() => null);
    if (result?.ok) {
      // The whole panel opens again: a full load renders it without the deletion state.
      window.location.assign('/admin');
      return;
    }
    setFailed(true);
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Alert tone="error" className="w-full">
        {t('delete.scheduled', { date: new Date(dueAt) })}
      </Alert>
      {failed ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
      {canCancel ? (
        <Button variant="outline" onClick={cancel} aria-disabled={pending || undefined}>
          {t('delete.cancel')}
        </Button>
      ) : null}
    </div>
  );
}

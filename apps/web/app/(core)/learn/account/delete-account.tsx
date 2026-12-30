'use client';

import type { AccountDeletionRefusal } from '@openeduro/app';
import { Alert, Button, ConfirmDialog } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { requestDeletionAction } from './actions';

type Failure = AccountDeletionRefusal | 'unexpected';

/** "Usuń konto": the student types the word, then gets a link by email that confirms it (ADR 0041). */
export function DeleteAccount({ unpaidPlan, email }: { unpaidPlan: boolean; email: string }) {
  const t = useTranslations('web.learn.settings.delete');
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<Failure>();

  async function confirm() {
    setFailure(undefined);
    const answer = await requestDeletionAction().catch(
      () => ({ ok: false, failure: 'unexpected' }) as const,
    );
    if (!answer.ok) {
      setFailure(answer.failure);
      throw new Error('refused');
    }
    setSent(true);
  }

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1">{t(unpaidPlan ? 'failures.unpaid-plan' : 'description')}</p>
        {unpaidPlan ? null : (
          <Button
            variant="destructive"
            onClick={() => {
              setFailure(undefined);
              setOpen(true);
            }}
          >
            {t('open')}
          </Button>
        )}
      </div>
      {sent ? <Alert tone="success">{t('sent', { email })}</Alert> : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title={t('title')}
        description={t('warning')}
        confirmLabel={t('send')}
        cancelLabel={t('cancel')}
        closeLabel={t('close')}
        typeToConfirm={{ text: t('word'), label: t('type', { word: t('word') }) }}
        onConfirm={confirm}
      >
        {failure ? <Alert tone="error">{t(`failures.${failure}`)}</Alert> : null}
      </ConfirmDialog>
    </div>
  );
}

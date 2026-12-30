'use client';

import { Alert, Button, Checkbox, Dialog, useFocusFirstInvalid, useSnackbar } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { CancelNotice } from '../../../../../lib/plan-forms';
import { cancelPlanAction } from './actions';
import type { PlanRow } from './plan-list';

/**
 * "Anuluj raty" (mockup Subscriptions, ADR 0039): Stripe charges nothing more; "Odbierz dostęp" is ticked, and the
 * confirmation is required. No money goes back: a refund is made in the order.
 */
export function CancelPlanDialog({ row }: { row: PlanRow }) {
  const t = useTranslations('web.installments.cancel');
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      trigger={
        <Button variant="outline" size="sm" aria-label={t('openFor', { name: row.buyer.name })}>
          {t('open')}
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      title={t('title')}
      description={t('description', { name: row.buyer.name, items: row.items.join(', ') })}
      closeLabel={t('close')}
    >
      {open ? <CancelForm orderId={row.orderId} onClose={() => setOpen(false)} /> : null}
    </Dialog>
  );
}

function CancelForm({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const t = useTranslations('web.installments.cancel');
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [closeAccess, setCloseAccess] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<CancelNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const invalid = submitted && !confirm;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (!confirm) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await cancelPlanAction({ orderId, closeAccess, confirm }).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('done'));
      onClose();
      router.refresh();
      return;
    }
    setNotice(result?.notice ?? 'unexpected');
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-access`}
            className="mt-0.5"
            checked={closeAccess}
            aria-describedby={`${ids}-access-hint`}
            onCheckedChange={(state) => setCloseAccess(state === true)}
          />
          <label htmlFor={`${ids}-access`} className="text-sm">
            {t('closeAccess')}
          </label>
        </div>
        <p id={`${ids}-access-hint`} className="text-sm text-text-secondary">
          {t('closeAccessHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-confirm`}
            className="mt-0.5"
            checked={confirm}
            aria-required
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${ids}-confirm-error` : undefined}
            onCheckedChange={(state) => setConfirm(state === true)}
          />
          <label htmlFor={`${ids}-confirm`} className="text-sm">
            {t('confirm')}
          </label>
        </div>
        {invalid ? (
          <p id={`${ids}-confirm-error`} className="text-sm text-danger-foreground">
            {t('confirmRequired')}
          </p>
        ) : null}
      </div>
      <p
        role="note"
        className="rounded-lg bg-info-background px-3 py-2.5 text-sm text-info-foreground"
      >
        {t('info')}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('back')}
        </Button>
        <Button type="submit" variant="destructive" aria-disabled={pending || undefined}>
          {t('submit')}
        </Button>
      </div>
    </form>
  );
}

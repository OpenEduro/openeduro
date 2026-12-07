'use client';

import type { InvoicingProvider } from '@openeduro/invoicing/rules';
import { Alert, Button, Checkbox, Dialog, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import type { RetryNotice } from '../../../../../../lib/invoicing-forms';

/** The document "Ponów" asks about, kept while the dialog closes so its title does not empty. */
export interface RetryTarget {
  id: string;
  /** "Faktura bez numeru". */
  name: string;
  provider: InvoicingProvider;
}

/**
 * "Ponów" of a document the service may have created already (`unconfirmed`, PLAN 3 invoicing, ADR 0033): the creator
 * checks in the service that it was not, and confirms it, before it is created again; never twice by a click.
 */
export function ConfirmRetryDialog({
  target,
  open,
  notice,
  pending,
  onConfirm,
  onOpenChange,
  onCloseAutoFocus,
}: {
  target: RetryTarget | null;
  open: boolean;
  /** The retry's refusal, shown in the dialog. */
  notice: RetryNotice | undefined;
  pending: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.settings.invoicing.documents.confirm');
  const tDocuments = useTranslations('web.settings.invoicing.documents');
  const tInvoicing = useTranslations('invoicing');
  const ids = useId();
  const [checked, setChecked] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // Each opening starts unconfirmed.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChecked(false);
      setSubmitted(false);
    }
  }
  const error = submitted && !checked ? t('required') : undefined;
  const provider = target?.provider ?? 'other';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!checked) {
      focusFirstInvalid();
      return;
    }
    onConfirm();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title', { document: target?.name ?? '' })}
      description={t('description', { provider })}
      closeLabel={tDocuments('close')}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tDocuments('cancel')}
          </Button>
          <Button type="submit" form={`${ids}-form`} aria-disabled={pending || undefined}>
            {tDocuments('retry')}
          </Button>
        </>
      }
    >
      <form
        id={`${ids}-form`}
        ref={formRef}
        noValidate
        onSubmit={submit}
        aria-busy={pending || undefined}
        className="flex flex-col gap-3"
      >
        {notice ? (
          <Alert tone="error">
            {notice === 'unexpected'
              ? tDocuments('notices.unexpected')
              : tInvoicing(`errors.${notice}`)}
          </Alert>
        ) : null}
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${ids}-checked`}
              className="mt-0.5"
              checked={checked}
              aria-required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${ids}-checked-error` : undefined}
              onCheckedChange={(state) => setChecked(state === true)}
            />
            <label htmlFor={`${ids}-checked`} className="text-sm">
              {t('check', { provider })}
            </label>
          </div>
          {error ? (
            <p id={`${ids}-checked-error`} className="text-sm text-danger-foreground">
              {error}
            </p>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}

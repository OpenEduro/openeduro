'use client';

import type { VatRate } from '@openeduro/invoicing/rules';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  FormField,
  Input,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  vatRateErrors,
  type RateNotice,
  type VatRateErrors,
  type VatRateValues,
} from '../../../../../../lib/invoicing-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { addVatRateAction, deleteVatRateAction } from './invoicing-actions';
import { useRateLabel } from './rate-label';

/** A refusal's message: the module's own for its codes (`invoicing.errors`), the screen's for anything else. */
function useNoticeText(): (notice: RateNotice) => string {
  const t = useTranslations('web.settings.invoicing.rates');
  const tInvoicing = useTranslations('invoicing');
  return (notice) =>
    notice === 'unexpected' ? t('errors.unexpected') : tInvoicing(`errors.${notice}`);
}

/**
 * "Stawki VAT" (PLAN 3 invoicing, ADR 0033): the built-in Polish rates and the platform's own, which the owner or an
 * admin adds and deletes in dialogs; the default rate is chosen in "Dane do faktur" and cannot be deleted.
 */
export function VatRates({
  rates,
  defaultRate,
}: {
  rates: readonly VatRate[];
  defaultRate: string;
}) {
  const t = useTranslations('web.settings.invoicing.rates');
  const rateLabel = useRateLabel();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<VatRate | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // The dialogs have no trigger: they give the focus back to the button that opened them.
  const removeButton = useRef<HTMLElement | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label={t('list')} className="divide-y divide-border rounded-lg border border-border">
        {rates.map((rate) => (
          <li
            key={rate.code}
            className="flex min-h-12 items-center justify-between gap-3 px-4 py-2"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium tabular-nums">{rateLabel(rate)}</span>
              {rate.builtIn ? <Badge>{t('builtIn')}</Badge> : null}
              {rate.code === defaultRate ? <Badge variant="primary">{t('default')}</Badge> : null}
            </span>
            {rate.builtIn ? null : (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('removeLabel', { code: rate.code })}
                onClick={(event) => {
                  removeButton.current = event.currentTarget;
                  setRemoving(rate);
                }}
              >
                {t('remove')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button
        ref={addButton}
        variant="outline"
        className="self-start"
        onClick={() => setAdding(true)}
      >
        {t('add')}
      </Button>
      <AddRateDialog
        open={adding}
        onOpenChange={setAdding}
        rates={rates}
        returnFocus={() => addButton.current?.focus()}
      />
      <RemoveRateDialog
        rate={removing}
        onClose={() => setRemoving(null)}
        returnFocus={(removed) => {
          // The deleted rate's button is gone: the focus goes to "Dodaj stawkę".
          if (!removed && removeButton.current?.isConnected) removeButton.current.focus();
          else addButton.current?.focus();
        }}
      />
    </div>
  );
}

const EMPTY: VatRateValues = { code: '', percent: '' };

function AddRateDialog({
  open,
  onOpenChange,
  rates,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rates: readonly VatRate[];
  returnFocus: () => void;
}) {
  const t = useTranslations('web.settings.invoicing.rates');
  const tInvoicing = useTranslations('invoicing');
  const noticeText = useNoticeText();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(EMPTY);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<VatRateErrors>({});
  const [notice, setNotice] = useState<RateNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [wasOpen, setWasOpen] = useState(open);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // A new form each time it opens.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(EMPTY);
      setSubmitted(false);
      setServerErrors({});
      setNotice(undefined);
    }
  }
  const errors: VatRateErrors = {
    ...(submitted ? vatRateErrors(values, rates) : {}),
    ...serverErrors,
  };
  const errorText = (field: keyof VatRateValues) => {
    const error = errors[field];
    if (!error) return undefined;
    return error.key === 'rateExists'
      ? tInvoicing('errors.rate-exists')
      : t(`errors.${error.key}`, error.values);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(vatRateErrors(values, rates)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await addVatRateAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      onOpenChange(false);
      snackbar.show(t('added', { code: values.code.trim().toLowerCase() }));
      return;
    }
    const failure = result?.failure ?? { kind: 'notice', notice: 'unexpected' };
    if (failure.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure.notice);
  }

  const change = (field: keyof VatRateValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors({});
  };
  const codeError = errorText('code');
  const percentError = errorText('percent');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('addTitle')}
      description={t('addDescription')}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={`${ids}-form`} aria-disabled={pending || undefined}>
            {t('create')}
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
        className="flex flex-col gap-4"
      >
        {notice ? <Alert tone="error">{noticeText(notice)}</Alert> : null}
        <FormField
          id={`${ids}-code`}
          label={<RequiredLabel>{t('codeLabel')}</RequiredLabel>}
          hint={codeError ? undefined : t('codeHint')}
          error={codeError}
        >
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              value={values.code}
              onChange={(event) => change('code', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={`${ids}-percent`}
          label={<RequiredLabel>{t('percentLabel')}</RequiredLabel>}
          hint={percentError ? undefined : t('percentHint')}
          error={percentError}
        >
          {(field) => (
            <Input
              {...field}
              required
              inputMode="decimal"
              autoComplete="off"
              className="tabular-nums"
              value={values.percent}
              onChange={(event) => change('percent', event.target.value)}
            />
          )}
        </FormField>
      </form>
    </Dialog>
  );
}

function RemoveRateDialog({
  rate,
  onClose,
  returnFocus,
}: {
  rate: VatRate | null;
  onClose: () => void;
  /** The dialog has no trigger: it gives the focus back itself, told whether the rate was deleted. */
  returnFocus: (removed: boolean) => void;
}) {
  const t = useTranslations('web.settings.invoicing.rates');
  const noticeText = useNoticeText();
  const snackbar = useSnackbar();
  const [notice, setNotice] = useState<RateNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const removed = useRef(false);
  // The rate asked about stays while the dialog closes, so its title does not empty.
  const [shown, setShown] = useState(rate);
  const open = rate !== null;
  const [wasOpen, setWasOpen] = useState(open);
  // Each opening starts without the last one's refusal.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setNotice(undefined);
  }
  if (rate && rate !== shown) setShown(rate);
  const code = shown?.code ?? '';

  async function remove() {
    if (pendingRef.current || !rate) return;
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await deleteVatRateAction(rate.code).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      removed.current = true;
      onClose();
      snackbar.show(t('removed', { code }));
      return;
    }
    const failure = result && !result.ok ? result.failure : null;
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('removeTitle', { code })}
      description={t('removeDescription')}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const done = removed.current;
        removed.current = false;
        returnFocus(done);
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="destructive" onClick={remove} aria-disabled={pending || undefined}>
            {t('remove')}
          </Button>
        </>
      }
    >
      {notice ? <Alert tone="error">{noticeText(notice)}</Alert> : null}
    </Dialog>
  );
}

'use client';

import {
  Alert,
  Button,
  FormField,
  Input,
  SaveBar,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  stripeKeysErrors,
  type PaymentNotice,
  type StripeKeysErrors,
  type StripeKeysField,
  type StripeKeysValues,
} from '../../../../../../lib/payment-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { saveStripeKeysAction } from './actions';

const EMPTY: StripeKeysValues = { secretKey: '', publishableKey: '', webhookSecret: '' };
const FIELDS: readonly StripeKeysField[] = ['secretKey', 'publishableKey', 'webhookSecret'];

/**
 * A platform's own Stripe keys (ADR 0030), on an installation without a Connect platform: the three values from the
 * creator's Stripe dashboard, and the webhook address to paste there. Saved keys are never shown; all three are
 * entered again to replace them.
 */
export function StripeKeysForm({ saved, webhookUrl }: { saved: boolean; webhookUrl: string }) {
  const t = useTranslations('web.settings.payments.keys');
  const ids = useId();
  const snackbar = useSnackbar();
  const [values, setValues] = useState(EMPTY);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<StripeKeysErrors>({});
  const [notice, setNotice] = useState<PaymentNotice>();
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: StripeKeysErrors = {
    ...(submitted ? stripeKeysErrors(values) : {}),
    ...serverErrors,
  };

  function change(field: StripeKeysField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setDone(false);
    setServerErrors({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setDone(false);
    if (Object.keys(stripeKeysErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveStripeKeysAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setValues(EMPTY);
      setSubmitted(false);
      setDone(true);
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

  async function copy() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      snackbar.show(t('copied'));
    } catch {
      // Without clipboard access the address stays selectable in its field.
      snackbar.show(t('copyFailed'));
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby={`${ids}-title`}
      className="flex flex-col gap-4 border-t border-border pt-6"
    >
      <h3 id={`${ids}-title`} className="font-medium">
        {t('title')}
      </h3>
      <p className="text-sm text-text-secondary">{saved ? t('savedHint') : t('hint')}</p>
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      {FIELDS.map((field) => {
        const error = errors[field];
        return (
          <FormField
            key={field}
            id={`${ids}-${field}`}
            label={<RequiredLabel>{t(field)}</RequiredLabel>}
            hint={error ? undefined : t(`${field}Hint`)}
            error={error ? t(`errors.${error.key}`) : undefined}
          >
            {(props) => (
              <Input
                {...props}
                type={field === 'publishableKey' ? 'text' : 'password'}
                required
                autoComplete="off"
                spellCheck={false}
                value={values[field]}
                onChange={(event) => change(field, event.target.value)}
                className="font-mono"
              />
            )}
          </FormField>
        );
      })}
      <FormField id={`${ids}-webhook`} label={t('webhook')} hint={t('webhookHint')}>
        {(props) => (
          <span className="flex gap-2">
            <Input
              {...props}
              readOnly
              value={webhookUrl}
              onFocus={(event) => event.target.select()}
              className="font-mono"
            />
            <Button variant="outline" onClick={copy} className="shrink-0">
              {t('copy')}
            </Button>
          </span>
        )}
      </FormField>
      <SaveBar
        saveLabel={t('save')}
        extra={
          <span role="status" className="text-sm font-medium text-success-foreground">
            {done ? t('saved') : null}
          </span>
        }
      />
    </form>
  );
}

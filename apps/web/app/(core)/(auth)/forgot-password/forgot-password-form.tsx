'use client';

import { Alert, Button, FormField, Input } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { postAuth } from '../../../../lib/auth-client';
import { emailError, failureNotice, fieldErrorFor } from '../../../../lib/auth-forms';
import { NoticeAlert, RequiredLabel, useAuthForm, useErrorText } from '../form-kit';

/**
 * The ForgotPassword mockup. The answer is the same whether or not the address has an account (ADR 0009).
 * `newPasswordPath` is where the emailed reset link leads (the student area has its own); Better Auth adds
 * `?token=…` or `?error=INVALID_TOKEN`.
 */
export function ForgotPasswordForm({
  newPasswordPath = '/new-password',
}: {
  newPasswordPath?: string;
}) {
  const t = useTranslations('web.auth');
  const errorText = useErrorText();
  const form = useAuthForm({ email: '' }, (values) => ({ email: emailError(values.email) }));
  // When the last send succeeded (0: no confirmation shown). A new value per send mounts the confirmation in the
  // same render and focuses it again after every send.
  const [sentAt, setSentAt] = useState(0);
  const sentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sentAt > 0) sentRef.current?.focus();
  }, [sentAt]);

  const send = (event: FormEvent<HTMLFormElement>) =>
    form.submit(event, async () => {
      setSentAt(0);
      const result = await postAuth('/request-password-reset', {
        email: form.values.email.trim(),
        redirectTo: newPasswordPath,
      });
      if (result.ok) {
        setSentAt(Date.now());
        return;
      }
      const fieldError = fieldErrorFor(result);
      if (fieldError) form.fail(fieldError.field, fieldError.error);
      else form.setNotice(failureNotice(result));
    });

  const emailErrorText = errorText(form.errorOf('email'));
  return (
    <form
      noValidate
      onSubmit={send}
      aria-busy={form.pending || undefined}
      className="flex flex-col gap-4"
    >
      {sentAt > 0 ? (
        <Alert ref={sentRef} tabIndex={-1} tone="success" className="outline-none">
          {t('forgot.sent')}
        </Alert>
      ) : null}
      <NoticeAlert notice={form.notice} />
      <FormField
        id="email"
        label={<RequiredLabel>{t('forgot.email')}</RequiredLabel>}
        hint={emailErrorText ? undefined : t('forgot.hint')}
        error={emailErrorText}
      >
        {(field) => (
          <Input
            {...field}
            type="email"
            autoComplete="email"
            required
            placeholder={t('emailPlaceholder')}
            value={form.values.email}
            onChange={(event) => form.change('email', event.target.value)}
          />
        )}
      </FormField>
      <Button type="submit" size="lg" aria-disabled={form.pending || undefined}>
        {t('forgot.submit')}
      </Button>
    </form>
  );
}

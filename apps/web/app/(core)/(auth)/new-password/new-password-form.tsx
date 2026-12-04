'use client';

import { Alert, Button, FormField, Input, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { postAuth } from '../../../../lib/auth-client';
import {
  failureNotice,
  isExpiredResetLink,
  newPasswordError,
  repeatError,
} from '../../../../lib/auth-forms';
import {
  NoticeAlert,
  PasswordStrength,
  RequiredLabel,
  useAuthForm,
  useErrorText,
} from '../form-kit';

/** Links inside a message box take its colour, so only the underline marks them. */
const MESSAGE_LINK =
  'rounded-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The NewPassword mockup, without the address under the title: Better Auth does not reveal it for a reset token
 * (approved). A used or expired link shows the mockup's expired variant.
 */
export function NewPasswordForm({
  token,
  expired,
  forgotPasswordPath = '/forgot-password',
  loginPath = '/login',
}: {
  token: string | undefined;
  expired: boolean;
  /** The student area links to its own screens. */
  forgotPasswordPath?: string;
  loginPath?: string;
}) {
  const t = useTranslations('web.auth');
  const errorText = useErrorText();
  const form = useAuthForm({ password: '', repeat: '' }, (values) => ({
    password: newPasswordError(values.password),
    repeat: repeatError(values.password, values.repeat),
  }));
  const [linkExpired, setLinkExpired] = useState(expired || !token);
  const [changed, setChanged] = useState(false);
  const changedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (changed) changedRef.current?.focus();
  }, [changed]);

  const save = (event: FormEvent<HTMLFormElement>) =>
    form.submit(event, async () => {
      const result = await postAuth('/reset-password', {
        newPassword: form.values.password,
        token,
      });
      if (result.ok) setChanged(true);
      else if (isExpiredResetLink(result)) setLinkExpired(true);
      else form.setNotice(failureNotice(result));
    });

  if (linkExpired) {
    return (
      <Alert tone="error">
        {t('newPassword.expired')}{' '}
        <Link href={forgotPasswordPath} className={MESSAGE_LINK}>
          {t('newPassword.requestNew')}
        </Link>
      </Alert>
    );
  }
  if (changed) {
    return (
      <Alert ref={changedRef} tabIndex={-1} tone="success" className="outline-none">
        {t('newPassword.changed')}{' '}
        <Link href={loginPath} className={MESSAGE_LINK}>
          {t('newPassword.login')}
        </Link>
      </Alert>
    );
  }

  const passwordError = errorText(form.errorOf('password'));
  return (
    <form
      noValidate
      onSubmit={save}
      aria-busy={form.pending || undefined}
      className="flex flex-col gap-4"
    >
      <NoticeAlert notice={form.notice} />
      <FormField
        id="password"
        label={<RequiredLabel>{t('newPassword.password')}</RequiredLabel>}
        hint={passwordError ? undefined : t('passwordHint')}
        error={passwordError}
      >
        {(field) => (
          <Input
            {...field}
            type="password"
            autoComplete="new-password"
            required
            value={form.values.password}
            onChange={(event) => form.change('password', event.target.value)}
          />
        )}
      </FormField>
      <PasswordStrength password={form.values.password} />
      <FormField
        id="repeat"
        label={<RequiredLabel>{t('newPassword.repeatPassword')}</RequiredLabel>}
        error={errorText(form.errorOf('repeat'))}
      >
        {(field) => (
          <Input
            {...field}
            type="password"
            autoComplete="new-password"
            required
            value={form.values.repeat}
            onChange={(event) => form.change('repeat', event.target.value)}
          />
        )}
      </FormField>
      <Button type="submit" size="lg" aria-disabled={form.pending || undefined}>
        {t('newPassword.submit')}
      </Button>
    </form>
  );
}

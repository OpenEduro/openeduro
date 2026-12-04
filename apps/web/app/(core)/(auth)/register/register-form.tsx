'use client';

import { NAME_MAX_LENGTH } from '@openeduro/auth/rules';
import { Alert, Button, FormField, Input } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { postAuth } from '../../../../lib/auth-client';
import {
  emailError,
  failureNotice,
  fieldErrorFor,
  nameError,
  newPasswordError,
  repeatError,
  VERIFIED_CALLBACK,
} from '../../../../lib/auth-forms';
import { PANEL } from '../../../../lib/request-path';
import {
  GoogleSignIn,
  NoticeAlert,
  PasswordStrength,
  RequiredLabel,
  useAuthForm,
  useErrorText,
} from '../form-kit';

/**
 * The Register mockup without the hosted edition's parts: no pricing subtitle, no terms or newsletter checkboxes
 * (ADR 0013). After sign-up the user confirms the address; the link leads to the login page.
 */
export function RegisterForm({ google }: { google: boolean }) {
  const t = useTranslations('web.auth');
  const errorText = useErrorText();
  const form = useAuthForm({ name: '', email: '', password: '', repeat: '' }, (values) => ({
    name: nameError(values.name),
    email: emailError(values.email),
    password: newPasswordError(values.password),
    repeat: repeatError(values.password, values.repeat),
  }));
  const [created, setCreated] = useState(false);
  const createdRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (created) createdRef.current?.focus();
  }, [created]);

  const signUp = (event: FormEvent<HTMLFormElement>) =>
    form.submit(event, async () => {
      const result = await postAuth('/sign-up/email', {
        name: form.values.name.trim(),
        email: form.values.email.trim(),
        password: form.values.password,
        callbackURL: VERIFIED_CALLBACK,
      });
      if (result.ok) {
        setCreated(true);
        return;
      }
      const fieldError = fieldErrorFor(result);
      if (fieldError) form.fail(fieldError.field, fieldError.error);
      else form.setNotice(failureNotice(result));
    });

  if (created) {
    return (
      <Alert ref={createdRef} tabIndex={-1} tone="success" className="outline-none">
        {t('register.created')}
      </Alert>
    );
  }

  const passwordError = errorText(form.errorOf('password'));
  return (
    <>
      {google ? <GoogleSignIn callbackURL={PANEL} /> : null}
      <form
        noValidate
        onSubmit={signUp}
        aria-busy={form.pending || undefined}
        className="flex flex-col gap-4"
      >
        <NoticeAlert notice={form.notice} />
        <FormField
          id="name"
          label={<RequiredLabel>{t('register.name')}</RequiredLabel>}
          aside={t('register.nameCounter', {
            count: form.values.name.trim().length,
            max: NAME_MAX_LENGTH,
          })}
          error={errorText(form.errorOf('name'))}
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="name"
              required
              value={form.values.name}
              onChange={(event) => form.change('name', event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="email"
          label={<RequiredLabel>{t('email')}</RequiredLabel>}
          error={errorText(form.errorOf('email'))}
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
        <FormField
          id="password"
          label={<RequiredLabel>{t('password')}</RequiredLabel>}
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
          label={<RequiredLabel>{t('register.repeatPassword')}</RequiredLabel>}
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
          {t('register.submit')}
        </Button>
      </form>
    </>
  );
}

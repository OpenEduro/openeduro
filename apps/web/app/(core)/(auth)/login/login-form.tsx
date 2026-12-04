'use client';

import { Alert, Button, Checkbox, FormField, Input, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { postAuth } from '../../../../lib/auth-client';
import {
  emailError,
  failureNotice,
  requiredError,
  VERIFIED_CALLBACK,
  type Notice,
} from '../../../../lib/auth-forms';
import { TEXT_LINK } from '../auth-page';
import { GoogleSignIn, NoticeAlert, RequiredLabel, useAuthForm, useErrorText } from '../form-kit';

function needsSecondStep(data: unknown): boolean {
  return (data as { twoFactorRedirect?: unknown } | null)?.twoFactorRedirect === true;
}

function twoFactorUrl(callbackURL: string): string {
  return `/login/two-factor?${new URLSearchParams({ callbackURL }).toString()}`;
}

/** The Login mockup. `callbackURL` was already checked by the page (ADR 0012). */
export function LoginForm({
  callbackURL,
  google,
  initialNotice,
}: {
  callbackURL: string;
  google: boolean;
  initialNotice: Notice | undefined;
}) {
  const t = useTranslations('web.auth');
  const errorText = useErrorText();
  const form = useAuthForm(
    { email: '', password: '' },
    (values) => ({ email: emailError(values.email), password: requiredError(values.password) }),
    initialNotice,
  );
  const [remember, setRemember] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  const signIn = (event: FormEvent<HTMLFormElement>) =>
    form.submit(event, async () => {
      const result = await postAuth('/sign-in/email', {
        email: form.values.email.trim(),
        password: form.values.password,
        rememberMe: remember,
        callbackURL: VERIFIED_CALLBACK,
      });
      if (!result.ok) {
        form.setNotice(failureNotice(result));
        return;
      }
      form.leave();
      // Two-step verification on: Better Auth set its short-lived challenge cookie instead of a session.
      if (needsSecondStep(result.data)) {
        window.location.assign(twoFactorUrl(callbackURL));
        return;
      }
      setSignedIn(true);
      // A full load, so the panel's server components see the new session cookie.
      window.location.assign(callbackURL);
    });

  return (
    <>
      {google ? <GoogleSignIn callbackURL={callbackURL} /> : null}
      <form
        noValidate
        onSubmit={signIn}
        aria-busy={form.pending || undefined}
        className="flex flex-col gap-4"
      >
        <NoticeAlert notice={form.notice} />
        {signedIn ? <Alert tone="success">{t('login.signedIn')}</Alert> : null}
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
          error={errorText(form.errorOf('password'))}
        >
          {(field) => (
            <Input
              {...field}
              type="password"
              autoComplete="current-password"
              required
              value={form.values.password}
              onChange={(event) => form.change('password', event.target.value)}
            />
          )}
        </FormField>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(state) => setRemember(state === true)}
            />
            <label htmlFor="remember" className="text-sm">
              {t('login.remember')}
            </label>
          </div>
          <Link href="/forgot-password" className={`${TEXT_LINK} text-sm`}>
            {t('login.forgot')}
          </Link>
        </div>
        <Button type="submit" size="lg" aria-disabled={form.pending || signedIn || undefined}>
          {t('login.submit')}
        </Button>
      </form>
    </>
  );
}

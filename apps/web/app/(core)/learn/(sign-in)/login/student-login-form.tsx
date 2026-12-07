'use client';

import { Alert, Button, FormField, Input, Link, RadioCards } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { postAuth } from '../../../../../lib/auth-client';
import {
  emailError,
  failureNotice,
  requiredError,
  studentSignInNotice,
  type Notice,
} from '../../../../../lib/auth-forms';
import { TEXT_LINK } from '../../../(auth)/auth-page';
import { NoticeAlert, RequiredLabel, useAuthForm, useErrorText } from '../../../(auth)/form-kit';

const MODES = ['link', 'password'] as const;
type Mode = (typeof MODES)[number];

/** A used or expired link comes back to the login page. */
const LOGIN = '/learn/login';

function needsSecondStep(data: unknown): boolean {
  return (data as { twoFactorRedirect?: unknown } | null)?.twoFactorRedirect === true;
}

/**
 * The StudentLogin mockup: a one-time link by email (the default) or a password. The link's answer is the same for
 * every address, so the screen never tells who has an account (ADR 0028). A sign-in ends at `home`: the student's
 * courses, or the page of the student area that sent them here (checked by the page).
 */
export function StudentLoginForm({
  initialNotice,
  home,
}: {
  initialNotice: Notice | undefined;
  home: string;
}) {
  const t = useTranslations('web.learn.login');
  const tAuth = useTranslations('web.auth');
  const errorText = useErrorText();
  const ids = useId();
  const [mode, setMode] = useState<Mode>('link');
  const form = useAuthForm(
    { email: '', password: '' },
    (values) => ({
      email: emailError(values.email),
      password: mode === 'password' ? requiredError(values.password) : undefined,
    }),
    initialNotice,
  );
  // The address the last link went to; a new value per send focuses the confirmation again.
  const [sent, setSent] = useState<{ email: string; at: number }>();
  const [signedIn, setSignedIn] = useState(false);
  const sentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) sentRef.current?.focus();
  }, [sent]);

  async function sendLink(email: string) {
    const result = await postAuth('/sign-in/magic-link', {
      email,
      callbackURL: home,
      errorCallbackURL: LOGIN,
    });
    if (result.ok) setSent({ email, at: Date.now() });
    else form.setNotice(failureNotice(result));
  }

  async function signInWithPassword(email: string) {
    const result = await postAuth('/sign-in/email', {
      email,
      password: form.values.password,
      callbackURL: home,
    });
    if (!result.ok) {
      form.setNotice(studentSignInNotice(result));
      return;
    }
    form.leave();
    // Someone who runs a platform and checks the student area: their second step lives with the panel's login.
    if (needsSecondStep(result.data)) {
      window.location.assign('/login/two-factor');
      return;
    }
    setSignedIn(true);
    // A full load, so the student area's server components see the new session cookie.
    window.location.assign(home);
  }

  const submit = (event: FormEvent<HTMLFormElement>) =>
    form.submit(event, async () => {
      setSent(undefined);
      const email = form.values.email.trim();
      if (mode === 'link') await sendLink(email);
      else await signInWithPassword(email);
    });

  const emailErrorText = errorText(form.errorOf('email'));
  return (
    <form
      noValidate
      onSubmit={submit}
      aria-busy={form.pending || undefined}
      className="flex flex-col gap-4"
    >
      {sent ? (
        <Alert ref={sentRef} tabIndex={-1} tone="success" className="outline-none">
          {t('linkSent', { email: sent.email })}
        </Alert>
      ) : null}
      <NoticeAlert notice={form.notice} />
      {signedIn ? <Alert tone="success">{t('signedIn')}</Alert> : null}
      <FormField
        id="email"
        label={<RequiredLabel>{tAuth('email')}</RequiredLabel>}
        hint={emailErrorText ? undefined : t('emailHint')}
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
      <fieldset>
        <legend id={`${ids}-mode`} className="mb-2 text-sm font-medium text-text-primary">
          <RequiredLabel>{t('mode')}</RequiredLabel>
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-mode`}
          value={mode}
          onValueChange={(value) => {
            const chosen = MODES.find((each) => each === value);
            if (!chosen || chosen === mode) return;
            setMode(chosen);
            // A message about the other way of signing in no longer applies.
            setSent(undefined);
            form.setNotice(undefined);
          }}
          options={MODES.map((each) => ({
            value: each,
            title: t(`modes.${each}.title`),
            description: t(`modes.${each}.description`),
          }))}
          className="grid-cols-2"
        />
      </fieldset>
      {mode === 'password' ? (
        <>
          <FormField
            id="password"
            label={<RequiredLabel>{tAuth('password')}</RequiredLabel>}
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
          <Link href="/learn/forgot-password" className={`${TEXT_LINK} self-start text-sm`}>
            {tAuth('login.forgot')}
          </Link>
        </>
      ) : null}
      <Button type="submit" size="lg" aria-disabled={form.pending || signedIn || undefined}>
        {mode === 'link' ? t('sendLink') : t('submit')}
      </Button>
    </form>
  );
}

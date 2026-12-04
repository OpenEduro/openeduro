'use client';

import { passwordStrength } from '@openeduro/auth/rules';
import { Alert, Button, cn } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { postAuth } from '../../../lib/auth-client';
import type { FieldError, Notice } from '../../../lib/auth-forms';
import { loginUrl } from '../../../lib/request-path';

type Errors<F extends string> = Partial<Record<F, FieldError | undefined>>;

/**
 * State shared by the auth forms (PLAN 1.2b). Field errors appear after the first submit and follow the input from
 * then on; a failed submit focuses the first invalid field (its element id is the field name). Server answers show
 * as a notice above the form or under one field.
 */
export function useAuthForm<F extends string>(
  initial: Record<F, string>,
  validate: (values: Record<F, string>) => Errors<F>,
  initialNotice?: Notice,
) {
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors<F>>({});
  const [notice, setNotice] = useState(initialNotice);
  const [pending, setPending] = useState(false);
  // The guard against a second submit reads a ref: state seen by an event handler may be a render old.
  const pendingRef = useRef(false);
  const leavingRef = useRef(false);
  // Focus moves after the render that shows the error, so assistive technology reads it with the field.
  const [focusRequest, setFocusRequest] = useState<{ field: F; at: number }>();
  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.field)?.focus();
  }, [focusRequest]);

  const validated: Errors<F> = submitted ? validate(values) : {};
  const order = Object.keys(initial) as F[];

  return {
    values,
    notice,
    setNotice,
    pending,
    errorOf: (field: F) => serverErrors[field] ?? validated[field],
    change(field: F, value: string) {
      setValues((current) => ({ ...current, [field]: value }));
      setServerErrors((current) => ({ ...current, [field]: undefined }));
    },
    /** An answer from the server about one field. */
    fail(field: F, error: FieldError) {
      setServerErrors((current) => ({ ...current, [field]: error }));
      setFocusRequest({ field, at: Date.now() });
    },
    /** Keeps the form busy after `send` because it started a navigation, so it cannot be sent again meanwhile. */
    leave() {
      leavingRef.current = true;
    },
    /** Validates, then runs `send` unless a field has an error or a request is still running. */
    async submit(event: FormEvent<HTMLFormElement>, send: () => Promise<void>) {
      event.preventDefault();
      if (pendingRef.current) return;
      setSubmitted(true);
      const found = validate(values);
      const first = order.find((field) => found[field]);
      if (first) {
        setFocusRequest({ field: first, at: Date.now() });
        return;
      }
      setNotice(undefined);
      setServerErrors({});
      pendingRef.current = true;
      setPending(true);
      try {
        await send();
      } finally {
        if (!leavingRef.current) {
          pendingRef.current = false;
          setPending(false);
        }
      }
    },
  };
}

export function useErrorText(): (error: FieldError | undefined) => string | undefined {
  const t = useTranslations('web.auth.errors');
  return (error) => (error ? t(error.key, error.values) : undefined);
}

export function NoticeAlert({ notice }: { notice: Notice | undefined }) {
  const t = useTranslations('web.auth.notices');
  return notice ? <Alert tone={notice.tone}>{t(notice.key, notice.values)}</Alert> : null;
}

/** A field label with the mockups' red asterisk; the input itself carries `required` for assistive technology. */
export function RequiredLabel({ children }: { children: ReactNode }) {
  return (
    <>
      {children}{' '}
      <span aria-hidden="true" className="text-danger-foreground">
        *
      </span>
    </>
  );
}

const STRENGTH_LEVELS = ['tooShort', 'weak', 'fair', 'good', 'strong'] as const;
const STRENGTH_BARS = ['bg-danger', 'bg-danger', 'bg-warning', 'bg-success', 'bg-success'];
const STRENGTH_STEP_PERCENT = 25;

/** The meter of the Register and NewPassword mockups; only the label is read out, and only when the level changes. */
export function PasswordStrength({ password }: { password: string }) {
  const t = useTranslations('web.auth');
  const strength = passwordStrength(password);
  const level = password
    ? t(`strengthLevels.${STRENGTH_LEVELS[strength]}`)
    : t('strengthLevels.none');
  const width = password ? Math.max(1, strength) * STRENGTH_STEP_PERCENT : 0;
  return (
    <div className="flex items-center gap-3">
      <div
        aria-hidden="true"
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted"
      >
        <div
          className={cn('h-full rounded-full transition-[width]', STRENGTH_BARS[strength])}
          style={{ width: `${width}%` }}
        />
      </div>
      <span aria-live="polite" className="text-sm text-text-secondary">
        {t('strength', { level })}
      </span>
    </div>
  );
}

/** The provider's address from Better Auth's `/sign-in/social` answer, if it sent one. */
function providerUrl(data: unknown): string | undefined {
  const url = (data as { url?: unknown } | null)?.url;
  return typeof url === 'string' ? url : undefined;
}

/** "Continue with Google" and the "or" divider; rendered only when Google is configured (ADR 0009). */
export function GoogleSignIn({ callbackURL }: { callbackURL: string }) {
  const t = useTranslations('web.auth');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // A ref, so two quick clicks cannot both start a flow (each would create its own OAuth state).
  const pendingRef = useRef(false);
  const settle = (busy: boolean) => {
    pendingRef.current = busy;
    setPending(busy);
  };
  // Coming back from Google with the Back button restores this page from the browser's cache, still pending.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      pendingRef.current = false;
      setPending(false);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  async function start() {
    if (pendingRef.current) return;
    settle(true);
    setFailed(false);
    const result = await postAuth('/sign-in/social', {
      provider: 'google',
      callbackURL,
      // Better Auth adds `&error=…`, e.g. account_not_linked for an address that already has an account
      // (ADR 0013); the login page keeps the callback, so a password sign-in still returns to the same page.
      errorCallbackURL: loginUrl(callbackURL),
    });
    const url = result.ok ? providerUrl(result.data) : undefined;
    if (url) {
      window.location.assign(url);
      return;
    }
    settle(false);
    setFailed(true);
  }

  return (
    <>
      {failed ? <Alert tone="error">{t('notices.signInFailed')}</Alert> : null}
      <Button variant="outline" size="lg" onClick={start} aria-disabled={pending || undefined}>
        {t('google')}
      </Button>
      <div className="flex items-center gap-3 text-sm text-text-secondary">
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        {t('or')}
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

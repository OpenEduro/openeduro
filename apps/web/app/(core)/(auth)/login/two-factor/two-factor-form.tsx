'use client';

import { Alert, Button, FormField, Input, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  normalizeCode,
  twoFactorLoginFailure,
  type AccountFieldError,
  type AccountNotice,
} from '../../../../../lib/account-forms';
import { postAuth } from '../../../../../lib/auth-client';
import { loginUrl } from '../../../../../lib/request-path';
import { TEXT_LINK } from '../../auth-page';
import { RequiredLabel } from '../../form-kit';

type Mode = 'app' | 'backup';

const ENDPOINTS: Record<Mode, string> = {
  app: '/two-factor/verify-totp',
  backup: '/two-factor/verify-backup-code',
};

/** The code from the authenticator app, or one backup code instead. `callbackURL` was checked by the page. */
export function TwoFactorForm({ callbackURL }: { callbackURL: string }) {
  const t = useTranslations('web.twoFactorLogin');
  const tError = useTranslations('web.account.errors');
  const [mode, setMode] = useState<Mode>('app');
  const [code, setCode] = useState('');
  const [error, setError] = useState<AccountFieldError>();
  const [notice, setNotice] = useState<AccountNotice | 'expired'>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest) inputRef.current?.focus();
  }, [focusRequest]);

  function switchMode() {
    setMode((current) => (current === 'app' ? 'backup' : 'app'));
    setCode('');
    setError(undefined);
    setFocusRequest((count) => count + 1);
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || notice === 'expired') return;
    const value = normalizeCode(code);
    if (value === '') {
      setError({ key: 'required' });
      setFocusRequest((count) => count + 1);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    const result = await postAuth(ENDPOINTS[mode], { code: value });
    if (result.ok) {
      // A full load, so the panel's server components see the new session cookie.
      window.location.assign(callbackURL);
      return;
    }
    const answer = twoFactorLoginFailure(result);
    if ('notice' in answer) {
      setNotice(answer.notice);
    } else {
      setError(answer.error);
      setFocusRequest((count) => count + 1);
    }
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <form
      noValidate
      onSubmit={verify}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice === 'expired' ? (
        <Alert tone="error">
          {t('expired')}{' '}
          <Link href={loginUrl(callbackURL)} className={TEXT_LINK}>
            {t('signInAgain')}
          </Link>
        </Alert>
      ) : notice ? (
        <Alert tone="error">{tError(notice)}</Alert>
      ) : null}
      <FormField
        id="code"
        label={<RequiredLabel>{mode === 'app' ? t('code') : t('backupCode')}</RequiredLabel>}
        error={error ? tError(error.key, error.values) : undefined}
      >
        {(field) => (
          <Input
            {...field}
            ref={inputRef}
            required
            autoFocus
            autoComplete="one-time-code"
            inputMode={mode === 'app' ? 'numeric' : 'text'}
            className="font-mono"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        )}
      </FormField>
      <Button type="submit" size="lg" aria-disabled={pending || undefined}>
        {t('submit')}
      </Button>
      <Button variant="ghost" onClick={switchMode}>
        {mode === 'app' ? t('useBackup') : t('useApp')}
      </Button>
    </form>
  );
}

'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  accountFailure,
  normalizeCode,
  type AccountFieldError,
  type AccountNotice,
} from '../../../../lib/account-forms';
import { postAuth } from '../../../../lib/auth-client';

type Stage =
  | { id: 'idle' }
  | { id: 'password'; action: 'enable' | 'disable' }
  | { id: 'scan'; qr: string; secret: string; backupCodes: string[] }
  | { id: 'backup'; backupCodes: string[] };

type Result = 'enabled' | 'disabled';

function enableAnswer(data: unknown): { totpURI: string; backupCodes: string[] } | undefined {
  const answer = data as { totpURI?: unknown; backupCodes?: unknown } | null;
  if (typeof answer?.totpURI !== 'string' || !Array.isArray(answer.backupCodes)) return undefined;
  return {
    totpURI: answer.totpURI,
    backupCodes: answer.backupCodes.filter((code): code is string => typeof code === 'string'),
  };
}

/**
 * Two-step verification from mockup `Account` (PLAN 1.7): the password, then a QR code for the authenticator app,
 * then one code from it, then the backup codes, shown once. Better Auth's `twoFactor` plugin only turns it on after
 * that first code (`/two-factor/verify-totp`).
 */
export function TwoFactorSection({
  enabled: enabledAtLoad,
  hasPassword,
  googleConnected,
}: {
  enabled: boolean;
  hasPassword: boolean;
  /** Better Auth asks for the code only after a password; Google sign-in relies on Google's own 2-step check. */
  googleConnected: boolean;
}) {
  const t = useTranslations('web.account.twoFactor');
  const tError = useTranslations('web.account.errors');
  const [enabled, setEnabled] = useState(enabledAtLoad);
  const [stage, setStage] = useState<Stage>({ id: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<AccountFieldError>();
  const [notice, setNotice] = useState<AccountNotice>();
  const [result, setResult] = useState<Result>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const backupHeadingRef = useRef<HTMLHeadingElement>(null);
  const shownStage = useRef(stage.id);
  // Each step replaces the focused control: the focus moves to the new step (the forms focus their first field),
  // and back to "Włącz"/"Wyłącz" at the end, so keyboard and screen reader users never land on the page itself.
  useEffect(() => {
    if (shownStage.current === stage.id) return;
    shownStage.current = stage.id;
    if (stage.id === 'backup') backupHeadingRef.current?.focus();
    if (stage.id === 'idle') toggleRef.current?.focus();
  }, [stage.id]);

  function reset(next: Stage) {
    setStage(next);
    setPassword('');
    setCode('');
    setError(undefined);
    setNotice(undefined);
  }

  async function run(event: FormEvent<HTMLFormElement>, send: () => Promise<void>) {
    event.preventDefault();
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    setResult(undefined);
    try {
      await send();
    } catch {
      setNotice('unexpected');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function fail(failure: Parameters<typeof accountFailure>[0]) {
    const answer = accountFailure(failure);
    if ('notice' in answer) setNotice(answer.notice);
    else setError(answer.error);
  }

  const confirmPassword = (action: 'enable' | 'disable') => async () => {
    if (password === '') return setError({ key: 'required' });
    if (action === 'disable') {
      const answer = await postAuth('/two-factor/disable', { password });
      if (!answer.ok) return fail(answer);
      setEnabled(false);
      setResult('disabled');
      return reset({ id: 'idle' });
    }
    const answer = await postAuth('/two-factor/enable', { password });
    const setup = answer.ok ? enableAnswer(answer.data) : undefined;
    if (!answer.ok) return fail(answer);
    if (!setup) return setNotice('unexpected');
    const { toDataURL } = await import('qrcode');
    const qr = await toDataURL(setup.totpURI, { margin: 1, width: 192 });
    const secret = new URL(setup.totpURI).searchParams.get('secret') ?? '';
    reset({ id: 'scan', qr, secret, backupCodes: setup.backupCodes });
  };

  const confirmCode = (backupCodes: string[]) => async () => {
    const typed = normalizeCode(code);
    if (!/^\d{6}$/.test(typed)) return setError({ key: 'code' });
    const answer = await postAuth('/two-factor/verify-totp', { code: typed });
    if (!answer.ok) return fail(answer);
    setEnabled(true);
    reset({ id: 'backup', backupCodes });
  };

  const errorText = error ? tError(error.key, error.values) : undefined;

  return (
    <Card aria-labelledby="two-factor-title">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle id="two-factor-title">{t('title')}</CardTitle>
          <Badge variant={enabled ? 'success' : 'neutral'}>{enabled ? t('on') : t('off')}</Badge>
        </div>
        <p className="text-sm text-text-secondary">{t('description')}</p>
        {googleConnected ? <p className="text-sm text-text-secondary">{t('googleNote')}</p> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice ? <Alert tone="error">{tError(notice)}</Alert> : null}
        {result ? <Alert tone="success">{t(result)}</Alert> : null}
        {stage.id === 'idle' ? (
          hasPassword ? (
            <div>
              <Button
                ref={toggleRef}
                variant="outline"
                onClick={() => reset({ id: 'password', action: enabled ? 'disable' : 'enable' })}
              >
                {enabled ? t('disable') : t('enable')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-text-secondary">{t('needsPassword')}</p>
          )
        ) : null}
        {stage.id === 'password' ? (
          <form
            noValidate
            onSubmit={(event) => run(event, confirmPassword(stage.action))}
            aria-busy={pending || undefined}
            className="flex flex-col gap-4"
          >
            <FormField
              id="two-factor-password"
              label={t('password')}
              hint={t('passwordHint')}
              error={errorText}
            >
              {(field) => (
                <Input
                  {...field}
                  type="password"
                  autoComplete="current-password"
                  required
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              )}
            </FormField>
            <div className="flex gap-3">
              <Button type="submit" aria-disabled={pending || undefined}>
                {stage.action === 'enable' ? t('continue') : t('disable')}
              </Button>
              <Button variant="ghost" onClick={() => reset({ id: 'idle' })}>
                {t('cancel')}
              </Button>
            </div>
          </form>
        ) : null}
        {stage.id === 'scan' ? (
          <form
            noValidate
            onSubmit={(event) => run(event, confirmCode(stage.backupCodes))}
            aria-busy={pending || undefined}
            className="flex flex-col gap-4"
          >
            <p className="text-sm">{t('scan')}</p>
            {/* A data URL made in the browser: next/image adds nothing for it. */}
            <img src={stage.qr} alt={t('qr')} width={192} height={192} className="rounded-md" />
            <p className="font-mono text-sm break-all">{t('secret', { secret: stage.secret })}</p>
            <FormField
              id="two-factor-code"
              label={t('code')}
              hint={t('codeHint')}
              error={errorText}
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  autoFocus
                  className="max-w-40 font-mono"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
            </FormField>
            <div className="flex gap-3">
              <Button type="submit" aria-disabled={pending || undefined}>
                {t('confirm')}
              </Button>
              <Button variant="ghost" onClick={() => reset({ id: 'idle' })}>
                {t('cancel')}
              </Button>
            </div>
          </form>
        ) : null}
        {stage.id === 'backup' ? (
          <div className="flex flex-col gap-3">
            <Alert tone="success">{t('enabled')}</Alert>
            <h3 ref={backupHeadingRef} tabIndex={-1} className="font-semibold outline-none">
              {t('backupTitle')}
            </h3>
            <p className="text-sm text-text-secondary">{t('backupDescription')}</p>
            <ul
              aria-label={t('backupTitle')}
              className="grid max-w-md grid-cols-2 gap-2 rounded-md bg-surface-muted p-4 font-mono text-sm"
            >
              {stage.backupCodes.map((backupCode) => (
                <li key={backupCode}>{backupCode}</li>
              ))}
            </ul>
            <div>
              <Button onClick={() => reset({ id: 'idle' })}>{t('done')}</Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

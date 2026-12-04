'use client';

import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { postAuth } from '../../../../../lib/auth-client';

/** Where Better Auth returns after Google; on failure it adds `&error=…` to the error URL. */
const ACCOUNT_PATH = '/admin/account';
const LINK_FAILED_PATH = '/admin/account?google=failed';

function providerUrl(data: unknown): string | undefined {
  const url = (data as { url?: unknown } | null)?.url;
  return typeof url === 'string' ? url : undefined;
}

/**
 * "Logowanie przez Google" (PLAN 1.7), only when Google sign-in is configured. Linking is always explicit here
 * (ADR 0013). Unlinking needs a password, so the account keeps a way to sign in.
 */
export function GoogleSection({
  connected,
  hasPassword,
  linkFailed,
}: {
  connected: boolean;
  hasPassword: boolean;
  linkFailed: boolean;
}) {
  const t = useTranslations('web.account.google');
  const tError = useTranslations('web.account.errors');
  const router = useRouter();
  const [failure, setFailure] = useState<'linkFailed' | 'unexpected' | undefined>(
    linkFailed ? 'linkFailed' : undefined,
  );
  const [disconnected, setDisconnected] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // Coming back from Google with the Back button restores this page from the browser's cache, still busy.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      pendingRef.current = false;
      setPending(false);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  async function busy(action: () => Promise<boolean>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailure(undefined);
    // `true` means the page is leaving for Google: the button stays busy.
    const leaving = await action().catch(() => false);
    if (leaving) return;
    pendingRef.current = false;
    setPending(false);
  }

  const connect = () =>
    busy(async () => {
      const result = await postAuth('/link-social', {
        provider: 'google',
        callbackURL: ACCOUNT_PATH,
        errorCallbackURL: LINK_FAILED_PATH,
      });
      const url = result.ok ? providerUrl(result.data) : undefined;
      if (url) {
        window.location.assign(url);
        return true;
      }
      setFailure('unexpected');
      return false;
    });

  const disconnect = () =>
    busy(async () => {
      const result = await postAuth('/unlink-account', { providerId: 'google' });
      if (result.ok) {
        setDisconnected(true);
        router.refresh();
      } else {
        setFailure('unexpected');
      }
      return false;
    });

  return (
    <Card aria-labelledby="google-title">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle id="google-title">{t('title')}</CardTitle>
          <Badge variant={connected ? 'success' : 'neutral'}>
            {connected ? t('connected') : t('notConnected')}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {failure === 'linkFailed' ? <Alert tone="error">{t('linkFailed')}</Alert> : null}
        {failure === 'unexpected' ? <Alert tone="error">{tError('unexpected')}</Alert> : null}
        {disconnected ? <Alert tone="success">{t('disconnected')}</Alert> : null}
        {!connected ? (
          <Button variant="outline" onClick={connect} aria-disabled={pending || undefined}>
            {t('connect')}
          </Button>
        ) : hasPassword ? (
          <Button variant="outline" onClick={disconnect} aria-disabled={pending || undefined}>
            {t('disconnect')}
          </Button>
        ) : (
          <p className="text-sm text-text-secondary">{t('needsPassword')}</p>
        )}
      </CardContent>
    </Card>
  );
}

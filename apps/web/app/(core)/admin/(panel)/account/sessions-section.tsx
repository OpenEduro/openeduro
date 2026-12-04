'use client';

import { Alert, Button, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { postAuth } from '../../../../../lib/auth-client';

export interface SessionRow {
  id: string;
  /** "Chrome · macOS", or null when the browser did not say. */
  device: string | null;
  lastActive: string;
  current: boolean;
}

/** "Aktywne sesje" from mockup `Account` (PLAN 1.7): this browser's and the others' sessions, newest first. */
export function SessionsSection({ sessions }: { sessions: readonly SessionRow[] }) {
  const t = useTranslations('web.account.sessions');
  const tError = useTranslations('web.account.errors');
  const router = useRouter();
  const [result, setResult] = useState<'signedOutOthers' | 'unexpected'>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const others = sessions.some((session) => !session.current);

  async function signOutOthers() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setResult(undefined);
    const answer = await postAuth('/revoke-other-sessions', {});
    setResult(answer.ok ? 'signedOutOthers' : 'unexpected');
    if (answer.ok) router.refresh();
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <Card aria-labelledby="sessions-title">
      <CardHeader>
        <CardTitle id="sessions-title">{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {result === 'signedOutOthers' ? <Alert tone="success">{t(result)}</Alert> : null}
        {result === 'unexpected' ? <Alert tone="error">{tError(result)}</Alert> : null}
        <table className="w-full text-left text-sm">
          <thead className="text-text-secondary">
            <tr>
              <th scope="col" className="py-2 pr-4 font-medium">
                {t('device')}
              </th>
              <th scope="col" className="py-2 font-medium">
                {t('lastActive')}
              </th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((session) => (
              <tr key={session.id} className="border-t border-border">
                <td className="py-2 pr-4">
                  {session.device ?? t('unknownDevice')}
                  {session.current ? (
                    <span className="text-text-secondary"> ({t('current')})</span>
                  ) : null}
                </td>
                <td className="py-2">{session.lastActive}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {others ? (
          <Button variant="outline" onClick={signOutOthers} aria-disabled={pending || undefined}>
            {t('signOutOthers')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

'use client';

import { Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { postAuth } from '../../../../lib/auth-client';

/** Signs out through Better Auth's HTTP API, then opens the login page (mockup Onboarding header). */
export function SignOutButton() {
  const t = useTranslations('web.onboarding');
  const [pending, setPending] = useState(false);

  async function signOut() {
    if (pending) return;
    setPending(true);
    const result = await postAuth('/sign-out', {});
    // Only leave once the session really ended; otherwise the button can be pressed again.
    if (result.ok) window.location.assign('/login');
    else setPending(false);
  }

  return (
    <Button variant="ghost" size="sm" onClick={signOut} aria-disabled={pending || undefined}>
      {t('signOut')}
    </Button>
  );
}

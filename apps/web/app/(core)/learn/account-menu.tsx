'use client';

import { Alert, Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { postAuth } from '../../../lib/auth-client';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => (Array.from(part)[0] ?? '').toUpperCase())
    .join('');
}

/** "Wyloguj": ends the session on this address, then opens the student login page. */
export function SignOutButton({ className }: { className?: string }) {
  const t = useTranslations('web.learn.account');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await postAuth('/sign-out', {});
    // Only leave once the session really ended; otherwise the button can be pressed again.
    if (result.ok) {
      window.location.assign('/learn/login');
      return;
    }
    setPending(false);
    setFailed(true);
  }

  return (
    <>
      {failed ? <Alert tone="error">{t('signOutFailed')}</Alert> : null}
      <Button
        variant="outline"
        onClick={signOut}
        aria-disabled={pending || undefined}
        className={className}
      >
        {t('signOut')}
      </Button>
    </>
  );
}

/**
 * The student's account in the header (mockup StudentHome): their initials open a small panel with who is signed in
 * and "Wyloguj". A disclosure: Escape closes it and returns the focus to the button; a click or the focus elsewhere
 * closes it too.
 */
export function AccountMenu({ name, email }: { name: string; email: string }) {
  const t = useTranslations('web.learn.account');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
      // Tabbing out of the panel closes it, like a click elsewhere. Only focus that lands outside counts: a click on
      // its own button may move no focus at all (Safari), and pointerdown outside is handled above.
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !rootRef.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t('menu', { name })}
        onClick={() => setOpen((current) => !current)}
        className={`flex size-9 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground ${focusRing}`}
      >
        <span aria-hidden="true">{initials(name)}</span>
      </button>
      {open ? (
        <div
          id={panelId}
          className="absolute top-11 right-0 z-10 flex w-72 flex-col gap-3 rounded-xl border border-border bg-surface-elevated p-4 shadow-lg"
        >
          <div className="min-w-0">
            <p className="truncate font-medium">{name}</p>
            <p className="truncate text-sm text-text-secondary">{email}</p>
          </div>
          <SignOutButton />
        </div>
      ) : null}
    </div>
  );
}

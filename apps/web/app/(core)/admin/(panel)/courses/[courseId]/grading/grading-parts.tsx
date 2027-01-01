'use client';

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { GradingNotice, GradingResult } from './actions';

// Pieces shared by the grading of quizzes (ADR 0055) and assignments (ADR 0056).

/** One action of the grading at a time: its snackbar, or the notice of its refusal. */
export function useGradingAction() {
  const snackbar = useSnackbar();
  const [notice, setNotice] = useState<GradingNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  async function run(action: () => Promise<GradingResult>, done: string): Promise<boolean> {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await action().catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(done);
      return true;
    }
    setNotice(result?.notice ?? 'unexpected');
    return false;
  }
  return { run, pending, notice };
}

/** The right column of mockup `Grading`: whose work it is, when it was sent, and what it is worth now. */
export function DetailCard({
  title,
  titleRef,
  sent,
  state,
  notice,
  children,
}: {
  title: string;
  titleRef: RefObject<HTMLHeadingElement | null>;
  sent: string;
  state: ReactNode;
  notice: GradingNotice | undefined;
  children: ReactNode;
}) {
  const t = useTranslations('web.grading.notices');
  const ids = useId();
  return (
    <Card aria-labelledby={`${ids}-title`} className="min-w-0">
      <CardHeader>
        <CardTitle id={`${ids}-title`} ref={titleRef} tabIndex={-1} className="outline-none">
          {title}
        </CardTitle>
        <p className="text-sm text-text-secondary">{sent}</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">{state}</div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice ? <Alert tone="error">{t(notice)}</Alert> : null}
        {children}
      </CardContent>
    </Card>
  );
}

/** "Daj dodatkowe podejście", for a student without any left. */
export function AllowMore({
  onAllow,
  titleRef,
}: {
  onAllow: () => Promise<boolean>;
  titleRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('web.grading');
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-muted p-3">
      <p className="text-sm">{t('allowHint')}</p>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          // The button goes once it worked: the focus stays with the work.
          if (await onAllow()) titleRef.current?.focus();
        }}
      >
        {t('allow')}
      </Button>
    </div>
  );
}

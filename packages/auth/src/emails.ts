import { createTranslator } from 'use-intl/core';
import type { EmailMessage } from './email';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };

export type Locale = 'pl' | 'en';

const MESSAGES = { pl, en } as const;

type EmailKind =
  | 'verifyEmail'
  | 'resetPassword'
  | 'confirmNewEmail'
  | 'emailChangeRequested'
  | 'deletionScheduled'
  | 'deletionCancelled';

/** Builds an auth email from the module's PL/EN messages (wired into next-intl in PLAN item 1.4). */
export function authEmail(
  kind: EmailKind,
  {
    locale,
    to,
    ...values
  }: {
    locale: Locale;
    to: string;
    name: string;
    url?: string;
    newEmail?: string;
    platform?: string;
    date?: string;
  },
): EmailMessage {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: kind });
  return { to, subject: t('subject', values), text: t('text', values) };
}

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

/**
 * Emails to a platform's students (mockups EmailLoginLink, EmailWelcome; ADR 0028): the platform's name, never
 * OpenEduro's, and plain text until the branded templates of Phase 3.
 */
export function studentEmail(
  kind: 'studentLoginLink' | 'studentResetPassword' | 'studentVerifyEmail',
  input: { locale: Locale; to: string; name: string; platform: string; url: string },
): EmailMessage {
  const t = createTranslator({
    locale: input.locale,
    messages: MESSAGES[input.locale],
    namespace: kind,
  });
  const values = { name: input.name, platform: input.platform, url: input.url };
  return {
    to: input.to,
    subject: t('subject', values),
    text: t('text', values),
    fromName: input.platform,
  };
}

/** The welcome to a course: its access and a link that signs the student in (or the sign-in page, for staff). */
export function studentWelcomeEmail(input: {
  locale: Locale;
  to: string;
  name: string;
  platform: string;
  url: string;
  course: string;
  accessUntil: Date | null;
  timeZone: string;
  magicLink: boolean;
  /** A course (the default) or a product from the products module (PLAN 3): its own wording. */
  item?: 'course' | 'product';
}): EmailMessage {
  const t = createTranslator({
    locale: input.locale,
    messages: MESSAGES[input.locale],
    namespace: input.item === 'product' ? 'productWelcome' : 'studentWelcome',
  });
  const date = input.accessUntil
    ? new Intl.DateTimeFormat('pl-PL', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: input.timeZone,
      }).format(input.accessUntil)
    : '';
  const values = {
    name: input.name,
    platform: input.platform,
    course: input.course,
    url: input.url,
    access: input.accessUntil ? t('accessUntil', { date }) : t('accessLifetime'),
    linkNote: input.magicLink ? t('magicLinkNote') : t('loginNote'),
  };
  return {
    to: input.to,
    subject: t('subject', values),
    text: t('text', values),
    fromName: input.platform,
  };
}

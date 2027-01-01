/**
 * The emails to a platform's students (ADR 0036, mockups EmailWelcome, EmailReceipt, EmailLoginLink): built from this
 * package's PL/EN messages and sent in the platform's brand, from its name, as HTML and text.
 */
import { createTranslator } from 'use-intl/core';
import type { EmailMessage } from './index';
import { renderStudentEmail, type EmailBlock, type EmailInline, type StudentBrand } from './layout';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };

export type StudentLocale = 'pl' | 'en';

const MESSAGES = { pl, en } as const;
export const INTL_LOCALE: Record<StudentLocale, string> = { pl: 'pl-PL', en: 'en-GB' };
/** Marks where a bold value goes in a translated sentence; never part of a message or a value. */
const STRONG = '\u0000';

export interface StudentEmailBase {
  locale: StudentLocale;
  to: string;
  brand: StudentBrand;
}

type Translator = ReturnType<typeof translator>;

/** An email to a student: always with its HTML version. */
export type StudentEmail = EmailMessage & { html: string };

export function translator(locale: StudentLocale) {
  return createTranslator({ locale, messages: MESSAGES[locale] });
}

/** A translated sentence with `value` in bold where the message has `{[key]}`. */
function withStrong(sentence: (marker: string) => string, value: string): EmailInline[] {
  const [before = '', after = ''] = sentence(STRONG).split(STRONG);
  return [before, { strong: value }, after].filter((part) => part !== '');
}

export function message(
  t: Translator,
  input: StudentEmailBase,
  content: { subject: string; preheader: string; blocks: EmailBlock[] },
): StudentEmail {
  const rendered = renderStudentEmail(input.brand, {
    ...content,
    locale: input.locale,
    transactional: t('layout.transactional', { platform: input.brand.platform }),
  });
  return { to: input.to, fromName: input.brand.platform, ...rendered };
}

export const paragraph = (...parts: EmailInline[]): EmailBlock => ({ kind: 'paragraph', parts });

/** The login link (EmailLoginLink), the password reset and the address verifications: one button each. */
export function studentLinkEmail(
  kind: 'loginLink' | 'resetPassword' | 'verifyEmail' | 'confirmNewEmail',
  input: StudentEmailBase & { name: string; url: string },
): StudentEmail {
  const t = translator(input.locale);
  const platform = input.brand.platform;
  const blocks: EmailBlock[] = [
    ...(kind === 'loginLink' ? [] : [paragraph(t('layout.greeting', { name: input.name }))]),
    paragraph(t(`${kind}.body`, { platform })),
    { kind: 'button', label: t(`${kind}.button`), url: input.url },
  ];
  return message(t, input, {
    subject: t(`${kind}.subject`),
    preheader: t(`${kind}.preheader`),
    blocks,
  });
}

/** Tells the current address that the account is to move to another one (ADR 0041), so a takeover is noticed. */
export function emailChangeEmail(
  input: StudentEmailBase & { name: string; newEmail: string },
): StudentEmail {
  const t = translator(input.locale);
  const platform = input.brand.platform;
  return message(t, input, {
    subject: t('emailChange.subject'),
    preheader: t('emailChange.preheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(
        ...withStrong((newEmail) => t('emailChange.body', { platform, newEmail }), input.newEmail),
      ),
      paragraph(t('emailChange.warning')),
    ],
  });
}

/** The link that confirms deleting the account (mockup StudentAccount, ADR 0041). */
export function deleteAccountEmail(
  input: StudentEmailBase & { name: string; url: string },
): StudentEmail {
  const t = translator(input.locale);
  return message(t, input, {
    subject: t('deleteAccount.subject'),
    preheader: t('deleteAccount.preheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(t('deleteAccount.body', { platform: input.brand.platform })),
      { kind: 'button', label: t('deleteAccount.button'), url: input.url },
      paragraph(t('deleteAccount.note')),
    ],
  });
}

/** Access to a course or a product (EmailWelcome): its title, how long it lasts, and a sign-in button. */
export function studentAccessEmail(
  input: StudentEmailBase & {
    name: string;
    url: string;
    title: string;
    item: 'course' | 'product' | 'meetings';
    accessUntil: Date | null;
    timeZone: string;
    /** The button signs the student in (a magic link) rather than opening the sign-in page. */
    magicLink: boolean;
  },
): StudentEmail {
  const t = translator(input.locale);
  const platform = input.brand.platform;
  const access = input.accessUntil
    ? t('access.until', {
        date: new Intl.DateTimeFormat(INTL_LOCALE[input.locale], {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          timeZone: input.timeZone,
        }).format(input.accessUntil),
      })
    : t('access.lifetime');
  const intro = withStrong((title) => t(`access.${input.item}`, { title, platform }), input.title);
  return message(t, input, {
    subject: t('access.subject', { title: input.title }),
    preheader: t(input.magicLink ? 'access.preheaderMagicLink' : 'access.preheaderLogin'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(...intro, ` ${access}`),
      paragraph(t(input.magicLink ? 'access.magicLinkNote' : 'access.loginNote')),
      { kind: 'button', label: t(`access.${input.item}Button`), url: input.url },
    ],
  });
}

/** The double opt-in of free products (ADR 0032): one confirmation button per item. */
export function freeClaimEmail(
  input: StudentEmailBase & { items: readonly { title: string; url: string }[] },
): StudentEmail {
  const t = translator(input.locale);
  const platform = input.brand.platform;
  const items = input.items.flatMap((item): EmailBlock[] => [
    paragraph({ strong: item.title }),
    { kind: 'button', label: t('freeClaim.button'), url: item.url },
  ]);
  return message(t, input, {
    subject: t('freeClaim.subject', { platform }),
    preheader: t('freeClaim.preheader'),
    blocks: [
      // No name: anyone may type one, and nobody proved the address is theirs yet (ADR 0048).
      paragraph(t('freeClaim.greeting')),
      paragraph(t('freeClaim.body', { platform })),
      ...items,
      paragraph(t('freeClaim.note')),
    ],
  });
}

const ITEM_KINDS = ['course', 'file', 'bundle', 'meetings', 'booking'] as const;

export interface OrderConfirmationInput extends StudentEmailBase {
  /** The student area, where the bought items are. */
  url: string;
  number: number;
  currency: string;
  /** In the cart's order; `amount` in minor units after the coupon, adding up to `total`. */
  items: readonly { kind: string; title: string; amount: number }[];
  total: number;
  coupon: { code: string; discount: number } | null;
  /** The seller is an active VAT payer: the total "includes VAT". */
  vatIncluded: boolean;
  /** An installment plan: how many, and the first one, paid now. */
  installments: { count: number; first: number } | null;
  seller: { name: string; taxId: string | null } | null;
  /** The document the buyer asked for and the invoicing service that emails it (ADR 0033), or null. */
  invoice: { document: 'invoice' | 'bill'; service: string } | null;
  /** The text the buyer ticked to get access at once and lose the right to withdraw; null on older orders. */
  waiver: string | null;
  /** The seller's documents the buyer accepted (ADR 0042). */
  legal: readonly { document: 'terms' | 'privacy'; url: string }[];
}

/** The order confirmation (EmailReceipt): what was bought, the total, and where the invoice comes from. */
export function orderConfirmationEmail(input: OrderConfirmationInput): StudentEmail {
  const t = translator(input.locale);
  const money = (minor: number) =>
    new Intl.NumberFormat(INTL_LOCALE[input.locale], {
      style: 'currency',
      currency: input.currency,
    }).format(minor / 100);
  const kindOf = (kind: string) =>
    t(`order.kind.${ITEM_KINDS.find((known) => known === kind) ?? 'other'}`);
  const notes: EmailBlock[] = [
    ...(input.coupon
      ? [
          paragraph(
            t('order.coupon', { code: input.coupon.code, discount: money(input.coupon.discount) }),
          ),
        ]
      : []),
    ...(input.installments
      ? [
          paragraph(
            t('order.installments', {
              count: input.installments.count,
              first: money(input.installments.first),
            }),
          ),
        ]
      : []),
    ...(input.invoice
      ? [paragraph(t(`order.${input.invoice.document}`, { service: input.invoice.service }))]
      : []),
    ...(input.seller
      ? [
          paragraph(
            input.seller.taxId
              ? t('order.sellerTaxId', { name: input.seller.name, taxId: input.seller.taxId })
              : t('order.seller', { name: input.seller.name }),
          ),
        ]
      : []),
    ...(input.waiver ? [paragraph(t('order.waiver', { text: input.waiver }))] : []),
    ...input.legal.map(({ document, url }) => paragraph(t(`order.${document}`, { url }))),
  ];
  return message(t, input, {
    subject: t('order.subject', { number: String(input.number) }),
    preheader: t('order.preheader', { total: money(input.total) }),
    blocks: [
      paragraph(t('order.thanks')),
      {
        kind: 'table',
        rows: input.items.map((item) => ({
          label: t('order.item', { kind: kindOf(item.kind), title: item.title }),
          amount: money(item.amount),
        })),
        total: {
          label: t(input.vatIncluded ? 'order.totalVat' : 'order.total'),
          amount: money(input.total),
        },
      },
      ...notes,
      { kind: 'button', label: t('order.button'), url: input.url },
    ],
  });
}

export interface RefundEmailInput extends StudentEmailBase {
  name: string;
  number: number;
  currency: string;
  /** What was refunded, in minor units. */
  amount: number;
  /** The refund closed the student's access to the order's items. */
  accessClosed: boolean;
  /** The order's document and the invoicing service that corrects it (ADR 0033), or null. */
  invoice: { document: 'invoice' | 'bill'; service: string } | null;
}

/**
 * A refund (ADR 0037), whether asked in the panel or made in Stripe's dashboard: how much for which order, when the
 * money comes back, whether access closed, and who sends the corrected invoice.
 */
export function refundEmail(input: RefundEmailInput): StudentEmail {
  const t = translator(input.locale);
  const amount = new Intl.NumberFormat(INTL_LOCALE[input.locale], {
    style: 'currency',
    currency: input.currency,
  }).format(input.amount / 100);
  const number = String(input.number);
  return message(t, input, {
    subject: t('refund.subject', { number }),
    preheader: t('refund.preheader', { amount }),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(...withStrong((value) => t('refund.body', { amount: value, number }), amount)),
      paragraph(t('refund.timing')),
      paragraph(t(input.accessClosed ? 'refund.accessClosed' : 'refund.accessKept')),
      ...(input.invoice
        ? [paragraph(t(`refund.${input.invoice.document}`, { service: input.invoice.service }))]
        : []),
    ],
  });
}

export interface InstallmentEmailInput extends StudentEmailBase {
  name: string;
  number: number;
  /** The titles of what the order bought. */
  items: readonly string[];
}

/**
 * An unpaid installment (ADR 0039): at the first failure (`overdue`) and shortly before access is suspended
 * (`reminder`), with the amount, the day, and a button to Stripe's page to pay it.
 */
export function installmentOverdueEmail(
  input: InstallmentEmailInput & {
    kind: 'overdue' | 'reminder';
    currency: string;
    /** What is left to pay, in minor units. */
    amount: number;
    suspendedAt: Date;
    /** The day has passed: access is suspended already. */
    suspended: boolean;
    timeZone: string;
    url: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { kind } = input;
  const amount = new Intl.NumberFormat(INTL_LOCALE[input.locale], {
    style: 'currency',
    currency: input.currency,
  }).format(input.amount / 100);
  const date = new Intl.DateTimeFormat(INTL_LOCALE[input.locale], {
    dateStyle: 'long',
    timeZone: input.timeZone,
  }).format(input.suspendedAt);
  const number = String(input.number);
  const items = input.items.join(', ');
  return message(t, input, {
    subject: t(`installments.${kind}Subject`, { number }),
    preheader: t(`installments.${input.suspended ? 'suspended' : kind}Preheader`, { amount, date }),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(
        ...withStrong(
          (value) => t(`installments.${kind}Body`, { amount: value, number, items }),
          amount,
        ),
      ),
      input.suspended
        ? paragraph(t('installments.suspended'))
        : paragraph(...withStrong((value) => t('installments.deadline', { date: value }), date)),
      { kind: 'button', label: t('installments.button'), url: input.url },
      paragraph(t('installments.card')),
      paragraph(t('installments.paid')),
    ],
  });
}

/** The creator cancelled the installments (ADR 0039): nothing more is charged, and whether access closed. */
export function installmentsCanceledEmail(
  input: InstallmentEmailInput & { accessClosed: boolean },
): StudentEmail {
  const t = translator(input.locale);
  const number = String(input.number);
  return message(t, input, {
    subject: t('installments.canceledSubject', { number }),
    preheader: t('installments.canceledPreheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(t('installments.canceledBody', { number, items: input.items.join(', ') })),
      paragraph(t(input.accessClosed ? 'installments.accessClosed' : 'installments.accessKept')),
    ],
  });
}

/** The most of a creator's comment in the email; the quiz shows the whole. */
const COMMENT_MAX_LENGTH = 500;

/** A graded quiz (ADR 0055, mockup EmailGraded): passed or not, the creator's comments and the way to the quiz. */
export function quizGradedEmail(
  input: StudentEmailBase & {
    name: string;
    /** The quiz's title. */
    quiz: string;
    passed: boolean;
    percent: number;
    pass: number;
    /** Whether the student may try again. */
    again: boolean;
    comments: readonly { question: string; comment: string }[];
    url: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { quiz, passed, again } = input;
  const result = t(passed ? 'quiz.passed' : 'quiz.failed');
  const percent = String(input.percent);
  return message(t, input, {
    subject: t(passed ? 'quiz.passedSubject' : 'quiz.failedSubject', { quiz }),
    preheader: t(input.comments.length > 0 ? 'quiz.commented' : 'quiz.preheader', { percent }),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(
        ...withStrong(
          (value) => t('quiz.body', { quiz, result: value, pass: String(input.pass) }),
          `${result} (${percent}%)`,
        ),
      ),
      ...input.comments.map(({ question, comment }) =>
        paragraph(
          { strong: question },
          ` ${
            comment.length > COMMENT_MAX_LENGTH
              ? `${comment.slice(0, COMMENT_MAX_LENGTH - 1)}…`
              : comment
          }`,
        ),
      ),
      ...(again ? [paragraph(t('quiz.again'))] : []),
      { kind: 'button', label: t(again ? 'quiz.tryAgain' : 'quiz.show'), url: input.url },
    ],
  });
}

/** Work for an assignment that was graded (ADR 0056, mockup EmailGraded): the points, the comment and what is next. */
export function assignmentGradedEmail(
  input: StudentEmailBase & {
    name: string;
    /** The assignment's title. */
    assignment: string;
    passed: boolean;
    score: number;
    points: number;
    pass: number;
    comment: string;
    /** 0 when no more work can be sent. */
    attemptsLeft: number;
    /** `YYYY-MM-DD`; null without a due date. */
    dueOn: string | null;
    url: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { assignment, passed, comment, attemptsLeft, dueOn } = input;
  const again = !passed && attemptsLeft > 0;
  const state = passed ? 'passed' : again ? 'returned' : 'failed';
  const points = { score: String(input.score), points: String(input.points) };
  const date = dueOn
    ? new Intl.DateTimeFormat(input.locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
        new Date(`${dueOn}T00:00:00Z`),
      )
    : null;
  return message(t, input, {
    subject: t(`assignment.${state}Subject`, { assignment }),
    preheader: t(comment ? 'assignment.commented' : 'assignment.preheader', points),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(
        ...withStrong(
          (value) => t('assignment.body', { assignment, result: value, pass: String(input.pass) }),
          t(`assignment.${state}`, points),
        ),
      ),
      ...(comment
        ? [
            paragraph(
              comment.length > COMMENT_MAX_LENGTH
                ? `${comment.slice(0, COMMENT_MAX_LENGTH - 1)}…`
                : comment,
            ),
          ]
        : []),
      ...(again
        ? [
            paragraph(
              date
                ? t('assignment.leftUntil', { count: attemptsLeft, date })
                : t('assignment.left', { count: attemptsLeft }),
            ),
          ]
        : []),
      {
        kind: 'button',
        label: t(again ? 'assignment.improve' : 'assignment.show'),
        url: input.url,
      },
    ],
  });
}

/** A certificate was issued (ADR 0057, mockup EmailCertificate): where it is and where anyone checks it. */
export function certificateEmail(
  input: StudentEmailBase & {
    /** The name on the certificate. */
    name: string;
    title: string;
    course: string;
    number: string;
    /** `YYYY-MM-DD`; null without an end. */
    expiresOn: string | null;
    url: string;
    verifyUrl: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { course, number, expiresOn } = input;
  return message(t, input, {
    subject: t('certificate.subject', { title: input.title }),
    preheader: t('certificate.preheader'),
    blocks: [
      paragraph(t('certificate.greeting', { name: input.name })),
      paragraph(...withStrong((value) => t('certificate.body', { course, number: value }), number)),
      ...(expiresOn
        ? [
            paragraph(
              t('certificate.validUntil', {
                date: new Intl.DateTimeFormat(INTL_LOCALE[input.locale], {
                  dateStyle: 'long',
                  timeZone: 'UTC',
                }).format(new Date(`${expiresOn}T00:00:00Z`)),
              }),
            ),
          ]
        : []),
      paragraph(t('certificate.check', { url: input.verifyUrl })),
      { kind: 'button', label: t('certificate.show'), url: input.url },
    ],
  });
}

/** A certificate was revoked (ADR 0057, D8): why, in the creator's words when they chose "Inny". */
export function certificateRevokedEmail(
  input: StudentEmailBase & {
    name: string;
    course: string;
    number: string;
    reason: 'error' | 'refund' | 'fraud' | 'other';
    note: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { course, number, note } = input;
  const reason = input.reason === 'other' && note ? note : t(`certificate.reasons.${input.reason}`);
  return message(t, input, {
    subject: t('certificate.revokedSubject', { number }),
    preheader: t('certificate.revokedPreheader'),
    blocks: [
      paragraph(t('layout.greeting', { name: input.name })),
      paragraph(t('certificate.revokedBody', { number, course, reason })),
      paragraph(t('certificate.revokedCheck')),
    ],
  });
}

/** The most of a notice's text shown by mail clients after the subject. */
const PREHEADER_MAX_LENGTH = 110;

/**
 * What the creator's funnel tells a person who agreed to marketing (ADR 0054), in the creator's words. The link in the
 * footer and the mail client's own button both withdraw that consent.
 */
export function noticeEmail(
  input: StudentEmailBase & {
    title: string;
    text: string;
    button: { label: string; url: string } | null;
    /** The page that takes the person off. */
    unsubscribePage: string;
    /** The address a mail client posts to. */
    unsubscribeUrl: string;
  },
): StudentEmail {
  const t = translator(input.locale);
  const { platform } = input.brand;
  const lines = input.text.split(/\n+/).filter((line) => line.trim() !== '');
  const rendered = renderStudentEmail(input.brand, {
    locale: input.locale,
    // A subject is one line.
    subject: input.title.replace(/\s+/g, ' ').trim(),
    preheader: lines.join(' ').slice(0, PREHEADER_MAX_LENGTH),
    blocks: [
      ...lines.map((line) => paragraph(line)),
      ...(input.button ? [{ kind: 'button' as const, ...input.button }] : []),
    ],
    transactional: t('notice.why', { platform }),
    footerLink: { label: t('notice.unsubscribe'), url: input.unsubscribePage },
  });
  return {
    to: input.to,
    fromName: platform,
    unsubscribeUrl: input.unsubscribeUrl,
    ...rendered,
  };
}

import { smtpSender, type EmailSender } from '@openeduro/email';

// Kept on globalThis like the database: Next.js re-evaluates modules on hot reload.
const store = globalThis as typeof globalThis & { openeduroMailer?: EmailSender };

/** The installation's email sender (SMTP_URL, EMAIL_FROM), as the auth package sends with it. */
export function getMailer(): EmailSender {
  const url = process.env.SMTP_URL;
  if (!url) throw new Error('SMTP_URL is not set (see .env.example)');
  store.openeduroMailer ??= smtpSender({
    url,
    from: process.env.EMAIL_FROM || 'OpenEduro <no-reply@localhost>',
  });
  return store.openeduroMailer;
}

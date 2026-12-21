import nodemailer from 'nodemailer';

export * from './layout';
export * from './student-emails';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** The HTML version (ADR 0036: emails to students); sent alongside `text`, never instead of it. */
  html?: string;
  /**
   * The name shown as the sender, e.g. a platform's name on its students' emails (ADR 0028); the address stays the
   * installation's (EMAIL_FROM).
   */
  fromName?: string;
}

/** Sends transactional email. Adapters: SMTP (self-hosted, Mailpit in development); API providers later. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/**
 * The sender: `fromName` (or the name in `from`) before the address of `from`. A name never carries line breaks or
 * angle brackets, so it cannot add headers or another address.
 */
export function senderAddress(from: string, fromName?: string): { name: string; address: string } {
  const match = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const address = (match?.[2] ?? from).trim();
  const name = (fromName ?? match?.[1] ?? '')
    .replace(/[\r\n<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { name, address };
}

export function smtpSender({ url, from }: { url: string; from: string }): EmailSender {
  const transport = nodemailer.createTransport(url);
  return {
    async send({ to, subject, text, html, fromName }) {
      await transport.sendMail({ from: senderAddress(from, fromName), to, subject, text, html });
    },
  };
}

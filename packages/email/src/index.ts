import nodemailer from 'nodemailer';

export * from './booking-emails';
export * from './layout';
export * from './student-emails';
export * from './team-emails';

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
  /** Where a mail client takes the person off with one click (RFC 8058); only for marketing. */
  unsubscribeUrl?: string;
  /** A meeting for the person's calendar: the text of an `.ics` file (ADR 0058). */
  calendar?: string;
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

/** The headers a mail client shows its own "unsubscribe" for. */
export function unsubscribeHeaders(url: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${new URL(url).href}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export function smtpSender({ url, from }: { url: string; from: string }): EmailSender {
  const transport = nodemailer.createTransport(url);
  return {
    async send({ to, subject, text, html, fromName, unsubscribeUrl, calendar }) {
      await transport.sendMail({
        from: senderAddress(from, fromName),
        to,
        subject,
        text,
        html,
        ...(calendar
          ? {
              attachments: [
                {
                  filename: 'meeting.ics',
                  content: calendar,
                  contentType: 'text/calendar; charset=utf-8',
                },
              ],
            }
          : {}),
        ...(unsubscribeUrl ? { headers: unsubscribeHeaders(unsubscribeUrl) } : {}),
      });
    },
  };
}

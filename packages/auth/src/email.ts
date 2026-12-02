import nodemailer from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends transactional email. Adapters: SMTP (self-hosted, Mailpit in development); API providers later. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export function smtpSender({ url, from }: { url: string; from: string }): EmailSender {
  const transport = nodemailer.createTransport(url);
  return {
    async send({ to, subject, text }) {
      await transport.sendMail({ from, to, subject, text });
    },
  };
}

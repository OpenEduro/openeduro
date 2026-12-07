import { describe, expect, it } from 'vitest';
import { authEmail } from '../src/index';
import { studentWelcomeEmail } from '../src/emails';

describe('authEmail', () => {
  it.each([
    ['pl', 'verifyEmail', 'Potwierdź adres e-mail'],
    ['en', 'verifyEmail', 'Confirm your email address'],
    ['pl', 'resetPassword', 'Ustaw nowe hasło'],
    ['en', 'resetPassword', 'Set a new password'],
  ] as const)('renders the %s %s email with the name and the link', (locale, kind, subject) => {
    const message = authEmail(kind, {
      locale,
      to: 'ewa@example.com',
      name: 'Ewa',
      url: 'https://x.test/a?b=c',
    });

    expect(message).toMatchObject({ to: 'ewa@example.com', subject });
    expect(message.text).toContain('Ewa');
    expect(message.text).toContain('https://x.test/a?b=c');
  });
});

describe('studentWelcomeEmail for a product (PLAN 3 products)', () => {
  it('tells the buyer what they got and where to download it, not to start a course', () => {
    const email = studentWelcomeEmail({
      locale: 'pl',
      to: 'marta@example.com',
      name: 'Marta',
      platform: 'Akademia Anny',
      url: 'https://anna.example.com/learn',
      course: 'Ebook 30 dni',
      accessUntil: null,
      timeZone: 'Europe/Warsaw',
      magicLink: true,
      item: 'product',
    });
    expect(email.subject).toBe('Masz dostęp: Ebook 30 dni');
    expect(email.text).toContain('„Ebook 30 dni” na platformie Akademia Anny');
    expect(email.text).toContain('pobierz');
    expect(email.text).not.toContain('kurs');
    expect(email.text).toContain('https://anna.example.com/learn');
  });
});

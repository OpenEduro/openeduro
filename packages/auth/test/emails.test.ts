import { describe, expect, it } from 'vitest';
import { authEmail } from '../src/index';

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

import { describe, expect, it } from 'vitest';
import { messagesFor, resolveLocale } from '../src/index';

const defaults = {
  web: { home: { title: 'Witaj', subtitle: 'Wkrótce' } },
  notes: { title: 'Notatki' },
};
const english = { web: { home: { title: 'Welcome' } }, notes: { title: 'Notes' } };

describe('messagesFor (ADR 0011)', () => {
  it('falls back to the default language for a key missing in the requested one', () => {
    const messages = messagesFor({ defaults, requested: english, overrides: [] });

    expect(messages).toEqual({
      web: { home: { title: 'Welcome', subtitle: 'Wkrótce' } },
      notes: { title: 'Notes' },
    });
  });

  it('lets a tenant override win over both', () => {
    const messages = messagesFor({
      defaults,
      requested: english,
      overrides: [{ namespace: 'web', key: 'home.subtitle', value: 'Coming soon at Anna’s' }],
    });

    expect(messages.web).toEqual({ home: { title: 'Welcome', subtitle: 'Coming soon at Anna’s' } });
  });

  it('ignores prototype keys in message files', () => {
    const hostile = JSON.parse(
      '{"__proto__": {"polluted": "yes"}, "web": {"home": {"title": "Hi"}}}',
    ) as never;

    const messages = messagesFor({ defaults, requested: hostile, overrides: [] });

    expect(Object.getPrototypeOf(messages)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((messages as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not change the inputs', () => {
    const before = JSON.stringify({ defaults, english });

    messagesFor({
      defaults,
      requested: english,
      overrides: [{ namespace: 'web', key: 'home.title', value: 'x' }],
    });

    expect(JSON.stringify({ defaults, english })).toBe(before);
  });
});

describe('resolveLocale', () => {
  const available = ['pl', 'en'];

  it.each([
    [{ cookie: 'en', acceptLanguage: 'pl' }, 'en'],
    [{ acceptLanguage: 'de-DE,de;q=0.9,en-US;q=0.8,pl;q=0.5' }, 'en'],
    [{ acceptLanguage: 'pl-PL' }, 'pl'],
    [{ cookie: 'xx', acceptLanguage: 'fr' }, 'pl'],
    [{}, 'pl'],
  ])('picks the locale for %j', (input, expected) => {
    expect(resolveLocale({ ...input, available, fallback: 'pl' })).toBe(expected);
  });

  it.each([
    [{ acceptLanguage: 'pt-BR,pt;q=0.9' }, 'pt-BR'],
    [{ acceptLanguage: 'pt' }, 'pt-BR'],
    [{ cookie: 'pt-br' }, 'pt-BR'],
  ])('matches a regional tenant language case-insensitively for %j', (input, expected) => {
    expect(resolveLocale({ ...input, available: ['pl', 'en', 'pt-BR'], fallback: 'pl' })).toBe(
      expected,
    );
  });
});

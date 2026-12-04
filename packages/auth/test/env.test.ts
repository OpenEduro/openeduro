import { describe, expect, it } from 'vitest';
import { authConfigFromEnv } from '../src/index';

const BASE_ENV = {
  DATABASE_URL: 'postgres://openeduro_app:pw@localhost:5432/openeduro',
  BETTER_AUTH_URL: 'http://localhost:3000',
  BETTER_AUTH_SECRET: 'a'.repeat(32),
  SMTP_URL: 'smtp://localhost:1025',
};

describe('authConfigFromEnv', () => {
  it('builds the config from the environment', () => {
    const config = authConfigFromEnv({ ...BASE_ENV, TRUSTED_PROXIES: '10.0.0.0/8, 127.0.0.1' });

    expect(config).toMatchObject({
      databaseUrl: BASE_ENV.DATABASE_URL,
      baseURL: BASE_ENV.BETTER_AUTH_URL,
      locale: 'pl',
      trustedProxies: ['10.0.0.0/8', '127.0.0.1'],
    });
    expect(config.google).toBeUndefined();
  });

  it.each(['DATABASE_URL', 'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', 'SMTP_URL'])(
    'refuses to start without %s',
    (name) => {
      expect(() => authConfigFromEnv({ ...BASE_ENV, [name]: undefined })).toThrow(name);
    },
  );

  it('serves student areas on platform subdomains only when PLATFORM_DOMAIN is set (ADR 0028)', () => {
    expect(authConfigFromEnv(BASE_ENV).platformDomain).toBeUndefined();
    expect(
      authConfigFromEnv({ ...BASE_ENV, PLATFORM_DOMAIN: 'Kursy.Example.com' }).platformDomain,
    ).toBe('kursy.example.com');
    for (const wrong of [
      'https://kursy.example.com',
      'kursy.example.com/x',
      '*.example.com',
      '.example.com',
    ]) {
      expect(() => authConfigFromEnv({ ...BASE_ENV, PLATFORM_DOMAIN: wrong }), wrong).toThrow(
        /PLATFORM_DOMAIN/,
      );
    }
  });

  it('refuses a secret shorter than 32 characters', () => {
    expect(() => authConfigFromEnv({ ...BASE_ENV, BETTER_AUTH_SECRET: 'short' })).toThrow(/32/);
  });

  it('enables Google only when both credentials are set', () => {
    const half = authConfigFromEnv({ ...BASE_ENV, GOOGLE_CLIENT_ID: 'id' });
    const full = authConfigFromEnv({
      ...BASE_ENV,
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 's',
    });

    expect(half.google).toBeUndefined();
    expect(full.google).toEqual({ clientId: 'id', clientSecret: 's' });
  });

  it('rejects an unknown DEFAULT_LOCALE and accepts en', () => {
    expect(() => authConfigFromEnv({ ...BASE_ENV, DEFAULT_LOCALE: 'de' })).toThrow(
      /DEFAULT_LOCALE/,
    );
    expect(authConfigFromEnv({ ...BASE_ENV, DEFAULT_LOCALE: 'en' }).locale).toBe('en');
  });

  it.each(['0.0.0.0/0', '::/0'])(
    'rejects TRUSTED_PROXIES=%s, which would trust every hop',
    (entry) => {
      expect(() => authConfigFromEnv({ ...BASE_ENV, TRUSTED_PROXIES: entry })).toThrow(
        /TRUSTED_PROXIES/,
      );
    },
  );

  it('rejects a TRUSTED_PROXIES entry that is not an IP address or CIDR range', () => {
    expect(() =>
      authConfigFromEnv({ ...BASE_ENV, TRUSTED_PROXIES: '10.0.0.0/8, proxy.local' }),
    ).toThrow(/proxy\.local/);
  });

  it('rejects a BETTER_AUTH_URL that is not a URL', () => {
    for (const value of ['localhost:3000', 'ftp://example.com', 'not a url']) {
      expect(() => authConfigFromEnv({ ...BASE_ENV, BETTER_AUTH_URL: value })).toThrow(
        /BETTER_AUTH_URL/,
      );
    }
  });

  describe('in production', () => {
    const PRODUCTION = {
      ...BASE_ENV,
      NODE_ENV: 'production',
      BETTER_AUTH_URL: 'https://app.example.com',
      BETTER_AUTH_SECRET: 'Qm9vN3JhbmRvbVNlY3JldEZvclByb2R1Y3Rpb24xMjM0',
      TRUSTED_PROXIES: '10.0.0.0/8',
      EMAIL_FROM: 'OpenEduro <no-reply@example.com>',
    };

    it('accepts a complete configuration', () => {
      expect(() => authConfigFromEnv(PRODUCTION)).not.toThrow();
    });

    it('requires TRUSTED_PROXIES, so rate limiting sees real client IPs', () => {
      expect(() => authConfigFromEnv({ ...PRODUCTION, TRUSTED_PROXIES: '' })).toThrow(
        /TRUSTED_PROXIES/,
      );
    });

    it.each([
      ['the example value', 'dev-only-secret-change-me-0123456789abcdef'],
      ['a low-entropy value', 'a'.repeat(48)],
    ])('rejects %s as BETTER_AUTH_SECRET', (_case, secret) => {
      expect(() => authConfigFromEnv({ ...PRODUCTION, BETTER_AUTH_SECRET: secret })).toThrow(
        /BETTER_AUTH_SECRET/,
      );
    });

    it('requires an https BETTER_AUTH_URL, except for a local production build', () => {
      expect(() =>
        authConfigFromEnv({ ...PRODUCTION, BETTER_AUTH_URL: 'http://app.example.com' }),
      ).toThrow(/https/);
      expect(() =>
        authConfigFromEnv({ ...PRODUCTION, BETTER_AUTH_URL: 'http://localhost:3100' }),
      ).not.toThrow();
    });

    it('requires EMAIL_FROM', () => {
      expect(() => authConfigFromEnv({ ...PRODUCTION, EMAIL_FROM: undefined })).toThrow(
        /EMAIL_FROM/,
      );
    });
  });
});

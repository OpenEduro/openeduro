import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localAuthConfig } from '../src/cli/local-only';

// `pnpm db:seed` and `pnpm db:seed:qa` create accounts with a published password: they refuse to run anywhere but a
// local app.

class Exit extends Error {
  constructor(readonly code: number | string | null | undefined) {
    super(`process.exit(${code})`);
  }
}

beforeEach(() => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-at-least-32-characters-long');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/openeduro');
  vi.stubEnv('SMTP_URL', 'smtp://localhost:1025');
  vi.stubEnv('NODE_ENV', 'development');
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Exit(code);
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('localAuthConfig', () => {
  it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000'])(
    'answers with the auth settings for a local app at %s',
    (url) => {
      vi.stubEnv('BETTER_AUTH_URL', url);
      expect(localAuthConfig()).toMatchObject({ baseURL: url });
      expect(process.exit).not.toHaveBeenCalled();
    },
  );

  it('refuses an app on a public address', () => {
    vi.stubEnv('BETTER_AUTH_URL', 'https://akademia.example.com');
    expect(() => localAuthConfig()).toThrow(Exit);
    expect(process.exit).toHaveBeenCalledWith(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('only run for a local app'));
  });

  it('refuses a production build, even on localhost', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => localAuthConfig()).toThrow(Exit);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it('refuses a host that only starts like localhost', () => {
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost.example.com:3000');
    expect(() => localAuthConfig()).toThrow(Exit);
  });
});

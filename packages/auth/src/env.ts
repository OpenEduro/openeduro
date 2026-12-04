import { isIP } from 'node:net';
import type { AuthConfig } from './auth';
import { smtpSender } from './email';

const MIN_SECRET_LENGTH = 32;
const MIN_SECRET_DISTINCT_CHARACTERS = 12;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const PLACEHOLDER_SECRET = /change-me|dev-only|e2e-only|example|test-secret/i;

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

function isIpOrCidr(entry: string): boolean {
  const [address = '', prefix, ...rest] = entry.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  const bits = Number(prefix);
  // A /0 prefix would trust every hop, which defeats the point of listing proxies.
  return /^\d+$/.test(prefix) && bits >= 1 && bits <= (version === 4 ? 32 : 128);
}

function parseTrustedProxies(value: string | undefined): string[] {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const invalid = entries.filter((entry) => !isIpOrCidr(entry));
  if (invalid.length > 0) {
    throw new Error(
      `TRUSTED_PROXIES must list IP addresses or CIDR ranges; invalid: ${invalid.join(', ')}`,
    );
  }
  return entries;
}

function parseLocale(value: string | undefined): AuthConfig['locale'] {
  if (value === undefined || value === '') return 'pl';
  if (value === 'pl' || value === 'en') return value;
  throw new Error(`DEFAULT_LOCALE must be pl or en, not ${value}`);
}

function parseBaseUrl(value: string): URL {
  const invalid = new Error(
    `BETTER_AUTH_URL must be an absolute http(s) URL, e.g. https://app.example.com (got ${value})`,
  );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw invalid;
  return url;
}

/** Production refuses settings that would make auth unsafe (ADR 0009). */
function assertProductionReady(
  env: Env,
  secret: string,
  baseUrl: URL,
  trustedProxies: string[],
): void {
  if (trustedProxies.length === 0) {
    throw new Error(
      'TRUSTED_PROXIES must list the reverse proxies in front of the app in production; without them rate limiting cannot see client IPs',
    );
  }
  if (PLACEHOLDER_SECRET.test(secret) || new Set(secret).size < MIN_SECRET_DISTINCT_CHARACTERS) {
    throw new Error(
      'BETTER_AUTH_SECRET looks like a placeholder; generate one with: openssl rand -base64 48',
    );
  }
  // localhost is a secure context for browsers; it only appears for local production builds (e.g. e2e).
  if (baseUrl.protocol !== 'https:' && !LOCAL_HOSTS.has(baseUrl.hostname)) {
    throw new Error(
      'BETTER_AUTH_URL must use https in production (session cookies are Secure only over https)',
    );
  }
  required(env, 'EMAIL_FROM');
}

/** A host name with an optional port, e.g. `kursy.example.com` or `localhost:3000`. */
const DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?::\d{1,5})?$/;

function parsePlatformDomain(value: string | undefined): string | undefined {
  const domain = value?.trim().toLowerCase();
  if (!domain) return undefined;
  if (!DOMAIN.test(domain)) {
    throw new Error(
      'PLATFORM_DOMAIN must be a host name such as kursy.example.com (no scheme or path)',
    );
  }
  return domain;
}

/** Reads the auth configuration from the environment and refuses to start when something is missing or unsafe. */
export function authConfigFromEnv(env: Env = process.env): AuthConfig {
  const secret = required(env, 'BETTER_AUTH_SECRET');
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`BETTER_AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const baseURL = required(env, 'BETTER_AUTH_URL');
  const baseUrl = parseBaseUrl(baseURL);
  const trustedProxies = parseTrustedProxies(env.TRUSTED_PROXIES);
  const locale = parseLocale(env.DEFAULT_LOCALE);
  const platformDomain = parsePlatformDomain(env.PLATFORM_DOMAIN);
  if (env.NODE_ENV === 'production') assertProductionReady(env, secret, baseUrl, trustedProxies);
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : undefined;

  return {
    databaseUrl: required(env, 'DATABASE_URL'),
    baseURL,
    secret,
    email: smtpSender({
      url: required(env, 'SMTP_URL'),
      from: env.EMAIL_FROM || 'OpenEduro <no-reply@localhost>',
    }),
    locale,
    ...(trustedProxies.length > 0 ? { trustedProxies } : {}),
    ...(platformDomain ? { platformDomain } : {}),
    ...(google ? { google } : {}),
  };
}

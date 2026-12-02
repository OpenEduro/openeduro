import { expect, type Page } from '@playwright/test';

/**
 * A random client IP per test from the IPv6 documentation range (2001:db8::/32). Rate-limit entries live for
 * 15 minutes, so reruns must not reuse an address; the random part sits in the /64 prefix because Better Auth
 * groups IPv6 clients by /64. The app trusts the local proxy hop via TRUSTED_PROXIES in e2e.
 */
export function clientIp(): string {
  const group = () => Math.floor(Math.random() * 0xffff).toString(16);
  return `2001:db8:${group()}:${group()}::1`;
}

/** The demo creator from `pnpm db:seed` (CLAUDE.md, Commands). */
export const ANNA = { email: 'anna@example.com', password: 'Demo12345!' } as const;

/** Signs the page's browser context in through the auth API; the login screen arrives in 1.2b. */
export async function signInAsAnna(page: Page, baseURL: string | undefined): Promise<void> {
  const response = await page.request.post('/api/auth/sign-in/email', {
    data: ANNA,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(response.status(), await response.text()).toBe(200);
}

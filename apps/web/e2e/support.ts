import { expect, type APIRequestContext, type Page } from '@playwright/test';

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

/**
 * Waits for an email to `to` in Mailpit whose link matches `linkPath`, and returns that link. Matching on the
 * link, not the subject, keeps the test independent of DEFAULT_LOCALE.
 */
export async function emailedLink(
  request: APIRequestContext,
  to: string,
  linkPath: RegExp,
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const search = await request.get(`${MAILPIT_URL}/api/v1/search`, {
      params: { query: `to:"${to}"` },
    });
    expect(search.ok(), `Mailpit search failed (${search.status()}); is Mailpit running?`).toBe(
      true,
    );
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    for (const { ID } of messages) {
      const message = await request.get(`${MAILPIT_URL}/api/v1/message/${ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const link = Text.match(/https?:\/\/\S+/)?.[0];
      if (link && linkPath.test(link)) return link;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No email with a link matching ${linkPath} for ${to}`);
}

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

/** Signs the page's browser context in through the auth API: faster than the login screen, which has its own spec. */
export async function signInAsAnna(page: Page, baseURL: string | undefined): Promise<void> {
  const response = await page.request.post('/api/auth/sign-in/email', {
    data: ANNA,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(response.status(), await response.text()).toBe(200);
}

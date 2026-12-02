import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';

// PLAN item 1.2a: the auth API end to end, with real emails caught by Mailpit. The screens and a browser-driven
// version of this flow arrive in 1.2b.

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = 'Correct horse 42';

/**
 * A random client IP per test from the IPv6 documentation range (2001:db8::/32). Rate-limit entries live for
 * 15 minutes, so reruns must not reuse an address; the random part sits in the /64 prefix because Better Auth
 * groups IPv6 clients by /64. The app trusts the local proxy hop via TRUSTED_PROXIES in e2e.
 */
function clientIp(): string {
  const group = () => Math.floor(Math.random() * 0xffff).toString(16);
  return `2001:db8:${group()}:${group()}::1`;
}

function client(request: APIRequestContext, baseURL: string, ip: string) {
  const headers = { origin: baseURL, 'x-forwarded-for': ip };
  return {
    post: (path: string, data: unknown) => request.post(`/api/auth${path}`, { data, headers }),
    get: (url: string) => request.get(url, { headers, maxRedirects: 0 }),
  };
}

/**
 * Waits for an email to `to` in Mailpit whose link matches `linkPath`, and returns that link. Matching on the
 * link, not the subject, keeps the test independent of DEFAULT_LOCALE.
 */
async function emailedLink(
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

test('sign up, verify the email, sign in, reset the password', async ({ request, baseURL }) => {
  const api = client(request, baseURL ?? '', clientIp());
  const email = `e2e-${randomUUID()}@example.com`;

  const signUp = await api.post('/sign-up/email', {
    name: 'Ewa Testowa',
    email,
    password: PASSWORD,
    acceptTerms: true,
  });
  expect(signUp.status()).toBe(200);

  const beforeVerify = await api.post('/sign-in/email', { email, password: PASSWORD });
  expect(beforeVerify.status()).toBe(403);

  const verifyLink = await emailedLink(request, email, /\/api\/auth\/verify-email\?/);
  expect((await api.get(verifyLink)).status()).toBeLessThan(400);

  const signIn = await api.post('/sign-in/email', { email, password: PASSWORD });
  expect(signIn.status()).toBe(200);

  const forgot = await api.post('/request-password-reset', { email, redirectTo: '/new-password' });
  expect(forgot.status()).toBe(200);
  const resetLink = await emailedLink(request, email, /\/api\/auth\/reset-password\//);
  const redirect = await api.get(resetLink);
  const token = new URL(redirect.headers().location ?? '', baseURL).searchParams.get('token');
  expect(token).toBeTruthy();

  const newPassword = 'Brand new secret 7';
  expect((await api.post('/reset-password', { token, newPassword })).status()).toBe(200);
  expect((await api.post('/sign-in/email', { email, password: PASSWORD })).status()).toBe(401);
  expect((await api.post('/sign-in/email', { email, password: newPassword })).status()).toBe(200);
});

test('blocks the 6th sign-in attempt from one IP within 15 minutes', async ({
  request,
  baseURL,
}) => {
  const api = client(request, baseURL ?? '', clientIp());
  const body = { email: `nobody-${randomUUID()}@example.com`, password: 'Wrong password 1' };
  const statuses: number[] = [];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    statuses.push((await api.post('/sign-in/email', body)).status());
  }

  expect(statuses.slice(0, 5)).not.toContain(429);
  expect(statuses[5]).toBe(429);
});

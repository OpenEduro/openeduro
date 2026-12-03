import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { clientIp, emailedLink } from './support';

// PLAN item 1.2a: the auth API end to end, with real emails caught by Mailpit. The same flow through the screens
// (1.2b) is in auth-screens.spec.ts.

const PASSWORD = 'Correct horse 42';

function client(request: APIRequestContext, baseURL: string, ip: string) {
  const headers = { origin: baseURL, 'x-forwarded-for': ip };
  return {
    post: (path: string, data: unknown) => request.post(`/api/auth${path}`, { data, headers }),
    get: (url: string) => request.get(url, { headers, maxRedirects: 0 }),
  };
}

test('sign up, verify the email, sign in, reset the password', async ({ request, baseURL }) => {
  const api = client(request, baseURL ?? '', clientIp());
  const email = `e2e-${randomUUID()}@example.com`;

  const signUp = await api.post('/sign-up/email', {
    name: 'Ewa Testowa',
    email,
    password: PASSWORD,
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

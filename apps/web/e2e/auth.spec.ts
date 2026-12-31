import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ANNA, authClient, clientIp } from './support';

// PLAN item 1.2a: the auth API of an installation that has its platform. Signing up is in
// fresh-install/sign-up.spec.ts.

test('refuses sign-up the same way whether or not the address has an account (ADR 0047)', async ({
  request,
  baseURL,
}) => {
  const api = authClient(request, baseURL ?? '', clientIp());
  for (const email of [ANNA.email, `e2e-${randomUUID()}@example.com`]) {
    const response = await api.post('/sign-up/email', {
      name: 'Ewa Testowa',
      email,
      password: 'Correct horse 42',
    });

    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ code: 'SIGN_UP_CLOSED', message: 'SIGN_UP_CLOSED' });
  }
});

test('blocks the 6th sign-in attempt from one IP within 15 minutes', async ({
  request,
  baseURL,
}) => {
  const api = authClient(request, baseURL ?? '', clientIp());
  const body = { email: `nobody-${randomUUID()}@example.com`, password: 'Wrong password 1' };
  const statuses: number[] = [];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    statuses.push((await api.post('/sign-in/email', body)).status());
  }

  expect(statuses.slice(0, 5)).not.toContain(429);
  expect(statuses[5]).toBe(429);
});

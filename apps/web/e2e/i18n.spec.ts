import { expect, test } from '@playwright/test';

// PLAN item 1.4: the interface language follows the cookie, then Accept-Language; a tenant's override wins.

const TAGLINE = {
  pl: 'Platforma dla ekspertów: kursy, produkty cyfrowe, konsultacje i społeczności.',
  en: 'A platform for experts: courses, digital products, consultations and communities.',
};

test('follows Accept-Language', async ({ browser }) => {
  for (const [locale, tagline] of Object.entries(TAGLINE)) {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByText(tagline)).toBeVisible();
    await context.close();
  }
});

test('lets the NEXT_LOCALE cookie win over Accept-Language', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ locale: 'pl' });
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: baseURL ?? '' }]);
  const page = await context.newPage();
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText(TAGLINE.en)).toBeVisible();
  await context.close();
});

test("shows the tenant's override after Anna signs in", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ locale: 'pl' });
  const signIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: 'anna@example.com', password: 'Demo12345!' },
    headers: {
      origin: baseURL ?? '',
      'x-forwarded-for': `2001:db8:${Date.now().toString(16).slice(-4)}::7`,
    },
  });
  expect(signIn.status()).toBe(200);
  const page = await context.newPage();
  await page.goto('/');

  await expect(page.getByText('Akademia Anny: kursy, które zmieniają nawyki.')).toBeVisible();
  await context.close();
});

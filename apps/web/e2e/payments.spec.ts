import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
} from './support';

// PLAN 3, payments module (ADR 0030) on the demo platform: the creator links Stripe (mockup SettingsPayments) and sets
// a course's price (mockup CourseSettings, "Cena"); a buyer pays on the platform's address (mockups Checkout and
// ThankYou) and the course opens with the welcome email. Stripe is the e2e stub (e2e/stubs/stripe.ts): its onboarding
// and payment are test endpoints, and its webhooks are signed like Stripe's. The e2e database is reused between runs,
// so the demo platform may be linked already; every course and buyer is this run's own. The onboarding step
// "Płatności" of a new platform is in e2e/fresh-install.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** "Połącz Stripe" through the stub's onboarding, unless an earlier run linked the demo platform already. */
async function linkStripe(page: Page): Promise<void> {
  await page.goto('/admin/settings/payments');
  await expect(page.getByRole('heading', { level: 2, name: 'Płatności' })).toBeAttached();
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) {
    await connect.click();
    await expect(page).toHaveURL(/\/admin\/settings\/payments$/);
  }
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

/** A published course of this run, sold at 497 zł (or 697 before), in 3 installments too. */
async function courseForSale(page: Page, title: string, slug: string): Promise<string> {
  const courseId = await newCourse(page, title, slug, 'video');
  await publishCourse(page);
  await page.goto(`/admin/courses/${courseId}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  const price = page.getByRole('textbox', { name: 'Cena', exact: true });
  const installments = page.getByRole('textbox', { name: 'Raty' });
  const compareAt = page.getByRole('textbox', { name: 'Cena przekreślona (opcjonalnie)' });
  await expect(price).toHaveAccessibleDescription('Pusta albo 0 = kurs nie jest sprzedawany.');
  // No minimum or maximum of the app's own (ADR 0032): only what is no amount is refused.
  await price.fill('dużo');
  await installments.fill('13');
  await save.click();
  await expect(price).toHaveAccessibleDescription('Wpisz kwotę, np. 497 albo 497,50.');
  await expect(price).toBeFocused();
  await price.fill('497');
  await expect(installments).toHaveAccessibleDescription('Największa wartość to 12.');
  await installments.fill('3');
  await compareAt.fill('400');
  await save.click();
  await expect(compareAt).toHaveAccessibleDescription('Cena przekreślona musi być wyższa od ceny.');
  await compareAt.fill('697');
  await expectAccessible(page, 'course settings with a price');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await page.reload();
  await expect(price).toHaveValue('497');
  await expect(installments).toHaveValue('3');
  return courseId;
}

/** A buyer of their own on the platform's address, with the course in the cart (its old checkout address). */
async function checkoutPage(browser: Browser, baseURL: string | undefined, slug: string) {
  const buyer = await newBrowser(browser, baseURL);
  const response = await buyer.goto(`${demoStudentArea(baseURL)}/checkout/${slug}`);
  await expect(buyer).toHaveURL(/\/checkout$/);
  // No other site frames the payment page, and search engines skip it.
  expect(response?.headers()['x-frame-options']).toBe('DENY');
  expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await hydrated(buyer.getByRole('button', { name: 'Dalej' }));
  return buyer;
}

test('a creator links Stripe and sells a course; a buyer pays and the course opens', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  // Stripe decides the methods; BLIK says it takes no recurring payments.
  await expect(page.getByText(/^Pieniądze od kursantów trafiają bezpośrednio/)).toBeVisible();
  await expect(page.getByText('Karty i portfele (Apple Pay, Google Pay)')).toBeVisible();
  await expect(page.getByText('Nie obsługuje płatności cyklicznych (rat).')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Otwórz panel Stripe' })).toHaveAttribute(
    'href',
    'https://dashboard.stripe.com/',
  );
  await expectAccessible(page, 'payment settings');

  const title = `Kurs na sprzedaż ${run}`;
  const slug = `sprzedaz-${run}`;
  await courseForSale(page, title, slug);

  // Checkout: the summary, then the buyer's details, checked before anything is sent.
  const buyer = await checkoutPage(browser, baseURL, slug);
  await expect(buyer).toHaveTitle('Koszyk · Akademia Anny');
  await expect(heading(buyer)).toHaveText('Zamówienie');
  await expect(buyer.getByRole('banner')).toContainText('Bezpieczna płatność');
  const summary = buyer.getByRole('region', { name: 'Podsumowanie' });
  await expect(summary.getByRole('listitem')).toHaveCount(1);
  await expect(summary.getByRole('listitem')).toContainText(title);
  await expect(summary.getByRole('listitem')).toContainText('Kurs online');
  await expect(summary).toContainText(/Do zapłaty\s*497,00\szł/);
  await expect(summary.getByRole('button', { name: `Usuń z koszyka: ${title}` })).toBeVisible();
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  const email = buyer.getByRole('textbox', { name: 'E-mail' });
  await expect(email).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(email).toBeFocused();
  const waiver = buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ });
  await expect(waiver).toHaveAccessibleDescription('Zaznacz, aby dostać dostęp od razu.');
  const student = newStudent(run, 'kupujaca');
  await email.fill(student.email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Marta Kupująca');
  await expect(buyer.getByRole('radio', { name: /^Jednorazowo/ })).toBeChecked();
  await waiver.click();
  await expectAccessible(buyer, 'checkout details');
  await buyer.getByRole('button', { name: 'Dalej' }).click();

  // Stripe's payment form (the stub's test payment), then the ThankYou page. The focus follows the step.
  await expect(buyer.getByRole('heading', { level: 2, name: 'Płatność' })).toBeFocused();
  const pay = buyer.getByRole('button', { name: /^Zapłać 497,00\szł$/ });
  await expect(buyer.getByRole('region', { name: 'Płatność' })).toContainText(student.email);
  await expectAccessible(buyer, 'checkout payment');
  await pay.click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_/);
  await expect(heading(buyer)).toHaveText('Dziękujemy, Marta!');
  await expect(buyer.getByRole('status').first()).toHaveText(
    new RegExp(`^Zamówienie #\\d+ opłacone\\. Dostęp do kursu wyślemy na ${student.email}\\.$`),
  );
  await expect(buyer.getByText(`Kurs: ${title}`)).toBeVisible();
  await expect(buyer.getByRole('link', { name: 'Przejdź do kursu' })).toHaveAttribute(
    'href',
    `/learn/courses/${slug}`,
  );
  await expectAccessible(buyer, 'thank you');

  // The paid order opens the course: the welcome email signs the buyer in on the platform's address.
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${title}$`),
  );
  const area = demoStudentArea(baseURL);
  // Every email to a student is in the platform's brand, as HTML with a text version (ADR 0036).
  expect(welcome.html).toContain('<html lang="pl">');
  expect(welcome.html).toContain(`<strong>${title}</strong>`);
  expect(welcome.html).toContain(
    'Wiadomość transakcyjna — dostajesz ją, bo masz konto na platformie Akademia Anny.',
  );

  // The order confirmation (mockup EmailReceipt): the order, its total and a link to the student area.
  const receipt = await emailWithSubject(
    request,
    student.email,
    /^Zamówienie #\d+ — potwierdzenie$/,
  );
  expect(receipt.text).toMatch(new RegExp(`Kurs: ${title} — 497,00\\szł`));
  expect(receipt.text).toMatch(/Razem( \(w tym VAT\))? — 497,00\szł/);
  expect(receipt.link).toBe(`${area}/learn`);
  expect(receipt.html).toMatch(/>Akademia Anny<\/td>/);

  await buyer.goto(welcome.link);
  await expect(buyer).toHaveURL(`${area}/learn`);
  await expect(buyer.getByRole('listitem').filter({ hasText: title })).toBeVisible();
});

test('a buyer pays a course in installments by card', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  const title = `Kurs na raty ${run}`;
  const slug = `raty-${run}`;
  await courseForSale(page, title, slug);

  const buyer = await checkoutPage(browser, baseURL, slug);
  await expect(buyer.getByRole('region', { name: 'Podsumowanie' })).toContainText(
    /Albo 3 raty kartą: 165,68\szł teraz, potem 165,66\szł co miesiąc\./,
  );
  const student = newStudent(run, 'ratalna');
  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(student.email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ola Ratalna');
  await buyer.getByRole('radio', { name: /^3 raty kartą/ }).click();
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  // The first installment is paid now.
  await buyer.getByRole('button', { name: /^Zapłać 165,68\szł$/ }).click();
  await expect(heading(buyer)).toHaveText('Dziękujemy, Ola!');
  // One confirmation, with the first installment paid now (ADR 0036).
  const receipt = await emailWithSubject(
    request,
    student.email,
    /^Zamówienie #\d+ — potwierdzenie$/,
  );
  expect(receipt.text).toMatch(
    /Rata 1 z 3: 165,68\szł\. Kolejne raty pobierzemy co miesiąc z tej samej karty\./,
  );
});

test('only a course for sale goes into the cart, and Stripe’s webhook takes only signed events', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await signInAsAnna(page, baseURL);
  // A published course without a price is not sold.
  const slug = `bez-ceny-${run}`;
  await newCourse(page, `Kurs bez ceny ${run}`, slug, 'video');
  await publishCourse(page);
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  // Not in the cart: the cart says so and stays empty.
  for (const add of [`course:${slug}`, `course:nie-ma-takiego-${run}`, 'coupon:x']) {
    await visitor.goto(`${area}/checkout?add=${add}`);
    await expect(
      visitor.getByText('Nie znaleźliśmy tej pozycji. Może nie jest już w sprzedaży.'),
    ).toBeVisible();
    await expect(visitor.getByRole('heading', { name: 'Koszyk jest pusty' })).toBeVisible();
    await expect(visitor).toHaveURL(/\/checkout$/);
  }
  expect((await visitor.goto(`${area}/thank-you?session_id=cs_nieznana`))?.status()).toBe(404);

  const event = JSON.stringify({ id: 'evt_forged', type: 'account.updated', account: 'acct_x' });
  const forged = await request.post('/api/webhooks/stripe', {
    data: event,
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=1,v1=${'0'.repeat(64)}` },
  });
  expect(forged.status()).toBe(400);
  const own = await request.post(`/api/webhooks/stripe/${randomUUID()}`, {
    data: event,
    headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=00' },
  });
  expect(own.status()).toBe(400);
  expect(
    (await request.post('/api/webhooks/stripe/not-a-platform', { data: event })).status(),
  ).toBe(404);
});

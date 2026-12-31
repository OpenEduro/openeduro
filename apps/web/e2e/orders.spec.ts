import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  courseForSale,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
} from './support';

// PLAN 3 orders (ADR 0037) on the demo platform: the panel's "Zamówienia" (mockup Orders) with its tabs, search and
// CSV, an order's page (mockup OrderDetail) with its details and history, and "Zwróć środki" (mockup RefundDialog):
// a partial refund that keeps access, then the rest, which closes it; each refund e-mails the buyer. Checkouts that
// run out of time leave the lists, failed ones show under "Nieudane". Stripe is the e2e stub (e2e/stubs/stripe.ts).
// The e2e database is reused between runs, so every buyer and course is this run's own and the tests search by them.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const ORDERS = '/admin/orders';
const STRIPE = `http://localhost:${process.env.E2E_STRIPE_PORT ?? 3103}`;
const course = { title: `Kurs do zwrotu ${run}`, slug: `zwrot-${run}` };
const buyer = newStudent(run, 'zwrot');

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Status zamówień' }).getByRole('button', { name, exact: true });
const search = (page: Page) =>
  page.getByRole('searchbox', { name: 'Szukaj po numerze, kupującym lub produkcie…' });
/** The list's "no results" line (its status line for screen readers says the same). */
const noResults = (page: Page, text: string | RegExp) => page.locator('strong', { hasText: text });
const orderLink = (page: Page, order: number) =>
  page.getByRole('link', { name: `Otwórz zamówienie #${order}` });

/**
 * Finds an order by its buyer's address and waits for the results. The order may be on the list before the search too,
 * so only the page's address tells; until then the search would undo a click on the list.
 */
async function searchFor(page: Page, email: string): Promise<void> {
  await search(page).fill(email);
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(email)}`));
}

/** "Połącz Stripe" through the stub's onboarding, unless the demo platform is linked already. */
async function linkStripe(page: Page): Promise<void> {
  await page.goto('/admin/settings/payments');
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

/** A buyer of their own with this run's course in the cart, the details filled in, on Stripe's payment step. */
async function toPayment(
  browser: Browser,
  baseURL: string | undefined,
  person: { email: string; name: string },
): Promise<Page> {
  const page = await newBrowser(browser, baseURL);
  await page.goto(`${demoStudentArea(baseURL)}/checkout?add=course:${course.slug}`);
  await expect(page).toHaveURL(/\/checkout$/);
  await hydrated(page.getByRole('button', { name: 'Dalej' }));
  await page.getByRole('textbox', { name: 'E-mail' }).fill(person.email);
  await page.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill(person.name);
  await page.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Płatność' })).toBeFocused();
  return page;
}

/** The stub's payment, then the ThankYou page's order number. */
async function pay(page: Page): Promise<number> {
  await page.getByRole('button', { name: /^Zapłać 497,00\szł$/ }).click();
  await expect(page).toHaveURL(/\/thank-you\?session_id=cs_/);
  const status = page.getByRole('status').first();
  await expect(status).toHaveText(/^Zamówienie #\d+ opłacone\./);
  const order = Number(/#(\d+)/.exec((await status.textContent()) ?? '')?.[1]);
  await page.context().close();
  return order;
}

/** The checkout session of a buyer on the payment step, without paying it: "Zapłać" is stopped on its way. */
async function unpaidSession(page: Page): Promise<string> {
  let sessionId = '';
  await page.route(`${STRIPE}/test/checkout/sessions/*/pay`, async (route) => {
    sessionId = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[4] ?? '');
    await route.abort();
  });
  await page.getByRole('button', { name: /^Zapłać 497,00\szł$/ }).click();
  await expect.poll(() => sessionId).toMatch(/^cs_/);
  await page.context().close();
  return sessionId;
}

/** The list searched for `term` on `tabName`. */
async function searchOrders(page: Page, tabName: string, term: string): Promise<void> {
  await tab(page, tabName).click();
  await expect(tab(page, tabName)).toHaveAttribute('aria-pressed', 'true');
  await search(page).fill(term);
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(term);
}

let order = 0;

test('the owner finds an order by its buyer, opens it and downloads the list as CSV', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  await courseForSale(page, course.title, course.slug);
  order = await pay(await toPayment(browser, baseURL, { email: buyer.email, name: 'Ewa Zwrotna' }));

  // Sprzedaż → Zamówienia: the last 30 days and OpenEduro's fee of 0, then the orders, newest first.
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Zamówienia', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${ORDERS}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zamówienia');
  await expect(
    page.getByText(/^Ostatnie 30 dni · .* · prowizja OpenEduro: 0,00\szł$/),
  ).toBeVisible();
  await expect(tab(page, 'Wszystkie')).toHaveAttribute('aria-pressed', 'true');
  await hydrated(search(page));

  // The buyer's e-mail finds the order; it is paid by card.
  await searchFor(page, buyer.email);
  await expect(orderLink(page, order)).toBeVisible();
  const row = page.getByRole('listitem').filter({ has: orderLink(page, order) });
  await expect(row).toContainText('Ewa Zwrotna');
  await expect(row).toContainText(course.title);
  await expect(row).toContainText(/497,00\szł/);
  await expect(row).toContainText('Karta');
  await expect(row).toContainText('Opłacone');
  await expectAccessible(page, 'orders list');

  // Its tab keeps it, another tab does not; a search for nothing says so and is cleared.
  await tab(page, 'Opłacone').click();
  await expect(orderLink(page, order)).toBeVisible();
  await tab(page, 'Zwrócone').click();
  await expect(noResults(page, `Brak wyników dla „${buyer.email}”`)).toBeVisible();
  await tab(page, 'Wszystkie').click();
  await search(page).fill(`brak-${run}`);
  await expect(noResults(page, `Brak wyników dla „brak-${run}”`)).toBeVisible();
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(search(page)).toBeFocused();

  // The course's title finds it too, and the CSV holds what the list shows.
  await search(page).fill(course.title);
  // The unfiltered list shows the order already: the search has to end first, or its new address undoes a click.
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(course.title);
  await expect(orderLink(page, order)).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Eksport CSV' }).click();
  const csv = await readFile((await (await downloading).path()) ?? '', 'utf8');
  const lines = csv.split('\r\n');
  expect(lines[0]).toContain(
    'Nr,Kupujący,E-mail,Produkty,Kwota,Zwrócono,Waluta,Metoda,Status,Data',
  );
  expect(lines.find((line) => line.startsWith(`${order},`))).toContain(
    `${order},Ewa Zwrotna,${buyer.email},${course.title},497.00,0.00,PLN,Karta,Opłacone,`,
  );

  // The order's page: breadcrumbs, its details and what happened, in order.
  await orderLink(page, order).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Zamówienie #${order}`);
  await expect(page.getByRole('navigation', { name: 'Ścieżka' })).toContainText('Zamówienia');
  const details = region(page, 'Szczegóły');
  await expect(details).toContainText(`Ewa Zwrotna · ${buyer.email}`);
  await expect(details).toContainText(course.title);
  await expect(details).toContainText('Karta');
  await expect(details).toContainText(/Płatność Stripe\s*pi_/);
  await expect(details).toContainText('Opłacone');
  const history = region(page, 'Historia').getByRole('listitem');
  await expect(history.first()).toContainText('złożono zamówienie');
  await expect(history).toContainText([/płatność Karta potwierdzona \(497,00\szł\)/]);
  await expect(history).toContainText([`nadano dostęp: ${course.title}`]);
  await expectAccessible(page, 'order detail');

  // The buyer's page (ADR 0038): the money, the order, and an access only a refund closes.
  await details.getByRole('link', { name: 'Ewa Zwrotna' }).click();
  await expect(page).toHaveURL(/\/admin\/students\/[0-9a-f-]{36}$/);
  await expect(region(page, 'Dane')).toContainText(/497,00\szł/);
  await expect(region(page, 'Zamówienia (1)')).toContainText('Opłacone');
  const accesses = region(page, 'Dostępy (1)');
  await expect(accesses).toContainText(`Kurs: ${course.title}`);
  await expect(accesses).toContainText('Opłacony: zamyka go tylko zwrot.');
  await expect(accesses.getByRole('button')).toHaveCount(0);
  await expectAccessible(page, 'the buyer among students');
  await orderLink(page, order).click();

  await page.getByRole('link', { name: 'Wróć do zamówień' }).click();
  await expect(page).toHaveURL(new RegExp(`${ORDERS}(\\?|$)`));
});

test('the owner refunds part of an order and keeps the access, then the rest, which closes it', async ({
  page,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  expect(order, 'the first test placed the order').toBeGreaterThan(0);
  await signInAsAnna(page, baseURL);
  await page.goto(ORDERS);
  await hydrated(search(page));
  await searchFor(page, buyer.email);
  await orderLink(page, order).click();
  const open = page.getByRole('button', { name: 'Zwróć środki' });
  await hydrated(open);
  await open.click();

  // The dialog checks its own fields only: the amount is what is left, the reason and the confirmation are asked for.
  const dialog = page.getByRole('dialog', { name: 'Zwrócić środki?' });
  await expect(dialog).toContainText(`Zamówienie #${order}`);
  await expect(dialog).toContainText('Karta');
  const amount = dialog.getByRole('textbox', { name: 'Kwota zwrotu' });
  await expect(amount).toHaveValue('497');
  await expect(
    dialog.getByText('Zwrot całości zamyka dostęp do zakupionych materiałów.'),
  ).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Zwróć środki' });
  await amount.fill('');
  await submit.click();
  await expect(amount).toHaveAccessibleDescription(/Podaj kwotę zwrotu\./);
  await expect(amount).toBeFocused();
  const reason = dialog.getByRole('combobox', { name: 'Powód' });
  await expect(reason).toHaveAccessibleDescription('Wybierz powód zwrotu.');
  const confirm = dialog.getByRole('checkbox', { name: /Rozumiem, że zwrotu nie można cofnąć/ });
  await expect(confirm).toHaveAccessibleDescription('Potwierdź, że rozumiesz skutki zwrotu.');
  await amount.fill('600');
  await expect(amount).toHaveAccessibleDescription(
    /Nie możesz zwrócić więcej niż zostało \(497,00\szł\)\./,
  );
  await amount.fill('abc');
  await expect(amount).toHaveAccessibleDescription(/Wpisz kwotę, np\. 120,50\./);
  // "Inny" needs a description of the reason.
  await reason.selectOption({ label: 'Inny' });
  const note = dialog.getByRole('textbox', { name: 'Opis powodu' });
  await expect(note).toHaveAccessibleDescription(/Minimum 5 znaków\./);
  await reason.selectOption({ label: 'Prośba kupującego' });
  await expect(dialog.getByRole('textbox', { name: 'Opis (opcjonalnie)' })).toBeVisible();

  // A partial refund: access stays unless the owner ticks it off.
  await amount.fill('100');
  const closeAccess = dialog.getByRole('checkbox', {
    name: 'Odbierz dostęp do zakupionych materiałów po zwrocie',
  });
  await expect(closeAccess).not.toBeChecked();
  await expect(dialog.getByText('Zwrot całości zamyka dostęp')).toHaveCount(0);
  await confirm.click();
  await expectAccessible(page, 'refund dialog');
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: 'Zwrot zlecony. Kupujący dostanie e-mail.' }),
  ).toBeVisible();

  // Stripe confirms it in the background: the order is partly refunded, the history says who asked for it and why.
  const details = region(page, 'Szczegóły');
  const history = region(page, 'Historia').getByRole('listitem');
  await expect(async () => {
    await page.reload();
    await expect(details).toContainText(/Zwrócono 100,00\szł/, { timeout: 1_000 });
    await expect(details).toContainText('Zwrócone częściowo', { timeout: 1_000 });
    await expect(history).toContainText(
      [/zwrot 100,00\szł — Prośba kupującego, zlecony przez Anna/],
      { timeout: 1_000 },
    );
    await expect(history.filter({ hasText: 'czeka na potwierdzenie Stripe' })).toHaveCount(0, {
      timeout: 1_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(details).not.toContainText('Dostęp odebrany przy zwrocie');
  const partial = await emailWithSubject(
    request,
    buyer.email,
    new RegExp(`^Zwrot do zamówienia #${order}$`),
  );
  expect(partial.text).toMatch(/zleciliśmy zwrot 100,00\szł za zamówienie #\d+\./);
  expect(partial.text).toContain('Dostęp do materiałów z zamówienia zostaje bez zmian.');

  // The rest: what is left, and the whole of it closes the access.
  await hydrated(page.getByRole('button', { name: 'Zwróć środki' }));
  await page.getByRole('button', { name: 'Zwróć środki' }).click();
  await expect(amount).toHaveValue('397');
  await expect(closeAccess).toHaveCount(0);
  await reason.selectOption({ label: 'Inny' });
  await note.fill('Kurs nie spełnił oczekiwań');
  await confirm.click();
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(async () => {
    await page.reload();
    await expect(details.getByText('Zwrócone', { exact: true })).toBeVisible({ timeout: 1_000 });
    await expect(details).toContainText('Dostęp odebrany przy zwrocie', { timeout: 1_000 });
    await expect(history).toContainText([`zamknięto dostęp: ${course.title}`], {
      timeout: 1_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(history).toContainText([/„Kurs nie spełnił oczekiwań”/]);
  // Nothing is left to refund.
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
  await expect(async () => {
    const whole = await emailWithSubject(
      request,
      buyer.email,
      new RegExp(`^Zwrot do zamówienia #${order}$`),
      2_000,
    );
    expect(whole.text).toMatch(/zleciliśmy zwrot 397,00\szł/);
    expect(whole.text).toContain('Dostęp do materiałów z zamówienia został zamknięty.');
  }).toPass({ timeout: 60_000 });

  // The list moves it to "Zwrócone".
  await page.goto(ORDERS);
  await hydrated(search(page));
  await searchOrders(page, 'Zwrócone', buyer.email);
  await expect(page.getByRole('listitem').filter({ has: orderLink(page, order) })).toContainText(
    'Zwrócone',
  );
});

test('a refund that did not reach the buyer is shown, and can be made again', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  const person = newStudent(run, 'nieudany-zwrot');
  const placed = await pay(
    await toPayment(browser, baseURL, { email: person.email, name: 'Jan Zwrotny' }),
  );
  await signInAsAnna(page, baseURL);
  await page.goto(ORDERS);
  await hydrated(search(page));
  await searchFor(page, person.email);
  await orderLink(page, placed).click();
  const details = region(page, 'Szczegóły');
  const open = page.getByRole('button', { name: 'Zwróć środki' });
  const refundWhole = async () => {
    await hydrated(open);
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Zwrócić środki?' });
    await expect(dialog.getByRole('textbox', { name: 'Kwota zwrotu' })).toHaveValue('497');
    await dialog.getByRole('combobox', { name: 'Powód' }).selectOption({
      label: 'Prośba kupującego',
    });
    await dialog.getByRole('checkbox', { name: /Rozumiem, że zwrotu nie można cofnąć/ }).click();
    await dialog.getByRole('button', { name: 'Zwróć środki' }).click();
    await expect(dialog).toBeHidden();
    await expect(async () => {
      await page.reload();
      await expect(details.getByText('Zwrócone', { exact: true })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  };
  await refundWhole();
  await expect(open).toHaveCount(0);

  // The buyer's bank sent the money back: the order is paid again and the panel says what to do.
  const payment = await details.getByText(/^pi_/).textContent();
  const failed = await request.post(`${STRIPE}/test/payment_intents/${payment}/fail-refund`);
  expect(failed.ok()).toBe(true);
  const warning = page.getByText(/^Stripe nie zdołał zwrócić 497,00\szł\. Pieniądze są z powrotem/);
  await expect(async () => {
    await page.reload();
    await expect(warning).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(details.getByText('Opłacone', { exact: true })).toBeVisible();
  await expect(region(page, 'Historia')).toContainText(/Stripe nie zwrócił 497,00\szł/);
  await expectAccessible(page, 'an order with a failed refund');

  await refundWhole();
  await expect(warning).toHaveCount(0);
});

test('a checkout that runs out of time leaves the lists, a failed payment shows under "Nieudane"', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  const late = newStudent(run, 'wygasla');
  const failed = newStudent(run, 'nieudana');
  const lateSession = await unpaidSession(
    await toPayment(browser, baseURL, { email: late.email, name: 'Iza Spóźniona' }),
  );
  const failedSession = await unpaidSession(
    await toPayment(browser, baseURL, { email: failed.email, name: 'Olek Nieudany' }),
  );

  // Both wait for their payment.
  await signInAsAnna(page, baseURL);
  await page.goto(ORDERS);
  await hydrated(search(page));
  await searchOrders(page, 'Oczekujące', late.email);
  await expect(page.getByRole('listitem').filter({ hasText: late.email })).toContainText(
    'Oczekujące',
  );

  // Stripe says one ran out of time and the other's payment failed.
  for (const [session, end] of [
    [lateSession, 'expire'],
    [failedSession, 'fail'],
  ] as const) {
    const answer = await request.post(`${STRIPE}/test/checkout/sessions/${session}/${end}`);
    expect(answer.ok()).toBe(true);
  }

  // The expired one is in no tab at all; the failed one is under "Nieudane", with its history.
  await expect(async () => {
    await page.reload();
    await hydrated(search(page));
    await expect(noResults(page, /Brak wyników dla/)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await searchOrders(page, 'Wszystkie', late.email);
  await expect(noResults(page, `Brak wyników dla „${late.email}”`)).toBeVisible();
  await expect(async () => {
    await searchOrders(page, 'Nieudane', failed.email);
    await expect(page.getByRole('listitem').filter({ hasText: failed.email })).toContainText(
      'Nieudane',
      { timeout: 2_000 },
    );
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page
    .getByRole('listitem')
    .filter({ hasText: failed.email })
    .getByRole('link', { name: /^Otwórz zamówienie/ })
    .click();
  await expect(region(page, 'Historia').getByRole('listitem')).toContainText(['płatność nieudana']);
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
});

test('a payment disputed at the bank is shown; a lost dispute closes the access, a won one leaves it', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  const person = newStudent(run, 'spor');
  const placed = await pay(
    await toPayment(browser, baseURL, { email: person.email, name: 'Iga Sporna' }),
  );
  await signInAsAnna(page, baseURL);
  await page.goto(ORDERS);
  await hydrated(search(page));
  await searchOrders(page, 'Wszystkie', person.email);
  await orderLink(page, placed).click();
  const details = region(page, 'Szczegóły');
  const history = region(page, 'Historia');
  const payment = await details.getByText(/^pi_/).textContent();
  const dispute = async (status: string) => {
    const answer = await request.post(`${STRIPE}/test/payment_intents/${payment}/dispute`, {
      form: { status },
    });
    expect(answer.ok()).toBe(true);
  };
  const reloadedUntil = (check: () => Promise<void>) =>
    expect(async () => {
      await page.reload();
      await check();
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await reloadedUntil(() =>
    expect(history).toContainText(`nadano dostęp: ${course.title}`, { timeout: 1_000 }),
  );

  await dispute('needs_response');
  const open = page.getByText(/^Kupujący zakwestionował w banku płatność 497,00\szł\./);
  await reloadedUntil(() => expect(open).toBeVisible({ timeout: 1_000 }));
  await expect(history).toContainText(/spór o 497,00\szł .* · czeka na decyzję banku/);
  // Stripe holds the money: there is nothing to refund now.
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
  await expect(history).not.toContainText('zamknięto dostęp');

  await dispute('won');
  await reloadedUntil(() => expect(open).toHaveCount(0, { timeout: 1_000 }));
  await expect(history).toContainText('zakończony bez straty');
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toBeVisible();
  await expect(history).not.toContainText('zamknięto dostęp');

  await dispute('lost');
  await reloadedUntil(() =>
    expect(history).toContainText(`zamknięto dostęp: ${course.title}`, { timeout: 1_000 }),
  );
  await expect(page.getByText(/^Spór o 497,00\szł przegrany\./)).toBeVisible();
  await expect(details.getByText('Dostęp zamknięty po przegranym sporze')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
  await expectAccessible(page, 'an order with a lost dispute');
});

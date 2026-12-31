import { randomUUID } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  courseForSale,
  demoStudentArea,
  emailWithSubject,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
} from '../e2e/support';

// PLAN 3 "Done when" against Stripe itself, in test mode (ADR 0045): the demo platform with its own keys, Stripe's
// payment form in the browser, and Stripe's events forwarded by the Stripe CLI. Run with `pnpm test:stripe`.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const main = { title: `Kurs Stripe ${run}`, slug: `stripe-${run}` };
const extra = { title: `Dodatek Stripe ${run}`, slug: `stripe-dodatek-${run}` };
const coupon = `STRIPE${run}`.toUpperCase();
const CARDS = {
  paid: '4242424242424242',
  // The refund starts as pending and succeeds later (https://docs.stripe.com/testing#refunds).
  refundPending: '4000000000007726',
  // The refund succeeds and fails a few minutes later.
  refundFails: '4000000000005126',
  // The payment succeeds and is disputed at once (https://docs.stripe.com/testing#disputes).
  disputed: '4000000000000259',
} as const;
const EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.voided',
  'charge.refunded',
  'refund.updated',
  'refund.failed',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'customer.subscription.deleted',
  'account.updated',
];

const secretKey = process.env.STRIPE_TEST_SECRET_KEY ?? '';
const publishableKey = process.env.STRIPE_TEST_PUBLISHABLE_KEY ?? '';
let listener: ChildProcess | undefined;

/** The CLI's environment: the key goes here, never into the arguments that every process can read. */
const cliEnv = { ...process.env, STRIPE_API_KEY: secretKey };

test.beforeAll(() => {
  // The script checks it too; this holds when the spec is run in another way.
  expect(secretKey.startsWith('sk_test_'), 'only a test secret key').toBe(true);
  expect(publishableKey.startsWith('pk_test_'), 'only a test publishable key').toBe(true);
});

test.afterAll(() => {
  // The npm package's `stripe` starts the CLI as a process of its own: the whole group ends.
  if (listener?.pid) process.kill(-listener.pid);
});

/** Forwards the account's events to the platform's webhook; resolves once the CLI listens. */
async function forwardEvents(webhook: string): Promise<void> {
  const child = spawn('stripe', ['listen', '--events', EVENTS.join(','), '--forward-to', webhook], {
    env: cliEnv,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  listener = child;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The Stripe CLI did not start')), 60_000);
    const seen = (chunk: Buffer) => {
      if (!chunk.toString().includes('Ready!')) return;
      clearTimeout(timer);
      resolve();
    };
    child.stdout.on('data', seen);
    child.stderr.on('data', seen);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The Stripe CLI ended (${code})`));
    });
  });
}

/** A buyer of their own with the main course in the cart. */
async function buyerWith(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const page = await newBrowser(browser, baseURL);
  // The client address of the ordinary e2e would go to Stripe too, and the browser would block Stripe's own requests.
  await page.context().setExtraHTTPHeaders({});
  await page.goto(`${demoStudentArea(baseURL)}/checkout?add=course:${main.slug}`);
  await expect(page).toHaveURL(/\/checkout$/);
  await hydrated(page.getByRole('button', { name: 'Dalej' }));
  return page;
}

async function toPayment(page: Page, person: { email: string; name: string }): Promise<void> {
  await page.getByRole('textbox', { name: 'E-mail' }).fill(person.email);
  await page.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill(person.name);
  await page.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Płatność' })).toBeFocused();
}

/** Stripe's form grows once the card is typed (its offer to save the data) and moves the button: a click would miss. */
async function settled(button: Locator, still = 3_000): Promise<void> {
  let last = -1;
  let since = Date.now();
  await expect(async () => {
    const top = (await button.boundingBox())?.y ?? -1;
    if (top !== last) since = Date.now();
    last = top;
    expect(Date.now() - since).toBeGreaterThan(still);
  }).toPass({ timeout: 30_000, intervals: [250] });
}

/** Pays in Stripe's own form; the order's number from the ThankYou page. */
async function payByCard(page: Page, card: string, amount: RegExp): Promise<number> {
  const form = page.frameLocator('iframe[src*="elements-inner-payment"]').first();
  const number = form.locator('input[name="number"]');
  const cardMethod = form.getByRole('button', { name: /^(Karta|Card)/ });
  await expect(number.or(cardMethod).first()).toBeVisible({ timeout: 60_000 });
  // With several methods the card's fields open once it is chosen.
  if (!(await number.isVisible())) await cardMethod.first().click();
  await number.fill(card);
  await form.locator('input[name="expiry"]').fill('12 / 40');
  await form.locator('input[name="cvc"]').fill('123');
  const pay = page.getByRole('button', { name: amount });
  // Out of the card's fields first: leaving them with the click itself may lose it.
  await pay.focus();
  await settled(pay);
  // In view before the click: one that scrolls first is lost among Stripe's frames.
  await pay.scrollIntoViewIfNeeded();
  await settled(pay, 1_000);
  await pay.click();
  await expect(page).toHaveURL(/\/thank-you\?session_id=cs_test_/, { timeout: 90_000 });
  const status = page.getByRole('status').first();
  await expect(status).toHaveText(/^Zamówienie #\d+ opłacone\./, { timeout: 60_000 });
  return Number(/#(\d+)/.exec((await status.textContent()) ?? '')?.[1]);
}

const details = (page: Page) => page.getByRole('region', { name: 'Szczegóły', exact: true });

async function openOrder(page: Page, order: number, email: string): Promise<void> {
  await page.goto(`/admin/orders?q=${encodeURIComponent(email)}`);
  await page.getByRole('link', { name: `Otwórz zamówienie #${order}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`#${order}`);
}

/** "Zwróć środki" for everything that is left. */
async function refundWhole(page: Page): Promise<void> {
  const open = page.getByRole('button', { name: 'Zwróć środki' });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Zwrócić środki?' });
  await dialog
    .getByRole('combobox', { name: 'Powód' })
    .selectOption({ label: 'Prośba kupującego' });
  await dialog.getByRole('checkbox', { name: /Rozumiem, że zwrotu nie można cofnąć/ }).click();
  await dialog.getByRole('button', { name: 'Zwróć środki' }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}

/** Reads the page again until Stripe's event has been handled. */
async function reloadedUntil(
  page: Page,
  check: () => Promise<void>,
  timeout = 120_000,
): Promise<void> {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout, intervals: [2_000, 5_000] });
}

const expectDetails = (page: Page, text: string | RegExp, timeout?: number) =>
  reloadedUntil(
    page,
    () => expect(details(page).getByText(text, { exact: true })).toBeVisible({ timeout: 2_000 }),
    timeout,
  );

/** Asks Stripe's API; a failure is said by its status and code only, never with the request, which carries the key. */
async function askStripe<T>(path: string, form?: Record<string, string>): Promise<T> {
  const answer = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${secretKey}` },
    ...(form ? { body: new URLSearchParams(form) } : {}),
  });
  const body = (await answer.json()) as T & { error?: { code?: string } };
  if (!answer.ok) throw new Error(`Stripe answered ${answer.status} ${body.error?.code ?? ''}`);
  return body;
}

/** Answers the payment's dispute with the evidence that makes Stripe's test bank decide. */
async function decideDispute(paymentIntent: string, won: boolean): Promise<void> {
  const { data } = await askStripe<{ data: { id: string }[] }>(
    `disputes?payment_intent=${encodeURIComponent(paymentIntent)}`,
  );
  expect(data).toHaveLength(1);
  await askStripe(`disputes/${data[0]?.id}`, {
    'evidence[uncategorized_text]': won ? 'winning_evidence' : 'losing_evidence',
    submit: 'true',
  });
}

/** The last 30 days' revenue at the top of the orders, in grosze. */
async function revenue(page: Page): Promise<number> {
  await page.goto('/admin/orders');
  const summary = page.getByText(/^Ostatnie 30 dni · /);
  const amount = /^Ostatnie 30 dni · ([\d\s]+,\d{2})\szł/.exec((await summary.textContent()) ?? '');
  expect(amount, 'the revenue is shown').not.toBeNull();
  return Number((amount?.[1] ?? '').replace(/\D/g, ''));
}

interface DisputeFixtures {
  page: Page;
  browser: Browser;
  baseURL: string | undefined;
  request: APIRequestContext;
}

/** A purchase disputed at once, seen by the buyer who opened their course and by the creator on the order's page. */
async function disputedPurchase(
  { page, browser, baseURL, request }: DisputeFixtures,
  tag: string,
  name: string,
) {
  const buyer = await buyerWith(browser, baseURL);
  const student = newStudent(run, tag);
  await toPayment(buyer, { email: student.email, name });
  const order = await payByCard(buyer, CARDS.disputed, /^Zapłać 497,00\szł$/);
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${main.title}$`),
    60_000,
  );
  await buyer.goto(welcome.link);
  const course = buyer.getByRole('listitem').filter({ hasText: main.title });
  await expect(course).toBeVisible();

  await signInAsAnna(page, baseURL);
  await openOrder(page, order, student.email);
  const history = page.getByRole('region', { name: 'Historia', exact: true });
  const open = page
    .getByRole('alert')
    .filter({ hasText: /^Kupujący zakwestionował w banku płatność 497,00\szł\./ });
  await reloadedUntil(page, () => expect(open).toBeVisible({ timeout: 2_000 }));
  await expect(history).toContainText(/spór o 497,00\szł .* · czeka na decyzję banku/);
  // Stripe holds the money: there is nothing to refund now. The access waits for the bank.
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
  await buyer.reload();
  await expect(course).toBeVisible();
  const payment = (await details(page).getByText(/^pi_/).textContent()) ?? '';
  return { buyer, course, email: student.email, history, open, order, payment };
}

test('the creator connects Stripe with test keys and sets up a course, a coupon and an offer', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(300_000);
  await signInAsAnna(page, baseURL);
  await page.goto('/admin/settings/payments');
  const save = page.getByRole('button', { name: 'Zapisz klucze' });
  await hydrated(save);
  const webhook = await page.getByRole('textbox', { name: 'Adres webhooka' }).inputValue();
  expect(webhook).toMatch(/\/api\/webhooks\/stripe\//);
  await forwardEvents(webhook);
  const printed = spawnSync('stripe', ['listen', '--print-secret'], {
    env: cliEnv,
    encoding: 'utf8',
  });
  const webhookSecret = /whsec_\w+/.exec(printed.stdout)?.[0] ?? '';
  // A failure is said without the values, and off this page: Playwright's report of a failed test holds what the open
  // page's fields contain.
  const saved = await (async () => {
    await page.getByLabel('Klucz tajny').fill(secretKey);
    await page.getByLabel('Klucz publiczny').fill(publishableKey);
    await page.getByLabel('Sekret webhooka').fill(webhookSecret);
    await save.click();
    await page.getByText('Zapisano klucze').waitFor({ timeout: 60_000 });
    return true;
  })().catch(() => false);
  if (!saved) await page.goto('about:blank');
  expect(webhookSecret !== '', 'the Stripe CLI gave the webhook secret').toBe(true);
  expect(saved, 'the panel took the keys').toBe(true);
  await expect(page.getByText('Połączono · tryb testowy')).toBeVisible();

  await courseForSale(page, extra.title, extra.slug, '200');
  const mainId = await courseForSale(page, main.title, main.slug, '497');
  await page.goto(`/admin/courses/${mainId}/settings`);
  const saveCourse = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(saveCourse);
  await page.getByRole('textbox', { name: 'Raty' }).fill('3');
  await saveCourse.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  const offers = page.getByRole('region', { name: 'Oferty w koszyku' });
  await hydrated(offers.getByRole('button', { name: 'Zapisz oferty' }));
  await offers.getByRole('button', { name: 'Dodaj ofertę' }).click();
  await offers
    .getByRole('combobox', { name: 'Kurs lub produkt' })
    .selectOption({ label: `${extra.title} (200,00 zł)` });
  await offers.getByRole('textbox', { name: 'Cena w ofercie' }).fill('99');
  await offers.getByRole('button', { name: 'Zapisz oferty' }).click();
  await expect(offers.getByRole('status')).toHaveText('✓ Zapisano oferty');

  await page.goto('/admin/coupons');
  const add = page.getByRole('button', { name: '+ Nowy kupon' }).first();
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy kupon' });
  await dialog.getByRole('textbox', { name: 'Kod' }).fill(coupon);
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill('20');
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(dialog).toHaveCount(0);
});

test('a buyer pays with a coupon and an offer and gets access; a whole refund takes it away', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(420_000);
  const buyer = await buyerWith(browser, baseURL);
  await buyer
    .getByRole('region', { name: 'Dodaj do koszyka teraz' })
    .getByRole('button', { name: `Dodaj: ${extra.title}` })
    .click();
  await hydrated(buyer.getByRole('button', { name: 'Zastosuj' }));
  await buyer.getByRole('textbox', { name: 'Kod rabatowy' }).fill(coupon);
  await buyer.getByRole('button', { name: 'Zastosuj' }).click();
  // (497 + 99) less 20%.
  await expect(buyer.getByRole('region', { name: 'Podsumowanie' })).toContainText(
    /Do zapłaty\s*476,80\szł/,
  );
  const student = newStudent(run, 'stripe');
  await toPayment(buyer, { email: student.email, name: 'Ala Testowa' });
  const order = await payByCard(buyer, CARDS.paid, /^Zapłać 476,80\szł$/);

  await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${extra.title}$`),
    60_000,
  );
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${main.title}$`),
    60_000,
  );
  await buyer.goto(welcome.link);
  const course = buyer.getByRole('listitem').filter({ hasText: main.title });
  await expect(course).toBeVisible();

  await signInAsAnna(page, baseURL);
  await openOrder(page, order, student.email);
  await refundWhole(page);
  await expectDetails(page, 'Zwrócone');
  await expect(async () => {
    await buyer.reload();
    await expect(course).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
});

test('a purchase in installments starts a plan', async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const buyer = await buyerWith(browser, baseURL);
  await buyer.getByRole('radio', { name: /^3 raty kartą/ }).click();
  const student = newStudent(run, 'raty');
  await toPayment(buyer, { email: student.email, name: 'Iga Ratalna' });
  const order = await payByCard(buyer, CARDS.paid, /^Zapłać 165,68\szł$/);

  await signInAsAnna(page, baseURL);
  await openOrder(page, order, student.email);
  await expect(details(page)).toContainText('Raty: 1 z 3');
  // Refunding everything also stops the plan, so nothing is left running on the test account.
  await refundWhole(page);
  await expectDetails(page, 'Zwrócone');
});

test('a refund on its way waits, then counts', async ({ page, browser, baseURL }) => {
  test.setTimeout(420_000);
  const buyer = await buyerWith(browser, baseURL);
  const student = newStudent(run, 'czeka');
  await toPayment(buyer, { email: student.email, name: 'Ewa Czekająca' });
  const order = await payByCard(buyer, CARDS.refundPending, /^Zapłać 497,00\szł$/);
  await signInAsAnna(page, baseURL);
  await openOrder(page, order, student.email);
  await refundWhole(page);
  await expectDetails(page, 'Zwrócone', 300_000);
});

test('a lost dispute closes the access and lowers the revenue', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(420_000);
  const { buyer, course, email, history, open, order, payment } = await disputedPurchase(
    { page, browser, baseURL, request },
    'przegrany',
    'Iga Sporna',
  );
  const before = await revenue(page);
  await decideDispute(payment, false);
  await openOrder(page, order, email);
  const lost = page.getByRole('alert').filter({ hasText: /^Spór o 497,00\szł przegrany\./ });
  await reloadedUntil(page, () => expect(lost).toBeVisible({ timeout: 2_000 }));
  await expect(open).toHaveCount(0);
  await expect(details(page).getByText('Dostęp zamknięty po przegranym sporze')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toHaveCount(0);
  await reloadedUntil(page, () =>
    expect(history).toContainText(`zamknięto dostęp: ${main.title}`, { timeout: 2_000 }),
  );
  await reloadedUntil(buyer, () => expect(course).toHaveCount(0, { timeout: 1_000 }), 60_000);
  expect(await revenue(page)).toBe(before - 49_700);
});

test('a dispute that is won leaves the access and the money', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(420_000);
  const { buyer, course, email, history, open, order, payment } = await disputedPurchase(
    { page, browser, baseURL, request },
    'wygrany',
    'Ola Sporna',
  );
  const before = await revenue(page);
  await decideDispute(payment, true);
  await openOrder(page, order, email);
  await reloadedUntil(page, () =>
    expect(history).toContainText('zakończony bez straty', { timeout: 2_000 }),
  );
  await expect(open).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toBeVisible();
  await expect(history).not.toContainText('zamknięto dostęp');
  await buyer.reload();
  await expect(course).toBeVisible();
  expect(await revenue(page)).toBe(before);
});

test('a refund that fails after it succeeded gives the order back its money', async ({
  page,
  browser,
  baseURL,
}) => {
  // Stripe fails it "a few minutes" later.
  test.setTimeout(1_200_000);
  const buyer = await buyerWith(browser, baseURL);
  const student = newStudent(run, 'nieudany');
  await toPayment(buyer, { email: student.email, name: 'Jan Nieudany' });
  const order = await payByCard(buyer, CARDS.refundFails, /^Zapłać 497,00\szł$/);
  await signInAsAnna(page, baseURL);
  await openOrder(page, order, student.email);
  await refundWhole(page);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/^Stripe nie zdołał zwrócić 497,00\szł/)).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 900_000, intervals: [10_000] });
  await expect(details(page).getByText('Opłacone', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zwróć środki' })).toBeVisible();
});
